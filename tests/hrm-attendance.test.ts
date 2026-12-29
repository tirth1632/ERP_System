import { describe, expect, it } from "vitest";
import { EmployeeGroup, EmploymentType, PunchType } from "@prisma/client";
import {
  detectLocationSpoofing,
  haversineDistanceMeters,
  isWorkLocationWindowActive,
  validateGeofence,
} from "../src/modules/hrm/services/geofence.service";
import {
  evaluateDailyAttendance,
  isWeeklyOff,
  ShiftRule,
  validatePunchSequence,
} from "../src/modules/hrm/services/shift-attendance.service";

const PLANT_SITE = {
  id: "loc-plant",
  name: "Thakkarbapanagar Plant",
  latitude: 23.0468,
  longitude: 72.6427,
  radiusMeters: 250,
};

const OFFICE_SITE = {
  id: "loc-office",
  name: "Ahmedabad Corporate Office",
  latitude: 23.0225,
  longitude: 72.5714,
  radiusMeters: 200,
};

const PLANT_SHIFT: ShiftRule = {
  startTime: "07:00",
  endTime: "15:30",
  graceMinutes: 10,
  halfDayHours: 4.0,
  fullDayHours: 8.0,
  weeklyOffDays: [0],
  secondFourthSatOff: false,
  overtimeEligible: true,
  overtimeMultiplier: 2.0,
};

const OFFICE_SHIFT: ShiftRule = {
  startTime: "09:30",
  endTime: "18:30",
  graceMinutes: 15,
  halfDayHours: 4.5,
  fullDayHours: 8.5,
  weeklyOffDays: [0],
  secondFourthSatOff: true,
  overtimeEligible: false,
  overtimeMultiplier: 1.0,
};

describe("Haversine & Geofence Validation", () => {
  it("computes zero distance for identical coordinates", () => {
    expect(haversineDistanceMeters(23.0468, 72.6427, 23.0468, 72.6427)).toBe(0);
  });

  it("matches employee inside site radius", () => {
    const res = validateGeofence(23.0472, 72.6431, [PLANT_SITE, OFFICE_SITE]);
    expect(res.insideGeofence).toBe(true);
    expect(res.matchedSite?.id).toBe("loc-plant");
    expect(res.distanceMeters).toBeLessThanOrEqual(250);
  });

  it("flags employee outside all site radii", () => {
    const res = validateGeofence(23.06, 72.68, [PLANT_SITE, OFFICE_SITE]);
    expect(res.insideGeofence).toBe(false);
    expect(res.distanceMeters).toBeGreaterThan(250);
  });

  it("detects low GPS accuracy, mock coordinates, and impossible travel speed", () => {
    const t1 = new Date("2026-12-02T03:30:00Z");
    const t2 = new Date("2026-12-02T03:45:00Z"); // 15 minutes later
    const spoof = detectLocationSpoofing({
      latitude: 28,
      longitude: 77, // Delhi ~780 km away in 15 mins + integer coords
      accuracyMeters: 250,
      maxAccuracyMeters: 150,
      maxTravelSpeedKmh: 120,
      now: t2,
      previousPunch: {
        latitude: 23.0468,
        longitude: 72.6427,
        serverTimestamp: t1,
      },
    });
    expect(spoof.lowAccuracyRetry).toBe(true);
    expect(spoof.flags).toContain("LOW_GPS_ACCURACY");
    expect(spoof.flags).toContain("MOCK_LOCATION");
    expect(spoof.flags).toContain("IMPOSSIBLE_TRAVEL");
  });
});

