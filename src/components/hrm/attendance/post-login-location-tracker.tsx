"use client";

import { useEffect } from "react";

const HEARTBEAT_INTERVAL_MS = 120_000;
const TELEMETRY_THROTTLE_MS = 20_000;
const LAST_SENT_STORAGE_KEY = "joyus_loc_last_sent_ms";

interface NavigatorBatteryManager extends EventTarget {
  level: number;
  charging: boolean;
}

interface NavigatorNetworkInfo extends EventTarget {
  effectiveType?: string;
  type?: string;
  downlink?: number;
  rtt?: number;
}

async function readClientTelemetry(): Promise<{
  deviceType: string;
  batteryLevel: number | null;
  isCharging: boolean | null;
  networkType: string | null;
  signalBars: number | null;
  batteryManager: NavigatorBatteryManager | null;
  connection: NavigatorNetworkInfo | null;
}> {
  const ua = navigator.userAgent || "";
  const navAny = navigator as Navigator & {
    userAgentData?: { mobile?: boolean };
    getBattery?: () => Promise<NavigatorBatteryManager>;
    connection?: NavigatorNetworkInfo;
    mozConnection?: NavigatorNetworkInfo;
    webkitConnection?: NavigatorNetworkInfo;
  };
  const isMobile =
    Boolean(navAny.userAgentData?.mobile) ||
    /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua);

  let batteryLevel: number | null = null;
  let isCharging: boolean | null = null;
  let batteryManager: NavigatorBatteryManager | null = null;

  try {
    if (typeof navAny.getBattery === "function") {
      batteryManager = await navAny.getBattery();
      if (
        typeof batteryManager?.level === "number" &&
        Number.isFinite(batteryManager.level)
      ) {
        batteryLevel = Math.max(
          0,
          Math.min(100, Math.round(batteryManager.level * 100))
        );
        isCharging = Boolean(batteryManager.charging);
      }
    }
  } catch {
    batteryLevel = null;
  }

  let networkType: string | null = null;
  let signalBars: number | null = null;
  const conn =
    navAny.connection || navAny.mozConnection || navAny.webkitConnection || null;

  try {
    if (conn) {
      const eff = (conn.effectiveType || "").toUpperCase();
      const rawType = (conn.type || "").toLowerCase();
      const rtt = typeof conn.rtt === "number" ? conn.rtt : null;
      const dl = typeof conn.downlink === "number" ? conn.downlink : null;

      const transport =
        rawType === "wifi"
          ? "Wi-Fi"
          : rawType === "cellular"
          ? "Cellular"
          : rawType === "ethernet"
          ? "Ethernet"
          : null;

      const parts: string[] = [];
      if (transport) parts.push(transport);
      if (eff) parts.push(eff);
      if (dl !== null && dl > 0) parts.push(`${dl} Mbps`);
      if (rtt !== null && rtt > 0) parts.push(`${rtt}ms`);
      networkType =
        parts.length > 0
          ? parts.join(" • ").slice(0, 64)
          : navigator.onLine
          ? "Online"
          : "Offline";

      if (!navigator.onLine) {
        signalBars = 0;
      } else if (eff === "4G") {
        signalBars = (rtt ?? 999) <= 100 && (dl ?? 0) >= 5 ? 4 : 3;
      } else if (eff === "3G") {
        signalBars = 2;
      } else if (eff === "2G" || eff === "SLOW-2G") {
        signalBars = 1;
      } else {
        signalBars = 3;
      }
    } else if (typeof navigator.onLine === "boolean") {
      networkType = navigator.onLine ? "Online" : "Offline";
      signalBars = navigator.onLine ? 3 : 0;
    }
  } catch {
    networkType = null;
  }

  const deviceType = isMobile
    ? "Mobile"
    : batteryLevel !== null
    ? "Laptop"
    : "Desktop";

  return {
    deviceType,
    batteryLevel,
    isCharging,
    networkType,
    signalBars,
    batteryManager,
    connection: conn,
  };
}

