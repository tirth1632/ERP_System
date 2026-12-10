import { describe, expect, it } from "vitest";
import {
  ALL_FLAG_RULES,
  evaluateFlagRules,
  FLAG_RULE_MAP,
  FlagCode,
  FlagEvaluationContext,
  resolveEffectiveRuleConfig,
} from "../src/modules/hrm/attendance/flags";

function baseCtx(overrides: Partial<FlagEvaluationContext> = {}): FlagEvaluationContext {
  return {
    phase: "PUNCH",
    serverNow: new Date("2026-12-04T04:05:00Z"), // 09:35 IST
    employee: {
      id: "emp-1",
      empGroup: "OFFICE",
      faceStatus: "ENROLLED",
      faceEnrolledAt: new Date("2026-06-01T00:00:00Z"),
    },
    punch: {
      punchType: "CHECK_IN",
      attemptNumber: 1,
      maxRetries: 3,
      isFieldVisit: false,
      isOfflineSynced: false,
      clientTimestamp: new Date("2026-12-04T04:05:00Z"),
    },
    face: {
      faceMatchScore: 0.72,
      matchThreshold: 0.45,
      livenessPassed: true,
      faceCount: 1,
      highConfFaceCount: 1,
      blurScore: 80,
      brightness: 130,
      faceAreaRatio: 0.35,
      detScore: 0.9,
      borderlineMatchesLast7Days: 0,
      failedAttemptsToday: 0,
      last10PunchAvgScore: 0.74,
      last10PunchCount: 10,
      otherEmployeeMatch: null,
    },
    location: {
      available: true,
      latitude: 23.0225,
      longitude: 72.5714,
      accuracyMeters: 18,
      readings: [
        { latitude: 23.0225, longitude: 72.5714, accuracy: 18, altitude: 52, speed: 0.1, heading: 90, timestampMs: Date.parse("2026-12-04T04:04:55Z") },
        { latitude: 23.02251, longitude: 72.57141, accuracy: 17, altitude: 52, speed: 0.2, heading: 92, timestampMs: Date.parse("2026-12-04T04:04:57Z") },
        { latitude: 23.02252, longitude: 72.57139, accuracy: 19, altitude: 52, speed: 0.1, heading: 91, timestampMs: Date.parse("2026-12-04T04:04:59Z") },
      ],
      insideGeofence: true,
      nearestSite: { id: "loc-1", name: "HQ", radiusMeters: 200, distanceMeters: 15 },
      isMatchedLocationAllowedForEmployee: true,
      previousPunch: null,
      identicalOutsideGeofenceCount7d: 0,
      distinctDayRepeatOutsideGeofence: false,
      nearbyOtherEmployeesCount10m: 1,
      ipAddress: "127.0.0.1",
    },
    timeShift: {
      shift: {
        id: "sh-gen",
        name: "General",
        startTime: "09:30",
        endTime: "18:30",
        graceMinutes: 15,
        halfDayHours: 4.5,
        fullDayHours: 8.5,
        weeklyOffDays: [0],
        secondFourthSatOff: false,
      },
      firstCheckInAt: null,
      lastCheckOutAt: null,
      previousSameTypePunchAt: null,
      hasPriorCheckInInWindow: true,
      workMinutesToday: 0,
      overtimeMinutesToday: 0,
      overtimeApproved: false,
      isEndOfShiftCheck: false,
    },
    policy: {
      hasApprovedLeaveToday: false,
      isCompanyHoliday: false,
      isWeeklyOff: false,
      hasApprovedWorkOrderOrCompOff: false,
      hasOpenRegularizationToday: false,
      adminEdit: null,
    },
    device: {
      deviceId: "dev-11112222",
      isTrustedDevice: true,
      hasTrustedBaseline: true,
      distinctDevicesTodayCount: 1,
      distinctEmployeesOnDevice7d: 1,
      isSharedKioskAllowed: false,
      hints: {
        webdriver: false,
        webglRenderer: "ANGLE (Intel UHD)",
        maxTouchPoints: 5,
        userAgent: "Mozilla/5.0 (Linux; Android 14) Chrome/124 Mobile",
      },
    },
    ...overrides,
  };
}

function testRule(code: FlagCode, ctx: FlagEvaluationContext) {
  const rule = FLAG_RULE_MAP.get(code)!;
  return rule.detect(ctx, rule.thresholds);
}

