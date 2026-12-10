import { NextResponse } from "next/server";
import { requireHrmActor } from "@/modules/hrm/rbac";

export const dynamic = "force-dynamic";

interface GoogleAutocompleteResponse {
  suggestions?: Array<{
    placePrediction?: {
      place?: string;
      placeId?: string;
      text?: { text?: string };
      structuredFormat?: {
        mainText?: { text?: string };
        secondaryText?: { text?: string };
      };
      types?: string[];
    };
  }>;
}

interface GooglePlaceDetailsResponse {
  id?: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  location?: { latitude?: number; longitude?: number };
  addressComponents?: Array<{
    longText?: string;
    shortText?: string;
    types?: string[];
  }>;
}

interface NominatimSearchItem {
  place_id: number;
  display_name: string;
  lat: string;
  lon: string;
  name?: string;
  address?: {
    city?: string;
    town?: string;
    village?: string;
    state?: string;
    suburb?: string;
  };
}

export interface PlaceSuggestionItem {
  id: string;
  placeId: string;
  shortName: string;
  secondaryText: string;
  displayName: string;
  latitude: number | null;
  longitude: number | null;
  city: string;
  state: string;
  provider: "google_places" | "nominatim";
}

const searchCache = new Map<
  string,
  { ts: number; provider: "google_places" | "nominatim"; results: PlaceSuggestionItem[] }
>();

const detailsCache = new Map<
  string,
  { ts: number; place: PlaceSuggestionItem }
>();

const PLACE_ID_REGEX = /^[A-Za-z0-9_-]{6,200}$/;

function pickComponent(
  components: GooglePlaceDetailsResponse["addressComponents"],
  targetTypes: string[]
): string | null {
  if (!components) return null;
  for (const t of targetTypes) {
    const found = components.find((c) => c.types?.includes(t));
    if (found?.longText) return found.longText;
  }
  return null;
}

