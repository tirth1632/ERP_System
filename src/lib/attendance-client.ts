import type {
  DeviceEnvironmentHints,
  GpsReadingSample,
} from "@/modules/hrm/attendance/flags/types";

const IDB_NAME = "joyous-hrm-device";
const IDB_STORE = "kv";

function openKvDb(): Promise<IDBDatabase | null> {
  if (typeof window === "undefined" || !("indexedDB" in window)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbGet<T>(key: string): Promise<T | null> {
  const db = await openKvDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, "readonly");
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => resolve((req.result as T) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbSet(key: string, val: unknown): Promise<void> {
  const db = await openKvDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).put(val, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function hashUserAgent(ua: string): Promise<string> {
  if (typeof crypto !== "undefined" && crypto.subtle) {
    try {
      const buf = await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(ua)
      );
      return Array.from(new Uint8Array(buf))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    } catch {
      // Fallback below
    }
  }
  let h = 2166136261;
  for (let i = 0; i < ua.length; i++) {
    h ^= ua.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

export async function getStableDeviceIdentity(): Promise<{
  deviceId: string;
  uaHash: string;
  deviceLabel: string;
}> {
  const ua = typeof navigator !== "undefined" ? navigator.userAgent : "unknown";
  const uaHash = await hashUserAgent(ua);
  let baseUuid = await idbGet<string>("deviceUuid");

  if (!baseUuid && typeof window !== "undefined") {
    baseUuid = window.localStorage.getItem("joyous_device_uuid");
  }
  if (!baseUuid) {
    baseUuid =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `dev-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    await idbSet("deviceUuid", baseUuid);
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem("joyous_device_uuid", baseUuid);
      } catch {
        // Ignore storage quota errors
      }
    }
  } else {
    await idbSet("deviceUuid", baseUuid);
  }

  return {
    deviceId: `${baseUuid}.${uaHash.slice(0, 8)}`,
    uaHash: uaHash.slice(0, 32),
    deviceLabel: ua.slice(0, 120),
  };
}

export function collectDeviceHints(): DeviceEnvironmentHints {
  if (typeof navigator === "undefined") {
    return {
      webdriver: false,
      webglRenderer: null,
      maxTouchPoints: 0,
      userAgent: "unknown",
    };
  }

  let webglRenderer: string | null = null;
  try {
    const canvas = document.createElement("canvas");
    const gl =
      canvas.getContext("webgl") || canvas.getContext("experimental-webgl");
    if (gl && "getParameter" in gl) {
      const dbg = (gl as WebGLRenderingContext).getExtension(
        "WEBGL_debug_renderer_info"
      );
      webglRenderer = dbg
        ? String(
            (gl as WebGLRenderingContext).getParameter(dbg.UNMASKED_RENDERER_WEBGL)
          )
        : String(
            (gl as WebGLRenderingContext).getParameter(
              (gl as WebGLRenderingContext).RENDERER
            )
          );
    }
  } catch {
    webglRenderer = null;
  }

  return {
    webdriver: Boolean(navigator.webdriver),
    webglRenderer,
    maxTouchPoints: navigator.maxTouchPoints ?? 0,
    userAgent: navigator.userAgent.slice(0, 280),
  };
}

export async function captureGpsReadingsBurst(
  windowMs = 2200,
  maxSamples = 5
): Promise<
  | {
      available: true;
      latest: GpsReadingSample;
      readings: GpsReadingSample[];
    }
  | {
      available: false;
      reason: string;
    }
> {
  if (typeof navigator === "undefined" || !navigator.geolocation) {
    return { available: false, reason: "Geolocation API unsupported" };
  }

  return new Promise((resolve) => {
    const readings: GpsReadingSample[] = [];
    let settled = false;
    let watchId: number | null = null;

    const finish = () => {
      if (settled) return;
      settled = true;
      if (watchId !== null) {
        navigator.geolocation.clearWatch(watchId);
      }
      if (readings.length > 0) {
        resolve({
          available: true,
          latest: readings[readings.length - 1],
          readings,
        });
      } else {
        resolve({
          available: false,
          reason: "GPS timeout or no coordinates returned",
        });
      }
    };

    const timer = setTimeout(finish, windowMs);

    try {
      watchId = navigator.geolocation.watchPosition(
        (pos) => {
          readings.push({
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude,
            accuracy: pos.coords.accuracy,
            altitude: pos.coords.altitude,
            speed: pos.coords.speed,
            heading: pos.coords.heading,
            timestampMs: pos.timestamp || Date.now(),
          });
          if (readings.length >= maxSamples) {
            clearTimeout(timer);
            finish();
          }
        },
        (err) => {
          if (readings.length === 0) {
            clearTimeout(timer);
            settled = true;
            if (watchId !== null) navigator.geolocation.clearWatch(watchId);
            resolve({
              available: false,
              reason:
                err.code === err.PERMISSION_DENIED
                  ? "GPS permission denied"
                  : err.code === err.TIMEOUT
                  ? "GPS fix timeout"
                  : "Location unavailable",
            });
          }
        },
        { enableHighAccuracy: true, timeout: windowMs + 2500, maximumAge: 0 }
      );
    } catch {
      clearTimeout(timer);
      resolve({ available: false, reason: "Geolocation exception" });
    }
  });
}

export interface OfflinePunchPayload {
  id: string;
  payload: Record<string, unknown>;
  queuedAt: string;
}

export async function getOfflinePunchQueue(): Promise<OfflinePunchPayload[]> {
  return (await idbGet<OfflinePunchPayload[]>("offlinePunchQueue")) ?? [];
}

export async function enqueueOfflinePunch(
  payload: Record<string, unknown>
): Promise<OfflinePunchPayload[]> {
  const existing = await getOfflinePunchQueue();
  const next: OfflinePunchPayload[] = [
    ...existing,
    {
      id: `off-${Date.now()}`,
      payload: {
        ...payload,
        isOfflineSynced: true,
        clientTimestamp: new Date().toISOString(),
      },
      queuedAt: new Date().toISOString(),
    },
  ];
  await idbSet("offlinePunchQueue", next);
  return next;
}

export async function clearOfflinePunchById(id: string): Promise<OfflinePunchPayload[]> {
  const existing = await getOfflinePunchQueue();
  const next = existing.filter((p) => p.id !== id);
  await idbSet("offlinePunchQueue", next);
  return next;
}