describe("Flag Engine Library Integrity & Overrides", () => {
  it("registers all 39 rules with unique codes", () => {
    expect(ALL_FLAG_RULES.length).toBe(39);
    const codes = new Set(ALL_FLAG_RULES.map((r) => r.code));
    expect(codes.size).toBe(39);
  });

  it("produces zero flags on a clean compliant check-in", () => {
    const flags = evaluateFlagRules(baseCtx());
    expect(flags).toEqual([]);
  });

  it("applies global, shift, and location overrides in precedence order", () => {
    const rule = FLAG_RULE_MAP.get("LOW_GPS_ACCURACY")!;
    const resolved = resolveEffectiveRuleConfig(
      rule,
      {
        LOW_GPS_ACCURACY: {
          severity: "LOW",
          thresholds: { maxAccuracyMeters: 150 },
          shiftOverrides: {
            "sh-night": { thresholds: { maxAccuracyMeters: 180 } },
          },
          locationOverrides: {
            "loc-plant": { severity: "HIGH", thresholds: { maxAccuracyMeters: 250 } },
          },
        },
      },
      { shiftId: "sh-night", locationId: "loc-plant" }
    );
    expect(resolved.severity).toBe("HIGH");
    expect(resolved.thresholds.maxAccuracyMeters).toBe(250);
  });
});

