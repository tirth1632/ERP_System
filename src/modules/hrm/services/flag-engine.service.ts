import {
  ApprovalStatus,
  AttendanceFlagStatus,
  AttendanceStatus,
  FlagGroup,
  FlagSeverity,
  FlagStatus,
  HrmRole,
  Prisma,
} from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import {
  ALL_FLAG_RULES,
  EvaluatedFlag,
  evaluateFlagRules,
  FlagEvaluationContext,
  FlagRuleOverride,
  FlagThresholds,
  getDefaultRuleConfigs,
  RuntimeRuleOverrideMap,
} from "@/modules/hrm/attendance/flags";
import {
  canAccessEmployeeById,
  employeeScopeWhere,
  HrmActor,
} from "@/modules/hrm/rbac";
import {
  findBestOtherEmployeeMatch,
  getOrCreateAttendanceSettings,
} from "@/modules/hrm/services/face.service";
import { buildRegularizationExclusionWhere } from "@/modules/hrm/attendance/regularizations/rules";
import { getIstDateParts } from "@/modules/hrm/services/shift-attendance.service";

export const FLAG_REASON_CODES = [
  { code: "VERIFIED_IN_PERSON", label: "Verified in person with employee / supervisor" },
  { code: "GPS_DRIFT_CONFIRMED", label: "Confirmed indoor GPS drift / poor signal" },
  { code: "APPROVED_CLIENT_VISIT", label: "Approved field / client site visit" },
  { code: "LIGHTING_OR_CAMERA_GLITCH", label: "Temporary lighting or camera issue" },
  { code: "APPROVED_SHIFT_CHANGE", label: "Pre-approved shift or overtime adjustment" },
  { code: "COMPANY_APPROVED_DEVICE", label: "Company-approved replacement or kiosk device" },
  { code: "POLICY_VIOLATION", label: "Confirmed attendance policy violation" },
  { code: "PROXY_OR_SPOOF_CONFIRMED", label: "Confirmed proxy punch or GPS/clock spoofing" },
  { code: "OTHER", label: "Other (specified in comment)" },
] as const;

let rulesSeededOnce = false;

export async function ensureDefaultFlagRulesSeeded() {
  if (!rulesSeededOnce) {
    const existing = await prisma.attendanceFlagRuleConfig.findMany({
      select: { code: true },
    });
    const existingSet = new Set(existing.map((r) => r.code));
    const missing = getDefaultRuleConfigs().filter((r) => !existingSet.has(r.code));
    if (missing.length > 0) {
      await prisma.attendanceFlagRuleConfig.createMany({
        data: missing.map((r) => ({
          code: r.code,
          group: r.group as FlagGroup,
          name: r.name,
          description: r.description,
          enabled: r.enabled,
          severity: r.defaultSeverity as FlagSeverity,
          thresholds: r.thresholds as Prisma.InputJsonValue,
        })),
        skipDuplicates: true,
      });
    }
    rulesSeededOnce = true;
  }
}

export async function listRuleConfigs() {
  await ensureDefaultFlagRulesSeeded();
  const rows = await prisma.attendanceFlagRuleConfig.findMany({
    orderBy: [{ group: "asc" }, { severity: "asc" }, { code: "asc" }],
  });
  return rows;
}

export async function loadRuntimeRuleOverrides(): Promise<RuntimeRuleOverrideMap> {
  const rows = await listRuleConfigs();
  const map: RuntimeRuleOverrideMap = {};
  for (const r of rows) {
    map[r.code] = {
      enabled: r.enabled,
      severity: r.severity,
      thresholds: (r.thresholds as FlagThresholds) || {},
      locationOverrides:
        (r.locationOverrides as Record<string, FlagRuleOverride> | null) ?? undefined,
      shiftOverrides:
        (r.shiftOverrides as Record<string, FlagRuleOverride> | null) ?? undefined,
    };
  }
  return map;
}