export function PostLoginLocationTracker({ userId }: { userId: string }) {
  useEffect(() => {
    if (typeof window === "undefined" || !("geolocation" in navigator)) {
      return;
    }

    let cancelled = false;
    let lastBatteryPct: number | null = null;
    let lastChargingState: boolean | null = null;
    let batteryRef: NavigatorBatteryManager | null = null;
    let connRef: NavigatorNetworkInfo | null = null;
    const loginSessionKey = `joyus_loc_login_${userId}`;

    const captureAndSend = (eventType: "LOGIN" | "HEARTBEAT") => {
      if (cancelled) return;
      navigator.geolocation.getCurrentPosition(
        async (pos) => {
          if (cancelled) return;
          try {
            const telemetry = await readClientTelemetry();
            lastBatteryPct = telemetry.batteryLevel;
            lastChargingState = telemetry.isCharging;
            const res = await fetch("/api/hrm/attendance/tracking", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                latitude: pos.coords.latitude,
                longitude: pos.coords.longitude,
                accuracyMeters: Math.round(pos.coords.accuracy),
                eventType,
                deviceInfo: navigator.userAgent.slice(0, 140),
                deviceType: telemetry.deviceType,
                batteryLevel: telemetry.batteryLevel,
                isCharging: telemetry.isCharging,
                networkType: telemetry.networkType,
                signalBars: telemetry.signalBars,
              }),
            });
            if (res.ok) {
              try {
                sessionStorage.setItem(LAST_SENT_STORAGE_KEY, String(Date.now()));
                if (eventType === "LOGIN") {
                  sessionStorage.setItem(loginSessionKey, "1");
                }
              } catch {
                // Ignore storage quota errors
              }
            }
          } catch {
            // Silent retry on next interval
          }
        },
        () => {
          // Permission denied or GPS unavailable; fail silently without disturbing UX
        },
        { enableHighAccuracy: true, timeout: 10_000, maximumAge: 15_000 }
      );
    };

    const handleLiveHardwareChange = () => {
      let prev = 0;
      try {
        prev = Number(sessionStorage.getItem(LAST_SENT_STORAGE_KEY) || 0);
      } catch {
        prev = 0;
      }
      if (Date.now() - prev < TELEMETRY_THROTTLE_MS) return;

      if (batteryRef) {
        const nextPct = Math.round(batteryRef.level * 100);
        const nextCharge = Boolean(batteryRef.charging);
        if (
          lastBatteryPct === null ||
          Math.abs(nextPct - lastBatteryPct) >= 1 ||
          nextCharge !== lastChargingState
        ) {
          captureAndSend("HEARTBEAT");
          return;
        }
      }
      captureAndSend("HEARTBEAT");
    };

    readClientTelemetry().then((t) => {
      if (cancelled) return;
      batteryRef = t.batteryManager;
      connRef = t.connection;
      batteryRef?.addEventListener("levelchange", handleLiveHardwareChange);
      batteryRef?.addEventListener("chargingchange", handleLiveHardwareChange);
      connRef?.addEventListener("change", handleLiveHardwareChange);
    });

    let alreadySentLogin = false;
    let lastSentMs = 0;
    try {
      alreadySentLogin = sessionStorage.getItem(loginSessionKey) === "1";
      lastSentMs = Number(sessionStorage.getItem(LAST_SENT_STORAGE_KEY) || 0);
    } catch {
      alreadySentLogin = false;
    }

    if (!alreadySentLogin) {
      captureAndSend("LOGIN");
    } else if (Date.now() - lastSentMs >= HEARTBEAT_INTERVAL_MS) {
      captureAndSend("HEARTBEAT");
    }

    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        captureAndSend("HEARTBEAT");
      }
    }, HEARTBEAT_INTERVAL_MS);

    const onFocusOrVisible = () => {
      if (document.visibilityState !== "visible") return;
      let prev = 0;
      try {
        prev = Number(sessionStorage.getItem(LAST_SENT_STORAGE_KEY) || 0);
      } catch {
        prev = 0;
      }
      if (Date.now() - prev >= HEARTBEAT_INTERVAL_MS) {
        captureAndSend("HEARTBEAT");
      }
    };

    document.addEventListener("visibilitychange", onFocusOrVisible);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onFocusOrVisible);
      batteryRef?.removeEventListener("levelchange", handleLiveHardwareChange);
      batteryRef?.removeEventListener("chargingchange", handleLiveHardwareChange);
      connRef?.removeEventListener("change", handleLiveHardwareChange);
    };
  }, [userId]);

  return null;
}