describe("Face & Identity Rules (triggered, not-triggered, boundary)", () => {
  it("FACE_MISMATCH", () => {
    expect(testRule("FACE_MISMATCH", baseCtx({ face: { faceMatchScore: 0.44, matchThreshold: 0.45, faceCount: 1 } })).triggered).toBe(true);
    expect(testRule("FACE_MISMATCH", baseCtx({ face: { faceMatchScore: 0.45, matchThreshold: 0.45, faceCount: 1 } })).triggered).toBe(false); // boundary
    expect(testRule("FACE_MISMATCH", baseCtx({ face: { faceMatchScore: 0.72, matchThreshold: 0.45, faceCount: 1 } })).triggered).toBe(false);
  });

  it("BORDERLINE_FACE_MATCH (including 3+ escalation to MEDIUM)", () => {
    const trig = testRule("BORDERLINE_FACE_MATCH", baseCtx({ face: { faceMatchScore: 0.49, matchThreshold: 0.45, borderlineMatchesLast7Days: 1 } }));
    expect(trig.triggered).toBe(true);
    expect(trig.severityOverride).toBe("LOW");

    const esc = testRule("BORDERLINE_FACE_MATCH", baseCtx({ face: { faceMatchScore: 0.5, matchThreshold: 0.45, borderlineMatchesLast7Days: 3 } })); // exact upper boundary 0.50 + count 3
    expect(esc.triggered).toBe(true);
    expect(esc.severityOverride).toBe("MEDIUM");

    expect(testRule("BORDERLINE_FACE_MATCH", baseCtx({ face: { faceMatchScore: 0.501, matchThreshold: 0.45, borderlineMatchesLast7Days: 1 } })).triggered).toBe(false);
    expect(testRule("BORDERLINE_FACE_MATCH", baseCtx({ face: { faceMatchScore: 0.44, matchThreshold: 0.45, borderlineMatchesLast7Days: 1 } })).triggered).toBe(false);
  });

  it("LIVENESS_FAILED", () => {
    expect(testRule("LIVENESS_FAILED", baseCtx({ face: { livenessPassed: false, livenessReason: "No blink" } })).triggered).toBe(true);
    expect(testRule("LIVENESS_FAILED", baseCtx({ face: { livenessPassed: null } })).triggered).toBe(true); // boundary missing
    expect(testRule("LIVENESS_FAILED", baseCtx({ face: { livenessPassed: true } })).triggered).toBe(false);
  });

  it("MULTIPLE_FACES", () => {
    expect(testRule("MULTIPLE_FACES", baseCtx({ face: { highConfFaceCount: 2, faceCount: 2 } })).triggered).toBe(true);
    expect(testRule("MULTIPLE_FACES", baseCtx({ face: { highConfFaceCount: 1, faceCount: 1 } })).triggered).toBe(false); // boundary
    expect(testRule("MULTIPLE_FACES", baseCtx({ face: { highConfFaceCount: 0, faceCount: 0 } })).triggered).toBe(false);
  });

  it("NO_FACE_DETECTED", () => {
    expect(testRule("NO_FACE_DETECTED", baseCtx({ face: { faceCount: 0 }, punch: { punchType: "CHECK_IN", attemptNumber: 3, maxRetries: 3, isFieldVisit: false } })).triggered).toBe(true); // exact retry limit
    expect(testRule("NO_FACE_DETECTED", baseCtx({ face: { faceCount: 0 }, punch: { punchType: "CHECK_IN", attemptNumber: 2, maxRetries: 3, isFieldVisit: false } })).triggered).toBe(false);
    expect(testRule("NO_FACE_DETECTED", baseCtx({ face: { faceCount: 1 }, punch: { punchType: "CHECK_IN", attemptNumber: 3, maxRetries: 3, isFieldVisit: false } })).triggered).toBe(false);
  });

  it("LOW_FACE_QUALITY", () => {
    expect(testRule("LOW_FACE_QUALITY", baseCtx({ face: { faceCount: 1, blurScore: 15, brightness: 120, faceAreaRatio: 0.3, detScore: 0.9 } })).triggered).toBe(true);
    expect(testRule("LOW_FACE_QUALITY", baseCtx({ face: { faceCount: 1, blurScore: 22, brightness: 45, faceAreaRatio: 0.2, detScore: 0.6 } })).triggered).toBe(false); // exact boundary pass
    expect(testRule("LOW_FACE_QUALITY", baseCtx({ face: { faceCount: 1, blurScore: 80, brightness: 245, faceAreaRatio: 0.35, detScore: 0.9 } })).triggered).toBe(true);
  });

  it("FACE_MATCHES_OTHER_EMPLOYEE", () => {
    expect(testRule("FACE_MATCHES_OTHER_EMPLOYEE", baseCtx({ phase: "ASYNC_1N", face: { matchThreshold: 0.45, otherEmployeeMatch: { matchedEmployeeId: "emp-2", otherScore: 0.72, ownScore: 0.65 } } })).triggered).toBe(true);
    expect(testRule("FACE_MATCHES_OTHER_EMPLOYEE", baseCtx({ phase: "ASYNC_1N", face: { matchThreshold: 0.45, otherEmployeeMatch: { matchedEmployeeId: "emp-2", otherScore: 0.65, ownScore: 0.65 } } })).triggered).toBe(false); // boundary equal
    expect(testRule("FACE_MATCHES_OTHER_EMPLOYEE", baseCtx({ phase: "ASYNC_1N", face: { matchThreshold: 0.45, otherEmployeeMatch: null } })).triggered).toBe(false);
  });

  it("REPEATED_FACE_FAILURES", () => {
    expect(testRule("REPEATED_FACE_FAILURES", baseCtx({ face: { failedAttemptsToday: 3 } })).triggered).toBe(true); // exact threshold 3
    expect(testRule("REPEATED_FACE_FAILURES", baseCtx({ face: { failedAttemptsToday: 2 } })).triggered).toBe(false);
    expect(testRule("REPEATED_FACE_FAILURES", baseCtx({ face: { failedAttemptsToday: 0 } })).triggered).toBe(false);
  });

  it("NOT_ENROLLED", () => {
    expect(testRule("NOT_ENROLLED", baseCtx({ employee: { id: "e1", empGroup: "OFFICE", faceStatus: "NOT_ENROLLED" } })).triggered).toBe(true);
    expect(testRule("NOT_ENROLLED", baseCtx({ employee: { id: "e1", empGroup: "OFFICE", faceStatus: "REENROLL_PENDING" } })).triggered).toBe(true);
    expect(testRule("NOT_ENROLLED", baseCtx({ employee: { id: "e1", empGroup: "OFFICE", faceStatus: "ENROLLED" } })).triggered).toBe(false);
  });

  it("STALE_ENROLLMENT", () => {
    expect(testRule("STALE_ENROLLMENT", baseCtx({ employee: { id: "e1", empGroup: "OFFICE", faceStatus: "ENROLLED", faceEnrolledAt: new Date("2025-10-01T00:00:00Z") } })).triggered).toBe(true); // > 12 months
    expect(testRule("STALE_ENROLLMENT", baseCtx({ face: { matchThreshold: 0.45, last10PunchAvgScore: 0.54, last10PunchCount: 10 } })).triggered).toBe(true); // < 0.55
    expect(testRule("STALE_ENROLLMENT", baseCtx({ face: { matchThreshold: 0.45, last10PunchAvgScore: 0.55, last10PunchCount: 10 } })).triggered).toBe(false); // exact boundary
  });
});