export async function recomputePayrollBlockedForRecord(
  attendanceRecordId: string | null | undefined,
  db: Prisma.TransactionClient | typeof prisma = prisma
) {
  if (!attendanceRecordId) return false;
  const blockingCount = await db.attendanceFlag.count({
    where: {
      attendanceRecordId,
      severity: FlagSeverity.HIGH,
      status: { in: [AttendanceFlagStatus.OPEN, AttendanceFlagStatus.REJECTED] },
    },
  });
  const blocked = blockingCount > 0;
  await db.attendanceRecord.update({
    where: { id: attendanceRecordId },
    data: { payrollBlocked: blocked },
  });
  return blocked;
}

export async function checkAndRaisePatternAlert(
  employeeId: string,
  patternThreshold30d = 3
) {
  const since30d = new Date(Date.now() - 30 * 24 * 3600_000);
  const mediumCount = await prisma.attendanceFlag.count({
    where: {
      employeeId,
      severity: FlagSeverity.MEDIUM,
      createdAt: { gte: since30d },
    },
  });

  if (mediumCount < patternThreshold30d) return null;

  const since7d = new Date(Date.now() - 7 * 24 * 3600_000);
  const recentAlert = await prisma.notification.findFirst({
    where: {
      type: "ATTENDANCE_PATTERN_ALERT",
      link: `/hrm/employees/${employeeId}`,
      createdAt: { gte: since7d },
    },
  });

  const breakdown = await prisma.attendanceFlag.groupBy({
    by: ["code"],
    where: {
      employeeId,
      severity: FlagSeverity.MEDIUM,
      createdAt: { gte: since30d },
    },
    _count: { code: true },
  });

  const summary = breakdown.map((b) => `${b.code} (${b._count.code})`).join(", ");

  if (!recentAlert) {
    const [emp, hrAdmins] = await Promise.all([
      prisma.employee.findUnique({
        where: { id: employeeId },
        select: { fullName: true, empCode: true },
      }),
      prisma.employee.findMany({
        where: { hrmRole: HrmRole.HR_ADMIN, userId: { not: null }, deletedAt: null },
        select: { userId: true },
      }),
    ]);

    await Promise.all([
      ...hrAdmins
        .filter((h) => h.userId)
        .map((h) =>
          prisma.notification.create({
            data: {
              userId: h.userId!,
              title: `Attendance Pattern Alert: ${emp?.fullName ?? "Employee"}`,
              message: `${emp?.fullName ?? "Employee"} (${emp?.empCode ?? ""}) accumulated ${mediumCount} Medium attendance flags in 30 days: ${summary}.`,
              type: "ATTENDANCE_PATTERN_ALERT",
              link: `/hrm/employees/${employeeId}`,
            },
          })
        ),
      logAudit({
        actorId: null,
        action: "CREATE",
        entityType: "AttendancePatternAlert",
        entityId: employeeId,
        after: { mediumCount30d: mediumCount, summary },
      }),
    ]);
  }

  return { mediumCount30d: mediumCount, summary };
}

