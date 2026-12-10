export interface GeofenceSite {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  radiusMeters: number;
}

export interface GeofenceCheckResult {
  insideGeofence: boolean;
  matchedSite: GeofenceSite | null;
  distanceMeters: number | null;
}

const EARTH_RADIUS_METERS = 6371000;

export function isWorkLocationWindowActive(
  loc: {
    type: string;
    visitStartAt?: Date | string | null;
    visitDurationMins?: number | null;
  },
  now: Date
): boolean {
  if (loc.type !== "FIELD_VISIT") return true;
  if (!loc.visitStartAt || !loc.visitDurationMins) return true;
  const startMs =
    typeof loc.visitStartAt === "string"
      ? new Date(loc.visitStartAt).getTime()
      : loc.visitStartAt.getTime();
  if (!Number.isFinite(startMs)) return false;
  const endMs = startMs + loc.visitDurationMins * 60_000;
  return now.getTime() >= startMs && now.getTime() <= endMs;
}

export function haversineDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(EARTH_RADIUS_METERS * c);
}

export function validateGeofence(
  lat: number,
  lng: number,
  sites: GeofenceSite[]
): GeofenceCheckResult {
  if (!sites || sites.length === 0) {
    return { insideGeofence: false, matchedSite: null, distanceMeters: null };
  }

  let nearest: GeofenceSite | null = null;
  let minDistance = Infinity;

  for (const site of sites) {
    const dist = haversineDistanceMeters(lat, lng, site.latitude, site.longitude);
    if (dist < minDistance) {
      minDistance = dist;
      nearest = site;
    }
  }

  if (!nearest) {
    return { insideGeofence: false, matchedSite: null, distanceMeters: null };
  }

  return {
    insideGeofence: minDistance <= nearest.radiusMeters,
    matchedSite: nearest,
    distanceMeters: minDistance,
  };
}

export type SpoofFlag =
  | "LOW_GPS_ACCURACY"
  | "IMPOSSIBLE_TRAVEL"
  | "MOCK_LOCATION";

export function detectLocationSpoofing(params: {
  latitude: number;
  longitude: number;
  accuracyMeters: number;
  maxAccuracyMeters: number;
  maxTravelSpeedKmh: number;
  now: Date;
  previousPunch?: {
    latitude: number | null;
    longitude: number | null;
    serverTimestamp: Date;
  } | null;
}): { flags: SpoofFlag[]; lowAccuracyRetry: boolean } {
  const flags: SpoofFlag[] = [];
  let lowAccuracyRetry = false;

  if (
    !Number.isFinite(params.accuracyMeters) ||
    params.accuracyMeters <= 0 ||
    params.accuracyMeters > params.maxAccuracyMeters
  ) {
    flags.push("LOW_GPS_ACCURACY");
    lowAccuracyRetry = true;
  }

  // Heuristic 1: Exact integer coordinates or impossible 0 accuracy suggest mocked GPS
  const isExactIntegerCoords =
    Number.isInteger(params.latitude) && Number.isInteger(params.longitude);
  if (isExactIntegerCoords || params.accuracyMeters === 0) {
    flags.push("MOCK_LOCATION");
  }

  if (
    params.previousPunch &&
    params.previousPunch.latitude !== null &&
    params.previousPunch.longitude !== null
  ) {
    const distMeters = haversineDistanceMeters(
      params.previousPunch.latitude,
      params.previousPunch.longitude,
      params.latitude,
      params.longitude
    );
    const hoursDiff =
      Math.abs(params.now.getTime() - params.previousPunch.serverTimestamp.getTime()) /
      3600000;

    // Heuristic 2: Impossible travel speed between punches (ignoring < 30s jitter)
    if (hoursDiff > 0.008 && distMeters > 1000) {
      const speedKmh = distMeters / 1000 / hoursDiff;
      if (speedKmh > params.maxTravelSpeedKmh) {
        flags.push("IMPOSSIBLE_TRAVEL");
      }
    }

    // Heuristic 3: Identical coordinates across distinct punches with poor accuracy
    if (
      params.previousPunch.latitude === params.latitude &&
      params.previousPunch.longitude === params.longitude &&
      params.accuracyMeters > 80 &&
      hoursDiff > 0.1
    ) {
      if (!flags.includes("MOCK_LOCATION")) flags.push("MOCK_LOCATION");
    }
  }

  return { flags, lowAccuracyRetry };
}
