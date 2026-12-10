export type GoogleTileStyle = "hybrid" | "roadmap";

interface CachedSession {
  session: string;
  expiryMs: number;
}

const sessionCache = new Map<GoogleTileStyle, CachedSession>();
let unavailableUntilMs = 0;

async function createGoogleTileSession(
  style: GoogleTileStyle,
  apiKey: string
): Promise<string | null> {
  const now = Date.now();
  const cached = sessionCache.get(style);
  if (cached && now < cached.expiryMs - 60_000) {
    return cached.session;
  }
  if (now < unavailableUntilMs) {
    return null;
  }

  const payload =
    style === "hybrid"
      ? {
          mapType: "satellite",
          layerTypes: ["layerRoadmap"],
          language: "en-IN",
          region: "IN",
        }
      : {
          mapType: "roadmap",
          language: "en-IN",
          region: "IN",
        };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(
      `https://tile.googleapis.com/v1/createSession?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: controller.signal,
      }
    );

    if (!res.ok) {
      unavailableUntilMs = Date.now() + 5 * 60_000;
      return null;
    }

    const data = (await res.json()) as { session?: string; expiry?: string };
    if (!data.session) {
      unavailableUntilMs = Date.now() + 5 * 60_000;
      return null;
    }

    const expiryMs = data.expiry ? Number(data.expiry) * 1000 : now + 3600_000;
    sessionCache.set(style, { session: data.session, expiryMs });
    return data.session;
  } catch {
    unavailableUntilMs = Date.now() + 60_000;
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function getMapTilesStatus(): Promise<{
  googleTilesEnabled: boolean;
}> {
  const apiKey = process.env.GOOGLE_MAPS_API_KEY?.trim() || "";
  if (!apiKey) return { googleTilesEnabled: false };

  const session = await createGoogleTileSession("hybrid", apiKey);
  return { googleTilesEnabled: Boolean(session) };
}

export async function fetchGoogle2dTile(
  style: GoogleTileStyle,
  z: number,
  x: number,
  y: number
): Promise<{ data: ArrayBuffer; contentType: string } | null> {
  const apiKey = process.env.GOOGLE_MAPS_API_KEY?.trim() || "";
  if (!apiKey) return null;

  const session = await createGoogleTileSession(style, apiKey);
  if (!session) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const url = `https://tile.googleapis.com/v1/2dtiles/${z}/${x}/${y}?session=${encodeURIComponent(
      session
    )}&key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, { signal: controller.signal });
    if (res.status === 401 || res.status === 403) {
      sessionCache.delete(style);
      return null;
    }
    if (!res.ok) return null;

    const data = await res.arrayBuffer();
    const contentType = res.headers.get("content-type") || "image/jpeg";
    return { data, contentType };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