export async function persistEvaluatedFlags(params: {
  employeeId: string;
  punchId?: string | null;
  attendanceRecordId?: string | null;
  flags: EvaluatedFlag[];
  patternThreshold30d?: number;
}) {
  if (params.flags.length === 0) return [];

  const savedIds: string[] = [];

  for (const f of params.flags) {
    if (params.punchId) {
      // De-duplicate same flag code on same punch
      const row = await prisma.attendanceFlag.upsert({
        where: {
          punchId_code: {
            punchId: params.punchId,
            code: f.code,
          },
        },
        update: {
          severity: f.severity as FlagSeverity,
          evidence: f.evidence as unknown as Prisma.InputJsonValue,
        },
        create: {
          punchId: params.punchId,
          attendanceRecordId: params.attendanceRecordId ?? null,
          employeeId: params.employeeId,
          code: f.code,
          group: f.group as FlagGroup,
          severity: f.severity as FlagSeverity,
          evidence: f.evidence as unknown as Prisma.InputJsonValue,
          status: f.status as AttendanceFlagStatus,
        },
      });
      savedIds.push(row.id);
    } else if (params.attendanceRecordId) {
      // De-duplicate record-level flag for same (attendanceRecordId, code)
      const existing = await prisma.attendanceFlag.findFirst({
        where: {
          attendanceRecordId: params.attendanceRecordId,
          code: f.code,
          punchId: null,
        },
      });
      if (existing) {
        await prisma.attendanceFlag.update({
          where: { id: existing.id },
          data: {
            severity: f.severity as FlagSeverity,
            evidence: f.evidence as unknown as Prisma.InputJsonValue,
          },
        });
        savedIds.push(existing.id);
      } else {
        const created = await prisma.attendanceFlag.create({
          data: {
            punchId: null,
            attendanceRecordId: params.attendanceRecordId,
            employeeId: params.employeeId,
            code: f.code,
            group: f.group as FlagGroup,
            severity: f.severity as FlagSeverity,
            evidence: f.evidence as unknown as Prisma.InputJsonValue,
            status: f.status as AttendanceFlagStatus,
          },
        });
        savedIds.push(created.id);
      }
    } else {
      const created = await prisma.attendanceFlag.create({
        data: {
          punchId: null,
          attendanceRecordId: null,
          employeeId: params.employeeId,
          code: f.code,
          group: f.group as FlagGroup,
          severity: f.severity as FlagSeverity,
          evidence: f.evidence as unknown as Prisma.InputJsonValue,
          status: f.status as AttendanceFlagStatus,
        },
      });
      savedIds.push(created.id);
    }
  }

  if (params.punchId) {
    const remainingOpen = await prisma.attendanceFlag.count({
      where: {
        punchId: params.punchId,
        status: AttendanceFlagStatus.OPEN,
        severity: { in: [FlagSeverity.HIGH, FlagSeverity.MEDIUM] },
      },
    });
    const anyReviewed = await prisma.attendanceFlag.count({
      where: {
        punchId: params.punchId,
        status: { in: [AttendanceFlagStatus.APPROVED, AttendanceFlagStatus.AUTO_RESOLVED] },
      },
    });
    await prisma.attendancePunch.update({
      where: { id: params.punchId },
      data: {
        isFlagged: remainingOpen > 0,
        flagReasons: params.flags.map((f) => f.code),
        flagStatus:
          remainingOpen > 0
            ? FlagStatus.PENDING
            : anyReviewed > 0
            ? FlagStatus.APPROVED
            : null,
      },
    });
  }

  if (params.attendanceRecordId) {
    await recomputePayrollBlockedForRecord(params.attendanceRecordId);
  }

  if (params.flags.some((f) => f.severity === "MEDIUM")) {
    await checkAndRaisePatternAlert(
      params.employeeId,
      params.patternThreshold30d ?? 3
    );
  }

  return savedIds;
}

export function scheduleAsync1nCheck(params: {
  employeeId: string;
  employeeName: string;
  punchId: string;
  attendanceRecordId: string | null;
  embedding: number[];
  ownScore: number;
  threshold: number;
  isFlagged: boolean;
  randomSampleRate: number;
}) {
  const shouldRun = params.isFlagged || Math.random() < params.randomSampleRate;
  if (!shouldRun || !params.embedding || params.embedding.length === 0) return;

  setImmediate(() => {
    void (async () => {
      try {
        const match = await findBestOtherEmployeeMatch(
          params.employeeId,
          params.embedding,
          params.threshold
        );
        if (
          match.matchedEmployeeId &&
          match.score >= params.threshold &&
          match.score > params.ownScore
        ) {
          const overrides = await loadRuntimeRuleOverrides();
          const emp = await prisma.employee.findUnique({
            where: { id: params.employeeId },
            select: { empGroup: true, faceStatus: true },
          });
          if (!emp) return;

          const ctx: FlagEvaluationContext = {
            phase: "ASYNC_1N",
            serverNow: new Date(),
            employee: {
              id: params.employeeId,
              empGroup: emp.empGroup,
              faceStatus: emp.faceStatus,
            },
            face: {
              matchThreshold: params.threshold,
              faceMatchScore: params.ownScore,
              otherEmployeeMatch: {
                matchedEmployeeId: match.matchedEmployeeId,
                matchedEmployeeName: match.matchedEmployeeName,
                otherScore: match.score,
                ownScore: params.ownScore,
              },
            },
          };

          const evaluated = evaluateFlagRules(ctx, {
            overrides,
            onlyCodes: ["FACE_MATCHES_OTHER_EMPLOYEE"],
          });
          if (evaluated.length > 0) {
            await persistEvaluatedFlags({
              employeeId: params.employeeId,
              punchId: params.punchId,
              attendanceRecordId: params.attendanceRecordId,
              flags: evaluated,
            });

            const hrUsers = await prisma.employee.findMany({
              where: { hrmRole: HrmRole.HR_ADMIN, userId: { not: null }, deletedAt: null },
              select: { userId: true },
            });
            await Promise.all(
              hrUsers
                .filter((h) => h.userId)
                .map((h) =>
                  prisma.notification.create({
                    data: {
                      userId: h.userId!,
                      title: `1:N Identity Mismatch: ${params.employeeName}`,
                      message: `Background 1:N biometric check matched ${match.matchedEmployeeName ?? match.matchedEmployeeId} (${match.score.toFixed(2)}) > own score (${params.ownScore.toFixed(2)}).`,
                      type: "BIOMETRIC_ALERT",
                      link: "/hrm?tab=attendance",
                    },
                  })
                )
            );
          }
        }
      } catch {
        // Background job errors never crash punch flow
      }
    })();
  });
}

