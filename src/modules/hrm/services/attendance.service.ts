import { istDayRange } from "@/modules/hrm/attendance/admin-fields";
import {
  AttendanceStatus,
  EmployeeGroup,
  EmployeeStatus,
  FaceEnrollmentStatus,
  FlagStatus,
  HrmRole,
  Prisma,
  PunchType,
  WorkLocationType,
} from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { getStorageProvider } from "@/lib/storage";
import {
  DeviceEnvironmentHints,
  evaluateFlagRules,
  FlagEvaluationContext,
  GpsReadingSample,
} from "@/modules/hrm/attendance/flags";
import {
  canAccessEmployeeById,
  employeeScopeWhere,
  HrmActor,
  isHrAdmin,
  isManagerOrHr,
} from "@/modules/hrm/rbac";
import {
  faceService,
  getOrCreateAttendanceSettings,
} from "@/modules/hrm/services/face.service";
import {
  loadRuntimeRuleOverrides,
  persistEvaluatedFlags,
  scheduleAsync1nCheck,
} from "@/modules/hrm/services/flag-engine.service";
import { buildRegularizationExclusionWhere } from "@/modules/hrm/attendance/regularizations/rules";
import {
  GeofenceSite,
  haversineDistanceMeters,
  isWorkLocationWindowActive,
  validateGeofence,
} from "@/modules/hrm/services/geofence.service";
import { reverseGeocodeCached } from "@/modules/hrm/services/geocode.service";
import {
  evaluateDailyAttendance,
  getIstDateOnlyUtc,
  isWeeklyOff,
  ShiftRule,
  validatePunchSequence,
} from "@/modules/hrm/services/shift-attendance.service";

export { getIstDateOnlyUtc };

export async function getDefaultActiveShift() {
  return prisma.shift.findFirst({
    where: { isActive: true },
    orderBy: [{ type: "asc" }, { createdAt: "asc" }],
  });
}

function toShiftRule(shift: {
  startTime: string;
  endTime: string;
  graceMinutes: number;
  halfDayHours: Prisma.Decimal;
  fullDayHours: Prisma.Decimal;
  weeklyOffDays: Prisma.JsonValue;
  secondFourthSatOff: boolean;
  overtimeEligible: boolean;
  overtimeMultiplier: Prisma.Decimal;
} | null): ShiftRule {
  if (!shift) {
    return {
      startTime: "09:30",
      endTime: "18:30",
      graceMinutes: 15,
      halfDayHours: 4.5,
      fullDayHours: 8.5,
      weeklyOffDays: [0],
      secondFourthSatOff: false,
      overtimeEligible: false,
      overtimeMultiplier: 1.0,
    };
  }
  return {
    startTime: shift.startTime,
    endTime: shift.endTime,
    graceMinutes: shift.graceMinutes,
    halfDayHours: Number(shift.halfDayHours),
    fullDayHours: Number(shift.fullDayHours),
    weeklyOffDays: Array.isArray(shift.weeklyOffDays)
      ? (shift.weeklyOffDays as number[])
      : [0],
    secondFourthSatOff: shift.secondFourthSatOff,
    overtimeEligible: shift.overtimeEligible,
    overtimeMultiplier: Number(shift.overtimeMultiplier),
  };
}

function extractClientIp(request?: Request): string | null {
  if (!request) return null;
  const xff = request.headers.get("x-forwarded-for");
  if (xff) return xff.split(",")[0]?.trim() || null;
  return request.headers.get("x-real-ip")?.trim() || null;
}

// Both the phone and the punch endpoint must use the same work date overnight.
async function currentWorkDate(employeeId: string, now: Date) {
  const today = getIstDateOnlyUtc(now);
  const latest = await prisma.attendanceRecord.findFirst({
    where: { employeeId, checkInAt: { gt: new Date(+now - 86400000), lte: now },
      date: { in: [today, new Date(+today - 86400000)] } },
    select: { date: true, checkOutAt: true, shift: { select: { startTime: true, endTime: true } } },
    orderBy: { date: "desc" },
  });
  if (!latest || latest.checkOutAt || +latest.date === +today) return today;
  if (latest.shift && latest.shift.startTime >= latest.shift.endTime) return latest.date;
  return today;
}

