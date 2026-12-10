import { prisma } from "@/lib/prisma";

export interface GeocodingProvider {
  reverseGeocode(lat: number, lng: number): Promise<string | null>;
}

let lastNominatimCallMs = 0;

class NominatimGeocodingProvider implements GeocodingProvider {
  async reverseGeocode(lat: number, lng: number): Promise<string | null> {
    const now = Date.now();
    const waitMs = Math.max(0, 1100 - (now - lastNominatimCallMs));
    if (waitMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
    lastNominatimCallMs = Date.now();

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    try {
      const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&zoom=16`;
      const res = await fetch(url, {
        headers: {
          "User-Agent": "JoyousIndustriesHRM/1.0 (contact@joyousindustries.in)",
        },
        signal: controller.signal,
      });
      if (!res.ok) return null;
      const data = (await res.json()) as { display_name?: string };
      return data.display_name || null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
}

const activeProvider: GeocodingProvider = new NominatimGeocodingProvider();

export async function reverseGeocodeCached(
  lat: number,
  lng: number
): Promise<string> {
  const latKey = `${lat.toFixed(3)},${lng.toFixed(3)}`;

  const cached = await prisma.geocodeCache.findUnique({ where: { latKey } });
  if (cached) return cached.address;

  const resolved = await activeProvider.reverseGeocode(lat, lng);
  const address = resolved ?? `${lat.toFixed(5)}, ${lng.toFixed(5)}`;

  if (resolved) {
    await prisma.geocodeCache
      .upsert({
        where: { latKey },
        update: { address },
        create: { latKey, address, provider: "nominatim" },
      })
      .catch(() => undefined);
  }

  return address;
}