function parseHHMM(hhmm: string): { h: number; m: number } {
  const [h, m] = hhmm.split(":").map(Number);
  return { h: h || 0, m: m || 0 };
}

export async function runEndOfShiftJobs(now = new Date()) {
  const settings = await getOrCreateAttendanceSettings();
  const overrides = await loadRuntimeRuleOverrides();
  const waitRule = overrides["MISSING_CHECKOUT"];
  const waitHours = Number(waitRule?.thresholds?.hoursAfterShiftEnd ?? 4);

  const windowStart = new Date(now.getTime() - 48 * 3600_000);
  const openRecords = await prisma.attendanceRecord.findMany({
    where: {
      date: { gte: new Date(Date.UTC(windowStart.getUTCFullYear(), windowStart.getUTCMonth(), windowStart.getUTCDate())) },
      checkInAt: { not: null },
      checkOutAt: null,
      needsRegularization: false,
    },
    include: {
      employee: {
        select: {
          id: true,
          userId: true,
          fullName: true,
          empGroup: true,
          faceStatus: true,
          workLocationId: true,
          reportingManager: { select: { userId: true } },
        },
      },
      shift: true,
      flags: { where: { code: "MISSING_CHECKOUT" }, select: { id: true } },
      regularizations: {
        where: { status: { not: ApprovalStatus.CANCELLED } },
        select: { id: true },
      },
    },
  });

  let flaggedMissingCheckout = 0;

  const defaultShift = await prisma.shift.findFirst({
    where: { isActive: true },
    orderBy: [{ type: "asc" }, { createdAt: "asc" }],
  });

  for (const rec of openRecords) {
    if (!rec.checkInAt) continue;
    // Never recreate MISSING_CHECKOUT if it already exists (in any status) or is already covered by Regularizations
    if (rec.flags.length > 0 || rec.regularizations.length > 0) continue;
    const shift = rec.shift ?? defaultShift ?? {
      id: null,
      name: "General",
      startTime: "09:30",
      endTime: "18:30",
      graceMinutes: 15,
      halfDayHours: new Prisma.Decimal(4.5),
      fullDayHours: new Prisma.Decimal(8.5),
      weeklyOffDays: [0],
      secondFourthSatOff: false,
    };

    const { h: sh, m: sm } = parseHHMM(shift.startTime);
    const { h: eh, m: em } = parseHHMM(shift.endTime);
    const isNightShift = eh * 60 + em < sh * 60 + sm;

    const istParts = getIstDateParts(rec.checkInAt);
    // Construct shift end in UTC by using IST date + endTime (+1 day if overnight shift checked in before midnight)
    let endDayUtcMs = Date.UTC(istParts.year, istParts.month, istParts.day, eh, em) - 330 * 60_000;
    if (isNightShift && istParts.minutesSinceMidnight >= 12 * 60) {
      endDayUtcMs += 24 * 3600_000;
    }

    const cutoffMs = endDayUtcMs + waitHours * 3600_000;
    if (now.getTime() < cutoffMs) continue;

    const ctx: FlagEvaluationContext = {
      phase: "SHIFT_END",
      serverNow: now,
      employee: {
        id: rec.employee.id,
        empGroup: rec.employee.empGroup,
        faceStatus: rec.employee.faceStatus,
      },
      timeShift: {
        shift: {
          id: shift.id,
          name: shift.name,
          startTime: shift.startTime,
          endTime: shift.endTime,
          graceMinutes: shift.graceMinutes,
          halfDayHours: Number(shift.halfDayHours),
          fullDayHours: Number(shift.fullDayHours),
          weeklyOffDays: Array.isArray(shift.weeklyOffDays)
            ? (shift.weeklyOffDays as number[])
            : [0],
          secondFourthSatOff: shift.secondFourthSatOff,
        },
        firstCheckInAt: rec.checkInAt,
        lastCheckOutAt: rec.checkOutAt,
        workMinutesToday: rec.workMinutes,
        overtimeMinutesToday: rec.overtimeMinutes,
        overtimeApproved: rec.overtimeApproved,
        isEndOfShiftCheck: true,
      },
      policy: {
        hasOpenRegularizationToday: rec.regularizations.length > 0,
      },
    };

    const flags = evaluateFlagRules(ctx, {
      overrides,
      locationId: rec.employee.workLocationId,
      shiftId: shift.id,
    });

    if (flags.length > 0) {
      await persistEvaluatedFlags({
        employeeId: rec.employee.id,
        attendanceRecordId: rec.id,
        flags,
        patternThreshold30d: settings.patternAlertThreshold30d,
      });

      if (flags.some((f) => f.code === "MISSING_CHECKOUT")) {
        await prisma.attendanceRecord.update({
          where: { id: rec.id },
          data: { needsRegularization: true },
        });
        flaggedMissingCheckout += 1;

        if (rec.employee.userId) {
          await prisma.notification.create({
            data: {
              userId: rec.employee.userId,
              title: "Missing Check-Out — Regularization Needed",
              message: `No check-out was found after your shift on ${rec.date.toISOString().slice(0, 10)}. Please submit an attendance regularization request.`,
              type: "ATTENDANCE_MISSING_CHECKOUT",
              link: "/hrm?tab=attendance",
            },
          });
        }
      }
    }
  }

  return {
    checkedRecords: openRecords.length,
    flaggedMissingCheckout,
    executedAt: now.toISOString(),
  };
}