describe("Location Rules (triggered, not-triggered, boundary)", () => {
  it("LOCATION_UNAVAILABLE", () => {
    expect(testRule("LOCATION_UNAVAILABLE", baseCtx({ location: { available: false, unavailableReason: "denied", insideGeofence: false } })).triggered).toBe(true);
    expect(testRule("LOCATION_UNAVAILABLE", baseCtx({ location: { available: true, latitude: 23.02, longitude: 72.57, insideGeofence: true } })).triggered).toBe(false);
    expect(testRule("LOCATION_UNAVAILABLE", baseCtx({ location: { available: true, latitude: null, longitude: 72.57, insideGeofence: false } })).triggered).toBe(true);
  });

  it("LOW_GPS_ACCURACY", () => {
    expect(testRule("LOW_GPS_ACCURACY", baseCtx({ location: { available: true, accuracyMeters: 101, insideGeofence: true } })).triggered).toBe(true);
    expect(testRule("LOW_GPS_ACCURACY", baseCtx({ location: { available: true, accuracyMeters: 100, insideGeofence: true } })).triggered).toBe(false); // exact boundary 100m
    expect(testRule("LOW_GPS_ACCURACY", baseCtx({ location: { available: true, accuracyMeters: 25, insideGeofence: true } })).triggered).toBe(false);
  });

  it("OUTSIDE_GEOFENCE (with field visit exemption)", () => {
    expect(testRule("OUTSIDE_GEOFENCE", baseCtx({ location: { available: true, insideGeofence: false, accuracyMeters: 20, nearestSite: { id: "1", name: "HQ", radiusMeters: 200, distanceMeters: 201 } } })).triggered).toBe(true);
    expect(testRule("OUTSIDE_GEOFENCE", baseCtx({ location: { available: true, insideGeofence: true, nearestSite: { id: "1", name: "HQ", radiusMeters: 200, distanceMeters: 200 } } })).triggered).toBe(false); // boundary
    expect(testRule("OUTSIDE_GEOFENCE", baseCtx({ employee: { id: "e1", empGroup: "FIELD", faceStatus: "ENROLLED" }, location: { available: true, insideGeofence: false } })).triggered).toBe(false); // exempt field staff
  });

  it("BORDERLINE_GEOFENCE", () => {
    expect(testRule("BORDERLINE_GEOFENCE", baseCtx({ location: { available: true, insideGeofence: false, accuracyMeters: 40, nearestSite: { id: "1", name: "HQ", radiusMeters: 150, distanceMeters: 190 } } })).triggered).toBe(true); // 190 - 40 === 150 boundary
    expect(testRule("BORDERLINE_GEOFENCE", baseCtx({ location: { available: true, insideGeofence: false, accuracyMeters: 40, nearestSite: { id: "1", name: "HQ", radiusMeters: 150, distanceMeters: 191 } } })).triggered).toBe(false);
    expect(testRule("BORDERLINE_GEOFENCE", baseCtx({ location: { available: true, insideGeofence: true, accuracyMeters: 20, nearestSite: { id: "1", name: "HQ", radiusMeters: 150, distanceMeters: 140 } } })).triggered).toBe(false);
  });

  it("MOCK_LOCATION_SUSPECTED", () => {
    const base = baseCtx();
    const res = testRule("MOCK_LOCATION_SUSPECTED", {
      ...base,
      location: {
        ...base.location!,
        accuracyMeters: 5,
        readings: [
          { latitude: 23.0225, longitude: 72.5714, accuracy: 5, altitude: null, speed: null, heading: null, timestampMs: base.serverNow.getTime() - 40000 },
          { latitude: 23.0225, longitude: 72.5714, accuracy: 5, altitude: null, speed: null, heading: null, timestampMs: base.serverNow.getTime() - 39000 },
          { latitude: 23.0225, longitude: 72.5714, accuracy: 5, altitude: null, speed: null, heading: null, timestampMs: base.serverNow.getTime() - 38000 },
        ],
      },
    });
    expect(res.triggered).toBe(true);
    expect(res.evidence.advisoryLabel).toBe("Suspected");
    expect(testRule("MOCK_LOCATION_SUSPECTED", baseCtx()).triggered).toBe(false);
    // Boundary timestamp age: exactly 30s
    const boundary = baseCtx();
    expect(testRule("MOCK_LOCATION_SUSPECTED", {
      ...boundary,
      location: {
        ...boundary.location!,
        readings: [
          { latitude: 23.0225, longitude: 72.5714, accuracy: 18, altitude: 50, speed: 0.2, heading: 90, timestampMs: boundary.serverNow.getTime() - 30000 },
          { latitude: 23.02251, longitude: 72.57141, accuracy: 18, altitude: 50, speed: 0.2, heading: 90, timestampMs: boundary.serverNow.getTime() - 29000 },
          { latitude: 23.02252, longitude: 72.57142, accuracy: 18, altitude: 50, speed: 0.2, heading: 90, timestampMs: boundary.serverNow.getTime() - 28000 },
        ],
      },
    }).triggered).toBe(false);
  });

  it("IMPOSSIBLE_TRAVEL", () => {
    const t2 = new Date("2026-12-04T04:30:00Z");
    const t1 = new Date("2026-12-04T04:00:00Z"); // 0.5h gap
    expect(testRule("IMPOSSIBLE_TRAVEL", baseCtx({ serverNow: t2, location: { available: true, insideGeofence: true, latitude: 23.7, longitude: 72.5714, previousPunch: { latitude: 23.0225, longitude: 72.5714, serverTimestamp: t1 } } })).triggered).toBe(true); // ~75 km in 0.5h = 150 km/h
    expect(testRule("IMPOSSIBLE_TRAVEL", baseCtx({ serverNow: t2, location: { available: true, insideGeofence: true, latitude: 23.027, longitude: 72.5714, previousPunch: { latitude: 23.0225, longitude: 72.5714, serverTimestamp: t1 } } })).triggered).toBe(false); // < 1km
    expect(testRule("IMPOSSIBLE_TRAVEL", baseCtx({ serverNow: new Date("2026-12-04T05:00:00Z"), location: { available: true, insideGeofence: true, latitude: 23.7, longitude: 72.5714, previousPunch: { latitude: 23.0225, longitude: 72.5714, serverTimestamp: t1 } } })).triggered).toBe(false); // 75 km/h < 120
  });

  it("IDENTICAL_COORDINATES", () => {
    expect(testRule("IDENTICAL_COORDINATES", baseCtx({ location: { available: true, insideGeofence: false, identicalOutsideGeofenceCount7d: 3 } })).triggered).toBe(true); // exact threshold 3
    expect(testRule("IDENTICAL_COORDINATES", baseCtx({ location: { available: true, insideGeofence: false, identicalOutsideGeofenceCount7d: 2 } })).triggered).toBe(false);
    expect(testRule("IDENTICAL_COORDINATES", baseCtx({ location: { available: true, insideGeofence: true, identicalOutsideGeofenceCount7d: 5 } })).triggered).toBe(false); // inside geofence exempt
  });

  it("SAME_LOCATION_AS_OTHERS", () => {
    expect(testRule("SAME_LOCATION_AS_OTHERS", baseCtx({ location: { available: true, insideGeofence: false, nearbyOtherEmployeesCount10m: 3 } })).triggered).toBe(true); // threshold 3
    expect(testRule("SAME_LOCATION_AS_OTHERS", baseCtx({ location: { available: true, insideGeofence: false, nearbyOtherEmployeesCount10m: 2 } })).triggered).toBe(false);
    expect(testRule("SAME_LOCATION_AS_OTHERS", baseCtx({ location: { available: true, insideGeofence: true, nearbyOtherEmployeesCount10m: 5 } })).triggered).toBe(false);
  });

  it("VPN_OR_IP_MISMATCH", () => {
    expect(testRule("VPN_OR_IP_MISMATCH", baseCtx({ location: { available: true, insideGeofence: true, latitude: 23.0225, longitude: 72.5714, ipAddress: "185.220.100.5" } })).triggered).toBe(true); // VPN exit
    expect(testRule("VPN_OR_IP_MISMATCH", baseCtx({ location: { available: true, insideGeofence: true, latitude: 23.0225, longitude: 72.5714, ipAddress: "122.160.10.20" } })).triggered).toBe(true); // Delhi IP vs Ahmedabad GPS (>100km)
    expect(testRule("VPN_OR_IP_MISMATCH", baseCtx({ location: { available: true, insideGeofence: true, latitude: 23.0225, longitude: 72.5714, ipAddress: "49.32.10.5" } })).triggered).toBe(false); // Ahmedabad carrier matches Ahmedabad GPS
  });
});

