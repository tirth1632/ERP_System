import path from "path";
import {
  ApprovalStatus,
  AttendanceFlagStatus,
  AttendanceStatus,
  FlagStatus,
  HrmRole,
  Prisma,
  RegularizationRequestType,
} from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { getStorageProvider } from "@/lib/storage";
import {
  canActorApproveRegularization,
  checkMonthlyRegularizationCap,
  checkRegularizationWindow,
  isPayrollMonthLocked,
  recalculateAttendanceAfterRegularization,
  REGULARIZATION_REJECTION_REASONS,
  REGULARIZATION_REQUEST_TYPES,
  RegularizationRequestTypeKey,
  shouldAutoEscalatePendingRequest,
} from "@/modules/hrm/attendance/regularizations/rules";
import {
  employeeScopeWhere,
  HrmActor,
  isHrAdmin,
  isManagerOrHr,
} from "@/modules/hrm/rbac";
import { getOrCreateAttendanceSettings } from "@/modules/hrm/services/face.service";
import { recomputePayrollBlockedForRecord } from "@/modules/hrm/services/flag-engine.service";
import { creditCompOffFromWork } from "@/modules/hrm/services/leave.service";
import {
  getIstDateParts,
  ShiftRule,
} from "@/modules/hrm/services/shift-attendance.service";

export { REGULARIZATION_REJECTION_REASONS, REGULARIZATION_REQUEST_TYPES };

