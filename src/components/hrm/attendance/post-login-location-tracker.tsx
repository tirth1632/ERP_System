"use client";

import { useEffect, useState } from "react";

const HEARTBEAT_INTERVAL_MS = 120_000;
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
        signalBars = null;
      }
    } else if (typeof navigator.onLine === "boolean") {
      networkType = navigator.onLine ? "Online" : "Offline";
      signalBars = navigator.onLine ? null : 0;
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
  const [available, setAvailable] = useState("");
  const [sharing, setSharing] = useState("");
  const [notice, setNotice] = useState("");
  useEffect(() => {
    if (!navigator.geolocation) return;
    let sequence = 0;
    let previous = "";
    async function sync() {
      const token = ++sequence;
      if (document.hidden) return;
      try {
        const response = await fetch("/api/hrm/attendance/tracking?session=1", { cache: "no-store" });
        const session = response.ok ? await response.json() : null;
        if (token !== sequence || document.hidden) return;
        if (!session?.active) {
          setAvailable("");
          setSharing("");
          setNotice("");
          return;
        }
        const key = userId + ":" + session.started;
        setAvailable(key);
        if (sharing !== key) {
          setNotice("Share GPS, battery level and network quality with your admin every two minutes while this page is visible and you are checked in?");
          return;
        }
        setNotice("Work location tracking active");
        navigator.geolocation.getCurrentPosition(async pos => {
          if (token !== sequence || document.hidden) return;
          try {
            const { batteryLevel, isCharging, networkType, signalBars, deviceType } = await readClientTelemetry();
            if (token !== sequence || document.hidden) return;
            const res = await fetch("/api/hrm/attendance/tracking", {
              method: "POST", headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                latitude: pos.coords.latitude, longitude: pos.coords.longitude,
                accuracyMeters: Math.round(pos.coords.accuracy), batteryLevel, isCharging, networkType, signalBars, deviceType,
                eventType: previous === session.started ? "HEARTBEAT" : "LOGIN",
              }),
            });
            if (sequence !== token) return;
            if (res.ok) previous = session.started;
            else setNotice(res.status === 403 ? "" : "Location sync unavailable");
          } catch { if (token === sequence) setNotice("Location sync unavailable"); }
        }, () => {
          if (token === sequence) setNotice("Work location unavailable · Check GPS permission");
        }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 });
      } catch { if (token === sequence && sharing) setNotice("Location sync unavailable"); }
    }
    void sync();
    const interval = window.setInterval(sync, HEARTBEAT_INTERVAL_MS);
    document.addEventListener("visibilitychange", sync);
    window.addEventListener("attendance-session", sync);
    window.addEventListener("online", sync);
    return () => {
      sequence++;
      clearInterval(interval);
      document.removeEventListener("visibilitychange", sync);
      window.removeEventListener("attendance-session", sync);
      window.removeEventListener("online", sync);
    };
  }, [userId, sharing]);
  return notice ? (
    <div role="status" className="mb-3 flex flex-wrap items-center gap-3 rounded-lg bg-teal-50 p-3 text-sm text-teal-900">
      <span>{notice}</span>
      {available && <button type="button" className="font-semibold underline"
        onClick={() => setSharing(sharing === available ? "" : available)}>
        {sharing === available ? "Stop sharing" : "Share for this session"}
      </button>}
    </div>
  ) : null;
}