describe("Duplicate Punch Guard & Server Time Attendance", () => {
  it("prevents double check-in and check-out without check-in", () => {
    const firstCheckOut = validatePunchSequence([], PunchType.CHECK_OUT);
    expect(firstCheckOut.valid).toBe(false);

    const existing = [
      { punchType: PunchType.CHECK_IN, serverTimestamp: new Date("2026-12-02T04:00:00Z") },
    ];
    const doubleIn = validatePunchSequence(existing, PunchType.CHECK_IN);
    expect(doubleIn.valid).toBe(false);

    const validOut = validatePunchSequence(existing, PunchType.CHECK_OUT);
    expect(validOut.valid).toBe(true);
  });

  it("reopens tracking on a second check-in while retaining completed minutes", () => {
    const result = evaluateDailyAttendance({
      punches: [
        { punchType: PunchType.CHECK_IN, serverTimestamp: new Date("2026-12-02T01:30:00Z") },
        { punchType: PunchType.CHECK_OUT, serverTimestamp: new Date("2026-12-02T06:30:00Z") },
        { punchType: PunchType.CHECK_IN, serverTimestamp: new Date("2026-12-02T07:30:00Z") },
      ],
      shift: PLANT_SHIFT, empGroup: EmployeeGroup.PLANT, employmentType: EmploymentType.PERMANENT,
    });
    expect(result.lastCheckOutAt).toBeNull();
    expect(result.workMinutes).toBe(300);
  });

  it("allows multiple punches per day and sums work intervals", () => {
    // 07:00 IST = 01:30 UTC; 10h total work -> 2h overtime for Plant Permanent
    const res = evaluateDailyAttendance({
      punches: [
        { punchType: PunchType.CHECK_IN, serverTimestamp: new Date("2026-12-02T01:30:00Z") },
        { punchType: PunchType.CHECK_OUT, serverTimestamp: new Date("2026-12-02T06:30:00Z") },
        { punchType: PunchType.CHECK_IN, serverTimestamp: new Date("2026-12-02T07:30:00Z") },
        { punchType: PunchType.CHECK_OUT, serverTimestamp: new Date("2026-12-02T12:30:00Z") },
      ],
      shift: PLANT_SHIFT,
      empGroup: EmployeeGroup.PLANT,
      employmentType: EmploymentType.PERMANENT,
    });
    expect(res.workMinutes).toBe(600);
    expect(res.overtimeMinutes).toBe(120);
    expect(res.isLate).toBe(false);
    expect(res.status).toBe("PRESENT");
  });

  it("marks late arrival and half-day accurately in IST", () => {
    // Office shift starts 09:30 IST (+15m grace = 09:45 IST = 04:15 UTC). Punch at 10:15 IST (04:45 UTC), out at 13:15 IST (3h -> half day)
    const res = evaluateDailyAttendance({
      punches: [
        { punchType: PunchType.CHECK_IN, serverTimestamp: new Date("2026-12-02T04:45:00Z") },
        { punchType: PunchType.CHECK_OUT, serverTimestamp: new Date("2026-12-02T07:45:00Z") },
      ],
      shift: OFFICE_SHIFT,
      empGroup: EmployeeGroup.OFFICE,
      employmentType: EmploymentType.PERMANENT,
    });
    expect(res.isLate).toBe(true);
    expect(res.workMinutes).toBe(180);
    expect(res.status).toBe("HALF_DAY");
    expect(res.overtimeMinutes).toBe(0);
  });

  it("does not award overtime to office permanent staff even if > 8.5h", () => {
    const res = evaluateDailyAttendance({
      punches: [
        { punchType: PunchType.CHECK_IN, serverTimestamp: new Date("2026-12-02T04:00:00Z") },
        { punchType: PunchType.CHECK_OUT, serverTimestamp: new Date("2026-12-02T14:30:00Z") },
      ],
      shift: OFFICE_SHIFT,
      empGroup: EmployeeGroup.OFFICE,
      employmentType: EmploymentType.PERMANENT,
    });
    expect(res.workMinutes).toBe(630);
    expect(res.overtimeMinutes).toBe(0);
  });

  it("enforces Sunday and optional 2nd/4th Saturday weekly off", () => {
    // Dec 12, 2026 is 2nd Saturday; Dec 5, 2026 is 1st Saturday; Dec 6, 2026 is Sunday
    const sat1 = new Date("2026-12-05T05:00:00Z");
    const sun = new Date("2026-12-06T05:00:00Z");
    const sat2 = new Date("2026-12-12T05:00:00Z");

    expect(isWeeklyOff(sun, OFFICE_SHIFT)).toBe(true);
    expect(isWeeklyOff(sat1, OFFICE_SHIFT)).toBe(false);
    expect(isWeeklyOff(sat2, OFFICE_SHIFT)).toBe(true);
    expect(isWeeklyOff(sat2, PLANT_SHIFT)).toBe(false);
  });
});

import { decryptEmbedding, encryptEmbedding } from "../src/lib/crypto";
import { formatHHMM12h, formatTimeIN } from "../src/lib/utils";
import {
  calculateShiftDurationHours,
  getIstDateOnlyUtc,
} from "../src/modules/hrm/services/shift-attendance.service";

describe("Biometric Encryption & Server Time Enforcement", () => {
  it("encrypts and decrypts 512-dim float32 embeddings symmetrically", () => {
    const vec = Array.from({ length: 512 }, (_, i) => Math.sin(i * 0.01));
    const enc = encryptEmbedding(vec);
    expect(enc.encryptedEmbedding).not.toContain("0.0");
    const dec = decryptEmbedding(enc.encryptedEmbedding, enc.iv, enc.authTag);
    expect(dec.length).toBe(512);
    expect(dec[10]).toBeCloseTo(vec[10], 5);
  });

  it("normalizes server UTC timestamp into IST date-only bucket", () => {
    // 2026-12-02 20:00 UTC = 2026-12-03 01:30 IST -> IST date must be Dec 03
    const serverTs = new Date("2026-12-02T20:00:00Z");
    const istDate = getIstDateOnlyUtc(serverTs);
    expect(istDate.toISOString().slice(0, 10)).toBe("2026-12-03");
  });

  it("enforces scheduled start time and duration window on FIELD_VISIT geofences", () => {
    const start = new Date("2026-12-05T04:30:00Z"); // 10:00 AM IST
    const fvSite = {
      type: "FIELD_VISIT",
      visitStartAt: start,
      visitDurationMins: 120, // Until 12:00 PM IST (06:30 UTC)
    };

    expect(isWorkLocationWindowActive({ type: "OFFICE" }, new Date("2026-12-05T00:00:00Z"))).toBe(true);
    expect(isWorkLocationWindowActive(fvSite, new Date("2026-12-05T04:29:00Z"))).toBe(false);
    expect(isWorkLocationWindowActive(fvSite, new Date("2026-12-05T04:30:00Z"))).toBe(true);
    expect(isWorkLocationWindowActive(fvSite, new Date("2026-12-05T06:30:00Z"))).toBe(true);
    expect(isWorkLocationWindowActive(fvSite, new Date("2026-12-05T06:31:00Z"))).toBe(false);
  });

  it("computes daily work hours across standard & overnight shifts and formats start/end times", () => {
    expect(calculateShiftDurationHours("09:30", "17:30")).toBe(8);
    expect(calculateShiftDurationHours("09:30", "18:00")).toBe(8.5);
    expect(calculateShiftDurationHours("22:00", "06:30")).toBe(8.5);
    expect(formatHHMM12h("09:30")).toBe("09:30 AM");
    expect(formatHHMM12h("18:30")).toBe("06:30 PM");
    expect(formatTimeIN("2026-12-10T04:00:00Z")).toBe("09:30 AM");
  });
});