function toShiftRule(
  shift: {
    startTime: string;
    endTime: string;
    graceMinutes: number;
    halfDayHours: Prisma.Decimal;
    fullDayHours: Prisma.Decimal;
    weeklyOffDays: Prisma.JsonValue;
    secondFourthSatOff: boolean;
    overtimeEligible: boolean;
    overtimeMultiplier: Prisma.Decimal;
  } | null
): ShiftRule {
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

function parseOptionalTimeIst(dateStr: string, timeStr?: string | null): Date | null {
  if (!timeStr || !/^\d{2}:\d{2}$/.test(timeStr.trim())) return null;
  return new Date(`${dateStr}T${timeStr.trim()}:00+05:30`);
}

export async function autoEscalateStaleRegularizations(now = new Date()) {
  const settings = await getOrCreateAttendanceSettings();
  const pendingRows = await prisma.attendanceRegularization.findMany({
    where: {
      status: ApprovalStatus.PENDING,
      approvalStage: "MANAGER_PENDING",
    },
    include: {
      employee: { select: { id: true, fullName: true, empCode: true } },
    },
  });

  const toEscalate = pendingRows.filter((row) =>
    shouldAutoEscalatePendingRequest({
      createdAt: row.createdAt,
      now,
      escalateAfterDays: settings.regularizationAutoEscalateDays,
      currentStage: row.approvalStage,
    })
  );

  if (toEscalate.length === 0) return 0;

  const hrAdmins = await prisma.employee.findMany({
    where: { hrmRole: HrmRole.HR_ADMIN, userId: { not: null }, deletedAt: null },
    select: { userId: true },
  });

  for (const row of toEscalate) {
    const nextReason = row.escalationReason
      ? `${row.escalationReason}, AUTO_ESCALATED_${settings.regularizationAutoEscalateDays}D`
      : `AUTO_ESCALATED_${settings.regularizationAutoEscalateDays}D`;

    await prisma.attendanceRegularization.update({
      where: { id: row.id },
      data: {
        requiresHrApproval: true,
        approvalStage: "HR_PENDING",
        escalatedToHrAt: now,
        escalationReason: nextReason,
      },
    });

    await Promise.all([
      ...hrAdmins
        .filter((h) => h.userId)
        .map((h) =>
          prisma.notification.create({
            data: {
              userId: h.userId!,
              title: `Auto-Escalated Regularization: ${row.employee.fullName}`,
              message: `Pending for >${settings.regularizationAutoEscalateDays} days (${row.date.toISOString().slice(0, 10)}, ${row.requestType}). Escalated to HR.`,
              type: "ATTENDANCE_REG_ESCALATED",
              link: "/hrm?tab=attendance",
            },
          })
        ),
      logAudit({
        actorId: null,
        action: "UPDATE",
        entityType: "AttendanceRegularization",
        entityId: row.id,
        before: { approvalStage: "MANAGER_PENDING", requiresHrApproval: row.requiresHrApproval },
        after: {
          approvalStage: "HR_PENDING",
          requiresHrApproval: true,
          escalationReason: nextReason,
        },
      }),
    ]);
  }

  return toEscalate.length;
}

export async function createRegularizationRequest(
  actor: HrmActor,
  input: {
    employeeId?: string;
    date: string;
    requestType: RegularizationRequestType;
    requestedStatus: AttendanceStatus;
    requestedCheckIn?: string | null;
    requestedCheckOut?: string | null;
    reason: string;
    linkedFlagId?: string | null;
    linkedPunchId?: string | null;
    attachmentBase64?: string | null;
    attachmentName?: string | null;
  },
  request?: Request
) {
  const targetId = input.employeeId || actor.employeeId;
  if (!targetId) {
    throw new Error("Employee ID required");
  }
  if (!isHrAdmin(actor) && targetId !== actor.employeeId) {
    throw new Error("FORBIDDEN");
  }

  const emp = await prisma.employee.findUnique({
    where: { id: targetId },
    include: {
      reportingManager: { select: { id: true, userId: true, fullName: true } },
    },
  });
  if (!emp) {
    throw new Error("Employee not found");
  }

  const settings = await getOrCreateAttendanceSettings();
  const now = new Date();
  const dateObj = new Date(`${input.date}T00:00:00.000Z`);
  if (Number.isNaN(dateObj.getTime())) {
    throw new Error("Invalid regularization date");
  }

  const winCheck = checkRegularizationWindow({
    requestDate: dateObj,
    now,
    windowDays: settings.regularizationWindowDays,
  });
  if (winCheck.isFutureDate) {
    throw new Error("Cannot request regularization for a future date.");
  }

  const monthStart = new Date(
    Date.UTC(dateObj.getUTCFullYear(), dateObj.getUTCMonth(), 1)
  );
  const nextMonthStart = new Date(
    Date.UTC(dateObj.getUTCFullYear(), dateObj.getUTCMonth() + 1, 1)
  );

  const [existingSameMonthCount, duplicatePending, existingRecord] =
    await Promise.all([
      prisma.attendanceRegularization.count({
        where: {
          employeeId: targetId,
          date: { gte: monthStart, lt: nextMonthStart },
          status: { not: ApprovalStatus.CANCELLED },
        },
      }),
      prisma.attendanceRegularization.findFirst({
        where: {
          employeeId: targetId,
          date: dateObj,
          requestType: input.requestType,
          status: ApprovalStatus.PENDING,
        },
      }),
      prisma.attendanceRecord.findUnique({
        where: { employeeId_date: { employeeId: targetId, date: dateObj } },
      }),
    ]);

  if (duplicatePending) {
    throw new Error(
      `A pending ${input.requestType} regularization request already exists for ${input.date}.`
    );
  }

  const capCheck = checkMonthlyRegularizationCap({
    requestsInSameMonthCount: existingSameMonthCount,
    monthlyCap: settings.regularizationMonthlyCap,
  });

  const isRequesterHead = emp.hrmRole === HrmRole.MANAGER || emp.hrmRole === HrmRole.HR_ADMIN;
  const requiresHrApproval = winCheck.isOverWindow || capCheck.isOverCap || isRequesterHead;
  const escalationReasons: string[] = [];
  if (isRequesterHead) {
    escalationReasons.push("HEAD_REQUEST_REQUIRES_ADMIN");
  }
  if (winCheck.isOverWindow) {
    escalationReasons.push(
      `OVER_WINDOW (${winCheck.daysBack}d > ${settings.regularizationWindowDays}d)`
    );
  }
  if (capCheck.isOverCap) {
    escalationReasons.push(
      `OVER_MONTHLY_CAP (${existingSameMonthCount + 1} > ${settings.regularizationMonthlyCap})`
    );
  }

  // Handle optional file attachment securely behind local/S3 StorageProvider
  let attachmentUrl: string | null = null;
  if (input.attachmentBase64) {
    const cleanB64 = input.attachmentBase64.includes(",")
      ? input.attachmentBase64.split(",", 2)[1]
      : input.attachmentBase64;
    const buf = Buffer.from(cleanB64, "base64");
    if (buf.byteLength > 3 * 1024 * 1024) {
      throw new Error("Attachment exceeds 3 MB size limit.");
    }
    const ext = path
      .extname(input.attachmentName || "proof.jpg")
      .toLowerCase();
    const safeExt = [".pdf", ".png", ".jpg", ".jpeg", ".webp"].includes(ext)
      ? ext
      : ".jpg";
    const stored = await getStorageProvider().save(
      `hrm/employees/${targetId}/regularizations`,
      `reg-${Date.now()}${safeExt}`,
      buf
    );
    attachmentUrl = stored.url;
  }

  // Link explicit flag or auto-link open MISSING_CHECKOUT / punch flag on this date
  let linkedFlagId = input.linkedFlagId || null;
  if (!linkedFlagId && input.linkedPunchId) {
    const punchFlag = await prisma.attendanceFlag.findFirst({
      where: {
        punchId: input.linkedPunchId,
        status: AttendanceFlagStatus.OPEN,
      },
      orderBy: { severity: "asc" },
    });
    linkedFlagId = punchFlag?.id ?? null;
  }
  if (!linkedFlagId && existingRecord) {
    const recFlag = await prisma.attendanceFlag.findFirst({
      where: {
        attendanceRecordId: existingRecord.id,
        status: AttendanceFlagStatus.OPEN,
      },
      orderBy: { severity: "asc" },
    });
    linkedFlagId = recFlag?.id ?? null;
  }

  const initialStage =
    !requiresHrApproval && emp.reportingManagerId ? "MANAGER_PENDING" : "HR_PENDING";

  const reg = await prisma.attendanceRegularization.create({
    data: {
      employeeId: targetId,
      attendanceId: existingRecord?.id ?? null,
      date: dateObj,
      requestType: input.requestType,
      requestedStatus: input.requestedStatus,
      requestedCheckIn: parseOptionalTimeIst(input.date, input.requestedCheckIn),
      requestedCheckOut: parseOptionalTimeIst(input.date, input.requestedCheckOut),
      originalStatus: existingRecord?.status ?? null,
      originalCheckIn: existingRecord?.checkInAt ?? null,
      originalCheckOut: existingRecord?.checkOutAt ?? null,
      reason: input.reason.trim(),
      attachmentUrl,
      linkedFlagId,
      linkedPunchId: input.linkedPunchId ?? null,
      status: ApprovalStatus.PENDING,
      approvalStage: initialStage,
      requiresHrApproval,
      isOverWindow: winCheck.isOverWindow,
      isOverCap: capCheck.isOverCap,
      escalationReason:
        escalationReasons.length > 0 ? escalationReasons.join("; ") : null,
      approverId: emp.reportingManagerId,
    },
  });

  // Notify Manager (+ HR if over window or monthly cap)
  const notifyUserIds = new Set<string>();
  if (emp.reportingManager?.userId) notifyUserIds.add(emp.reportingManager.userId);
  if (requiresHrApproval) {
    const hrUsers = await prisma.employee.findMany({
      where: { hrmRole: HrmRole.HR_ADMIN, userId: { not: null }, deletedAt: null },
      select: { userId: true },
    });
    for (const h of hrUsers) {
      if (h.userId) notifyUserIds.add(h.userId);
    }
  }

  await Promise.all([
    ...Array.from(notifyUserIds).map((uid) =>
      prisma.notification.create({
        data: {
          userId: uid,
          title: `Regularization Request: ${emp.fullName}`,
          message: `${emp.fullName} requested ${input.requestType} (${input.requestedStatus}) for ${input.date}${requiresHrApproval ? ` [HR Approval Required: ${escalationReasons.join(", ")}]` : ""}.`,
          type: "ATTENDANCE_REG",
          link: "/hrm?tab=attendance",
        },
      })
    ),
    logAudit({
      actorId: actor.user.id,
      action: "CREATE",
      entityType: "AttendanceRegularization",
      entityId: reg.id,
      after: {
        employeeId: targetId,
        date: input.date,
        requestType: input.requestType,
        requestedStatus: input.requestedStatus,
        requiresHrApproval,
        escalationReason: reg.escalationReason,
        linkedFlagId,
      },
      request,
    }),
  ]);

  return reg;
}

export async function cancelRegularizationRequest(
  actor: HrmActor,
  id: string,
  request?: Request
) {
  const reg = await prisma.attendanceRegularization.findUnique({
    where: { id },
  });
  if (!reg) throw new Error("NOT_FOUND");
  if (!isHrAdmin(actor) && reg.employeeId !== actor.employeeId) {
    throw new Error("FORBIDDEN");
  }
  if (reg.status !== ApprovalStatus.PENDING) {
    throw new Error("Only pending regularization requests can be cancelled.");
  }

  const updated = await prisma.attendanceRegularization.update({
    where: { id: reg.id },
    data: {
      status: ApprovalStatus.CANCELLED,
      approvalStage: "COMPLETED",
      reviewedAt: new Date(),
    },
  });

  await logAudit({
    actorId: actor.user.id,
    action: "UPDATE",
    entityType: "AttendanceRegularization",
    entityId: reg.id,
    before: { status: reg.status },
    after: { status: ApprovalStatus.CANCELLED },
    request,
  });

  return updated;
}

export async function reviewRegularizationRequest(
  actor: HrmActor,
  input: {
    id: string;
    decision: "APPROVE" | "REJECT";
    reasonCode?: string;
    comment?: string;
  },
  request?: Request
): Promise<{
  outcome: "APPROVED" | "ESCALATED_TO_HR" | "REJECTED";
  record: unknown;
}> {
  const reg = await prisma.attendanceRegularization.findUnique({
    where: { id: input.id },
    include: {
      employee: {
        include: {
          shift: true,
        },
      },
    },
  });
  if (!reg) throw new Error("NOT_FOUND");
  if (reg.status !== ApprovalStatus.PENDING) {
    throw new Error(`Request is already ${reg.status}.`);
  }

  const authCheck = canActorApproveRegularization({
    actorUserId: actor.user.id,
    actorEmployeeId: actor.employeeId,
    actorRole: actor.user.roleCode || actor.user.role,
    actorHrmRole: actor.hrmRole,
    actorDepartmentId: actor.departmentId,
    actorActingDepartmentIds: actor.actingDepartmentIds,
    actorActingForHeadIds: actor.actingForHeadEmployeeIds,
    requesterEmployeeId: reg.employeeId,
    requesterUserId: reg.employee.userId,
    reportingManagerId: reg.employee.reportingManagerId,
    requesterDepartmentId: reg.employee.departmentId,
    requesterHrmRole: reg.employee.hrmRole,
    approvalStage: reg.approvalStage,
    requiresHrApproval: reg.requiresHrApproval,
  });
  if (!authCheck.allowed) {
    throw new Error(authCheck.reason || "FORBIDDEN");
  }

  // Block approval when payroll for that month is locked
  const istParts = getIstDateParts(reg.date);
  const regMonth = istParts.month + 1;
  const regYear = istParts.year;
  const payrollRun = await prisma.payrollRun.findUnique({
    where: {
      month_year_cycleKey: { month: regMonth, year: regYear, cycleKey: "REGULAR" },
    },
    select: { status: true, lockedAt: true },
  });

  if (input.decision === "APPROVE" && isPayrollMonthLocked(payrollRun)) {
    throw new Error(
      `PAYROLL_LOCKED: Payroll for ${String(regMonth).padStart(2, "0")}/${regYear} is locked. Regularization cannot be approved.`
    );
  }

  const now = new Date();
  const commentText = input.comment?.trim() || null;

  // Reject flow (requires reasonCode)
  if (input.decision === "REJECT") {
    if (!input.reasonCode?.trim()) {
      throw new Error("A rejection reason code is required.");
    }

    const updated = await prisma.attendanceRegularization.update({
      where: { id: reg.id },
      data: {
        status: ApprovalStatus.REJECTED,
        approvalStage: "COMPLETED",
        approverId: actor.employeeId,
        approverComment: commentText,
        rejectionReasonCode: input.reasonCode.trim(),
        reviewedAt: now,
      },
    });

    if (reg.employee.userId) {
      await prisma.notification.create({
        data: {
          userId: reg.employee.userId,
          title: "Regularization Rejected",
          message: `Your regularization request for ${reg.date.toISOString().slice(0, 10)} was rejected (${input.reasonCode}): ${commentText || "See details"}.`,
          type: "ATTENDANCE_REG_REVIEWED",
          link: `/hrm/employees/${reg.employeeId}`,
        },
      });
    }

    await logAudit({
      actorId: actor.user.id,
      action: "UPDATE",
      entityType: "AttendanceRegularization",
      entityId: reg.id,
      before: { status: reg.status, approvalStage: reg.approvalStage },
      after: {
        status: ApprovalStatus.REJECTED,
        rejectionReasonCode: input.reasonCode.trim(),
        comment: commentText,
      },
      request,
    });

    return { outcome: "REJECTED", record: updated };
  }

  // Two-level approval: Level-1 Manager approves -> advances to Level-2 HR_PENDING when requiresHrApproval
  if (
    reg.approvalStage === "MANAGER_PENDING" &&
    reg.requiresHrApproval &&
    !isHrAdmin(actor)
  ) {
    const escalated = await prisma.attendanceRegularization.update({
      where: { id: reg.id },
      data: {
        approvalStage: "HR_PENDING",
        managerApprovedById: actor.employeeId,
        managerApprovedAt: now,
        managerComment: commentText || "Approved by Reporting Manager; forwarded to HR",
      },
    });

    const hrAdmins = await prisma.employee.findMany({
      where: { hrmRole: HrmRole.HR_ADMIN, userId: { not: null }, deletedAt: null },
      select: { userId: true },
    });

    await Promise.all([
      ...hrAdmins
        .filter((h) => h.userId)
        .map((h) =>
          prisma.notification.create({
            data: {
              userId: h.userId!,
              title: `HR Approval Needed: ${reg.employee.fullName}`,
              message: `Manager approved Level 1 for ${reg.date.toISOString().slice(0, 10)} (${reg.escalationReason || "Over limit"}). Awaiting final HR approval.`,
              type: "ATTENDANCE_REG_HR_STAGE",
              link: "/hrm?tab=attendance",
            },
          })
        ),
      logAudit({
        actorId: actor.user.id,
        action: "UPDATE",
        entityType: "AttendanceRegularization",
        entityId: reg.id,
        before: { approvalStage: "MANAGER_PENDING" },
        after: { approvalStage: "HR_PENDING", managerApprovedById: actor.employeeId },
        request,
      }),
    ]);

    return { outcome: "ESCALATED_TO_HR", record: escalated };
  }

  // Final approval: recalculate attendance without modifying original punches, auto-resolve linked flags
  const txResult = await prisma.$transaction(async (tx) => {
    const existingRec = await tx.attendanceRecord.findUnique({
      where: { employeeId_date: { employeeId: reg.employeeId, date: reg.date } },
      include: { punches: { orderBy: { serverTimestamp: "asc" } } },
    });

    const dayPunches =
      existingRec?.punches ??
      (await tx.attendancePunch.findMany({
        where: {
          employeeId: reg.employeeId,
          serverTimestamp: {
            gte: new Date(reg.date.getTime() - 6 * 3600_000),
            lte: new Date(reg.date.getTime() + 24 * 3600_000),
          },
        },
        orderBy: { serverTimestamp: "asc" },
      }));

    const defaultShift = reg.employee.shift
      ? null
      : await tx.shift.findFirst({
          where: { isActive: true },
          orderBy: [{ type: "asc" }, { createdAt: "asc" }],
        });

    const recalc = recalculateAttendanceAfterRegularization({
      requestType: reg.requestType as RegularizationRequestTypeKey,
      requestedStatus: reg.requestedStatus,
      requestedCheckIn: reg.requestedCheckIn,
      requestedCheckOut: reg.requestedCheckOut,
      existingPunches: dayPunches.map((p) => ({
        punchType: p.punchType,
        serverTimestamp: p.serverTimestamp,
      })),
      shift: toShiftRule(reg.employee.shift ?? defaultShift),
      empGroup: reg.employee.empGroup,
      employmentType: reg.employee.employmentType,
    });

    const updatedRec = await tx.attendanceRecord.upsert({
      where: { employeeId_date: { employeeId: reg.employeeId, date: reg.date } },
      update: {
        status: recalc.status,
        checkInAt: recalc.firstCheckInAt ?? existingRec?.checkInAt ?? null,
        checkOutAt: recalc.lastCheckOutAt ?? existingRec?.checkOutAt ?? null,
        workMinutes: recalc.workMinutes,
        overtimeMinutes: recalc.overtimeMinutes,
        isRegularized: true,
        needsRegularization: false,
        remarks: `Regularized (${reg.requestType}): ${reg.reason}`,
      },
      create: {
        employeeId: reg.employeeId,
        date: reg.date,
        shiftId: reg.employee.shiftId,
        status: recalc.status,
        checkInAt: recalc.firstCheckInAt,
        checkOutAt: recalc.lastCheckOutAt,
        workMinutes: recalc.workMinutes,
        overtimeMinutes: recalc.overtimeMinutes,
        isRegularized: true,
        needsRegularization: false,
        remarks: `Regularized (${reg.requestType}): ${reg.reason}`,
      },
    });

    const updatedReg = await tx.attendanceRegularization.update({
      where: { id: reg.id },
      data: {
        attendanceId: updatedRec.id,
        status: ApprovalStatus.APPROVED,
        approvalStage: "COMPLETED",
        approverId: actor.employeeId,
        approverComment: commentText || "Approved",
        reviewedAt: now,
        ...(!reg.managerApprovedById
          ? { managerApprovedById: actor.employeeId, managerApprovedAt: now }
          : {}),
      },
    });

    // Auto-resolve any linked flag (and MISSING_CHECKOUT / punch flags tied to this request or date)
    if (reg.linkedFlagId) {
      await tx.attendanceFlag.updateMany({
        where: {
          id: reg.linkedFlagId,
          status: AttendanceFlagStatus.OPEN,
        },
        data: {
          status: AttendanceFlagStatus.AUTO_RESOLVED,
          resolvedById: actor.employeeId,
          resolvedAt: now,
          comment: `Auto-resolved on approval of regularization ${reg.id}`,
        },
      });
    }

    if (reg.linkedPunchId) {
      await tx.attendanceFlag.updateMany({
        where: {
          punchId: reg.linkedPunchId,
          status: AttendanceFlagStatus.OPEN,
        },
        data: {
          status: AttendanceFlagStatus.AUTO_RESOLVED,
          resolvedById: actor.employeeId,
          resolvedAt: now,
          comment: `Auto-resolved on approval of regularization ${reg.id}`,
        },
      });
      await tx.attendancePunch.update({
        where: { id: reg.linkedPunchId },
        data: {
          flagStatus: FlagStatus.APPROVED,
          reviewedById: actor.employeeId,
          reviewComment: "Regularization approved",
          reviewedAt: now,
        },
      });
    }

    await tx.attendanceFlag.updateMany({
      where: {
        attendanceRecordId: updatedRec.id,
        code: "MISSING_CHECKOUT",
        status: AttendanceFlagStatus.OPEN,
      },
      data: {
        status: AttendanceFlagStatus.AUTO_RESOLVED,
        resolvedById: actor.employeeId,
        resolvedAt: now,
        comment: `Auto-resolved on approval of regularization ${reg.id}`,
      },
    });

    await recomputePayrollBlockedForRecord(updatedRec.id, tx);

    return { existingRec, updatedRec, updatedReg };
  });

  if (reg.requestType === RegularizationRequestType.WORK_ON_HOLIDAY_OFF) {
    const existingCredit = await prisma.compOffCredit.findFirst({
      where: {
        employeeId: reg.employeeId,
        workedDate: reg.date,
        status: { not: "REVOKED" },
      },
    });
    if (!existingCredit) {
      await creditCompOffFromWork(
        actor,
        {
          employeeId: reg.employeeId,
          workedDate: reg.date.toISOString().slice(0, 10),
          days: 1,
          sourceType: "REGULARIZATION",
          attendanceRecordId: txResult.updatedRec.id,
          reason: `Worked on Holiday/Weekly Off (Regularization: ${reg.reason})`,
        },
        request
      ).catch(() => null);
    }
  }

  if (reg.employee.userId) {
    await prisma.notification.create({
      data: {
        userId: reg.employee.userId,
        title: "Regularization Approved",
        message: `Your ${reg.requestType} request for ${reg.date.toISOString().slice(0, 10)} was approved. Status updated to ${txResult.updatedRec.status} (${(txResult.updatedRec.workMinutes / 60).toFixed(1)}h).`,
        type: "ATTENDANCE_REG_REVIEWED",
        link: `/hrm/employees/${reg.employeeId}`,
      },
    });
  }

  await Promise.all([
    logAudit({
      actorId: actor.user.id,
      action: "UPDATE",
      entityType: "AttendanceRegularization",
      entityId: reg.id,
      before: { status: reg.status, approvalStage: reg.approvalStage },
      after: {
        status: ApprovalStatus.APPROVED,
        approvalStage: "COMPLETED",
        comment: commentText,
      },
      request,
    }),
    logAudit({
      actorId: actor.user.id,
      action: "UPDATE",
      entityType: "AttendanceRecord",
      entityId: txResult.updatedRec.id,
      before: txResult.existingRec
        ? {
            status: txResult.existingRec.status,
            workMinutes: txResult.existingRec.workMinutes,
            overtimeMinutes: txResult.existingRec.overtimeMinutes,
            checkInAt: txResult.existingRec.checkInAt,
            checkOutAt: txResult.existingRec.checkOutAt,
          }
        : null,
      after: {
        status: txResult.updatedRec.status,
        workMinutes: txResult.updatedRec.workMinutes,
        overtimeMinutes: txResult.updatedRec.overtimeMinutes,
        checkInAt: txResult.updatedRec.checkInAt,
        checkOutAt: txResult.updatedRec.checkOutAt,
        isRegularized: true,
        regularizationId: reg.id,
      },
      request,
    }),
  ]);

  return { outcome: "APPROVED", record: txResult.updatedReg };
}

export async function bulkApproveRegularizations(
  actor: HrmActor,
  ids: string[],
  comment?: string,
  request?: Request
) {
  let approvedCount = 0;
  let escalatedCount = 0;
  const skipped: Array<{ id: string; reason: string }> = [];

  for (const id of ids) {
    try {
      const res = await reviewRegularizationRequest(
        actor,
        { id, decision: "APPROVE", comment: comment || "Bulk approved" },
        request
      );
      if (res.outcome === "APPROVED") approvedCount += 1;
      else if (res.outcome === "ESCALATED_TO_HR") escalatedCount += 1;
    } catch (err) {
      skipped.push({ id, reason: (err as Error).message });
    }
  }

  return { approvedCount, escalatedCount, skipped };
}

export interface RegularizationQueryFilters {
  status?: ApprovalStatus | "ALL";
  fromDate?: string;
  toDate?: string;
  employeeId?: string;
  departmentId?: string;
  requestType?: RegularizationRequestType | "ALL";
}

export async function listRegularizationsDetailed(
  actor: HrmActor,
  filters: RegularizationQueryFilters = {}
) {
  await autoEscalateStaleRegularizations();

  const scope = employeeScopeWhere(actor);
  const where: Prisma.AttendanceRegularizationWhereInput = {
    employee: {
      ...scope,
      ...(filters.departmentId ? { departmentId: filters.departmentId } : {}),
    },
    ...(filters.status && filters.status !== "ALL" ? { status: filters.status } : {}),
    ...(filters.employeeId ? { employeeId: filters.employeeId } : {}),
    ...(filters.requestType && filters.requestType !== "ALL"
      ? { requestType: filters.requestType }
      : {}),
    ...(filters.fromDate || filters.toDate
      ? {
          date: {
            ...(filters.fromDate ? { gte: new Date(`${filters.fromDate}T00:00:00.000Z`) } : {}),
            ...(filters.toDate ? { lte: new Date(`${filters.toDate}T00:00:00.000Z`) } : {}),
          },
        }
      : {}),
  };

  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const since90d = new Date(now.getTime() - 90 * 86_400_000);

  const [rows, monthRows, settings] = await Promise.all([
    prisma.attendanceRegularization.findMany({
      where,
      include: {
        employee: {
          select: {
            id: true,
            userId: true,
            empCode: true,
            fullName: true,
            designation: true,
            reportingManagerId: true,
            department: { select: { id: true, name: true } },
            workLocation: { select: { id: true, name: true } },
            reportingManager: { select: { id: true, fullName: true } },
          },
        },
        approver: { select: { id: true, fullName: true } },
        linkedFlag: {
          select: {
            id: true,
            code: true,
            severity: true,
            status: true,
            evidence: true,
          },
        },
        attendance: {
          include: {
            punches: {
              orderBy: { serverTimestamp: "asc" },
            },
          },
        },
      },
      orderBy: [{ status: "asc" }, { createdAt: "desc" }],
      take: 150,
    }),
    prisma.attendanceRegularization.findMany({
      where: {
        employee: scope,
        OR: [
          { status: ApprovalStatus.PENDING },
          { reviewedAt: { gte: monthStart } },
        ],
      },
      select: {
        status: true,
        createdAt: true,
        reviewedAt: true,
      },
    }),
    getOrCreateAttendanceSettings(),
  ]);

  const empIds = Array.from(new Set(rows.map((r) => r.employeeId)));
  const historyRows =
    empIds.length > 0
      ? await prisma.attendanceRegularization.findMany({
          where: {
            employeeId: { in: empIds },
            createdAt: { gte: since90d },
          },
          select: {
            id: true,
            employeeId: true,
            date: true,
            requestType: true,
            requestedStatus: true,
            status: true,
            createdAt: true,
          },
          orderBy: { date: "desc" },
        })
      : [];

  const historyByEmp = new Map<string, typeof historyRows>();
  for (const h of historyRows) {
    const arr = historyByEmp.get(h.employeeId) ?? [];
    arr.push(h);
    historyByEmp.set(h.employeeId, arr);
  }

  const pendingCount = monthRows.filter((r) => r.status === ApprovalStatus.PENDING).length;
  const approvedThisMonth = monthRows.filter(
    (r) =>
      r.status === ApprovalStatus.APPROVED &&
      r.reviewedAt &&
      r.reviewedAt >= monthStart
  ).length;
  const rejectedThisMonth = monthRows.filter(
    (r) =>
      r.status === ApprovalStatus.REJECTED &&
      r.reviewedAt &&
      r.reviewedAt >= monthStart
  ).length;

  const reviewedDurationsHours = monthRows
    .filter(
      (r) =>
        (r.status === ApprovalStatus.APPROVED || r.status === ApprovalStatus.REJECTED) &&
        r.reviewedAt
    )
    .map((r) => Math.max(0, (r.reviewedAt!.getTime() - r.createdAt.getTime()) / 3600_000));
  const avgApprovalHours =
    reviewedDurationsHours.length > 0
      ? Number(
          (
            reviewedDurationsHours.reduce((s, v) => s + v, 0) /
            reviewedDurationsHours.length
          ).toFixed(1)
        )
      : 0;

  return {
    regularizations: rows.map((r) => {
      const canReview =
        r.status === ApprovalStatus.PENDING
          ? canActorApproveRegularization({
              actorUserId: actor.user.id,
              actorEmployeeId: actor.employeeId,
              actorRole: actor.user.role,
              actorHrmRole: actor.hrmRole,
              requesterEmployeeId: r.employeeId,
              requesterUserId: r.employee.userId,
              reportingManagerId: r.employee.reportingManagerId,
              approvalStage: r.approvalStage,
              requiresHrApproval: r.requiresHrApproval,
            })
          : { allowed: false, reason: null };

      return {
        ...r,
        date: r.date.toISOString(),
        requestedCheckIn: r.requestedCheckIn?.toISOString() ?? null,
        requestedCheckOut: r.requestedCheckOut?.toISOString() ?? null,
        originalCheckIn: r.originalCheckIn?.toISOString() ?? null,
        originalCheckOut: r.originalCheckOut?.toISOString() ?? null,
        escalatedToHrAt: r.escalatedToHrAt?.toISOString() ?? null,
        managerApprovedAt: r.managerApprovedAt?.toISOString() ?? null,
        reviewedAt: r.reviewedAt?.toISOString() ?? null,
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
        canApproveThisRow: canReview.allowed,
        cannotApproveReason: canReview.reason ?? null,
        history90d: (historyByEmp.get(r.employeeId) ?? []).map((h) => ({
          ...h,
          date: h.date.toISOString(),
          createdAt: h.createdAt.toISOString(),
        })),
        attendance: r.attendance
          ? {
              ...r.attendance,
              date: r.attendance.date.toISOString(),
              checkInAt: r.attendance.checkInAt?.toISOString() ?? null,
              checkOutAt: r.attendance.checkOutAt?.toISOString() ?? null,
              punches: r.attendance.punches.map((p) => ({
                ...p,
                latitude: p.latitude !== null ? Number(p.latitude) : null,
                longitude: p.longitude !== null ? Number(p.longitude) : null,
                serverTimestamp: p.serverTimestamp.toISOString(),
              })),
            }
          : null,
      };
    }),
    summary: {
      pendingCount,
      approvedThisMonth,
      rejectedThisMonth,
      avgApprovalHours,
    },
    policy: {
      windowDays: settings.regularizationWindowDays,
      monthlyCap: settings.regularizationMonthlyCap,
      autoEscalateDays: settings.regularizationAutoEscalateDays,
    },
    canApprove: isManagerOrHr(actor),
    requestTypes: REGULARIZATION_REQUEST_TYPES,
    rejectionReasons: REGULARIZATION_REJECTION_REASONS,
  };
}

export async function getRegularizationReport(
  actor: HrmActor,
  filters: RegularizationQueryFilters = {}
) {
  const { regularizations } = await listRegularizationsDetailed(actor, filters);

  const tally = <T extends { total: number; pending: number; approved: number; rejected: number }>(
    map: Map<string, T>,
    key: string,
    init: () => T,
    status: ApprovalStatus
  ) => {
    const row = map.get(key) ?? init();
    row.total += 1;
    if (status === "PENDING") row.pending += 1;
    else if (status === "APPROVED") row.approved += 1;
    else if (status === "REJECTED") row.rejected += 1;
    map.set(key, row);
  };

  const byTypeMap = new Map<
    string,
    { requestType: string; total: number; pending: number; approved: number; rejected: number }
  >();
  const byEmpMap = new Map<
    string,
    {
      employeeId: string;
      empCode: string;
      fullName: string;
      total: number;
      pending: number;
      approved: number;
      rejected: number;
    }
  >();
  const byDeptMap = new Map<
    string,
    { department: string; total: number; pending: number; approved: number; rejected: number }
  >();
  const byLocMap = new Map<
    string,
    { location: string; total: number; pending: number; approved: number; rejected: number }
  >();

  for (const r of regularizations) {
    tally(
      byTypeMap,
      r.requestType,
      () => ({ requestType: r.requestType, total: 0, pending: 0, approved: 0, rejected: 0 }),
      r.status
    );
    tally(
      byEmpMap,
      r.employeeId,
      () => ({
        employeeId: r.employeeId,
        empCode: r.employee.empCode,
        fullName: r.employee.fullName,
        total: 0,
        pending: 0,
        approved: 0,
        rejected: 0,
      }),
      r.status
    );
    const dept = r.employee.department?.name || "Unassigned";
    tally(
      byDeptMap,
      dept,
      () => ({ department: dept, total: 0, pending: 0, approved: 0, rejected: 0 }),
      r.status
    );
    const loc = r.employee.workLocation?.name || "Unassigned";
    tally(
      byLocMap,
      loc,
      () => ({ location: loc, total: 0, pending: 0, approved: 0, rejected: 0 }),
      r.status
    );
  }

  return {
    total: regularizations.length,
    byType: Array.from(byTypeMap.values()).sort((a, b) => b.total - a.total),
    byEmployee: Array.from(byEmpMap.values()).sort((a, b) => b.total - a.total),
    byDepartment: Array.from(byDeptMap.values()).sort((a, b) => b.total - a.total),
    byLocation: Array.from(byLocMap.values()).sort((a, b) => b.total - a.total),
    rows: regularizations,
  };
}

function escapeXml(value: string | number | null | undefined): string {
  const s = value === null || value === undefined ? "" : String(value);
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildWorksheetXml(name: string, headers: string[], dataRows: Array<Array<string | number | null>>) {
  const rowXml = (cells: Array<string | number | null>, isHeader = false) =>
    `<Row>${cells
      .map((val) => {
        const isNum = typeof val === "number" && Number.isFinite(val);
        const type = isNum ? "Number" : "String";
        const style = isHeader ? ' ss:StyleID="hdr"' : "";
        return `<Cell${style}><Data ss:Type="${type}">${escapeXml(val)}</Data></Cell>`;
      })
      .join("")}</Row>`;

  return `<Worksheet ss:Name="${escapeXml(name.slice(0, 31))}"><Table>${rowXml(
    headers,
    true
  )}${dataRows.map((r) => rowXml(r)).join("")}</Table></Worksheet>`;
}

export function buildRegularizationExcelXml(
  report: Awaited<ReturnType<typeof getRegularizationReport>>
): string {
  const sheetRequests = buildWorksheetXml(
    "Requests",
    [
      "Employee Code",
      "Employee Name",
      "Department",
      "Location",
      "Date",
      "Request Type",
      "Original Status",
      "Requested Status",
      "Approval Stage",
      "Status",
      "Approver",
      "Submitted At",
      "Reason",
    ],
    report.rows.map((r) => [
      r.employee.empCode,
      r.employee.fullName,
      r.employee.department?.name || "Unassigned",
      r.employee.workLocation?.name || "Unassigned",
      r.date.slice(0, 10),
      r.requestType,
      r.originalStatus || "N/A",
      r.requestedStatus,
      r.approvalStage,
      r.status,
      r.approver?.fullName || "Pending",
      r.createdAt.slice(0, 10),
      r.reason,
    ])
  );

  const sheetByType = buildWorksheetXml(
    "By Type",
    ["Request Type", "Total", "Pending", "Approved", "Rejected"],
    report.byType.map((r) => [r.requestType, r.total, r.pending, r.approved, r.rejected])
  );

  const sheetByEmp = buildWorksheetXml(
    "By Employee",
    ["Emp Code", "Employee", "Total", "Pending", "Approved", "Rejected"],
    report.byEmployee.map((r) => [
      r.empCode,
      r.fullName,
      r.total,
      r.pending,
      r.approved,
      r.rejected,
    ])
  );

  const sheetByDept = buildWorksheetXml(
    "By Department",
    ["Department", "Total", "Pending", "Approved", "Rejected"],
    report.byDepartment.map((r) => [
      r.department,
      r.total,
      r.pending,
      r.approved,
      r.rejected,
    ])
  );

  const sheetByLoc = buildWorksheetXml(
    "By Location",
    ["Location", "Total", "Pending", "Approved", "Rejected"],
    report.byLocation.map((r) => [r.location, r.total, r.pending, r.approved, r.rejected])
  );

  return `<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Styles>
  <Style ss:ID="hdr">
   <Font ss:Bold="1" ss:Color="#1E293B"/>
   <Interior ss:Color="#FEF3C7" ss:Pattern="Solid"/>
  </Style>
 </Styles>
 ${sheetRequests}
 ${sheetByType}
 ${sheetByEmp}
 ${sheetByDept}
 ${sheetByLoc}
</Workbook>`;
}