export async function executePunch(
  actor: HrmActor,
  input: {
    employeeId?: string;
    punchType: PunchType;
    latitude?: number | null;
    longitude?: number | null;
    gpsAccuracyMeters?: number | null;
    locationUnavailable?: boolean;
    locationUnavailableReason?: string;
    gpsReadings?: GpsReadingSample[];
    imageBase64?: string;
    livenessFrames?: string[];
    deviceInfo?: string;
    deviceId?: string;
    uaHash?: string;
    deviceHints?: DeviceEnvironmentHints;
    clientTimestamp?: string;
    isOfflineSynced?: boolean;
    attemptNumber?: number;
    allowLowAccuracyFlag?: boolean;
  },
  request?: Request
) {
  const targetEmployeeId = input.employeeId || actor.employeeId;
  if (!targetEmployeeId) {
    throw new Error("No employee profile linked to this account.");
  }
  if (!isHrAdmin(actor) && targetEmployeeId !== actor.employeeId) {
    throw new Error("You can only punch attendance for your own profile.");
  }

  const employee = await prisma.employee.findFirst({
    where: { id: targetEmployeeId, deletedAt: null },
    include: {
      shift: true,
      workLocation: true,
      allowedLocations: { select: { workLocationId: true } },
      reportingManager: { select: { id: true, userId: true, fullName: true } },
    },
  });
  if (!employee) {
    throw new Error("Employee not found.");
  }

  const settings = await getOrCreateAttendanceSettings();
  const overrides = await loadRuntimeRuleOverrides();
  const serverNow = new Date(); // Authoritative server clock
  const todayDate = await currentWorkDate(employee.id, serverNow);
  const ipAddress = extractClientIp(request);
  const effectiveShift = employee.shift ?? (await getDefaultActiveShift());
  const shiftRule = toShiftRule(effectiveShift);

  // Enrollment gate (also records NOT_ENROLLED flag if configured)
  if (employee.faceStatus !== FaceEnrollmentStatus.ENROLLED) {
    const notEnrolledFlags = evaluateFlagRules(
      {
        phase: "PUNCH",
        serverNow,
        employee: {
          id: employee.id,
          empGroup: employee.empGroup,
          faceStatus: employee.faceStatus,
          faceEnrolledAt: employee.faceEnrolledAt,
        },
      },
      { overrides, onlyCodes: ["NOT_ENROLLED"] }
    );
    if (notEnrolledFlags.length > 0) {
      await persistEvaluatedFlags({
        employeeId: employee.id,
        flags: notEnrolledFlags,
        patternThreshold30d: settings.patternAlertThreshold30d,
      });
    }
    return {
      outcome: "ENROLLMENT_REQUIRED" as const,
      message: employee.dpdpConsentGiven
        ? "Face enrollment is incomplete. Complete face registration first."
        : "Biometric consent is required or withdrawn. Enroll your face or use manual regularization.",
    };
  }

  const todaysPunches = await prisma.attendancePunch.findMany({
    where: {
      employeeId: employee.id,
      OR: [
        { attendanceRecord: { date: todayDate } },
        { attendanceRecordId: null, serverTimestamp: istDayRange(todayDate) },
      ],
    },
    orderBy: { serverTimestamp: "asc" },
  });

  // 1. Check Duplicate Punch (same type within 2 minutes -> keep first, ignore duplicate, AUTO_RESOLVED)
  const sameTypePrev = [...todaysPunches]
    .reverse()
    .find((p) => p.punchType === input.punchType);
  if (sameTypePrev) {
    const dupFlags = evaluateFlagRules(
      {
        phase: "PUNCH",
        serverNow,
        employee: {
          id: employee.id,
          empGroup: employee.empGroup,
          faceStatus: employee.faceStatus,
          faceEnrolledAt: employee.faceEnrolledAt,
        },
        punch: {
          punchType: input.punchType,
          attemptNumber: input.attemptNumber ?? 1,
          maxRetries: settings.maxFaceRetries,
          isFieldVisit: input.punchType === PunchType.FIELD_VISIT_START,
        },
        timeShift: {
          previousSameTypePunchAt: sameTypePrev.serverTimestamp,
        },
      },
      { overrides, onlyCodes: ["DUPLICATE_PUNCH"], locationId: employee.workLocationId, shiftId: employee.shiftId }
    );
    if (dupFlags.length > 0) {
      await persistEvaluatedFlags({
        employeeId: employee.id,
        punchId: sameTypePrev.id,
        attendanceRecordId: sameTypePrev.attendanceRecordId,
        flags: dupFlags,
      });
      return {
        outcome: "DUPLICATE_IGNORED" as const,
        message: "Duplicate punch within 2 minutes ignored; original punch retained.",
        punch: sameTypePrev,
      };
    }
  }

  // 2. Check punch sequence (block double CHECK_IN; allow CHECK_OUT without CHECK_IN as MISSING_CHECKIN flag)
  const seqCheck = validatePunchSequence(
    todaysPunches.map((p) => ({
      punchType: p.punchType,
      serverTimestamp: p.serverTimestamp,
    })),
    input.punchType
  );
  const missingCheckIn = input.punchType === PunchType.CHECK_OUT && !seqCheck.valid;
  if (!seqCheck.valid && !missingCheckIn) {
    return {
      outcome: "SEQUENCE_ERROR" as const,
      message: seqCheck.reason,
    };
  }

  // 3. Enforce liveness frames & camera capture
  const selfieRequired =
    employee.selfieRequiredOverride ??
    employee.workLocation?.selfieRequired ??
    (employee.empGroup === EmployeeGroup.PLANT || employee.empGroup === EmployeeGroup.FIELD);

  if (!input.imageBase64) {
    return {
      outcome: "CAMERA_REQUIRED" as const,
      message: selfieRequired
        ? "Live camera capture is required for face verification and selfie."
        : "Live camera capture is required for 1:1 face verification.",
    };
  }

  // Reject any punch with no liveness result (when liveness rule enabled)
  const livenessRuleActive = overrides["LIVENESS_FAILED"]?.enabled ?? true;
  if (livenessRuleActive && (!input.livenessFrames || input.livenessFrames.length < 2)) {
    await prisma.faceAttemptLog.create({
      data: {
        employeeId: employee.id,
        attemptType: input.punchType,
        success: false,
        reason: "Missing liveness challenge frames",
      },
    });
    const livenessFlags = evaluateFlagRules(
      {
        phase: "PUNCH",
        serverNow,
        employee: {
          id: employee.id,
          empGroup: employee.empGroup,
          faceStatus: employee.faceStatus,
        },
        face: {
          livenessPassed: null,
          livenessReason: "No liveness frames captured",
        },
      },
      { overrides, onlyCodes: ["LIVENESS_FAILED"], locationId: employee.workLocationId, shiftId: employee.shiftId }
    );
    if (livenessFlags.length > 0) {
      await persistEvaluatedFlags({
        employeeId: employee.id,
        flags: livenessFlags,
        patternThreshold30d: settings.patternAlertThreshold30d,
      });
    }
    return {
      outcome: "LIVENESS_REQUIRED" as const,
      message: "Liveness verification frames are required. Please retry with live camera.",
    };
  }

  // 4. 1:1 Server-side Face Verification + Liveness
  const verifyResult = await faceService.verify({
    employeeId: employee.id,
    imageBase64: input.imageBase64,
    livenessFrames: input.livenessFrames,
    threshold: settings.faceMatchThreshold,
  });

  const attempt = input.attemptNumber ?? 1;
  const faceAttemptFailed =
    !verifyResult.livenessPassed || !verifyResult.matched || verifyResult.faceCount === 0;

  if (faceAttemptFailed) {
    await prisma.faceAttemptLog.create({
      data: {
        employeeId: employee.id,
        attemptType: input.punchType,
        success: false,
        reason: !verifyResult.livenessPassed
          ? verifyResult.livenessReason
          : verifyResult.faceCount === 0
          ? "No face detected"
          : `Mismatch score ${verifyResult.score.toFixed(2)}`,
      },
    });

    if (attempt < settings.maxFaceRetries) {
      return {
        outcome: "RETRY_FACE" as const,
        attemptsUsed: attempt,
        attemptsRemaining: settings.maxFaceRetries - attempt,
        score: verifyResult.score,
        livenessPassed: verifyResult.livenessPassed,
        faceCount: verifyResult.faceCount,
        message: !verifyResult.livenessPassed
          ? verifyResult.livenessReason
          : verifyResult.faceCount === 0
          ? "No face detected. Center your face and retry."
          : `Face did not match (${Math.round(verifyResult.score * 100)}%). ${verifyResult.feedback.join(" ")}`,
      };
    }

    // Reject punch if liveness itself failed even on final attempt
    if (!verifyResult.livenessPassed) {
      const livenessFlags = evaluateFlagRules(
        {
          phase: "PUNCH",
          serverNow,
          employee: {
            id: employee.id,
            empGroup: employee.empGroup,
            faceStatus: employee.faceStatus,
          },
          face: {
            livenessPassed: false,
            livenessReason: verifyResult.livenessReason,
          },
        },
        { overrides, onlyCodes: ["LIVENESS_FAILED"], locationId: employee.workLocationId, shiftId: employee.shiftId }
      );
      if (livenessFlags.length > 0) {
        await persistEvaluatedFlags({
          employeeId: employee.id,
          flags: livenessFlags,
          patternThreshold30d: settings.patternAlertThreshold30d,
        });
      }
      return {
        outcome: "LIVENESS_REQUIRED" as const,
        message: `Punch rejected: ${verifyResult.livenessReason}`,
      };
    }
  } else {
    await prisma.faceAttemptLog.create({
      data: {
        employeeId: employee.id,
        attemptType: input.punchType,
        success: true,
        reason: `Verified (${verifyResult.score.toFixed(2)})`,
      },
    });
  }

  // 5. GPS validation & low accuracy prompt
  const locAvailable =
    !input.locationUnavailable &&
    input.latitude !== null &&
    input.latitude !== undefined &&
    input.longitude !== null &&
    input.longitude !== undefined;
  const accuracyMeters = input.gpsAccuracyMeters ?? null;

  const lowAccConfigMax = Number(
    overrides["LOW_GPS_ACCURACY"]?.thresholds?.maxAccuracyMeters ??
      settings.maxGpsAccuracyMeters ??
      100
  );
  if (
    locAvailable &&
    accuracyMeters !== null &&
    accuracyMeters > lowAccConfigMax &&
    !input.allowLowAccuracyFlag
  ) {
    return {
      outcome: "LOW_GPS_ACCURACY" as const,
      accuracyMeters: Math.round(accuracyMeters),
      maxAccuracyMeters: lowAccConfigMax,
      message: `GPS accuracy is low (±${Math.round(accuracyMeters)}m, limit ${lowAccConfigMax}m). Move outdoors and retry, or submit flagged.`,
    };
  }

  // 6. Gather all locations & check employee allowed locations vs all company locations
  const allActiveLocations = await prisma.workLocation.findMany({
    where: {
      isActive: true,
      latitude: { not: null },
      longitude: { not: null },
    },
    include: {
      assignedEmployees: { select: { employeeId: true } },
    },
  });

  const allowedLocationIds = new Set<string>(
    allActiveLocations
      .filter(
        (l) =>
          l.isGlobal ||
          l.id === employee.workLocationId ||
          l.assignedEmployees.some((ae) => ae.employeeId === employee.id)
      )
      .map((l) => l.id)
  );

  const allowedSites: GeofenceSite[] = allActiveLocations
    .filter(
      (l) => allowedLocationIds.has(l.id) && isWorkLocationWindowActive(l, serverNow)
    )
    .map((l) => ({
      id: l.id,
      name: l.name,
      latitude: Number(l.latitude),
      longitude: Number(l.longitude),
      radiusMeters: l.radiusMeters,
    }));

  const allCompanySites: GeofenceSite[] = allActiveLocations
    .filter((l) => isWorkLocationWindowActive(l, serverNow))
    .map((l) => ({
      id: l.id,
      name: l.name,
      latitude: Number(l.latitude),
      longitude: Number(l.longitude),
      radiusMeters: l.radiusMeters,
    }));

  const geoAllowed = locAvailable
    ? validateGeofence(input.latitude!, input.longitude!, allowedSites)
    : { insideGeofence: false, matchedSite: null, distanceMeters: null };

  const geoAny = locAvailable
    ? validateGeofence(input.latitude!, input.longitude!, allCompanySites)
    : { insideGeofence: false, matchedSite: null, distanceMeters: null };

  const matchedAllowedLoc = geoAllowed.matchedSite
    ? allActiveLocations.find((l) => l.id === geoAllowed.matchedSite!.id) ?? null
    : null;
  const isScheduledFieldVisitMatch =
    matchedAllowedLoc?.type === WorkLocationType.FIELD_VISIT;

  const matchedWrongSiteForRole =
    !geoAllowed.insideGeofence && geoAny.insideGeofence && geoAny.matchedSite !== null;

  const isFieldStaff = employee.empGroup === EmployeeGroup.FIELD;
  const isFieldVisit =
    isScheduledFieldVisitMatch ||
    isFieldStaff ||
    input.punchType === PunchType.FIELD_VISIT_START;
  const outsideGeofence = !geoAllowed.insideGeofence;
  const geofenceFlagged = outsideGeofence && !isFieldVisit;

  // 7. Query historical & contextual telemetry for the Flag Engine in parallel
  const since7d = new Date(serverNow.getTime() - 7 * 24 * 3600_000);
  const istStartOfToday = istDayRange(getIstDateOnlyUtc(serverNow)).gte;
  const nearbyMinTime = new Date(serverNow.getTime() - 10 * 60_000);
  const nearbyMaxTime = new Date(serverNow.getTime() + 10 * 60_000);
  const firstCheckInExisting = todaysPunches.find((p) => p.punchType === PunchType.CHECK_IN)?.serverTimestamp ?? null;

  const [
    failedAttemptsToday,
    borderlineCount7d,
    last10Scores,
    recent7dPunches,
    nearbyPunches10m,
    approvedLeavesToday,
    holidaysToday,
    openRegsToday,
    employeeDevices,
    deviceUsers7d,
    sharedKiosk,
    lastAnyPunch,
  ] = await Promise.all([
    prisma.faceAttemptLog.count({
      where: {
        employeeId: employee.id,
        success: false,
        createdAt: { gte: istStartOfToday },
      },
    }),
    prisma.attendanceFlag.count({
      where: {
        employeeId: employee.id,
        code: "BORDERLINE_FACE_MATCH",
        createdAt: { gte: since7d },
      },
    }),
    prisma.attendancePunch.findMany({
      where: {
        employeeId: employee.id,
        faceMatchScore: { not: null },
      },
      orderBy: { serverTimestamp: "desc" },
      take: 10,
      select: { faceMatchScore: true },
    }),
    locAvailable && outsideGeofence
      ? prisma.attendancePunch.findMany({
          where: {
            employeeId: employee.id,
            outsideGeofence: true,
            serverTimestamp: { gte: since7d },
            latitude: { not: null },
            longitude: { not: null },
          },
          select: { latitude: true, longitude: true, serverTimestamp: true },
        })
      : Promise.resolve([]),
    locAvailable && outsideGeofence
      ? prisma.attendancePunch.findMany({
          where: {
            employeeId: { not: employee.id },
            outsideGeofence: true,
            serverTimestamp: { gte: nearbyMinTime, lte: nearbyMaxTime },
            latitude: { not: null },
            longitude: { not: null },
          },
          select: { employeeId: true, latitude: true, longitude: true },
        })
      : Promise.resolve([]),
    prisma.leaveRequest.count({
      where: {
        employeeId: employee.id,
        status: "APPROVED",
        deletedAt: null,
        fromDate: { lte: todayDate },
        toDate: { gte: todayDate },
      },
    }),
    prisma.holiday.findFirst({
      where: {
        date: todayDate,
        OR: [{ locationId: null }, ...(employee.workLocationId ? [{ locationId: employee.workLocationId }] : [])],
      },
    }),
    prisma.attendanceRegularization.count({
      where: {
        employeeId: employee.id,
        date: todayDate,
        status: "PENDING",
      },
    }),
    prisma.employeeDevice.findMany({
      where: { employeeId: employee.id },
    }),
    input.deviceId
      ? prisma.attendancePunch.findMany({
          where: {
            deviceId: input.deviceId,
            serverTimestamp: { gte: since7d },
          },
          distinct: ["employeeId"],
          select: { employeeId: true },
        })
      : Promise.resolve([]),
    input.deviceId
      ? prisma.sharedKioskDevice.findFirst({
          where: { deviceId: input.deviceId, isActive: true },
        })
      : Promise.resolve(null),
    prisma.attendancePunch.findFirst({
      where: { employeeId: employee.id },
      orderBy: { serverTimestamp: "desc" },
      select: { latitude: true, longitude: true, serverTimestamp: true },
    }),
  ]);

  // Derived telemetry metrics
  let identicalOutside7d = 0;
  let distinctDayRepeatOutside = false;
  if (locAvailable && outsideGeofence) {
    const curLatKey = input.latitude!.toFixed(6);
    const curLngKey = input.longitude!.toFixed(6);
    const todayKey = todayDate.toISOString().slice(0, 10);
    for (const p of recent7dPunches) {
      if (
        Number(p.latitude).toFixed(6) === curLatKey &&
        Number(p.longitude).toFixed(6) === curLngKey
      ) {
        identicalOutside7d += 1;
        if (getIstDateOnlyUtc(p.serverTimestamp).toISOString().slice(0, 10) !== todayKey) {
          distinctDayRepeatOutside = true;
        }
      }
    }
    // Include current punch
    identicalOutside7d += 1;
  }

  const nearbyEmpIds = new Set<string>([employee.id]);
  if (locAvailable && outsideGeofence) {
    const nearbyRadius = Number(
      overrides["SAME_LOCATION_AS_OTHERS"]?.thresholds?.radiusMeters ?? 20
    );
    for (const np of nearbyPunches10m) {
      const dist = haversineDistanceMeters(
        input.latitude!,
        input.longitude!,
        Number(np.latitude),
        Number(np.longitude)
      );
      if (dist <= nearbyRadius) {
        nearbyEmpIds.add(np.employeeId);
      }
    }
  }

  const validScores = last10Scores
    .map((s) => s.faceMatchScore)
    .filter((s): s is number => s !== null);
  const last10Avg =
    validScores.length > 0
      ? validScores.reduce((sum, v) => sum + v, 0) / validScores.length
      : null;

  const isBorderlineBand =
    verifyResult.score >= settings.faceMatchThreshold &&
    verifyResult.score <= settings.faceMatchThreshold + 0.05;

  const distinctDevicesToday = new Set<string>(
    todaysPunches.map((p) => p.deviceId).filter((d): d is string => Boolean(d))
  );
  if (input.deviceId) distinctDevicesToday.add(input.deviceId);

  const distinctDeviceEmps = new Set<string>(deviceUsers7d.map((d) => d.employeeId));
  if (input.deviceId) distinctDeviceEmps.add(employee.id);

  const matchedDeviceRecord = input.deviceId
    ? employeeDevices.find((d) => d.deviceId === input.deviceId)
    : undefined;
  const hasTrustedDeviceBaseline = employeeDevices.some((d) => d.isTrusted);

  // 8. Pre-compute projected work / OT minutes including this punch
  const projectedPunches = [
    ...todaysPunches.map((p) => ({
      punchType: p.punchType,
      serverTimestamp: p.serverTimestamp,
    })),
    { punchType: input.punchType, serverTimestamp: serverNow },
  ];
  const evalRes = evaluateDailyAttendance({
    punches: projectedPunches,
    shift: shiftRule,
    empGroup: employee.empGroup,
    employmentType: employee.employmentType,
    isFieldVisitDay:
      isScheduledFieldVisitMatch ||
      (isFieldStaff && outsideGeofence && input.punchType === PunchType.FIELD_VISIT_START),
  });

  // 9. Save selfie snapshot (retention-managed) & reverse geocode
  let selfieUrl: string | null = null;
  if (input.imageBase64) {
    const rawB64 = input.imageBase64.includes(",")
      ? input.imageBase64.split(",", 2)[1]
      : input.imageBase64;
    const stored = await getStorageProvider().save(
      `hrm/employees/${employee.id}/selfies`,
      `punch-${serverNow.getTime()}.jpg`,
      Buffer.from(rawB64, "base64")
    );
    selfieUrl = stored.url;
  }

  const address = locAvailable
    ? await reverseGeocodeCached(input.latitude!, input.longitude!)
    : "Location unavailable";

  // 10. Run Pure Flag Engine Rules (synchronously for fast punch rules)
  const flagContext: FlagEvaluationContext = {
    phase: "PUNCH",
    serverNow,
    employee: {
      id: employee.id,
      empGroup: employee.empGroup,
      faceStatus: employee.faceStatus,
      faceEnrolledAt: employee.faceEnrolledAt,
    },
    punch: {
      punchType: input.punchType,
      attemptNumber: attempt,
      maxRetries: settings.maxFaceRetries,
      isFieldVisit: isFieldStaff && input.punchType === PunchType.FIELD_VISIT_START,
      isOfflineSynced: Boolean(input.isOfflineSynced),
      clientTimestamp: input.clientTimestamp ? new Date(input.clientTimestamp) : null,
    },
    face: {
      faceMatchScore: verifyResult.score,
      matchThreshold: settings.faceMatchThreshold,
      livenessPassed: verifyResult.livenessPassed,
      livenessReason: verifyResult.livenessReason,
      faceCount: verifyResult.faceCount,
      highConfFaceCount: verifyResult.highConfFaceCount ?? 1,
      blurScore: verifyResult.blurScore ?? null,
      brightness: verifyResult.brightness ?? null,
      faceAreaRatio: verifyResult.faceAreaRatio ?? null,
      detScore: verifyResult.detScore ?? null,
      borderlineMatchesLast7Days: isBorderlineBand ? borderlineCount7d + 1 : borderlineCount7d,
      failedAttemptsToday,
      last10PunchAvgScore: last10Avg,
      last10PunchCount: validScores.length,
    },
    location: {
      available: locAvailable,
      unavailableReason: input.locationUnavailableReason ?? null,
      latitude: input.latitude ?? null,
      longitude: input.longitude ?? null,
      accuracyMeters,
      readings: input.gpsReadings ?? [],
      insideGeofence: geoAllowed.insideGeofence,
      nearestSite: geoAllowed.matchedSite
        ? {
            id: geoAllowed.matchedSite.id,
            name: geoAllowed.matchedSite.name,
            radiusMeters: geoAllowed.matchedSite.radiusMeters,
            distanceMeters: geoAllowed.distanceMeters ?? 0,
          }
        : null,
      isMatchedLocationAllowedForEmployee: matchedWrongSiteForRole ? false : true,
      nearestAnySiteName: geoAny.matchedSite?.name ?? null,
      previousPunch: lastAnyPunch
        ? {
            latitude: lastAnyPunch.latitude !== null ? Number(lastAnyPunch.latitude) : null,
            longitude: lastAnyPunch.longitude !== null ? Number(lastAnyPunch.longitude) : null,
            serverTimestamp: lastAnyPunch.serverTimestamp,
          }
        : null,
      identicalOutsideGeofenceCount7d: identicalOutside7d,
      distinctDayRepeatOutsideGeofence: distinctDayRepeatOutside,
      nearbyOtherEmployeesCount10m: nearbyEmpIds.size,
      ipAddress,
    },
    timeShift: {
      shift: {
        id: employee.shiftId,
        name: employee.shift?.name ?? "General",
        ...shiftRule,
      },
      firstCheckInAt: firstCheckInExisting,
      lastCheckOutAt: evalRes.lastCheckOutAt,
      hasPriorCheckInInWindow: !missingCheckIn,
      workMinutesToday: evalRes.workMinutes,
      overtimeMinutesToday: evalRes.overtimeMinutes,
      overtimeApproved: false,
    },
    policy: {
      hasApprovedLeaveToday: approvedLeavesToday > 0,
      isCompanyHoliday: Boolean(holidaysToday),
      holidayName: holidaysToday?.name ?? null,
      isWeeklyOff: isWeeklyOff(serverNow, shiftRule),
      hasApprovedWorkOrderOrCompOff: false,
      hasOpenRegularizationToday: openRegsToday > 0,
    },
    device: {
      deviceId: input.deviceId ?? null,
      isTrustedDevice: Boolean(matchedDeviceRecord?.isTrusted),
      hasTrustedBaseline: hasTrustedDeviceBaseline,
      distinctDevicesTodayCount: distinctDevicesToday.size,
      distinctEmployeesOnDevice7d: distinctDeviceEmps.size,
      isSharedKioskAllowed: Boolean(sharedKiosk),
      hints: input.deviceHints ?? null,
    },
  };

  const evaluatedFlags = evaluateFlagRules(flagContext, {
    overrides,
    locationId: geoAllowed.matchedSite?.id ?? employee.workLocationId,
    shiftId: employee.shiftId,
  });

  const hasOpenHighOrMed = evaluatedFlags.some(
    (f) => f.status === "OPEN" && (f.severity === "HIGH" || f.severity === "MEDIUM")
  );
  const flagCodes = evaluatedFlags.map((f) => f.code);

  // 11. Persist punch, record, and register device atomically
  const result = await prisma.$transaction(async (tx) => {
    let record = await tx.attendanceRecord.findUnique({
      where: { employeeId_date: { employeeId: employee.id, date: todayDate } },
    });
    if (!record) {
      record = await tx.attendanceRecord.create({
        data: {
          employeeId: employee.id,
          date: todayDate,
          shiftId: employee.shiftId,
          status: AttendanceStatus.PRESENT,
        },
      });
    }

    const punch = await tx.attendancePunch.create({
      data: {
        employeeId: employee.id,
        attendanceRecordId: record.id,
        punchType: input.punchType,
        serverTimestamp: serverNow,
        latitude: input.latitude ?? null,
        longitude: input.longitude ?? null,
        gpsAccuracyMeters: accuracyMeters,
        address,
        matchedLocationId: geoAllowed.matchedSite?.id ?? null,
        matchedLocationName:
          geoAllowed.matchedSite?.name ??
          geoAny.matchedSite?.name ??
          (isFieldStaff ? "Field Location" : null),
        matchedDistanceMeters: geoAllowed.distanceMeters ?? geoAny.distanceMeters,
        outsideGeofence,
        faceMatchScore: verifyResult.score,
        livenessPassed: verifyResult.livenessPassed,
        selfieUrl,
        deviceInfo: input.deviceInfo?.slice(0, 200) ?? null,
        deviceId: input.deviceId ?? null,
        clientTimestamp: input.clientTimestamp ? new Date(input.clientTimestamp) : null,
        isOfflineSynced: Boolean(input.isOfflineSynced),
        ipAddress,
        gpsReadings: input.gpsReadings
          ? (input.gpsReadings as unknown as Prisma.InputJsonValue)
          : Prisma.JsonNull,
        deviceHints: input.deviceHints
          ? (input.deviceHints as unknown as Prisma.InputJsonValue)
          : Prisma.JsonNull,
        faceQualityMetrics: {
          blurScore: verifyResult.blurScore ?? null,
          brightness: verifyResult.brightness ?? null,
          faceAreaRatio: verifyResult.faceAreaRatio ?? null,
          detScore: verifyResult.detScore ?? null,
          highConfFaceCount: verifyResult.highConfFaceCount ?? 1,
        },
        isFlagged: hasOpenHighOrMed,
        flagReasons: flagCodes.length > 0 ? flagCodes : Prisma.JsonNull,
        flagStatus: hasOpenHighOrMed ? FlagStatus.PENDING : null,
      },
    });

    if (input.deviceId) {
      await tx.employeeDevice.upsert({
        where: {
          employeeId_deviceId: {
            employeeId: employee.id,
            deviceId: input.deviceId,
          },
        },
        update: {
          lastSeenAt: serverNow,
          uaHash: input.uaHash ?? undefined,
        },
        create: {
          employeeId: employee.id,
          deviceId: input.deviceId,
          uaHash: input.uaHash ?? null,
          label: input.deviceInfo?.slice(0, 120) ?? "Web Browser",
          isTrusted: !hasTrustedDeviceBaseline,
        },
      });
    }

    const updatedRecord = await tx.attendanceRecord.update({
      where: { id: record.id },
      data: {
        status: evalRes.status,
        checkInAt: evalRes.firstCheckInAt,
        checkInLat: record.checkInLat ?? input.latitude ?? null,
        checkInLng: record.checkInLng ?? input.longitude ?? null,
        checkInAddress: record.checkInAddress ?? address,
        checkInSelfieUrl: record.checkInSelfieUrl ?? selfieUrl,
        checkInDeviceInfo: record.checkInDeviceInfo ?? input.deviceInfo ?? null,
        checkInOutsideGeofence: record.checkInOutsideGeofence || geofenceFlagged,
        checkInDistanceMeters: record.checkInDistanceMeters ?? geoAllowed.distanceMeters,
        checkOutAt: evalRes.lastCheckOutAt,
        checkOutLat:
          input.punchType === PunchType.CHECK_OUT
            ? input.latitude ?? null
            : record.checkOutLat,
        checkOutLng:
          input.punchType === PunchType.CHECK_OUT
            ? input.longitude ?? null
            : record.checkOutLng,
        checkOutAddress:
          input.punchType === PunchType.CHECK_OUT ? address : record.checkOutAddress,
        checkOutSelfieUrl:
          input.punchType === PunchType.CHECK_OUT ? selfieUrl : record.checkOutSelfieUrl,
        checkOutOutsideGeofence:
          input.punchType === PunchType.CHECK_OUT
            ? geofenceFlagged
            : record.checkOutOutsideGeofence,
        workMinutes: evalRes.workMinutes,
        overtimeMinutes: evalRes.overtimeMinutes,
      },
    });

    if (isScheduledFieldVisitMatch && matchedAllowedLoc) {
      const existingFv = await tx.fieldVisit.findFirst({
        where: {
          employeeId: employee.id,
          workLocationId: matchedAllowedLoc.id,
          visitDate: todayDate,
        },
        select: { id: true },
      });
      if (!existingFv) {
        await tx.fieldVisit.create({
          data: {
            employeeId: employee.id,
            attendanceId: updatedRecord.id,
            workLocationId: matchedAllowedLoc.id,
            visitDate: todayDate,
            checkInAt: serverNow,
            latitude: input.latitude ?? null,
            longitude: input.longitude ?? null,
            gpsAccuracyMeters: accuracyMeters,
            address,
            customerName: matchedAllowedLoc.name,
            purpose: `Assigned Field Visit (${matchedAllowedLoc.visitDurationMins ?? 120} min)`,
            notes:
              matchedAllowedLoc.address ||
              "Attendance marked inside scheduled Field Visit geofence",
            faceMatchScore: verifyResult.score,
            livenessPassed: verifyResult.livenessPassed,
          },
        });
      }
    }

    return { punch, record: updatedRecord };
  });

  // 12. Persist AttendanceFlag rows, recompute payrollBlocked & check 30-day pattern escalation
  if (evaluatedFlags.length > 0) {
    await persistEvaluatedFlags({
      employeeId: employee.id,
      punchId: result.punch.id,
      attendanceRecordId: result.record.id,
      flags: evaluatedFlags,
      patternThreshold30d: settings.patternAlertThreshold30d,
    });
  }

  // 13. Enqueue background 1:N comparison (all flagged punches + random sample)
  if (verifyResult.embedding && verifyResult.embedding.length > 0) {
    scheduleAsync1nCheck({
      employeeId: employee.id,
      employeeName: employee.fullName,
      punchId: result.punch.id,
      attendanceRecordId: result.record.id,
      embedding: verifyResult.embedding,
      ownScore: verifyResult.score,
      threshold: settings.faceMatchThreshold,
      isFlagged: hasOpenHighOrMed,
      randomSampleRate: settings.random1nSampleRate,
    });
  }

  // 14. Notify Manager / HR when OPEN High/Medium flags were raised
  if (hasOpenHighOrMed) {
    const openCodes = evaluatedFlags
      .filter((f) => f.status === "OPEN")
      .map((f) => `${f.code} (${f.severity})`)
      .join(", ");
    const notifyEmployeeIds = new Set<string>();
    if (employee.reportingManager?.userId) notifyEmployeeIds.add(employee.reportingManager.userId);
    const hrAdmins = await prisma.employee.findMany({
      where: { hrmRole: HrmRole.HR_ADMIN, userId: { not: null }, deletedAt: null },
      select: { userId: true },
    });
    for (const h of hrAdmins) {
      if (h.userId) notifyEmployeeIds.add(h.userId);
    }
    await Promise.all(
      Array.from(notifyEmployeeIds).map((uid) =>
        prisma.notification.create({
          data: {
            userId: uid,
            title: `Flagged Attendance: ${employee.fullName}`,
            message: `${input.punchType.replace("_", " ")} raised ${openCodes} at ${address}.`,
            type: "ATTENDANCE_FLAG",
            link: `/hrm?tab=attendance`,
          },
        })
      )
    );
  }

  await logAudit({
    actorId: actor.user.id,
    action: "CREATE",
    entityType: "AttendancePunch",
    entityId: result.punch.id,
    after: {
      employeeId: employee.id,
      punchType: input.punchType,
      serverTimestamp: serverNow.toISOString(),
      faceMatchScore: verifyResult.score,
      outsideGeofence,
      flagReasons: flagCodes,
    },
    request,
  });

  return {
    outcome: hasOpenHighOrMed ? ("FLAGGED_SUCCESS" as const) : ("SUCCESS" as const),
    message: !verifyResult.matched
      ? "Face mismatch limit reached. Punch recorded as FLAGGED for HR/Manager review."
      : hasOpenHighOrMed
      ? `Punch recorded with flag(s): ${flagCodes.join(", ")} for review.`
      : `${input.punchType === PunchType.CHECK_IN ? "Checked in" : "Checked out"} at ${geoAllowed.matchedSite?.name ?? address}.`,
    flags: evaluatedFlags,
    punch: {
      ...result.punch,
      latitude: result.punch.latitude ? Number(result.punch.latitude) : null,
      longitude: result.punch.longitude ? Number(result.punch.longitude) : null,
    },
    record: result.record,
  };
}