describe("Time & Shift Rules (including night shift across midnight)", () => {
  const NIGHT_SHIFT = {
    id: "sh-night",
    name: "Night Shift",
    startTime: "22:00",
    endTime: "06:00",
    graceMinutes: 15,
    halfDayHours: 4,
    fullDayHours: 8,
    weeklyOffDays: [0],
    secondFourthSatOff: false,
  };

  it("LATE_ARRIVAL (day & boundary)", () => {
    // 09:45 IST = 04:15 UTC (exact grace boundary 09:30 + 15m); 09:46 IST = 04:16 UTC (late)
    expect(testRule("LATE_ARRIVAL", baseCtx({ serverNow: new Date("2026-12-04T04:16:00Z") })).triggered).toBe(true);
    expect(testRule("LATE_ARRIVAL", baseCtx({ serverNow: new Date("2026-12-04T04:15:00Z") })).triggered).toBe(false);
    expect(testRule("LATE_ARRIVAL", baseCtx({ serverNow: new Date("2026-12-04T04:00:00Z") })).triggered).toBe(false);
  });

  it("EARLY_LEAVE (day & night shift)", () => {
    // General ends 18:30 IST (13:00 UTC), grace 15 -> 18:15 IST = 12:45 UTC boundary; 18:14 IST = 12:44 UTC early
    expect(testRule("EARLY_LEAVE", baseCtx({ serverNow: new Date("2026-12-04T12:44:00Z"), punch: { punchType: "CHECK_OUT", attemptNumber: 1, maxRetries: 3, isFieldVisit: false } })).triggered).toBe(true);
    expect(testRule("EARLY_LEAVE", baseCtx({ serverNow: new Date("2026-12-04T12:45:00Z"), punch: { punchType: "CHECK_OUT", attemptNumber: 1, maxRetries: 3, isFieldVisit: false } })).triggered).toBe(false);
    // Night shift ends 06:00 IST (00:30 UTC), checkout at 05:30 IST (00:00 UTC) -> 30 min early
    expect(testRule("EARLY_LEAVE", baseCtx({ serverNow: new Date("2026-12-05T00:00:00Z"), punch: { punchType: "CHECK_OUT", attemptNumber: 1, maxRetries: 3, isFieldVisit: false }, timeShift: { shift: NIGHT_SHIFT } })).triggered).toBe(true);
  });

  it("MISSING_CHECKOUT", () => {
    expect(testRule("MISSING_CHECKOUT", baseCtx({ phase: "SHIFT_END", timeShift: { isEndOfShiftCheck: true, firstCheckInAt: new Date("2026-12-04T04:00:00Z"), lastCheckOutAt: null } })).triggered).toBe(true);
    expect(testRule("MISSING_CHECKOUT", baseCtx({ phase: "SHIFT_END", timeShift: { isEndOfShiftCheck: true, firstCheckInAt: new Date("2026-12-04T04:00:00Z"), lastCheckOutAt: new Date("2026-12-04T13:00:00Z") } })).triggered).toBe(false);
    expect(testRule("MISSING_CHECKOUT", baseCtx({ phase: "SHIFT_END", timeShift: { isEndOfShiftCheck: false, firstCheckInAt: new Date("2026-12-04T04:00:00Z"), lastCheckOutAt: null } })).triggered).toBe(false);
  });

  it("MISSING_CHECKIN", () => {
    expect(testRule("MISSING_CHECKIN", baseCtx({ punch: { punchType: "CHECK_OUT", attemptNumber: 1, maxRetries: 3, isFieldVisit: false }, timeShift: { hasPriorCheckInInWindow: false } })).triggered).toBe(true);
    expect(testRule("MISSING_CHECKIN", baseCtx({ punch: { punchType: "CHECK_OUT", attemptNumber: 1, maxRetries: 3, isFieldVisit: false }, timeShift: { hasPriorCheckInInWindow: true } })).triggered).toBe(false);
    expect(testRule("MISSING_CHECKIN", baseCtx({ punch: { punchType: "CHECK_IN", attemptNumber: 1, maxRetries: 3, isFieldVisit: false }, timeShift: { hasPriorCheckInInWindow: false } })).triggered).toBe(false);
  });

  it("DUPLICATE_PUNCH", () => {
    const now = new Date("2026-12-04T04:05:00Z");
    const dup = testRule("DUPLICATE_PUNCH", baseCtx({ serverNow: now, timeShift: { previousSameTypePunchAt: new Date(now.getTime() - 120_000) } })); // exact 2 min boundary -> triggered
    expect(dup.triggered).toBe(true);
    expect(dup.initialStatus).toBe("AUTO_RESOLVED");
    expect(testRule("DUPLICATE_PUNCH", baseCtx({ serverNow: now, timeShift: { previousSameTypePunchAt: new Date(now.getTime() - 121_000) } })).triggered).toBe(false);
    expect(testRule("DUPLICATE_PUNCH", baseCtx({ serverNow: now, timeShift: { previousSameTypePunchAt: null } })).triggered).toBe(false);
  });

  it("ODD_HOURS_PUNCH (night shift across midnight)", () => {
    // Night shift 22:00 - 06:00 IST. 23:00 IST = 17:30 UTC (inside -> false); 02:00 IST = 20:30 UTC (inside -> false)
    expect(testRule("ODD_HOURS_PUNCH", baseCtx({ serverNow: new Date("2026-12-04T20:30:00Z"), timeShift: { shift: NIGHT_SHIFT } })).triggered).toBe(false);
    // 09:00 IST = 03:30 UTC -> exactly 3h after 06:00 IST (boundary -> false)
    expect(testRule("ODD_HOURS_PUNCH", baseCtx({ serverNow: new Date("2026-12-04T03:30:00Z"), timeShift: { shift: NIGHT_SHIFT } })).triggered).toBe(false);
    // 13:00 IST = 07:30 UTC -> 7h outside night shift -> triggered!
    expect(testRule("ODD_HOURS_PUNCH", baseCtx({ serverNow: new Date("2026-12-04T07:30:00Z"), timeShift: { shift: NIGHT_SHIFT } })).triggered).toBe(true);
  });

  it("EXCESSIVE_HOURS", () => {
    expect(testRule("EXCESSIVE_HOURS", baseCtx({ timeShift: { workMinutesToday: 721 } })).triggered).toBe(true);
    expect(testRule("EXCESSIVE_HOURS", baseCtx({ timeShift: { workMinutesToday: 720 } })).triggered).toBe(false); // exact 12h boundary
    expect(testRule("EXCESSIVE_HOURS", baseCtx({ timeShift: { workMinutesToday: 480 } })).triggered).toBe(false);
  });

  it("SHORT_HOURS", () => {
    const outPunch = { punchType: "CHECK_OUT" as const, attemptNumber: 1, maxRetries: 3, isFieldVisit: false };
    expect(testRule("SHORT_HOURS", baseCtx({ punch: outPunch, timeShift: { workMinutesToday: 269, shift: baseCtx().timeShift!.shift } })).triggered).toBe(true); // < 4.5h = 270m
    expect(testRule("SHORT_HOURS", baseCtx({ punch: outPunch, timeShift: { workMinutesToday: 270, shift: baseCtx().timeShift!.shift } })).triggered).toBe(false); // boundary
    expect(testRule("SHORT_HOURS", baseCtx({ punch: outPunch, timeShift: { workMinutesToday: 500, shift: baseCtx().timeShift!.shift } })).triggered).toBe(false);
  });

  it("OVERTIME_PENDING_APPROVAL", () => {
    expect(testRule("OVERTIME_PENDING_APPROVAL", baseCtx({ timeShift: { overtimeMinutesToday: 1, overtimeApproved: false } })).triggered).toBe(true); // boundary 1m
    expect(testRule("OVERTIME_PENDING_APPROVAL", baseCtx({ timeShift: { overtimeMinutesToday: 60, overtimeApproved: true } })).triggered).toBe(false);
    expect(testRule("OVERTIME_PENDING_APPROVAL", baseCtx({ timeShift: { overtimeMinutesToday: 0, overtimeApproved: false } })).triggered).toBe(false);
  });
});

