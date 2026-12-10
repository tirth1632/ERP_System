import { haversineDistanceMeters } from "@/modules/hrm/services/geofence.service";
import {
  distanceKmBetweenIpAndGps,
  lookupOfflineGeoIp,
} from "@/modules/hrm/attendance/flags/geoip";
import { FlagRuleDefinition } from "@/modules/hrm/attendance/flags/types";

export const LOCATION_FLAG_RULES: FlagRuleDefinition[] = [
  {
    code: "LOCATION_UNAVAILABLE",
    group: "LOCATION",
    name: "Location Unavailable",
    description: "GPS permission denied, timeout, or no coordinates returned.",
    defaultSeverity: "MEDIUM",
    enabled: true,
    thresholds: {},
    phases: ["PUNCH"],
    detect: (ctx) => {
      const loc = ctx.location;
      const triggered = !loc || !loc.available || loc.latitude == null || loc.longitude == null;
      return {
        triggered,
        evidence: {
          summary: triggered
            ? `GPS location unavailable (${loc?.unavailableReason || "no coordinates"})`
            : "GPS coordinates received",
          measured: {
            available: Boolean(loc?.available),
            reason: loc?.unavailableReason ?? null,
          },
          thresholds: { required: true },
        },
      };
    },
  },
  {
    code: "LOW_GPS_ACCURACY",
    group: "LOCATION",
    name: "Low GPS Accuracy",
    description: "Reported GPS accuracy exceeds the configured threshold (default 100 m).",
    defaultSeverity: "MEDIUM",
    enabled: true,
    thresholds: { maxAccuracyMeters: 100 },
    phases: ["PUNCH"],
    detect: (ctx, th) => {
      const loc = ctx.location;
      const maxAcc = Number(th.maxAccuracyMeters ?? 100);
      if (!loc?.available || loc.accuracyMeters == null) {
        return {
          triggered: false,
          evidence: {
            summary: "No GPS accuracy value available",
            measured: { accuracyMeters: null },
            thresholds: { maxAccuracyMeters: maxAcc },
          },
        };
      }
      const acc = loc.accuracyMeters;
      const triggered = acc > maxAcc;
      return {
        triggered,
        evidence: {
          summary: `GPS accuracy ${Math.round(acc)} m, max allowed ${maxAcc} m`,
          measured: { accuracyMeters: Math.round(acc) },
          thresholds: { maxAccuracyMeters: maxAcc },
        },
      };
    },
  },
  {
    code: "OUTSIDE_GEOFENCE",
    group: "LOCATION",
    name: "Outside Geofence",
    description:
      "Distance to every allowed location exceeds its radius (field staff on field visit are exempt).",
    defaultSeverity: "MEDIUM",
    enabled: true,
    thresholds: {},
    phases: ["PUNCH"],
    detect: (ctx) => {
      const loc = ctx.location;
      if (!loc?.available) {
        return {
          triggered: false,
          evidence: {
            summary: "Location unavailable",
            measured: {},
            thresholds: {},
          },
        };
      }
      const isFieldExempt =
        ctx.employee.empGroup === "FIELD" || ctx.punch?.isFieldVisit === true;
      const triggered = !loc.insideGeofence && !isFieldExempt;
      const dist = loc.nearestSite?.distanceMeters ?? null;
      const radius = loc.nearestSite?.radiusMeters ?? null;
      const acc = loc.accuracyMeters != null ? Math.round(loc.accuracyMeters) : null;

      return {
        triggered,
        evidence: {
          summary:
            dist !== null && radius !== null
              ? `Distance ${dist} m, radius ${radius} m${acc !== null ? `, GPS accuracy ${acc} m` : ""} (${loc.nearestSite?.name})`
              : "Outside all registered geofence locations",
          measured: {
            distanceMeters: dist,
            accuracyMeters: acc,
            nearestSite: loc.nearestSite?.name ?? null,
          },
          thresholds: { radiusMeters: radius },
        },
      };
    },
  },
  {
    code: "BORDERLINE_GEOFENCE",
    group: "LOCATION",
    name: "Borderline Geofence (GPS Drift)",
    description:
      "Punch is outside the radius, but (distance - accuracy) <= radius, suggesting possible GPS drift.",
    defaultSeverity: "LOW",
    enabled: true,
    thresholds: {},
    phases: ["PUNCH"],
    detect: (ctx) => {
      const loc = ctx.location;
      if (
        !loc?.available ||
        loc.insideGeofence ||
        !loc.nearestSite ||
        loc.accuracyMeters == null
      ) {
        return {
          triggered: false,
          evidence: {
            summary: "Not a borderline geofence case",
            measured: {},
            thresholds: {},
          },
        };
      }

      const dist = loc.nearestSite.distanceMeters;
      const radius = loc.nearestSite.radiusMeters;
      const acc = loc.accuracyMeters;
      const triggered = dist > radius && dist - acc <= radius;

      return {
        triggered,
        initialStatus: "INFO",
        evidence: {
          summary: `Distance ${dist} m, radius ${radius} m, GPS accuracy ${Math.round(acc)} m (possible GPS drift)`,
          measured: {
            distanceMeters: dist,
            accuracyMeters: Math.round(acc),
            effectiveMinDistanceMeters: Math.max(0, Math.round(dist - acc)),
          },
          thresholds: { radiusMeters: radius },
        },
      };
    },
  },
  {
    code: "MOCK_LOCATION_SUSPECTED",
    group: "LOCATION",
    name: "Mock Location Suspected",
    description:
      "Best-effort heuristics checking static readings across watchPosition samples, suspicious accuracy/metadata, stale timestamp >30s, or multi-day repeat.",
    defaultSeverity: "MEDIUM",
    enabled: true,
    thresholds: {
      minWatchReadings: 3,
      maxPositionAgeSeconds: 30,
      highAccNullThresholdMeters: 10,
    },
    phases: ["PUNCH"],
    detect: (ctx, th) => {
      const loc = ctx.location;
      if (!loc?.available || loc.latitude == null || loc.longitude == null) {
        return {
          triggered: false,
          evidence: {
            summary: "Location unavailable",
            measured: {},
            thresholds: { ...th },
          },
        };
      }

      const minReadings = Number(th.minWatchReadings ?? 3);
      const maxAgeSec = Number(th.maxPositionAgeSeconds ?? 30);
      const highAccNull = Number(th.highAccNullThresholdMeters ?? 10);
      const reasons: string[] = [];
      const readings = loc.readings ?? [];

      // 1. 3-5 watchPosition readings identical to 6+ decimals (real GPS jitters slightly)
      if (readings.length >= minReadings) {
        const firstKey = `${readings[0].latitude.toFixed(6)},${readings[0].longitude.toFixed(6)}`;
        const allIdentical = readings.every(
          (r) => `${r.latitude.toFixed(6)},${r.longitude.toFixed(6)}` === firstKey
        );
        if (allIdentical) {
          reasons.push(`${readings.length} watchPosition readings identical to 6 decimals`);
        }
      }

      // 2. Accuracy is exactly 0 or suspicious round value (1, 5, 500, 1000) or exact integer coords
      const acc = loc.accuracyMeters;
      const isSuspiciousRoundAcc =
        acc === 0 ||
        acc === 1 ||
        acc === 5 ||
        (acc != null && Number.isInteger(acc) && acc >= 500 && acc % 500 === 0);
      const isIntegerCoords =
        Number.isInteger(loc.latitude) && Number.isInteger(loc.longitude);
      if (acc === 0 || isSuspiciousRoundAcc || isIntegerCoords) {
        reasons.push(
          acc === 0
            ? "accuracy is 0 m"
            : isIntegerCoords
            ? "exact integer lat/lng"
            : `suspiciously exact accuracy (${acc} m)`
        );
      }

      // 3. altitude, speed, heading all null despite very high accuracy
      if (readings.length > 0) {
        const latest = readings[readings.length - 1];
        if (
          latest.altitude === null &&
          latest.speed === null &&
          latest.heading === null &&
          latest.accuracy < highAccNull
        ) {
          reasons.push(
            `altitude/speed/heading all null with ${latest.accuracy.toFixed(1)} m accuracy`
          );
        }

        // 4. Timestamp >30s older than server time
        const ageSec = Math.round(
          (ctx.serverNow.getTime() - latest.timestampMs) / 1000
        );
        if (ageSec > maxAgeSec) {
          reasons.push(`GPS timestamp ${ageSec}s older than server clock`);
        }
      }

      // 5. Identical coordinates repeated on a different day outside geofence
      if (loc.distinctDayRepeatOutsideGeofence) {
        reasons.push("exact coordinates repeated on different days outside geofence");
      }

      return {
        triggered: reasons.length > 0,
        evidence: {
          advisoryLabel: "Suspected",
          summary:
            reasons.length > 0
              ? `Suspected mock location: ${reasons.join("; ")}`
              : "No mock-location indicators detected",
          measured: {
            readingsCount: readings.length,
            accuracyMeters: acc ?? null,
            latitude: loc.latitude,
            longitude: loc.longitude,
            signals: reasons.join("; ") || null,
          },
          thresholds: {
            minWatchReadings: minReadings,
            maxPositionAgeSeconds: maxAgeSec,
            highAccNullThresholdMeters: highAccNull,
          },
        },
      };
    },
  },
  {
    code: "IMPOSSIBLE_TRAVEL",
    group: "LOCATION",
    name: "Impossible Travel Speed",
    description:
      "Speed between consecutive punches exceeds 120 km/h and distance is over 1 km.",
    defaultSeverity: "HIGH",
    enabled: true,
    thresholds: { maxSpeedKmh: 120, minDistanceKm: 1 },
    phases: ["PUNCH"],
    detect: (ctx, th) => {
      const loc = ctx.location;
      const prev = loc?.previousPunch;
      const maxSpeed = Number(th.maxSpeedKmh ?? 120);
      const minKm = Number(th.minDistanceKm ?? 1);

      if (
        !loc?.available ||
        loc.latitude == null ||
        loc.longitude == null ||
        !prev ||
        prev.latitude == null ||
        prev.longitude == null
      ) {
        return {
          triggered: false,
          evidence: {
            summary: "No previous punch coordinates for travel speed calculation",
            measured: {},
            thresholds: { maxSpeedKmh: maxSpeed, minDistanceKm: minKm },
          },
        };
      }

      const distMeters = haversineDistanceMeters(
        prev.latitude,
        prev.longitude,
        loc.latitude,
        loc.longitude
      );
      const distKm = distMeters / 1000;
      const diffHours =
        Math.abs(ctx.serverNow.getTime() - prev.serverTimestamp.getTime()) /
        3600_000;

      if (diffHours <= 0 || distKm <= minKm) {
        return {
          triggered: false,
          evidence: {
            summary: `Distance ${distKm.toFixed(2)} km within normal travel limits`,
            measured: { distanceKm: Number(distKm.toFixed(2)) },
            thresholds: { maxSpeedKmh: maxSpeed, minDistanceKm: minKm },
          },
        };
      }

      const speedKmh = distKm / diffHours;
      const triggered = distKm > minKm && speedKmh > maxSpeed;

      return {
        triggered,
        evidence: {
          summary: `Travelled ${distKm.toFixed(1)} km in ${(diffHours * 60).toFixed(0)} min (${Math.round(speedKmh)} km/h, limit ${maxSpeed} km/h)`,
          measured: {
            distanceKm: Number(distKm.toFixed(2)),
            minutesElapsed: Math.round(diffHours * 60),
            speedKmh: Math.round(speedKmh),
          },
          thresholds: { maxSpeedKmh: maxSpeed, minDistanceKm: minKm },
        },
      };
    },
  },
  {
    code: "IDENTICAL_COORDINATES",
    group: "LOCATION",
    name: "Identical Coordinates Outside Geofence",
    description:
      "Same lat/lng to 6 decimals repeated in 3+ punches within 7 days outside a registered geofence.",
    defaultSeverity: "MEDIUM",
    enabled: true,
    thresholds: { minRepeatCount7d: 3 },
    phases: ["PUNCH"],
    detect: (ctx, th) => {
      const minCount = Number(th.minRepeatCount7d ?? 3);
      const loc = ctx.location;
      const count = loc?.identicalOutsideGeofenceCount7d ?? 0;
      const triggered = Boolean(loc?.available && !loc.insideGeofence && count >= minCount);
      return {
        triggered,
        evidence: {
          summary: `Exact coordinates repeated ${count} time(s) in 7 days outside geofence (limit ${minCount})`,
          measured: { repeatCount7d: count },
          thresholds: { minRepeatCount7d: minCount },
        },
      };
    },
  },
  {
    code: "SAME_LOCATION_AS_OTHERS",
    group: "LOCATION",
    name: "Shared Punch Location Outside Geofence",
    description:
      "3 or more different employees punch within 20 m within 10 minutes outside any registered geofence.",
    defaultSeverity: "MEDIUM",
    enabled: true,
    thresholds: { minEmployees: 3, radiusMeters: 20, windowMinutes: 10 },
    phases: ["PUNCH"],
    detect: (ctx, th) => {
      const minEmployees = Number(th.minEmployees ?? 3);
      const radiusMeters = Number(th.radiusMeters ?? 20);
      const windowMinutes = Number(th.windowMinutes ?? 10);
      const loc = ctx.location;
      const count = loc?.nearbyOtherEmployeesCount10m ?? 0;
      const triggered = Boolean(loc?.available && !loc.insideGeofence && count >= minEmployees);
      return {
        triggered,
        evidence: {
          summary: `${count} different employees punched within ${radiusMeters} m in ${windowMinutes} min outside geofence`,
          measured: { distinctEmployees: count },
          thresholds: { minEmployees, radiusMeters, windowMinutes },
        },
      };
    },
  },
  {
    code: "VPN_OR_IP_MISMATCH",
    group: "LOCATION",
    name: "VPN or IP Location Mismatch",
    description:
      "Offline GeoIP lookup places the IP over 100 km from GPS or inside a datacenter/VPN range.",
    defaultSeverity: "LOW",
    enabled: true,
    thresholds: { maxIpDistanceKm: 100 },
    phases: ["PUNCH"],
    detect: (ctx, th) => {
      const maxKm = Number(th.maxIpDistanceKm ?? 100);
      const loc = ctx.location;
      const ipGeo = lookupOfflineGeoIp(loc?.ipAddress);
      if (!ipGeo) {
        return {
          triggered: false,
          evidence: {
            summary: "IP outside offline GeoIP database or private LAN",
            measured: { ip: loc?.ipAddress ?? null },
            thresholds: { maxIpDistanceKm: maxKm },
          },
        };
      }

      const distKm =
        loc?.available && loc.latitude != null && loc.longitude != null
          ? distanceKmBetweenIpAndGps(ipGeo, loc.latitude, loc.longitude)
          : null;

      const triggered =
        ipGeo.isDatacenterOrVpn || (distKm !== null && distKm > maxKm);

      return {
        triggered,
        initialStatus: "INFO",
        evidence: {
          advisoryLabel: "Best-effort IP check",
          summary: ipGeo.isDatacenterOrVpn
            ? `IP ${ipGeo.ip} matches datacenter/VPN (${ipGeo.providerLabel})`
            : distKm !== null
            ? `IP (${ipGeo.city}, ${ipGeo.providerLabel}) is ${distKm} km from GPS (limit ${maxKm} km)`
            : `IP resolved to ${ipGeo.city ?? "unknown"}`,
          measured: {
            ip: ipGeo.ip,
            ipCity: ipGeo.city,
            isDatacenterOrVpn: ipGeo.isDatacenterOrVpn,
            distanceKm: distKm,
          },
          thresholds: { maxIpDistanceKm: maxKm },
        },
      };
    },
  },
];