async function fetchGooglePlaceDetails(
  placeId: string,
  sessionToken: string | null,
  apiKey: string
): Promise<PlaceSuggestionItem | null> {
  const cached = detailsCache.get(placeId);
  if (cached && Date.now() - cached.ts < 15 * 60 * 1000) {
    return cached.place;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const url = new URL(
      `https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}`
    );
    if (sessionToken && /^[A-Za-z0-9_-]{8,128}$/.test(sessionToken)) {
      url.searchParams.set("sessionToken", sessionToken);
    }

    const res = await fetch(url.toString(), {
      headers: {
        "X-Goog-Api-Key": apiKey,
        "X-Goog-FieldMask":
          "id,displayName,formattedAddress,location,addressComponents",
      },
      signal: controller.signal,
    });
    if (!res.ok) return null;

    const data = (await res.json()) as GooglePlaceDetailsResponse;
    if (
      data.location?.latitude === undefined ||
      data.location?.longitude === undefined
    ) {
      return null;
    }

    const city =
      pickComponent(data.addressComponents, [
        "locality",
        "administrative_area_level_3",
        "administrative_area_level_2",
      ]) || "Ahmedabad";
    const state =
      pickComponent(data.addressComponents, ["administrative_area_level_1"]) ||
      "Gujarat";

    const place: PlaceSuggestionItem = {
      id: data.id || placeId,
      placeId: data.id || placeId,
      shortName:
        data.displayName?.text ||
        data.formattedAddress?.split(",")[0]?.trim() ||
        "Selected Location",
      secondaryText: data.formattedAddress || "",
      displayName: data.formattedAddress || data.displayName?.text || "",
      latitude: Number(data.location.latitude.toFixed(6)),
      longitude: Number(data.location.longitude.toFixed(6)),
      city,
      state,
      provider: "google_places",
    };

    detailsCache.set(placeId, { ts: Date.now(), place });
    return place;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchGoogleAutocomplete(
  query: string,
  sessionToken: string | null,
  lat: number | null,
  lng: number | null,
  apiKey: string
): Promise<PlaceSuggestionItem[] | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const body: Record<string, unknown> = {
      input: query,
      includedRegionCodes: ["in"],
      locationBias: {
        circle: {
          center: {
            latitude: Number.isFinite(lat) ? lat : 23.0225,
            longitude: Number.isFinite(lng) ? lng : 72.5714,
          },
          radius: 50000,
        },
      },
    };
    if (sessionToken && /^[A-Za-z0-9_-]{8,128}$/.test(sessionToken)) {
      body.sessionToken = sessionToken;
    }

    const res = await fetch(
      "https://places.googleapis.com/v1/places:autocomplete",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Goog-Api-Key": apiKey,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      }
    );

    if (!res.ok) return null;

    const data = (await res.json()) as GoogleAutocompleteResponse;
    const suggestions = data.suggestions || [];

    return suggestions
      .map((s) => s.placePrediction)
      .filter((p): p is NonNullable<typeof p> => Boolean(p?.placeId))
      .map((p) => {
        const mainText =
          p.structuredFormat?.mainText?.text ||
          p.text?.text?.split(",")[0]?.trim() ||
          query;
        const secondaryText =
          p.structuredFormat?.secondaryText?.text || p.text?.text || "";
        return {
          id: p.placeId!,
          placeId: p.placeId!,
          shortName: mainText,
          secondaryText,
          displayName: p.text?.text || `${mainText}, ${secondaryText}`,
          latitude: null,
          longitude: null,
          city: "Ahmedabad",
          state: "Gujarat",
          provider: "google_places" as const,
        };
      });
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchNominatimFallback(
  query: string
): Promise<PlaceSuggestionItem[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const url = new URL("https://nominatim.openstreetmap.org/search");
    url.searchParams.set("format", "jsonv2");
    url.searchParams.set("q", query);
    url.searchParams.set("countrycodes", "in");
    url.searchParams.set("addressdetails", "1");
    url.searchParams.set("limit", "6");

    const res = await fetch(url.toString(), {
      headers: {
        "User-Agent": "JoyousIndustriesHRM/1.0 (contact@joyousindustries.in)",
      },
      signal: controller.signal,
    });
    if (!res.ok) return [];

    const raw = (await res.json()) as NominatimSearchItem[];
    return raw.map((item) => ({
      id: String(item.place_id),
      placeId: String(item.place_id),
      shortName:
        item.name ||
        item.address?.suburb ||
        item.display_name.split(",")[0]?.trim() ||
        query,
      secondaryText: item.display_name,
      displayName: item.display_name,
      latitude: Number(Number(item.lat).toFixed(6)),
      longitude: Number(Number(item.lon).toFixed(6)),
      city:
        item.address?.city ||
        item.address?.town ||
        item.address?.village ||
        "Ahmedabad",
      state: item.address?.state || "Gujarat",
      provider: "nominatim" as const,
    }));
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export async function GET(request: Request) {
  const { error } = await requireHrmActor();
  if (error) return error;

  const apiKey = process.env.GOOGLE_MAPS_API_KEY?.trim() || "";
  const { searchParams } = new URL(request.url);
  const placeId = (searchParams.get("placeId") || "").trim();
  const sessionToken = searchParams.get("sessionToken");

  // 1. Resolve Place Details -> exact coordinates + city/state
  if (placeId) {
    if (!PLACE_ID_REGEX.test(placeId)) {
      return NextResponse.json({ error: "Invalid placeId" }, { status: 400 });
    }
    if (!apiKey) {
      return NextResponse.json(
        { error: "Google Maps API key not configured" },
        { status: 503 }
      );
    }
    const place = await fetchGooglePlaceDetails(placeId, sessionToken, apiKey);
    if (!place) {
      return NextResponse.json(
        { error: "Unable to resolve selected place details" },
        { status: 502 }
      );
    }
    return NextResponse.json({ provider: "google_places", place });
  }

  // 2. Autocomplete place search by words
  const q = (searchParams.get("q") || "").trim();
  if (q.length < 2) {
    return NextResponse.json({ provider: apiKey ? "google_places" : "nominatim", results: [] });
  }

  const latParam = searchParams.get("lat");
  const lngParam = searchParams.get("lng");
  const lat = latParam ? Number(latParam) : null;
  const lng = lngParam ? Number(lngParam) : null;

  const cacheKey = `${q.toLowerCase()}@${lat?.toFixed(2) ?? "def"},${lng?.toFixed(2) ?? "def"}`;
  const cached = searchCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < 5 * 60 * 1000) {
    return NextResponse.json({ provider: cached.provider, results: cached.results });
  }

  if (apiKey) {
    const googleResults = await fetchGoogleAutocomplete(
      q,
      sessionToken,
      lat,
      lng,
      apiKey
    );
    if (googleResults !== null) {
      searchCache.set(cacheKey, {
        ts: Date.now(),
        provider: "google_places",
        results: googleResults,
      });
      return NextResponse.json({
        provider: "google_places",
        results: googleResults,
      });
    }
  }

  const fallback = await fetchNominatimFallback(q);
  searchCache.set(cacheKey, {
    ts: Date.now(),
    provider: "nominatim",
    results: fallback,
  });
  return NextResponse.json({ provider: "nominatim", results: fallback });
}