export async function queryAttendanceFlagQueue(
  actor: HrmActor,
  filters: {
    status?: AttendanceFlagStatus | "ALL";
    severity?: FlagSeverity | "ALL";
    group?: FlagGroup | "ALL";
    code?: string;
    includeLow?: boolean;
  }
) {
  const scope = employeeScopeWhere(actor);
  const statusFilter =
    filters.status && filters.status !== "ALL"
      ? filters.status
      : AttendanceFlagStatus.OPEN;

  const coveredRegPunches = await prisma.attendanceRegularization.findMany({
    where: {
      linkedPunchId: { not: null },
      status: { not: ApprovalStatus.CANCELLED },
    },
    select: { linkedPunchId: true },
  });
  const coveredPunchIds = coveredRegPunches
    .map((r) => r.linkedPunchId)
    .filter((id): id is string => Boolean(id));
  const regExclusion = buildRegularizationExclusionWhere(coveredPunchIds);

  const where: Prisma.AttendanceFlagWhereInput = {
    employee: scope,
    status: statusFilter,
    ...(filters.severity && filters.severity !== "ALL"
      ? { severity: filters.severity }
      : filters.includeLow
      ? {}
      : statusFilter === AttendanceFlagStatus.OPEN
      ? { severity: { in: [FlagSeverity.HIGH, FlagSeverity.MEDIUM] } }
      : {}),
    ...(filters.group && filters.group !== "ALL" ? { group: filters.group } : {}),
    code:
      filters.code &&
      filters.code !== "ALL" &&
      filters.code !== "OVERTIME_PENDING_APPROVAL"
        ? filters.code
        : { not: "OVERTIME_PENDING_APPROVAL" },
    ...regExclusion,
  };

  const since30d = new Date(Date.now() - 30 * 24 * 3600_000);
  const settings = await getOrCreateAttendanceSettings();

  const [flags, lowInfoFlags, patternGroups, sharedKiosks] = await Promise.all([
    prisma.attendanceFlag.findMany({
      where,
      include: {
        employee: {
          select: {
            id: true,
            empCode: true,
            fullName: true,
            designation: true,
            department: { select: { name: true } },
            workLocation: { select: { name: true } },
          },
        },
        punch: {
          select: {
            id: true,
            punchType: true,
            serverTimestamp: true,
            latitude: true,
            longitude: true,
            gpsAccuracyMeters: true,
            address: true,
            matchedLocationName: true,
            matchedDistanceMeters: true,
            faceMatchScore: true,
            livenessPassed: true,
            selfieUrl: true,
            deviceId: true,
            deviceInfo: true,
            isOfflineSynced: true,
          },
        },
        attendanceRecord: {
          select: {
            id: true,
            date: true,
            status: true,
            workMinutes: true,
            overtimeMinutes: true,
            overtimeApproved: true,
            needsRegularization: true,
            payrollBlocked: true,
          },
        },
        resolvedBy: { select: { id: true, fullName: true } },
      },
      orderBy: [{ status: "asc" }, { severity: "asc" }, { createdAt: "desc" }],
      take: 150,
    }),
    prisma.attendanceFlag.findMany({
      where: {
        employee: scope,
        severity: FlagSeverity.LOW,
        code: { not: "OVERTIME_PENDING_APPROVAL" },
        ...regExclusion,
      },
      include: {
        employee: { select: { id: true, empCode: true, fullName: true } },
        punch: { select: { serverTimestamp: true, matchedLocationName: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 30,
    }),
    prisma.attendanceFlag.groupBy({
      by: ["employeeId"],
      where: {
        employee: scope,
        severity: FlagSeverity.MEDIUM,
        createdAt: { gte: since30d },
      },
      _count: { id: true },
      having: {
        id: { _count: { gte: settings.patternAlertThreshold30d } },
      },
    }),
    prisma.sharedKioskDevice.findMany({
      where: { isActive: true },
      orderBy: { createdAt: "desc" },
    }),
  ]);

  const patternEmpIds = patternGroups.map((p) => p.employeeId);
  const patternEmployees =
    patternEmpIds.length > 0
      ? await prisma.employee.findMany({
          where: { id: { in: patternEmpIds } },
          select: { id: true, fullName: true, empCode: true, department: { select: { name: true } } },
        })
      : [];
  const patternEmpMap = new Map(patternEmployees.map((e) => [e.id, e]));

  const patternAlerts = patternGroups.map((pg) => ({
    employeeId: pg.employeeId,
    fullName: patternEmpMap.get(pg.employeeId)?.fullName ?? "Employee",
    empCode: patternEmpMap.get(pg.employeeId)?.empCode ?? "",
    department: patternEmpMap.get(pg.employeeId)?.department?.name ?? null,
    mediumFlagCount30d: pg._count.id,
  }));

  const deviceIds = Array.from(
    new Set(flags.map((f) => f.punch?.deviceId).filter((d): d is string => Boolean(d)))
  );
  const trustedDevices =
    deviceIds.length > 0
      ? await prisma.employeeDevice.findMany({
          where: { deviceId: { in: deviceIds }, isTrusted: true },
          select: { employeeId: true, deviceId: true },
        })
      : [];
  const trustedSet = new Set(
    trustedDevices.map((td) => `${td.employeeId}:${td.deviceId}`)
  );

  return {
    flags: flags.map((f) => ({
      ...f,
      createdAt: f.createdAt.toISOString(),
      resolvedAt: f.resolvedAt?.toISOString() ?? null,
      punch: f.punch
        ? {
            ...f.punch,
            serverTimestamp: f.punch.serverTimestamp.toISOString(),
            latitude: f.punch.latitude !== null ? Number(f.punch.latitude) : null,
            longitude: f.punch.longitude !== null ? Number(f.punch.longitude) : null,
            deviceTrusted: f.punch.deviceId
              ? trustedSet.has(`${f.employeeId}:${f.punch.deviceId}`)
              : true,
          }
        : null,
      attendanceRecord: f.attendanceRecord
        ? {
            ...f.attendanceRecord,
            date: f.attendanceRecord.date.toISOString(),
          }
        : null,
    })),
    lowInfoFlags: lowInfoFlags.map((lf) => ({
      ...lf,
      createdAt: lf.createdAt.toISOString(),
    })),
    patternAlerts,
    sharedKiosks,
    reasonCodes: FLAG_REASON_CODES,
    availableCodes: ALL_FLAG_RULES.filter(
      (r) => r.code !== "OVERTIME_PENDING_APPROVAL"
    ).map((r) => ({
      code: r.code,
      name: r.name,
      group: r.group,
    })),
  };
}

export async function resolveAttendanceFlag(
  actor: HrmActor,
  input: {
    flagId: string;
    decision: "APPROVE" | "REJECT";
    reasonCode: string;
    comment: string;
  },
  request?: Request
) {
  const flag = await prisma.attendanceFlag.findUnique({
    where: { id: input.flagId },
    include: {
      employee: { select: { id: true, userId: true, fullName: true } },
    },
  });
  if (!flag) {
    throw new Error("NOT_FOUND");
  }

  const allowed = await canAccessEmployeeById(actor, flag.employeeId);
  if (!allowed) {
    throw new Error("FORBIDDEN");
  }

  const nextStatus =
    input.decision === "APPROVE"
      ? AttendanceFlagStatus.APPROVED
      : AttendanceFlagStatus.REJECTED;

  const updated = await prisma.$transaction(async (tx) => {
    const resFlag = await tx.attendanceFlag.update({
      where: { id: flag.id },
      data: {
        status: nextStatus,
        reasonCode: input.reasonCode.trim(),
        comment: input.comment.trim(),
        resolvedById: actor.employeeId,
        resolvedAt: new Date(),
      },
    });

    // If approving overtime flag -> mark overtimeApproved for payroll
    if (
      flag.code === "OVERTIME_PENDING_APPROVAL" &&
      input.decision === "APPROVE" &&
      flag.attendanceRecordId
    ) {
      await tx.attendanceRecord.update({
        where: { id: flag.attendanceRecordId },
        data: {
          overtimeApproved: true,
          overtimeApprovedById: actor.employeeId,
        },
      });
    }

    // Update punch legacy flag status if linked
    if (flag.punchId) {
      const remainingOpen = await tx.attendanceFlag.count({
        where: {
          punchId: flag.punchId,
          status: AttendanceFlagStatus.OPEN,
          severity: { in: [FlagSeverity.HIGH, FlagSeverity.MEDIUM] },
        },
      });
      await tx.attendancePunch.update({
        where: { id: flag.punchId },
        data: {
          flagStatus:
            input.decision === "REJECT"
              ? FlagStatus.REJECTED
              : remainingOpen === 0
              ? FlagStatus.APPROVED
              : FlagStatus.PENDING,
          reviewedById: actor.employeeId,
          reviewComment: `[${input.reasonCode}] ${input.comment.trim()}`,
          reviewedAt: new Date(),
        },
      });
    }

    // Rejecting a core attendance punch flag rejects day status unless it's only OT/advisory
    const nonDayRejectCodes = new Set([
      "OVERTIME_PENDING_APPROVAL",
      "MANUAL_EDIT_BY_ADMIN",
      "STALE_ENROLLMENT",
      "NEW_DEVICE",
      "ROOTED_OR_EMULATOR",
    ]);
    if (
      flag.attendanceRecordId &&
      input.decision === "REJECT" &&
      !nonDayRejectCodes.has(flag.code)
    ) {
      await tx.attendanceRecord.update({
        where: { id: flag.attendanceRecordId },
        data: {
          status: AttendanceStatus.ABSENT,
          remarks: `Flag ${flag.code} rejected (${input.reasonCode}): ${input.comment.trim()}`,
        },
      });
    }

    await recomputePayrollBlockedForRecord(flag.attendanceRecordId, tx);
    return resFlag;
  });

  if (flag.employee.userId) {
    await prisma.notification.create({
      data: {
        userId: flag.employee.userId,
        title: `Attendance Flag ${nextStatus}: ${flag.code}`,
        message: `${flag.code} was ${nextStatus.toLowerCase()} (${input.reasonCode}): ${input.comment.trim()}`,
        type: "ATTENDANCE_FLAG_REVIEWED",
        link: `/hrm/employees/${flag.employeeId}`,
      },
    });
  }

  await logAudit({
    actorId: actor.user.id,
    action: "UPDATE",
    entityType: "AttendanceFlag",
    entityId: flag.id,
    before: { status: flag.status, code: flag.code },
    after: {
      status: updated.status,
      reasonCode: updated.reasonCode,
      comment: updated.comment,
    },
    request,
  });

  return updated;
}

export async function getWeeklyFlagSummaryReport(actor: HrmActor, days = 7) {
  const scope = employeeScopeWhere(actor);
  const since = new Date(Date.now() - days * 24 * 3600_000);

  const flags = await prisma.attendanceFlag.findMany({
    where: {
      employee: scope,
      createdAt: { gte: since },
    },
    include: {
      employee: {
        select: {
          id: true,
          empCode: true,
          fullName: true,
          workLocation: { select: { name: true } },
        },
      },
      punch: {
        select: { matchedLocationName: true },
      },
    },
  });

  const byCodeMap = new Map<
    string,
    {
      code: string;
      group: FlagGroup;
      total: number;
      open: number;
      approved: number;
      rejected: number;
      infoOrAuto: number;
    }
  >();

  const byEmpMap = new Map<
    string,
    {
      employeeId: string;
      fullName: string;
      empCode: string;
      total: number;
      high: number;
      medium: number;
      low: number;
    }
  >();

  const byLocMap = new Map<string, { location: string; total: number; open: number }>();

  for (const f of flags) {
    const codeRow = byCodeMap.get(f.code) ?? {
      code: f.code,
      group: f.group,
      total: 0,
      open: 0,
      approved: 0,
      rejected: 0,
      infoOrAuto: 0,
    };
    codeRow.total += 1;
    if (f.status === "OPEN") codeRow.open += 1;
    else if (f.status === "APPROVED") codeRow.approved += 1;
    else if (f.status === "REJECTED") codeRow.rejected += 1;
    else codeRow.infoOrAuto += 1;
    byCodeMap.set(f.code, codeRow);

    const empRow = byEmpMap.get(f.employeeId) ?? {
      employeeId: f.employeeId,
      fullName: f.employee.fullName,
      empCode: f.employee.empCode,
      total: 0,
      high: 0,
      medium: 0,
      low: 0,
    };
    empRow.total += 1;
    if (f.severity === "HIGH") empRow.high += 1;
    else if (f.severity === "MEDIUM") empRow.medium += 1;
    else empRow.low += 1;
    byEmpMap.set(f.employeeId, empRow);

    const locName =
      f.punch?.matchedLocationName || f.employee.workLocation?.name || "Unassigned / Outside";
    const locRow = byLocMap.get(locName) ?? { location: locName, total: 0, open: 0 };
    locRow.total += 1;
    if (f.status === "OPEN") locRow.open += 1;
    byLocMap.set(locName, locRow);
  }

  const byType = Array.from(byCodeMap.values())
    .map((r) => {
      const reviewed = r.approved + r.rejected;
      const approveRate = reviewed > 0 ? Math.round((r.approved / reviewed) * 100) : null;
      const rejectRate = reviewed > 0 ? Math.round((r.rejected / reviewed) * 100) : null;
      let tuningSuggestion: string | null = null;
      if (reviewed >= 3 && approveRate !== null && approveRate >= 80) {
        tuningSuggestion = `High approval rate (${approveRate}%) — consider loosening threshold or lowering severity.`;
      } else if (reviewed >= 3 && rejectRate !== null && rejectRate >= 80) {
        tuningSuggestion = `High rejection rate (${rejectRate}%) — rule is catching real violations cleanly.`;
      } else if (r.total >= 5 && r.open >= 4) {
        tuningSuggestion = `Queue backlog (${r.open} open) — review threshold or assign reviewers.`;
      }
      return {
        ...r,
        approveRate,
        rejectRate,
        tuningSuggestion,
      };
    })
    .sort((a, b) => b.total - a.total);

  return {
    days,
    totalFlags: flags.length,
    byType,
    byEmployee: Array.from(byEmpMap.values()).sort((a, b) => b.total - a.total),
    byLocation: Array.from(byLocMap.values()).sort((a, b) => b.total - a.total),
  };
}