export async function listAttendanceOverview(
  actor: HrmActor,
  params: {
    date?: string;
    employeeId?: string;
    status?: AttendanceStatus | "ALL" | "OUTSIDE_GEOFENCE";
    departmentId?: string;
    month?: number;
    year?: number;
  }
) {
  const scope = employeeScopeWhere(actor);
  let targetDate = params.date
    ? new Date(`${params.date}T00:00:00.000Z`)
    : getIstDateOnlyUtc(new Date());

  if (params.employeeId) {
    const allowed = await canAccessEmployeeById(actor, params.employeeId);
    if (!allowed) throw new Error("FORBIDDEN");
    if (!params.date) targetDate = await currentWorkDate(params.employeeId, new Date());
  }

  const recordWhere: Prisma.AttendanceRecordWhereInput = {
    date: targetDate,
    employee: {
      ...scope,
      ...(params.departmentId ? { departmentId: params.departmentId } : {}),
      ...(params.employeeId ? { id: params.employeeId } : {}),
    },
  };

  if (params.status === "OUTSIDE_GEOFENCE") {
    recordWhere.OR = [
      { checkInOutsideGeofence: true },
      { checkOutOutsideGeofence: true },
    ];
  } else if (params.status && params.status !== "ALL") {
    recordWhere.status = params.status;
  }

  const [records, dayPunches, locations, flaggedPunches, openFlagsCount, openFlags, regularizations, fieldVisits] =
    await Promise.all([
      prisma.attendanceRecord.findMany({
        where: recordWhere,
        include: {
          employee: {
            select: {
              id: true,
              empCode: true,
              fullName: true,
              designation: true,
              empGroup: true,
              faceStatus: true,
              department: { select: { id: true, name: true } },
              workLocation: { select: { id: true, name: true } },
            },
          },
          shift: { select: { id: true, name: true, startTime: true, endTime: true } },
          punches: { orderBy: { serverTimestamp: "asc" } },
          flags: { orderBy: [{ severity: "asc" }, { createdAt: "desc" }] },
        },
        orderBy: { employee: { empCode: "asc" } },
      }),
      prisma.attendancePunch.findMany({
        where: {
          serverTimestamp: istDayRange(targetDate),
          employee: recordWhere.employee,
        },
        include: {
          employee: {
            select: { id: true, empCode: true, fullName: true, designation: true },
          },
        },
        orderBy: { serverTimestamp: "desc" },
      }),
      prisma.workLocation.findMany({
        where: isHrAdmin(actor) ? {} : {
          OR: [{ isGlobal: true }, { assignedEmployees: { some: { employee: scope } } },
            { employees: { some: scope } }],
        },
        include: {
          assignedEmployees: {
            where: { employee: scope },
            include: {
              employee: { select: { id: true, fullName: true, empCode: true } },
            },
          },
          fieldVisits: {
            where: { employee: scope },
            include: {
              employee: { select: { id: true, fullName: true, empCode: true } },
            },
            orderBy: { checkInAt: "desc" },
          },
        },
        orderBy: [{ isActive: "desc" }, { name: "asc" }],
      }),
      prisma.attendancePunch.findMany({
        where: {
          isFlagged: true,
          employee: scope,
        },
        include: {
          employee: {
            select: {
              id: true,
              empCode: true,
              fullName: true,
              designation: true,
              department: { select: { name: true } },
            },
          },
          reviewedBy: { select: { fullName: true } },
        },
        orderBy: [{ flagStatus: "asc" }, { serverTimestamp: "desc" }],
        take: 40,
      }),
      prisma.attendanceFlag.count({
        where: {
          employee: scope,
          status: "OPEN",
          severity: { in: ["HIGH", "MEDIUM"] },
          code: { not: "OVERTIME_PENDING_APPROVAL" },
          ...buildRegularizationExclusionWhere(),
        },
      }),
      prisma.attendanceFlag.findMany({
        where: {
          employee: {
            ...scope,
            ...(params.employeeId ? { id: params.employeeId } : {}),
          },
          status: "OPEN",
          code: { not: "OVERTIME_PENDING_APPROVAL" },
          ...buildRegularizationExclusionWhere(),
        },
        include: {
          attendanceRecord: { select: { date: true } },
        },
        orderBy: [{ severity: "asc" }, { createdAt: "desc" }],
        take: 25,
      }),
      prisma.attendanceRegularization.findMany({
        where: {
          employee: {
            ...scope,
            ...(params.employeeId ? { id: params.employeeId } : {}),
          },
        },
        include: {
          employee: { select: { id: true, empCode: true, fullName: true } },
          approver: { select: { fullName: true } },
          linkedFlag: {
            select: {
              id: true,
              code: true,
              severity: true,
              status: true,
              evidence: true,
            },
          },
        },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
      prisma.fieldVisit.findMany({
        where: {
          employee: scope,
          ...(params.employeeId ? { employeeId: params.employeeId } : {}),
        },
        include: {
          employee: { select: { id: true, empCode: true, fullName: true } },
          customer: { select: { id: true, companyName: true } },
          workLocation: {
            select: {
              id: true,
              name: true,
              visitStartAt: true,
              visitDurationMins: true,
            },
          },
        },
        orderBy: { checkInAt: "desc" },
        take: 30,
      }),
    ]);

  let monthlyRecords: Array<{
    id: string;
    date: string;
    status: AttendanceStatus;
    workMinutes: number;
    overtimeMinutes: number;
    checkInOutsideGeofence: boolean;
  }> = [];

  if (params.employeeId) {
    const now = new Date();
    const m = (params.month ?? now.getMonth() + 1) - 1;
    const y = params.year ?? now.getFullYear();
    const start = new Date(Date.UTC(y, m, 1));
    const end = new Date(Date.UTC(y, m + 1, 0));
    const mRows = await prisma.attendanceRecord.findMany({
      where: {
        employeeId: params.employeeId,
        date: { gte: start, lte: end },
      },
      orderBy: { date: "asc" },
    });
    monthlyRecords = mRows.map((r) => ({
      id: r.id,
      date: r.date.toISOString(),
      status: r.status,
      workMinutes: r.workMinutes,
      overtimeMinutes: r.overtimeMinutes,
      checkInOutsideGeofence: r.checkInOutsideGeofence,
    }));
  }

  return {
    date: targetDate.toISOString().slice(0, 10),
    openFlagsCount,
    openFlags: openFlags.map((f) => {
      const ev = (f.evidence ?? {}) as Record<string, unknown>;
      const summary =
        typeof ev.summary === "string"
          ? ev.summary
          : f.code.replace(/_/g, " ");
      const flagDate = f.attendanceRecord?.date ?? f.createdAt;
      return {
        id: f.id,
        code: f.code,
        severity: f.severity,
        title: summary,
        description: summary,
        date: flagDate.toISOString(),
        status: f.status,
        punchId: f.punchId,
        attendanceRecordId: f.attendanceRecordId,
      };
    }),
    records: records.map((r) => ({
      ...r,
      date: r.date.toISOString(),
      checkInLat: r.checkInLat !== null ? Number(r.checkInLat) : null,
      checkInLng: r.checkInLng !== null ? Number(r.checkInLng) : null,
      checkOutLat: r.checkOutLat !== null ? Number(r.checkOutLat) : null,
      checkOutLng: r.checkOutLng !== null ? Number(r.checkOutLng) : null,
      punches: r.punches.map((p) => ({
        ...p,
        latitude: p.latitude !== null ? Number(p.latitude) : null,
        longitude: p.longitude !== null ? Number(p.longitude) : null,
      })),
      flags: r.flags.map((f) => ({
        ...f,
        createdAt: f.createdAt.toISOString(),
        resolvedAt: f.resolvedAt?.toISOString() ?? null,
      })),
    })),
    mapPunches: dayPunches
      .filter((p) => p.latitude !== null && p.longitude !== null)
      .map((p) => ({
        id: p.id,
        employeeId: p.employeeId,
        employeeName: p.employee.fullName,
        empCode: p.employee.empCode,
        punchType: p.punchType,
        serverTimestamp: p.serverTimestamp.toISOString(),
        latitude: Number(p.latitude),
        longitude: Number(p.longitude),
        address: p.address,
        outsideGeofence: p.outsideGeofence,
        faceMatchScore: p.faceMatchScore,
        isFlagged: p.isFlagged,
      })),
    locations: locations.map((l) => ({
      id: l.id,
      name: l.name,
      code: l.code,
      type: l.type,
      address: l.address,
      city: l.city,
      state: l.state,
      latitude: l.latitude !== null ? Number(l.latitude) : null,
      longitude: l.longitude !== null ? Number(l.longitude) : null,
      radiusMeters: l.radiusMeters,
      selfieRequired: l.selfieRequired,
      isGlobal: l.isGlobal,
      isActive: l.isActive,
      visitStartAt: l.visitStartAt?.toISOString() ?? null,
      visitDurationMins: l.visitDurationMins ?? null,
      assignedEmployees: l.assignedEmployees.map((ae) => ae.employee),
    })),
    scheduledFieldVisits: locations
      .filter((l) => {
        if (l.type !== WorkLocationType.FIELD_VISIT || !l.isActive) return false;
        if (!params.employeeId) return true;
        return (
          l.isGlobal ||
          l.assignedEmployees.some((ae) => ae.employee.id === params.employeeId)
        );
      })
      .map((l) => ({
        id: l.id,
        name: l.name,
        address: l.address,
        city: l.city,
        latitude: l.latitude !== null ? Number(l.latitude) : null,
        longitude: l.longitude !== null ? Number(l.longitude) : null,
        radiusMeters: l.radiusMeters,
        isGlobal: l.isGlobal,
        visitStartAt: l.visitStartAt?.toISOString() ?? null,
        visitDurationMins: l.visitDurationMins ?? 120,
        assignedEmployees: l.assignedEmployees.map((ae) => ae.employee),
        markedVisits: l.fieldVisits.map((fv) => ({
          id: fv.id,
          employeeId: fv.employeeId,
          employeeName: fv.employee.fullName,
          empCode: fv.employee.empCode,
          checkInAt: fv.checkInAt.toISOString(),
        })),
      }))
      .sort((a, b) => {
        const ta = a.visitStartAt ? new Date(a.visitStartAt).getTime() : 0;
        const tb = b.visitStartAt ? new Date(b.visitStartAt).getTime() : 0;
        return tb - ta;
      }),
    flaggedPunches: flaggedPunches.map((p) => ({
      ...p,
      latitude: p.latitude !== null ? Number(p.latitude) : null,
      longitude: p.longitude !== null ? Number(p.longitude) : null,
    })),
    regularizations,
    fieldVisits: fieldVisits.map((fv) => ({
      ...fv,
      latitude: fv.latitude !== null ? Number(fv.latitude) : null,
      longitude: fv.longitude !== null ? Number(fv.longitude) : null,
    })),
    monthlyRecords,
    canApprove: isManagerOrHr(actor),
    canAdminEdit: isHrAdmin(actor),
  };
}

/**
 * Clean read interface for Phase 5 HR Analytics & Reports (Attendance, Flags, Regs, OT, Field Visits, Face aggregate).
 * Aggregate face stats only — zero raw biometric vectors returned.
 */
export async function getAttendanceAnalyticsFeed(
  actor: HrmActor,
  params: { from: Date; to: Date; employeeIds?: string[] }
) {
  const scope = employeeScopeWhere(actor);
  const empWhere = {
    ...scope,
    ...(params.employeeIds && params.employeeIds.length > 0 ? { id: { in: params.employeeIds } } : {}),
  };

  const [records, flags, regularizations, fieldVisits, punches, empFaceCounts] = await Promise.all([
    prisma.attendanceRecord.findMany({
      where: { date: { gte: params.from, lte: params.to }, employee: empWhere },
      select: {
        id: true,
        employeeId: true,
        date: true,
        status: true,
        workMinutes: true,
        overtimeMinutes: true,
        overtimeApproved: true,
        overtimeRejectedAt: true,
        shiftId: true,
        shift: {
          select: {
            name: true,
            overtimeMultiplier: true,
            fullDayHours: true,
            hourlyRateDivisorHours: true,
          },
        },
        employee: {
          select: {
            empCode: true,
            fullName: true,
            departmentId: true,
            department: { select: { name: true } },
            workLocation: { select: { name: true } },
            reportingManagerId: true,
            salaryStructures: { where: { isCurrent: true }, take: 1, select: { grossMonthly: true } },
          },
        },
      },
      orderBy: { date: "asc" },
    }),
    prisma.attendanceFlag.findMany({
      where: { createdAt: { gte: params.from, lte: params.to }, employee: empWhere },
      select: {
        id: true,
        employeeId: true,
        code: true,
        severity: true,
        status: true,
        createdAt: true,
        employee: { select: { empCode: true, fullName: true, workLocation: { select: { name: true } } } },
      },
    }),
    prisma.attendanceRegularization.findMany({
      where: { createdAt: { gte: params.from, lte: params.to }, employee: empWhere },
      select: {
        id: true,
        requestType: true,
        status: true,
        createdAt: true,
        reviewedAt: true,
      },
    }),
    prisma.fieldVisit.findMany({
      where: { visitDate: { gte: params.from, lte: params.to }, employee: empWhere },
      select: {
        id: true,
        employeeId: true,
        visitDate: true,
        checkInAt: true,
        latitude: true,
        longitude: true,
        address: true,
        purpose: true,
        customerId: true,
        customer: { select: { id: true, companyName: true, billingCity: true } },
        employee: { select: { empCode: true, fullName: true } },
      },
      take: 250,
    }),
    prisma.attendancePunch.findMany({
      where: { serverTimestamp: { gte: params.from, lte: params.to }, employee: empWhere },
      select: {
        faceMatchScore: true,
        livenessPassed: true,
        isFlagged: true,
      },
    }),
    prisma.employee.groupBy({
      by: ["faceStatus"],
      where: { ...empWhere, deletedAt: null, status: { not: EmployeeStatus.EXITED } },
      _count: { _all: true },
    }),
  ]);

  const totalPunches = punches.length;
  const matchedPunches = punches.filter((p) => p.faceMatchScore !== null && p.faceMatchScore >= 0.5 && p.livenessPassed).length;
  const mismatchedPunches = punches.filter((p) => p.faceMatchScore !== null && p.faceMatchScore < 0.5).length;
  const multiRetryPunches = punches.filter((p) => p.isFlagged).length;
  const notEnrolledCount = empFaceCounts.find((g) => g.faceStatus === "NOT_ENROLLED")?._count._all ?? 0;

  return {
    records: records.map((r) => {
      const gross = Number(r.employee.salaryStructures[0]?.grossMonthly ?? 25000);
      const mult = Number(r.shift?.overtimeMultiplier ?? 2);
      const divisorHrs = Math.max(
        1,
        Number(r.shift?.hourlyRateDivisorHours ?? r.shift?.fullDayHours ?? 8)
      );
      const otHours = Math.round((r.overtimeMinutes / 60) * 100) / 100;
      const estimatedOtCost = Math.round(otHours * (gross / 26 / divisorHrs) * mult * 100) / 100;
      return {
        id: r.id,
        employeeId: r.employeeId,
        empCode: r.employee.empCode,
        employeeName: r.employee.fullName,
        departmentName: r.employee.department?.name ?? "Unassigned",
        locationName: r.employee.workLocation?.name ?? "Unassigned",
        reportingManagerId: r.employee.reportingManagerId,
        date: r.date.toISOString().slice(0, 10),
        status: r.status,
        isLate: r.status === AttendanceStatus.LATE,
        workHours: Math.round((r.workMinutes / 60) * 100) / 100,
        overtimeMinutes: r.overtimeMinutes,
        overtimeHours: otHours,
        overtimeApproved: r.overtimeApproved,
        overtimeRejectedAt: r.overtimeRejectedAt,
        shiftName: r.shift?.name ?? "General",
        estimatedOtCost,
      };
    }),
    flags: flags.map((f) => ({
      id: f.id,
      employeeId: f.employeeId,
      empCode: f.employee.empCode,
      employeeName: f.employee.fullName,
      locationName: f.employee.workLocation?.name ?? "Default",
      code: f.code,
      severity: f.severity,
      status: f.status,
    })),
    regularizations: regularizations.map((reg) => ({
      id: reg.id,
      requestType: reg.requestType,
      status: reg.status,
      approvalHours:
        reg.reviewedAt
          ? Math.round(((reg.reviewedAt.getTime() - reg.createdAt.getTime()) / 3_600_000) * 10) / 10
          : null,
    })),
    fieldVisits: fieldVisits.map((fv) => ({
      id: fv.id,
      employeeId: fv.employeeId,
      empCode: fv.employee.empCode,
      employeeName: fv.employee.fullName,
      customerId: fv.customerId,
      customerName: fv.customer?.companyName ?? "Walk-in / Prospect",
      city: fv.customer?.billingCity ?? "Ahmedabad",
      visitDate: fv.visitDate.toISOString().slice(0, 10),
      latitude: fv.latitude !== null ? Number(fv.latitude) : null,
      longitude: fv.longitude !== null ? Number(fv.longitude) : null,
      address: fv.address,
      purpose: fv.purpose,
    })),
    faceAggregate: {
      totalPunches,
      successRatePct: totalPunches > 0 ? Math.round((matchedPunches / totalPunches) * 10000) / 100 : 100,
      mismatchRatePct: totalPunches > 0 ? Math.round((mismatchedPunches / totalPunches) * 10000) / 100 : 0,
      retryRatePct: totalPunches > 0 ? Math.round((multiRetryPunches / totalPunches) * 10000) / 100 : 0,
      notEnrolledCount,
    },
  };
}
