import { FlagRuleDefinition } from "@/modules/hrm/attendance/flags/types";

export const DEVICE_FLAG_RULES: FlagRuleDefinition[] = [
  {
    code: "NEW_DEVICE",
    group: "DEVICE",
    name: "New Unrecognized Device",
    description:
      "Punch made from a device ID not yet trusted for this employee (first enrollment device is auto-trusted).",
    defaultSeverity: "LOW",
    enabled: true,
    thresholds: {},
    phases: ["PUNCH"],
    detect: (ctx) => {
      const dev = ctx.device;
      const triggered = Boolean(
        dev?.deviceId && dev.hasTrustedBaseline && !dev.isTrustedDevice
      );
      return {
        triggered,
        initialStatus: "INFO",
        evidence: {
          summary: triggered
            ? `New untrusted device ID (${dev?.deviceId?.slice(0, 12)}...); HR can mark trusted`
            : "Trusted or baseline device",
          measured: {
            deviceId: dev?.deviceId ?? null,
            isTrustedDevice: Boolean(dev?.isTrustedDevice),
          },
          thresholds: { requireTrustedDevice: true },
        },
      };
    },
  },
  {
    code: "MULTIPLE_DEVICES_SAME_DAY",
    group: "DEVICE",
    name: "Multiple Devices in Same Day",
    description: "Same employee punches from 2 or more distinct device IDs on the same day.",
    defaultSeverity: "MEDIUM",
    enabled: true,
    thresholds: { maxDevicesPerDay: 1 },
    phases: ["PUNCH"],
    detect: (ctx, th) => {
      const maxAllowed = Number(th.maxDevicesPerDay ?? 1);
      const count = ctx.device?.distinctDevicesTodayCount ?? 0;
      const triggered = count > maxAllowed;
      return {
        triggered,
        evidence: {
          summary: `${count} distinct devices used today (allowed ${maxAllowed})`,
          measured: { distinctDevicesToday: count },
          thresholds: { maxDevicesPerDay: maxAllowed },
        },
      };
    },
  },
  {
    code: "SAME_DEVICE_MULTIPLE_EMPLOYEES",
    group: "DEVICE",
    name: "Shared Device Across Employees",
    description:
      "One device ID used by 2 or more employees within 7 days (excluding allow-listed shared kiosks).",
    defaultSeverity: "HIGH",
    enabled: true,
    thresholds: { maxEmployeesPerDevice7d: 1 },
    phases: ["PUNCH"],
    detect: (ctx, th) => {
      const maxEmps = Number(th.maxEmployeesPerDevice7d ?? 1);
      const count = ctx.device?.distinctEmployeesOnDevice7d ?? 0;
      const isKiosk = ctx.device?.isSharedKioskAllowed === true;
      const triggered = !isKiosk && count > maxEmps;
      return {
        triggered,
        evidence: {
          summary: isKiosk
            ? "Allow-listed shared kiosk device"
            : `Device ID used by ${count} different employees in 7 days (limit ${maxEmps})`,
          measured: {
            distinctEmployees7d: count,
            deviceId: ctx.device?.deviceId ?? null,
            isSharedKioskAllowed: isKiosk,
          },
          thresholds: { maxEmployeesPerDevice7d: maxEmps },
        },
      };
    },
  },
  {
    code: "CLOCK_TAMPERING",
    group: "DEVICE",
    name: "Device Clock Skew (>5 min)",
    description:
      "Client local clock differs from authoritative server time by more than 5 minutes.",
    defaultSeverity: "MEDIUM",
    enabled: true,
    thresholds: { maxSkewMinutes: 5 },
    phases: ["PUNCH"],
    detect: (ctx, th) => {
      const maxSkewMins = Number(th.maxSkewMinutes ?? 5);
      const clientTs = ctx.punch?.clientTimestamp;
      if (!clientTs) {
        return {
          triggered: false,
          evidence: {
            summary: "No client timestamp sent",
            measured: { skewMinutes: null },
            thresholds: { maxSkewMinutes: maxSkewMins },
          },
        };
      }
      const diffMs = Math.abs(ctx.serverNow.getTime() - clientTs.getTime());
      const diffMins = Number((diffMs / 60_000).toFixed(2));
      const triggered = diffMs > maxSkewMins * 60_000;
      return {
        triggered,
        evidence: {
          summary: `Client clock differs by ${diffMins} min from server IST clock (max ${maxSkewMins} min; server time saved)`,
          measured: {
            skewMinutes: diffMins,
            clientTime: clientTs.toISOString(),
            serverTime: ctx.serverNow.toISOString(),
          },
          thresholds: { maxSkewMinutes: maxSkewMins },
        },
      };
    },
  },
  {
    code: "ROOTED_OR_EMULATOR",
    group: "DEVICE",
    name: "Emulator or Automation Hint",
    description:
      "Best-effort check for webdriver automation, software WebGL renderer (SwiftShader/llvmpipe), or touch/UA mismatch (hint only, not proof).",
    defaultSeverity: "LOW",
    enabled: true,
    thresholds: {},
    phases: ["PUNCH"],
    detect: (ctx) => {
      const hints = ctx.device?.hints;
      if (!hints) {
        return {
          triggered: false,
          evidence: {
            summary: "No device environment hints provided",
            measured: {},
            thresholds: {},
          },
        };
      }

      const signals: string[] = [];
      if (hints.webdriver) {
        signals.push("navigator.webdriver=true");
      }
      if (
        hints.webglRenderer &&
        /(swiftshader|llvmpipe)/i.test(hints.webglRenderer)
      ) {
        signals.push(`software WebGL renderer (${hints.webglRenderer})`);
      }
      const isMobileUa = /(Android|iPhone|iPad|Mobile)/i.test(hints.userAgent || "");
      if (isMobileUa && hints.maxTouchPoints === 0) {
        signals.push("mobile user-agent reports maxTouchPoints=0");
      }
      if (!isMobileUa && ctx.punch?.isFieldVisit) {
        signals.push("desktop user-agent used on field visit punch");
      }

      return {
        triggered: signals.length > 0,
        initialStatus: "INFO",
        evidence: {
          advisoryLabel: "Hint only — not definitive proof",
          summary:
            signals.length > 0
              ? `Device hint (not proof): ${signals.join(", ")}`
              : "No emulator/automation hints detected",
          measured: {
            webdriver: hints.webdriver,
            webglRenderer: hints.webglRenderer ?? null,
            maxTouchPoints: hints.maxTouchPoints,
            signals: signals.join("; ") || null,
          },
          thresholds: { advisoryOnly: true },
        },
      };
    },
  },
  {
    code: "OFFLINE_PUNCH_SYNCED",
    group: "DEVICE",
    name: "Offline Queued Punch Synced",
    description:
      "Punch was queued offline on the device and synced later; requires manager approval.",
    defaultSeverity: "MEDIUM",
    enabled: true,
    thresholds: {},
    phases: ["PUNCH"],
    detect: (ctx) => {
      const triggered = ctx.punch?.isOfflineSynced === true;
      return {
        triggered,
        evidence: {
          summary: triggered
            ? `Queued offline at ${ctx.punch?.clientTimestamp?.toISOString() ?? "unknown"} and synced at ${ctx.serverNow.toISOString()} (requires manager approval)`
            : "Live online punch",
          measured: {
            isOfflineSynced: Boolean(ctx.punch?.isOfflineSynced),
            capturedAtClient: ctx.punch?.clientTimestamp?.toISOString() ?? null,
          },
          thresholds: { requireManagerApproval: true },
        },
      };
    },
  },
];