describe("Policy & Device Rules (triggered, not-triggered, boundary)", () => {
  it("PUNCH_ON_LEAVE", () => {
    expect(testRule("PUNCH_ON_LEAVE", baseCtx({ policy: { hasApprovedLeaveToday: true } })).triggered).toBe(true);
    expect(testRule("PUNCH_ON_LEAVE", baseCtx({ policy: { hasApprovedLeaveToday: false } })).triggered).toBe(false);
  });

  it("PUNCH_ON_HOLIDAY_OR_WEEKLY_OFF", () => {
    expect(testRule("PUNCH_ON_HOLIDAY_OR_WEEKLY_OFF", baseCtx({ policy: { isCompanyHoliday: true, holidayName: "Diwali", hasApprovedWorkOrderOrCompOff: false } })).triggered).toBe(true);
    expect(testRule("PUNCH_ON_HOLIDAY_OR_WEEKLY_OFF", baseCtx({ policy: { isWeeklyOff: true, hasApprovedWorkOrderOrCompOff: true } })).triggered).toBe(false); // authorized comp-off
    expect(testRule("PUNCH_ON_HOLIDAY_OR_WEEKLY_OFF", baseCtx({ policy: { isCompanyHoliday: false, isWeeklyOff: false } })).triggered).toBe(false);
  });

  it("WRONG_LOCATION_FOR_ROLE", () => {
    expect(testRule("WRONG_LOCATION_FOR_ROLE", baseCtx({ location: { available: true, insideGeofence: false, isMatchedLocationAllowedForEmployee: false, nearestAnySiteName: "Plant" } })).triggered).toBe(true);
    expect(testRule("WRONG_LOCATION_FOR_ROLE", baseCtx({ location: { available: true, insideGeofence: true, isMatchedLocationAllowedForEmployee: true } })).triggered).toBe(false);
  });

  it("MANUAL_EDIT_BY_ADMIN", () => {
    const res = testRule("MANUAL_EDIT_BY_ADMIN", baseCtx({ phase: "ADMIN_EDIT", policy: { adminEdit: { before: { status: "ABSENT" }, after: { status: "PRESENT" }, reason: "Biometric glitch" } } }));
    expect(res.triggered).toBe(true);
    expect(res.initialStatus).toBe("INFO");
    expect(testRule("MANUAL_EDIT_BY_ADMIN", baseCtx({ phase: "ADMIN_EDIT", policy: { adminEdit: null } })).triggered).toBe(false);
  });

  it("REGULARIZATION_PENDING", () => {
    expect(testRule("REGULARIZATION_PENDING", baseCtx({ policy: { hasOpenRegularizationToday: true } })).triggered).toBe(true);
    expect(testRule("REGULARIZATION_PENDING", baseCtx({ policy: { hasOpenRegularizationToday: false } })).triggered).toBe(false);
  });

  it("NEW_DEVICE", () => {
    expect(testRule("NEW_DEVICE", baseCtx({ device: { deviceId: "dev-2", hasTrustedBaseline: true, isTrustedDevice: false } })).triggered).toBe(true);
    expect(testRule("NEW_DEVICE", baseCtx({ device: { deviceId: "dev-1", hasTrustedBaseline: false, isTrustedDevice: false } })).triggered).toBe(false); // first device enrollment baseline
    expect(testRule("NEW_DEVICE", baseCtx({ device: { deviceId: "dev-1", hasTrustedBaseline: true, isTrustedDevice: true } })).triggered).toBe(false);
  });

  it("MULTIPLE_DEVICES_SAME_DAY", () => {
    expect(testRule("MULTIPLE_DEVICES_SAME_DAY", baseCtx({ device: { distinctDevicesTodayCount: 2 } })).triggered).toBe(true);
    expect(testRule("MULTIPLE_DEVICES_SAME_DAY", baseCtx({ device: { distinctDevicesTodayCount: 1 } })).triggered).toBe(false); // boundary
  });

  it("SAME_DEVICE_MULTIPLE_EMPLOYEES (shared kiosk allow-list)", () => {
    expect(testRule("SAME_DEVICE_MULTIPLE_EMPLOYEES", baseCtx({ device: { distinctEmployeesOnDevice7d: 2, isSharedKioskAllowed: false } })).triggered).toBe(true);
    expect(testRule("SAME_DEVICE_MULTIPLE_EMPLOYEES", baseCtx({ device: { distinctEmployeesOnDevice7d: 5, isSharedKioskAllowed: true } })).triggered).toBe(false); // allow-list kiosk
    expect(testRule("SAME_DEVICE_MULTIPLE_EMPLOYEES", baseCtx({ device: { distinctEmployeesOnDevice7d: 1, isSharedKioskAllowed: false } })).triggered).toBe(false);
  });

  it("CLOCK_TAMPERING", () => {
    const srv = new Date("2026-12-04T04:05:00Z");
    expect(testRule("CLOCK_TAMPERING", baseCtx({ serverNow: srv, punch: { punchType: "CHECK_IN", attemptNumber: 1, maxRetries: 3, isFieldVisit: false, clientTimestamp: new Date(srv.getTime() + 301_000) } })).triggered).toBe(true); // >5m
    expect(testRule("CLOCK_TAMPERING", baseCtx({ serverNow: srv, punch: { punchType: "CHECK_IN", attemptNumber: 1, maxRetries: 3, isFieldVisit: false, clientTimestamp: new Date(srv.getTime() + 300_000) } })).triggered).toBe(false); // boundary 5m
    expect(testRule("CLOCK_TAMPERING", baseCtx({ serverNow: srv, punch: { punchType: "CHECK_IN", attemptNumber: 1, maxRetries: 3, isFieldVisit: false, clientTimestamp: srv } })).triggered).toBe(false);
  });

  it("ROOTED_OR_EMULATOR", () => {
    const res = testRule("ROOTED_OR_EMULATOR", baseCtx({ device: { hints: { webdriver: true, webglRenderer: "Google SwiftShader", maxTouchPoints: 0, userAgent: "Mozilla/5.0 Android" } } }));
    expect(res.triggered).toBe(true);
    expect(res.evidence.advisoryLabel).toContain("not definitive proof");
    expect(testRule("ROOTED_OR_EMULATOR", baseCtx()).triggered).toBe(false);
  });

  it("OFFLINE_PUNCH_SYNCED", () => {
    expect(testRule("OFFLINE_PUNCH_SYNCED", baseCtx({ punch: { punchType: "CHECK_IN", attemptNumber: 1, maxRetries: 3, isFieldVisit: false, isOfflineSynced: true, clientTimestamp: new Date("2026-12-04T03:00:00Z") } })).triggered).toBe(true);
    expect(testRule("OFFLINE_PUNCH_SYNCED", baseCtx({ punch: { punchType: "CHECK_IN", attemptNumber: 1, maxRetries: 3, isFieldVisit: false, isOfflineSynced: false } })).triggered).toBe(false);
  });
});
