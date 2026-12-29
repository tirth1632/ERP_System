import path from "path";
import {
  ApprovalStatus,
  AttendanceFlagStatus,
  AttendanceStatus,
  EmployeeStatus,
  EmploymentType,
  HrmRole,
  LeaveType,
  Prisma,
} from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { isAdminRole } from "@/lib/rbac";
import { getStorageProvider } from "@/lib/storage";
import {
  calculateLeaveDaysBreakdown,
  calculateMonthlyQuotaAllocation,
  calculateProRataQuota,
  canActorApproveLeave,
  computeBalanceAllocationAndLop,
  computeMonthEndRollover,
  computeYearEndRollover,
  DayPart,
  detectLeaveOverlap,
  evaluateTeamStaffing,
  findExpiredCompOffCredits,
  formatDateIso,
  getLeaveMonthBounds,
  getLeaveMonthKeyForDate,
  getNextFyYear,
  getNextLeaveMonthKey,
  isEligibleCompOffWorkDay,
  isPayrollMonthLocked,
  LEAVE_REJECTION_REASONS,
  roundHalf,
  roundTwo,
  shouldAutoEscalateLeavePending,
  shouldEscalateNewLeaveToHr,
  toUtcDateOnly,
  validateLeaveConstraints,
  validatePolicyEligibility,
} from "@/modules/hrm/leave/rules";
import {
  employeeScopeWhere,
  HrmActor,
  isAccountantOrHr,
  isHrAdmin,
  isManagerOrHr,
} from "@/modules/hrm/rbac";
import { recomputePayrollBlockedForRecord } from "@/modules/hrm/services/flag-engine.service";
import { getIstDateOnlyUtc, getIstDateParts } from "@/modules/hrm/services/shift-attendance.service";

export { LEAVE_REJECTION_REASONS };

export const DEFAULT_LEAVE_POLICIES: Array<{
  code: string;
  leaveType: LeaveType;
  name: string;
  description: string;
  colorHex: string;
  yearlyQuota: number;
  accrualMode: string;
  accrualPerMonth: number;
  carryForwardMax: number;
  encashmentAllowed: boolean;
  encashmentMax: number;
  maxConsecutiveDays: number;
  minNoticeDays: number;
  allowHalfDay: boolean;
  isPaid: boolean;
  requiresDocument: boolean;
  documentRequiredAfterDays: number;
  countSandwichDays: boolean;
  allowProbation: boolean;
  applicableGender: string;
  proRataEnabled: boolean;
}> = [
  {
    code: "CASUAL",
    leaveType: LeaveType.CASUAL,
    name: "Casual Leave",
    description: "Short-notice personal or urgent time off.",
    colorHex: "#3b82f6",
    yearlyQuota: 12,
    accrualMode: "MONTHLY",
    accrualPerMonth: 1,
    carryForwardMax: 0,
    encashmentAllowed: false,
    encashmentMax: 0,
    maxConsecutiveDays: 5,
    minNoticeDays: 0,
    allowHalfDay: false,
    isPaid: true,
    requiresDocument: false,
    documentRequiredAfterDays: 0,
    countSandwichDays: false,
    allowProbation: true,
    applicableGender: "ALL",
    proRataEnabled: true,
  },
  {
    code: "SICK",
    leaveType: LeaveType.SICK,
    name: "Sick Leave",
    description: "Medical or illness leave; medical certificate required above 2 days.",
    colorHex: "#ef4444",
    yearlyQuota: 12,
    accrualMode: "MONTHLY",
    accrualPerMonth: 1,
    carryForwardMax: 0,
    encashmentAllowed: false,
    encashmentMax: 0,
    maxConsecutiveDays: 15,
    minNoticeDays: 0,
    allowHalfDay: false,
    isPaid: true,
    requiresDocument: false,
    documentRequiredAfterDays: 2,
    countSandwichDays: false,
    allowProbation: true,
    applicableGender: "ALL",
    proRataEnabled: true,
  },
  {
    code: "EARNED",
    leaveType: LeaveType.EARNED,
    name: "Earned / Privilege Leave",
    description: "Planned privilege leave; refreshes monthly.",
    colorHex: "#10b981",
    yearlyQuota: 24,
    accrualMode: "MONTHLY",
    accrualPerMonth: 2,
    carryForwardMax: 0,
    encashmentAllowed: false,
    encashmentMax: 0,
    maxConsecutiveDays: 30,
    minNoticeDays: 3,
    allowHalfDay: false,
    isPaid: true,
    requiresDocument: false,
    documentRequiredAfterDays: 0,
    countSandwichDays: false,
    allowProbation: false,
    applicableGender: "ALL",
    proRataEnabled: true,
  },
  {
    code: "MATERNITY_PATERNITY",
    leaveType: LeaveType.MATERNITY_PATERNITY,
    name: "Maternity / Paternity Leave",
    description: "Parental leave with supporting medical certificate.",
    colorHex: "#a855f7",
    yearlyQuota: 0,
    accrualMode: "MONTHLY",
    accrualPerMonth: 0,
    carryForwardMax: 0,
    encashmentAllowed: false,
    encashmentMax: 0,
    maxConsecutiveDays: 90,
    minNoticeDays: 15,
    allowHalfDay: false,
    isPaid: true,
    requiresDocument: true,
    documentRequiredAfterDays: 0,
    countSandwichDays: false,
    allowProbation: true,
    applicableGender: "ALL",
    proRataEnabled: false,
  },
  {
    code: "COMP_OFF",
    leaveType: LeaveType.COMP_OFF,
    name: "Compensatory Off",
    description: "Earned by working on holidays or weekly offs; refreshes monthly.",
    colorHex: "#f59e0b",
    yearlyQuota: 0,
    accrualMode: "MONTHLY",
    accrualPerMonth: 0,
    carryForwardMax: 0,
    encashmentAllowed: false,
    encashmentMax: 0,
    maxConsecutiveDays: 5,
    minNoticeDays: 0,
    allowHalfDay: false,
    isPaid: true,
    requiresDocument: false,
    documentRequiredAfterDays: 0,
    countSandwichDays: false,
    allowProbation: true,
    applicableGender: "ALL",
    proRataEnabled: false,
  },
  {
    code: "UNPAID",
    leaveType: LeaveType.UNPAID,
    name: "Loss of Pay (Unpaid)",
    description: "Unlimited unpaid leave reflected directly in monthly Payroll LOP salary deductions.",
    colorHex: "#64748b",
    yearlyQuota: 0,
    accrualMode: "MONTHLY",
    accrualPerMonth: 0,
    carryForwardMax: 0,
    encashmentAllowed: false,
    encashmentMax: 0,
    maxConsecutiveDays: 0,
    minNoticeDays: 0,
    allowHalfDay: false,
    isPaid: false,
    requiresDocument: false,
    documentRequiredAfterDays: 0,
    countSandwichDays: false,
    allowProbation: true,
    applicableGender: "ALL",
    proRataEnabled: false,
  },
];

export async function getOrCreateLeaveSettings() {
  return prisma.leaveSettings.upsert({
    where: { id: "default" },
    update: {},
    create: { id: "default" },
  });
}

export async function ensureDefaultLeavePolicies() {
  if ((await prisma.leavePolicy.count()) > 0) {
    return;
  }
  for (const def of DEFAULT_LEAVE_POLICIES) {
    await prisma.leavePolicy.upsert({
      where: { code: def.code },
      update: {},
      create: {
        code: def.code,
        leaveType: def.leaveType,
        name: def.name,
        description: def.description,
        isCustom: false,
        colorHex: def.colorHex,
        yearlyQuota: def.yearlyQuota,
        accrualMode: def.accrualMode,
        accrualPerMonth: def.accrualPerMonth,
        carryForwardMax: def.carryForwardMax,
        encashmentAllowed: def.encashmentAllowed,
        encashmentMax: def.encashmentMax,
        maxConsecutiveDays: def.maxConsecutiveDays,
        minNoticeDays: def.minNoticeDays,
        allowHalfDay: def.allowHalfDay,
        isPaid: def.isPaid,
        requiresDocument: def.requiresDocument,
        documentRequiredAfterDays: def.documentRequiredAfterDays,
        countSandwichDays: def.countSandwichDays,
        allowProbation: def.allowProbation,
        applicableGender: def.applicableGender,
        applicableEmploymentTypes: [
          EmploymentType.PERMANENT,
          EmploymentType.CONTRACT,
          EmploymentType.TRAINEE,
        ],
        proRataEnabled: def.proRataEnabled,
        effectiveFrom: new Date("2026-04-01"),
      },
    });
  }
}

export async function ensureEmployeeFyBalances(
  employeeId: string,
  fyYear = getLeaveMonthKeyForDate()
) {
  await ensureDefaultLeavePolicies();
  const isMonthlyKey = /^\d{4}-\d{2}$/.test(fyYear);

  const [emp, policies, existing] = await Promise.all([
    prisma.employee.findUnique({
      where: { id: employeeId },
      select: {
        id: true,
        joiningDate: true,
        status: true,
        employmentType: true,
        gender: true,
      },
    }),
    prisma.leavePolicy.findMany({
      where: { isActive: true, deletedAt: null },
      orderBy: { createdAt: "asc" },
    }),
    prisma.leaveBalance.findMany({
      where: { employeeId, fyYear },
    }),
  ]);
  if (!emp) return [];

  const existingCodes = new Set(existing.map((b) => b.policyCode));
  const periodLabel = isMonthlyKey ? getLeaveMonthBounds(fyYear).label : `FY ${fyYear}`;

  for (const p of policies) {
    if (existingCodes.has(p.code)) continue;
    if (p.leaveType === LeaveType.MATERNITY_PATERNITY) continue;

    const alloc = isMonthlyKey
      ? calculateMonthlyQuotaAllocation({
          yearlyQuota: Number(p.yearlyQuota),
          accrualPerMonth: Number(p.accrualPerMonth),
          joiningDate: emp.joiningDate,
          monthKey: fyYear,
          proRataEnabled: p.proRataEnabled,
        })
      : calculateProRataQuota({
          yearlyQuota: Number(p.yearlyQuota),
          joiningDate: emp.joiningDate,
          fyYear,
          proRataEnabled: p.proRataEnabled,
        });

    // All leave refreshes every month cleanly (no carry-forward)
    const carriedForward = 0;
    const totalAvail = Math.round(alloc.quota);

    const created = await prisma.leaveBalance.create({
      data: {
        employeeId: emp.id,
        policyId: p.id,
        policyCode: p.code,
        leaveType: p.leaveType,
        fyYear,
        opening: carriedForward,
        allocated: alloc.quota,
        carriedForward,
        accrued: alloc.quota,
        used: 0,
        pending: 0,
        available: totalAvail,
      },
    });
    if (totalAvail > 0) {
      await prisma.leaveLedger.create({
        data: {
          employeeId: emp.id,
          policyId: p.id,
          policyCode: p.code,
          leaveType: p.leaveType,
          fyYear,
          entryType: "OPENING",
          days: totalAvail,
          balanceAfter: totalAvail,
          reason: isMonthlyKey
            ? `${periodLabel} monthly leave refresh`
            : `FY ${fyYear} annual allocation`,
          referenceType: "INITIAL_ALLOCATION",
          referenceId: created.id,
        },
      });
    }
  }

  return prisma.leaveBalance.findMany({
    where: { employeeId, fyYear },
    include: { policy: true },
    orderBy: { policy: { isCustom: "asc" } },
  });
}

async function getHolidaysMap(fromDate: Date, toDate: Date, workLocationId: string | null) {
  const rows = await prisma.holiday.findMany({
    where: {
      date: { gte: fromDate, lte: toDate },
      isOptional: false,
      OR: [{ locationId: null }, ...(workLocationId ? [{ locationId: workLocationId }] : [])],
    },
  });
  const map = new Map<string, string>();
  for (const h of rows) {
    map.set(formatDateIso(h.date), h.name);
  }
  return map;
}

async function checkSpannedMonthsPayrollLocked(fromDate: Date, toDate: Date) {
  const months: Array<{ month: number; year: number }> = [];
  const cur = new Date(Date.UTC(fromDate.getUTCFullYear(), fromDate.getUTCMonth(), 1));
  const end = new Date(Date.UTC(toDate.getUTCFullYear(), toDate.getUTCMonth(), 1));
  while (cur.getTime() <= end.getTime()) {
    months.push({ month: cur.getUTCMonth() + 1, year: cur.getUTCFullYear() });
    cur.setUTCMonth(cur.getUTCMonth() + 1);
  }

  for (const m of months) {
    const run = await prisma.payrollRun.findUnique({
      where: {
        month_year_cycleKey: { month: m.month, year: m.year, cycleKey: "REGULAR" },
      },
      select: { status: true, lockedAt: true, month: true, year: true },
    });
    if (isPayrollMonthLocked(run)) {
      return { locked: true, month: m.month, year: m.year };
    }
  }
  return { locked: false, month: null, year: null };
}

export interface ApplyLeaveInput {
  employeeId?: string;
  policyId?: string;
  policyCode?: string;
  fromDate: string;
  toDate: string;
  fromDayPart?: DayPart;
  toDayPart?: DayPart;
  reason: string;
  hasAttachment?: boolean;
  attachmentBase64?: string | null;
  attachmentName?: string | null;
}

export async function previewLeaveApplication(actor: HrmActor, input: ApplyLeaveInput) {
  const targetId =
    input.employeeId && isHrAdmin(actor) ? input.employeeId : actor.employeeId;

  if (!targetId) {
    throw new Error("Only employees with a linked profile can apply for leave.");
  }

  await ensureDefaultLeavePolicies();
  const [settings, emp, policy] = await Promise.all([
    getOrCreateLeaveSettings(),
    prisma.employee.findUnique({
      where: { id: targetId },
      include: {
        shift: true,
        department: true,
        workLocation: true,
        reportingManager: { select: { id: true, fullName: true, userId: true } },
      },
    }),
    prisma.leavePolicy.findFirst({
      where: {
        deletedAt: null,
        ...(input.policyId
          ? { id: input.policyId }
          : { code: input.policyCode || "CASUAL" }),
      },
    }),
  ]);

  if (!emp || emp.deletedAt) throw new Error("Employee not found.");
  if (!policy) throw new Error("Leave policy not found.");

  const from = toUtcDateOnly(input.fromDate);
  const to = toUtcDateOnly(input.toDate);
  const fyYear = getLeaveMonthKeyForDate(from);

  await ensureEmployeeFyBalances(emp.id, fyYear);

  const weeklyOffDays = Array.isArray(emp.shift?.weeklyOffDays)
    ? (emp.shift.weeklyOffDays as number[])
    : Array.isArray(settings.weeklyOffDays)
    ? (settings.weeklyOffDays as number[])
    : [0];
  const secondFourthSatOff =
    emp.shift?.secondFourthSatOff ?? settings.secondFourthSatOff;

  const holidayDates = await getHolidaysMap(from, to, emp.workLocationId);
  const breakdown = calculateLeaveDaysBreakdown({
    fromDate: from,
    toDate: to,
    fromDayPart: "FULL",
    toDayPart: "FULL",
    allowHalfDay: false,
    countSandwichDays: false,
    weeklyOffDays,
    secondFourthSatOff,
    holidayDates,
  });

  const errors: string[] = [];
  const warnings: string[] = [];

  if (!breakdown.valid && breakdown.error) {
    errors.push(breakdown.error);
  }

  const isUnpaidPolicy = policy.leaveType === LeaveType.UNPAID || !policy.isPaid;

  const eligibility = validatePolicyEligibility({
    policy: {
      name: policy.name,
      isActive: policy.isActive,
      effectiveFrom: isUnpaidPolicy ? new Date(Date.UTC(2000, 0, 1)) : policy.effectiveFrom,
      allowProbation: isUnpaidPolicy ? true : policy.allowProbation,
      applicableGender: isUnpaidPolicy ? "ALL" : policy.applicableGender,
      applicableEmploymentTypes:
        !isUnpaidPolicy && Array.isArray(policy.applicableEmploymentTypes)
          ? (policy.applicableEmploymentTypes as string[])
          : [],
    },
    employee: {
      status: emp.status,
      employmentType: emp.employmentType,
      gender: emp.gender,
      probationEndDate: emp.probationEndDate,
    },
    fromDate: from,
  });
  if (!eligibility.eligible && eligibility.reason) {
    errors.push(eligibility.reason);
  }

  const hasAttach = Boolean(
    input.hasAttachment || input.attachmentBase64 || input.attachmentName
  );
  const constraints = validateLeaveConstraints({
    fromDate: from,
    totalDeductibleDays: breakdown.totalDeductibleDays,
    minNoticeDays: 0,
    maxConsecutiveDays: 0,
    backdatedMaxDays: settings.backdatedMaxDays,
    requiresDocument: isUnpaidPolicy ? false : policy.requiresDocument,
    documentRequiredAfterDays: isUnpaidPolicy ? 0 : Number(policy.documentRequiredAfterDays),
    hasAttachment: hasAttach,
  });
  errors.push(...constraints.errors);
  warnings.push(...constraints.warnings);

  const [existingSelf, balance, compOffs, teamLeaves, deptActiveCount, payrollLock, mgrOnLeaveToday] =
    await Promise.all([
      prisma.leaveRequest.findMany({
        where: {
          employeeId: emp.id,
          deletedAt: null,
          status: { in: [ApprovalStatus.PENDING, ApprovalStatus.APPROVED] },
          fromDate: { lte: to },
          toDate: { gte: from },
        },
        select: {
          id: true,
          fromDate: true,
          toDate: true,
          fromDayPart: true,
          toDayPart: true,
          isHalfDay: true,
          halfDaySession: true,
          status: true,
          policyCode: true,
          leaveType: true,
        },
      }),
      prisma.leaveBalance.findUnique({
        where: {
          employeeId_policyCode_fyYear: {
            employeeId: emp.id,
            policyCode: policy.code,
            fyYear,
          },
        },
      }),
      policy.leaveType === LeaveType.COMP_OFF
        ? prisma.compOffCredit.findMany({
            where: {
              employeeId: emp.id,
              status: "ACTIVE",
              remainingDays: { gt: 0 },
              expiresAt: { gte: getIstDateOnlyUtc(new Date()) },
            },
          })
        : Promise.resolve([]),
      prisma.leaveRequest.findMany({
        where: {
          employeeId: { not: emp.id },
          deletedAt: null,
          status: { in: [ApprovalStatus.PENDING, ApprovalStatus.APPROVED] },
          fromDate: { lte: to },
          toDate: { gte: from },
          employee: emp.departmentId
            ? { departmentId: emp.departmentId, deletedAt: null }
            : emp.reportingManagerId
            ? { reportingManagerId: emp.reportingManagerId, deletedAt: null }
            : { id: "__none__" },
        },
        include: {
          employee: { select: { id: true, fullName: true, empCode: true, designation: true } },
          policy: { select: { name: true, colorHex: true } },
        },
      }),
      emp.departmentId
        ? prisma.employee.count({
            where: {
              departmentId: emp.departmentId,
              deletedAt: null,
              status: { not: EmployeeStatus.EXITED },
            },
          })
        : Promise.resolve(0),
      checkSpannedMonthsPayrollLocked(from, to),
      emp.reportingManagerId
        ? prisma.leaveRequest.count({
            where: {
              employeeId: emp.reportingManagerId,
              status: ApprovalStatus.APPROVED,
              deletedAt: null,
              fromDate: { lte: getIstDateOnlyUtc(new Date()) },
              toDate: { gte: getIstDateOnlyUtc(new Date()) },
            },
          })
        : Promise.resolve(0),
    ]);

  const ownOverlaps = detectLeaveOverlap(
    {
      fromDate: from,
      toDate: to,
      fromDayPart: input.fromDayPart ?? "FULL",
      toDayPart: input.toDayPart,
    },
    existingSelf
  );
  if (ownOverlaps.length > 0) {
    errors.push(
      `Overlaps with your existing ${ownOverlaps[0].status.toLowerCase()} leave (${formatDateIso(
        toUtcDateOnly(ownOverlaps[0].fromDate)
      )} to ${formatDateIso(toUtcDateOnly(ownOverlaps[0].toDate))}).`
    );
  }

  if (payrollLock.locked) {
    errors.push(
      `Payroll for ${payrollLock.month}/${payrollLock.year} is already locked.`
    );
  }

  const rawAvail = Number(balance?.available ?? 0);
  const compOffAvail =
    policy.leaveType === LeaveType.COMP_OFF
      ? compOffs.reduce((s, c) => s + Number(c.remainingDays), 0)
      : rawAvail;
  const effectiveAvailable =
    policy.leaveType === LeaveType.COMP_OFF ? Math.min(rawAvail, compOffAvail) : rawAvail;

  const alloc = computeBalanceAllocationAndLop({
    isPaid: policy.isPaid,
    availableBalance: effectiveAvailable,
    requestedDays: breakdown.totalDeductibleDays,
    autoConvertExcessToUnpaid: settings.autoConvertExcessToUnpaid,
  });

  if (!alloc.allowed && alloc.error) {
    errors.push(alloc.error);
  }
  if (alloc.warning) {
    warnings.push(alloc.warning);
  }

  const teamOverlaps = teamLeaves.map((tl) => ({
    id: tl.id,
    employeeId: tl.employee.id,
    fullName: tl.employee.fullName,
    empCode: tl.employee.empCode,
    designation: tl.employee.designation,
    fromDate: formatDateIso(tl.fromDate),
    toDate: formatDateIso(tl.toDate),
    days: Number(tl.days),
    status: tl.status,
    policyName: tl.policy.name,
  }));

  if (teamOverlaps.length > 0) {
    warnings.push(
      `${teamOverlaps.length} team member(s) already have leave overlapping these dates.`
    );
  }

  let staffingWarning: string | null = null;
  if (emp.department && deptActiveCount > 0) {
    const staffing = evaluateTeamStaffing({
      totalDepartmentActive: deptActiveCount,
      onLeaveCount: teamOverlaps.length + 1,
      minStaffingCount: emp.department.minStaffingCount,
      minStaffingPercent: emp.department.minStaffingPercent,
    });
    if (staffing.isUnderstaffed) {
      staffingWarning = `Minimum staffing alert for ${emp.department.name}: only ${staffing.remainingStaff}/${deptActiveCount} (${staffing.staffingPercent}%) active staff will remain.`;
      warnings.push(staffingWarning);
    }
  }

  const esc = shouldEscalateNewLeaveToHr({
    hasReportingManager: Boolean(emp.reportingManagerId),
    reportingManagerOnLeaveToday: mgrOnLeaveToday > 0,
    isRequesterHead: emp.hrmRole === HrmRole.MANAGER || emp.hrmRole === HrmRole.HR_ADMIN,
    totalDeductibleDays: breakdown.totalDeductibleDays,
    managerApprovalMaxDays: settings.managerApprovalMaxDays,
    requiresHrForBackdate: constraints.requiresHrForBackdate,
    daysBack: constraints.daysBack,
    backdatedMaxDays: settings.backdatedMaxDays,
  });

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    staffingWarning,
    fyYear,
    policy: {
      id: policy.id,
      code: policy.code,
      name: policy.name,
      leaveType: policy.leaveType,
      isPaid: policy.isPaid,
      colorHex: policy.colorHex,
      countSandwichDays: policy.countSandwichDays,
      allowHalfDay: policy.allowHalfDay,
      requiresDocument: policy.requiresDocument,
      documentRequiredAfterDays: Number(policy.documentRequiredAfterDays),
    },
    employee: {
      id: emp.id,
      fullName: emp.fullName,
      reportingManager: emp.reportingManager,
      departmentName: emp.department?.name ?? null,
    },
    breakdown: {
      calendarDays: breakdown.calendarDays,
      workingDays: breakdown.workingDays,
      sandwichDays: breakdown.sandwichDays,
      totalDeductibleDays: breakdown.totalDeductibleDays,
      isHalfDay: breakdown.isHalfDay,
      halfDaySession: breakdown.halfDaySession,
      days: breakdown.days.map((d) => ({
        date: d.date,
        dayPart: d.dayPart,
        dayValue: d.dayValue,
        isCounted: d.isCounted,
        nonCountedReason: d.nonCountedReason,
        holidayName: d.holidayName,
      })),
    },
    balance: {
      before: effectiveAvailable,
      paidDays: alloc.paidDays,
      lopDays: alloc.lopDays,
      after: alloc.balanceAfter,
      autoConvertedToLop: alloc.autoConverted,
    },
    teamOverlaps,
    routing: {
      requiresHrApproval: esc.requiresHr,
      escalationReasons: esc.reasons,
      initialStage: esc.requiresHr ? "HR_PENDING" : "MANAGER_PENDING",
    },
  };
}

/**
 * Track pending and used days on an Unpaid Leave balance row without limiting or touching available quota.
 */
async function updateUnpaidLeaveBalance(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  params: {
    employeeId: string;
    policyCode: string;
    fyYear: string;
    pendingDelta?: number;
    usedDelta?: number;
  }
): Promise<number> {
  const bal = await tx.leaveBalance.findUnique({
    where: {
      employeeId_policyCode_fyYear: {
        employeeId: params.employeeId,
        policyCode: params.policyCode,
        fyYear: params.fyYear,
      },
    },
  });
  if (!bal) return 0;
  const nextPending = Math.max(0, roundHalf(Number(bal.pending) + (params.pendingDelta ?? 0)));
  const nextUsed = Math.max(0, roundHalf(Number(bal.used) + (params.usedDelta ?? 0)));
  const updated = await tx.leaveBalance.update({
    where: { id: bal.id },
    data: { pending: nextPending, used: nextUsed },
  });
  return Number(updated.available);
}

export async function applyLeaveRequest(
  actor: HrmActor,
  input: ApplyLeaveInput,
  request?: Request
) {
  const preview = await previewLeaveApplication(actor, {
    ...input,
    hasAttachment: Boolean(input.attachmentBase64 || input.attachmentName),
  });

  if (!preview.valid) {
    throw new Error(preview.errors[0] || "Leave application validation failed.");
  }

  let attachmentUrl: string | null = null;
  if (input.attachmentBase64) {
    const cleanB64 = input.attachmentBase64.includes(",")
      ? input.attachmentBase64.split(",", 2)[1]
      : input.attachmentBase64;
    const buf = Buffer.from(cleanB64, "base64");
    if (buf.byteLength > 3 * 1024 * 1024) {
      throw new Error("Attachment exceeds 3 MB size limit.");
    }
    const ext = path.extname(input.attachmentName || "document.pdf").toLowerCase();
    const safeExt = [".pdf", ".png", ".jpg", ".jpeg", ".webp"].includes(ext) ? ext : ".pdf";
    const stored = await getStorageProvider().save(
      `hrm/employees/${preview.employee.id}/leaves`,
      `leave-${Date.now()}${safeExt}`,
      buf
    );
    attachmentUrl = stored.url;
  }

  const from = toUtcDateOnly(input.fromDate);
  const to = toUtcDateOnly(input.toDate);
  const fromPart: DayPart = input.fromDayPart ?? "FULL";
  const toPart: DayPart =
    input.toDayPart ?? (from.getTime() === to.getTime() ? fromPart : "FULL");

  let remainingPaidToAllocate = preview.balance.paidDays;

  const created = await prisma.$transaction(async (tx) => {
    const lr = await tx.leaveRequest.create({
      data: {
        employeeId: preview.employee.id,
        policyId: preview.policy.id,
        policyCode: preview.policy.code,
        leaveType: preview.policy.leaveType,
        fyYear: preview.fyYear,
        fromDate: from,
        toDate: to,
        fromDayPart: fromPart,
        toDayPart: toPart,
        calendarDays: preview.breakdown.calendarDays,
        days: preview.breakdown.totalDeductibleDays,
        paidDays: preview.balance.paidDays,
        lopDays: preview.balance.lopDays,
        isHalfDay: preview.breakdown.isHalfDay,
        halfDaySession: preview.breakdown.halfDaySession,
        reason: input.reason.trim(),
        attachmentUrl,
        status: ApprovalStatus.PENDING,
        approvalStage: preview.routing.initialStage,
        requiresHrApproval: preview.routing.requiresHrApproval,
        escalationReason:
          preview.routing.escalationReasons.length > 0
            ? preview.routing.escalationReasons.join(", ")
            : null,
        escalatedToHrAt: preview.routing.requiresHrApproval ? new Date() : null,
        approverId: preview.employee.reportingManager?.id ?? null,
      },
    });

    if (preview.breakdown.days.length > 0) {
      await tx.leaveRequestDay.createMany({
        data: preview.breakdown.days.map((d) => {
          let isPaidDay = false;
          let isLopDay = false;
          if (d.isCounted) {
            if (!preview.policy.isPaid) {
              isLopDay = true;
            } else if (remainingPaidToAllocate >= d.dayValue) {
              isPaidDay = true;
              remainingPaidToAllocate = roundHalf(remainingPaidToAllocate - d.dayValue);
            } else {
              isLopDay = true;
            }
          }
          return {
            leaveRequestId: lr.id,
            employeeId: preview.employee.id,
            date: toUtcDateOnly(d.date),
            dayPart: d.dayPart,
            dayValue: d.dayValue,
            isCounted: d.isCounted,
            nonCountedReason: d.nonCountedReason,
            isPaid: isPaidDay,
            isLop: isLopDay,
          };
        }),
      });
    }

    if (preview.balance.paidDays > 0) {
      await tx.leaveBalance.updateMany({
        where: {
          employeeId: preview.employee.id,
          policyCode: preview.policy.code,
          fyYear: preview.fyYear,
        },
        data: {
          pending: { increment: preview.balance.paidDays },
          available: { decrement: preview.balance.paidDays },
        },
      });
    } else if (!preview.policy.isPaid && preview.balance.lopDays > 0) {
      await updateUnpaidLeaveBalance(tx, {
        employeeId: preview.employee.id,
        policyCode: preview.policy.code,
        fyYear: preview.fyYear,
        pendingDelta: preview.balance.lopDays,
      });
    }

    return lr;
  });

  // Send Notifications + Audit Log
  const notifyOps: Array<Promise<unknown>> = [];
  if (preview.routing.requiresHrApproval) {
    const hrAdmins = await prisma.employee.findMany({
      where: { hrmRole: HrmRole.HR_ADMIN, userId: { not: null }, deletedAt: null },
      select: { userId: true },
    });
    for (const hr of hrAdmins) {
      if (!hr.userId) continue;
      notifyOps.push(
        prisma.notification.create({
          data: {
            userId: hr.userId,
            title: `HR Leave Approval Needed: ${preview.employee.fullName}`,
            message: `${preview.policy.name} (${preview.breakdown.totalDeductibleDays}d: ${input.fromDate} to ${input.toDate}). Reason: ${preview.routing.escalationReasons.join(", ")}.`,
            type: "LEAVE_HR_APPROVAL_REQUIRED",
            link: "/hrm?tab=leave",
          },
        })
      );
    }
  } else if (preview.employee.reportingManager?.userId) {
    notifyOps.push(
      prisma.notification.create({
        data: {
          userId: preview.employee.reportingManager.userId,
          title: `New Leave Request: ${preview.employee.fullName}`,
          message: `Applied for ${preview.breakdown.totalDeductibleDays}d ${preview.policy.name} (${input.fromDate} to ${input.toDate}).`,
          type: "LEAVE_APPLIED",
          link: "/hrm?tab=leave",
        },
      })
    );
  }

  notifyOps.push(
    logAudit({
      actorId: actor.user.id,
      action: "CREATE",
      entityType: "LeaveRequest",
      entityId: created.id,
      after: {
        employeeId: created.employeeId,
        policyCode: created.policyCode,
        fromDate: input.fromDate,
        toDate: input.toDate,
        days: Number(created.days),
        paidDays: Number(created.paidDays),
        lopDays: Number(created.lopDays),
        approvalStage: created.approvalStage,
      },
      request,
    })
  );

  await Promise.all(notifyOps);
  return created;
}

export async function reviewLeaveRequest(
  actor: HrmActor,
  input: {
    id: string;
    decision: "APPROVE" | "REJECT";
    reasonCode?: string;
    comment?: string;
  },
  request?: Request
) {
  const settings = await getOrCreateLeaveSettings();
  const lr = await prisma.leaveRequest.findUnique({
    where: { id: input.id },
    include: {
      employee: {
        select: {
          id: true,
          userId: true,
          fullName: true,
          empCode: true,
          reportingManagerId: true,
          shiftId: true,
          departmentId: true,
          hrmRole: true,
        },
      },
      policy: true,
      daysBreakdown: { orderBy: { date: "asc" } },
    },
  });

  if (!lr || lr.deletedAt) throw new Error("Leave request not found.");

  const perm = canActorApproveLeave({
    actorHrmRole: actor.hrmRole,
    actorEmployeeId: actor.employeeId,
    actorDepartmentId: actor.departmentId,
    actorActingDepartmentIds: actor.actingDepartmentIds,
    actorActingForHeadIds: actor.actingForHeadEmployeeIds,
    actorIsSuperAdmin: isAdminRole(actor.user),
    targetEmployeeId: lr.employeeId,
    targetManagerId: lr.employee.reportingManagerId,
    targetDepartmentId: lr.employee.departmentId,
    targetHrmRole: lr.employee.hrmRole,
    approvalStage: lr.approvalStage,
    requiresHrApproval: lr.requiresHrApproval,
    status: lr.status,
  });
  if (!perm.allowed) {
    throw new Error(perm.reason || "Forbidden");
  }

  const lock = await checkSpannedMonthsPayrollLocked(lr.fromDate, lr.toDate);
  if (lock.locked) {
    throw new Error(
      `Cannot ${input.decision.toLowerCase()} leave spanning locked payroll month (${lock.month}/${lock.year}).`
    );
  }

  const commentText = input.comment?.trim() || "";
  if (input.decision === "REJECT" && !commentText && !input.reasonCode) {
    throw new Error("A rejection reason or comment is required.");
  }

  const now = new Date();
  const paidDays = Number(lr.paidDays);
  const lopDays = Number(lr.lopDays);

  if (input.decision === "REJECT") {
    const updated = await prisma.$transaction(async (tx) => {
      const rev = await tx.leaveRequest.update({
        where: { id: lr.id },
        data: {
          status: ApprovalStatus.REJECTED,
          approvalStage: "REJECTED",
          approverId: actor.employeeId,
          approverComment: commentText || input.reasonCode || "Rejected",
          rejectionReasonCode: input.reasonCode || null,
          reviewedAt: now,
        },
      });
      if (paidDays > 0) {
        await tx.leaveBalance.updateMany({
          where: {
            employeeId: lr.employeeId,
            policyCode: lr.policyCode,
            fyYear: lr.fyYear,
          },
          data: {
            pending: { decrement: paidDays },
            available: { increment: paidDays },
          },
        });
      } else if (!lr.policy.isPaid && lopDays > 0) {
        await updateUnpaidLeaveBalance(tx, {
          employeeId: lr.employeeId,
          policyCode: lr.policyCode,
          fyYear: lr.fyYear,
          pendingDelta: -lopDays,
        });
      }
      return rev;
    });

    if (lr.employee.userId) {
      await prisma.notification.create({
        data: {
          userId: lr.employee.userId,
          title: `Leave Rejected: ${lr.policy.name}`,
          message: `Your leave (${formatDateIso(lr.fromDate)} to ${formatDateIso(
            lr.toDate
          )}) was rejected. Reason: ${commentText || input.reasonCode}`,
          type: "LEAVE_DECISION",
          link: "/hrm?tab=leave",
        },
      });
    }

    await logAudit({
      actorId: actor.user.id,
      action: "UPDATE",
      entityType: "LeaveRequest",
      entityId: lr.id,
      before: { status: lr.status, approvalStage: lr.approvalStage },
      after: {
        status: ApprovalStatus.REJECTED,
        approvalStage: "REJECTED",
        rejectionReasonCode: input.reasonCode,
        comment: commentText,
      },
      request,
    });

    return { outcome: "REJECTED" as const, record: updated };
  }

  // Manager Level-1 approval on an HR-required request -> escalates to HR_PENDING
  if (lr.requiresHrApproval && lr.approvalStage === "MANAGER_PENDING" && !isHrAdmin(actor)) {
    const escalated = await prisma.leaveRequest.update({
      where: { id: lr.id },
      data: {
        approvalStage: "HR_PENDING",
        managerApprovedById: actor.employeeId,
        managerApprovedAt: now,
        managerComment: commentText || "Manager Level-1 approved",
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
              title: `HR Leave Approval Needed: ${lr.employee.fullName}`,
              message: `Manager approved ${lr.policy.name} (${formatDateIso(
                lr.fromDate
              )} to ${formatDateIso(lr.toDate)}, ${Number(lr.days)}d). Awaiting HR final approval.`,
              type: "LEAVE_HR_STAGE",
              link: "/hrm?tab=leave",
            },
          })
        ),
      logAudit({
        actorId: actor.user.id,
        action: "UPDATE",
        entityType: "LeaveRequest",
        entityId: lr.id,
        before: { approvalStage: "MANAGER_PENDING" },
        after: { approvalStage: "HR_PENDING", managerApprovedById: actor.employeeId },
        request,
      }),
    ]);

    return { outcome: "ESCALATED_TO_HR" as const, record: escalated };
  }

  // Final APPROVAL -> convert pending->used, deduct CompOff FIFO, write Ledger, mark Attendance ON_LEAVE, resolve flags
  const txResult = await prisma.$transaction(async (tx) => {
    const approved = await tx.leaveRequest.update({
      where: { id: lr.id },
      data: {
        status: ApprovalStatus.APPROVED,
        approvalStage: "COMPLETED",
        approverId: actor.employeeId,
        approverComment: commentText || "Approved",
        reviewedAt: now,
        ...(!lr.managerApprovedById
          ? { managerApprovedById: actor.employeeId, managerApprovedAt: now }
          : {}),
      },
    });

    let updatedBalanceAvailable = 0;
    if (paidDays > 0) {
      const bal = await tx.leaveBalance.findUnique({
        where: {
          employeeId_policyCode_fyYear: {
            employeeId: lr.employeeId,
            policyCode: lr.policyCode,
            fyYear: lr.fyYear,
          },
        },
      });
      if (bal) {
        const nextPending = Math.max(0, roundHalf(Number(bal.pending) - paidDays));
        const nextUsed = roundHalf(Number(bal.used) + paidDays);
        const updatedBal = await tx.leaveBalance.update({
          where: { id: bal.id },
          data: { pending: nextPending, used: nextUsed },
        });
        updatedBalanceAvailable = Number(updatedBal.available);

        await tx.leaveLedger.create({
          data: {
            employeeId: lr.employeeId,
            policyId: lr.policyId,
            policyCode: lr.policyCode,
            leaveType: lr.leaveType,
            fyYear: lr.fyYear,
            entryType: "DEBIT",
            days: -paidDays,
            balanceAfter: updatedBalanceAvailable,
            reason: `Approved ${lr.policy.name} (${formatDateIso(lr.fromDate)} to ${formatDateIso(
              lr.toDate
            )})`,
            referenceType: "LEAVE_REQUEST",
            referenceId: lr.id,
            actorId: actor.user.id,
          },
        });
      }

      // Deduct FIFO from active Comp-off credits
      if (lr.leaveType === LeaveType.COMP_OFF) {
        let toDeduct = paidDays;
        const activeCredits = await tx.compOffCredit.findMany({
          where: {
            employeeId: lr.employeeId,
            status: "ACTIVE",
            remainingDays: { gt: 0 },
          },
          orderBy: { expiresAt: "asc" },
        });
        for (const c of activeCredits) {
          if (toDeduct <= 0) break;
          const rem = Number(c.remainingDays);
          const take = Math.min(rem, toDeduct);
          const nextRem = roundHalf(rem - take);
          await tx.compOffCredit.update({
            where: { id: c.id },
            data: {
              remainingDays: nextRem,
              status: nextRem <= 0 ? "USED" : "ACTIVE",
            },
          });
          toDeduct = roundHalf(toDeduct - take);
        }
      }
    } else if (!lr.policy.isPaid && lopDays > 0) {
      updatedBalanceAvailable = await updateUnpaidLeaveBalance(tx, {
        employeeId: lr.employeeId,
        policyCode: lr.policyCode,
        fyYear: lr.fyYear,
        pendingDelta: -lopDays,
        usedDelta: lopDays,
      });
    }

    if (lopDays > 0) {
      await tx.leaveLedger.create({
        data: {
          employeeId: lr.employeeId,
          policyId: lr.policyId,
          policyCode: lr.policyCode,
          leaveType: LeaveType.UNPAID,
          fyYear: lr.fyYear,
          entryType: "LOP_DEBIT",
          days: -lopDays,
          balanceAfter: updatedBalanceAvailable,
          reason: `Loss of Pay (${lopDays}d) from approved ${lr.policy.name} (${formatDateIso(
            lr.fromDate
          )} to ${formatDateIso(lr.toDate)})`,
          referenceType: "LEAVE_REQUEST",
          referenceId: lr.id,
          actorId: actor.user.id,
        },
      });
    }

    // Mark Attendance as ON_LEAVE and resolve ABSENT / MISSING_CHECKIN flags
    const countedDays = lr.daysBreakdown.filter((d) => d.isCounted);
    for (const dayRow of countedDays) {
      const existingAtt = await tx.attendanceRecord.findUnique({
        where: { employeeId_date: { employeeId: lr.employeeId, date: dayRow.date } },
        select: { id: true, status: true },
      });

      if (existingAtt) {
        await tx.leaveRequestDay.update({
          where: { id: dayRow.id },
          data: { previousAttendanceStatus: existingAtt.status },
        });
      }

      const upsertedAtt = await tx.attendanceRecord.upsert({
        where: { employeeId_date: { employeeId: lr.employeeId, date: dayRow.date } },
        update: {
          status: AttendanceStatus.ON_LEAVE,
          needsRegularization: false,
          remarks: `${lr.policy.name} (${dayRow.dayPart}${dayRow.isLop ? ", LOP" : ""})`,
        },
        create: {
          employeeId: lr.employeeId,
          date: dayRow.date,
          shiftId: lr.employee.shiftId,
          status: AttendanceStatus.ON_LEAVE,
          workMinutes: 0,
          overtimeMinutes: 0,
          remarks: `${lr.policy.name} (${dayRow.dayPart}${dayRow.isLop ? ", LOP" : ""})`,
        },
      });

      await tx.attendanceFlag.updateMany({
        where: {
          attendanceRecordId: upsertedAtt.id,
          code: { in: ["ABSENT", "MISSING_CHECKIN"] },
          status: AttendanceFlagStatus.OPEN,
        },
        data: {
          status: AttendanceFlagStatus.AUTO_RESOLVED,
          resolvedById: actor.employeeId,
          resolvedAt: now,
          comment: `Auto-resolved on approval of ${lr.policy.name} (${lr.id})`,
        },
      });

      await recomputePayrollBlockedForRecord(upsertedAtt.id, tx);
    }

    return { approved, updatedBalanceAvailable };
  });

  // Notify Employee (decision + optional low balance warning)
  const notifications: Array<Promise<unknown>> = [];
  if (lr.employee.userId) {
    notifications.push(
      prisma.notification.create({
        data: {
          userId: lr.employee.userId,
          title: `Leave Approved: ${lr.policy.name}`,
          message: `Your ${Number(lr.days)}d leave (${formatDateIso(lr.fromDate)} to ${formatDateIso(
            lr.toDate
          )}) has been approved${lopDays > 0 ? ` (${paidDays}d paid, ${lopDays}d LOP)` : ""}.`,
          type: "LEAVE_DECISION",
          link: "/hrm?tab=leave",
        },
      })
    );

    if (
      lr.policy.isPaid &&
      paidDays > 0 &&
      txResult.updatedBalanceAvailable <= Number(settings.lowBalanceThreshold)
    ) {
      notifications.push(
        prisma.notification.create({
          data: {
            userId: lr.employee.userId,
            title: `Low Leave Balance Alert: ${lr.policy.name}`,
            message: `Your remaining ${lr.policy.name} balance is ${txResult.updatedBalanceAvailable} day(s) for ${getLeaveMonthBounds(lr.fyYear).label}.`,
            type: "LEAVE_LOW_BALANCE",
            link: "/hrm?tab=leave",
          },
        })
      );
    }
  }

  notifications.push(
    logAudit({
      actorId: actor.user.id,
      action: "UPDATE",
      entityType: "LeaveRequest",
      entityId: lr.id,
      before: { status: lr.status, approvalStage: lr.approvalStage },
      after: {
        status: ApprovalStatus.APPROVED,
        approvalStage: "COMPLETED",
        paidDays,
        lopDays,
        comment: commentText,
      },
      request,
    })
  );

  await Promise.all(notifications);
  return { outcome: "APPROVED" as const, record: txResult.approved };
}

export async function bulkApproveLeaveRequests(
  actor: HrmActor,
  ids: string[],
  comment?: string,
  request?: Request
) {
  const results: Array<{ id: string; outcome: string; error?: string }> = [];
  for (const id of ids) {
    try {
      const res = await reviewLeaveRequest(
        actor,
        { id, decision: "APPROVE", comment },
        request
      );
      results.push({ id, outcome: res.outcome });
    } catch (err) {
      results.push({ id, outcome: "FAILED", error: (err as Error).message });
    }
  }
  return results;
}

export async function handleLeaveCancellation(
  actor: HrmActor,
  input: {
    id: string;
    action: "CANCEL" | "REQUEST_CANCEL" | "APPROVE_CANCEL" | "REJECT_CANCEL";
    reason?: string;
  },
  request?: Request
) {
  const lr = await prisma.leaveRequest.findUnique({
    where: { id: input.id },
    include: {
      employee: {
        select: { id: true, userId: true, fullName: true, reportingManagerId: true },
      },
      policy: true,
      daysBreakdown: true,
    },
  });
  if (!lr || lr.deletedAt) throw new Error("Leave request not found.");

  const isOwn = actor.employeeId === lr.employeeId;
  const isMgr = actor.hrmRole === HrmRole.MANAGER && actor.employeeId === lr.employee.reportingManagerId;
  const isHr = isHrAdmin(actor);
  if (!isOwn && !isMgr && !isHr) {
    throw new Error("Forbidden");
  }

  const now = new Date();
  const paidDays = Number(lr.paidDays);
  const lopDays = Number(lr.lopDays);

  // Cancel a PENDING leave directly
  if (lr.status === ApprovalStatus.PENDING && input.action === "CANCEL") {
    const cancelled = await prisma.$transaction(async (tx) => {
      const row = await tx.leaveRequest.update({
        where: { id: lr.id },
        data: {
          status: ApprovalStatus.CANCELLED,
          approvalStage: "CANCELLED",
          cancellationStatus: "CANCELLED",
          cancellationReason: input.reason?.trim() || "Cancelled by requester",
          cancelledById: actor.employeeId,
          cancelledAt: now,
        },
      });
      if (paidDays > 0) {
        await tx.leaveBalance.updateMany({
          where: { employeeId: lr.employeeId, policyCode: lr.policyCode, fyYear: lr.fyYear },
          data: {
            pending: { decrement: paidDays },
            available: { increment: paidDays },
          },
        });
      } else if (!lr.policy.isPaid && lopDays > 0) {
        await updateUnpaidLeaveBalance(tx, {
          employeeId: lr.employeeId,
          policyCode: lr.policyCode,
          fyYear: lr.fyYear,
          pendingDelta: -lopDays,
        });
      }
      return row;
    });

    await logAudit({
      actorId: actor.user.id,
      action: "UPDATE",
      entityType: "LeaveRequest",
      entityId: lr.id,
      before: { status: lr.status },
      after: { status: ApprovalStatus.CANCELLED, cancellationStatus: "CANCELLED" },
      request,
    });
    return cancelled;
  }

  if (lr.status !== ApprovalStatus.APPROVED) {
    throw new Error("Only pending or approved leave requests can be cancelled.");
  }

  // Employee requests cancellation of an approved future leave
  if (input.action === "REQUEST_CANCEL") {
    const todayIst = getIstDateOnlyUtc(now);
    if (toUtcDateOnly(lr.fromDate).getTime() < todayIst.getTime()) {
      throw new Error("Only future approved leaves can be requested for cancellation.");
    }
    const updated = await prisma.leaveRequest.update({
      where: { id: lr.id },
      data: {
        cancellationStatus: "PENDING_CANCELLATION",
        cancellationReason: input.reason?.trim() || "Plan changed",
      },
    });
    await logAudit({
      actorId: actor.user.id,
      action: "UPDATE",
      entityType: "LeaveRequest",
      entityId: lr.id,
      before: { cancellationStatus: lr.cancellationStatus },
      after: { cancellationStatus: "PENDING_CANCELLATION", reason: updated.cancellationReason },
      request,
    });
    return updated;
  }

  if (!isHr && !isMgr) {
    throw new Error("Only Reporting Manager or HR Admin can approve leave cancellation.");
  }

  if (input.action === "REJECT_CANCEL") {
    const updated = await prisma.leaveRequest.update({
      where: { id: lr.id },
      data: { cancellationStatus: "CANCELLATION_REJECTED" },
    });
    if (lr.employee.userId) {
      await prisma.notification.create({
        data: {
          userId: lr.employee.userId,
          title: `Cancellation Request Declined: ${lr.policy.name}`,
          message: `Your cancellation request for ${formatDateIso(lr.fromDate)} to ${formatDateIso(lr.toDate)} was declined.`,
          type: "LEAVE_CANCELLATION_DECISION",
          link: "/hrm?tab=leave",
        },
      });
    }
    return updated;
  }

  // APPROVE_CANCEL or HR direct CANCEL on approved leave -> restore balance & revert attendance!
  const lock = await checkSpannedMonthsPayrollLocked(lr.fromDate, lr.toDate);
  if (lock.locked) {
    throw new Error(
      `Cannot revert approved leave in locked payroll month (${lock.month}/${lock.year}).`
    );
  }

  const cancelled = await prisma.$transaction(async (tx) => {
    const updated = await tx.leaveRequest.update({
      where: { id: lr.id },
      data: {
        status: ApprovalStatus.CANCELLED,
        approvalStage: "CANCELLED",
        cancellationStatus: "CANCELLED",
        cancellationReason: input.reason?.trim() || lr.cancellationReason || "Cancelled",
        cancelledById: actor.employeeId,
        cancelledAt: now,
      },
    });

    if (paidDays > 0) {
      const bal = await tx.leaveBalance.findUnique({
        where: {
          employeeId_policyCode_fyYear: {
            employeeId: lr.employeeId,
            policyCode: lr.policyCode,
            fyYear: lr.fyYear,
          },
        },
      });
      if (bal) {
        const nextUsed = Math.max(0, roundHalf(Number(bal.used) - paidDays));
        const nextAvail = roundHalf(Number(bal.available) + paidDays);
        await tx.leaveBalance.update({
          where: { id: bal.id },
          data: { used: nextUsed, available: nextAvail },
        });
        await tx.leaveLedger.create({
          data: {
            employeeId: lr.employeeId,
            policyId: lr.policyId,
            policyCode: lr.policyCode,
            leaveType: lr.leaveType,
            fyYear: lr.fyYear,
            entryType: "REVERSAL",
            days: paidDays,
            balanceAfter: nextAvail,
            reason: `Approved leave cancelled (${formatDateIso(lr.fromDate)} to ${formatDateIso(
              lr.toDate
            )})`,
            referenceType: "LEAVE_REQUEST",
            referenceId: lr.id,
            actorId: actor.user.id,
          },
        });
      }

      if (lr.leaveType === LeaveType.COMP_OFF) {
        let toRestore = paidDays;
        const usedCredits = await tx.compOffCredit.findMany({
          where: { employeeId: lr.employeeId, status: { in: ["USED", "ACTIVE"] } },
          orderBy: { expiresAt: "desc" },
        });
        for (const c of usedCredits) {
          if (toRestore <= 0) break;
          const maxAdd = roundHalf(Number(c.days) - Number(c.remainingDays));
          if (maxAdd <= 0) continue;
          const add = Math.min(maxAdd, toRestore);
          await tx.compOffCredit.update({
            where: { id: c.id },
            data: {
              remainingDays: roundHalf(Number(c.remainingDays) + add),
              status: "ACTIVE",
            },
          });
          toRestore = roundHalf(toRestore - add);
        }
      }
    } else if (!lr.policy.isPaid && lopDays > 0) {
      const availAfter = await updateUnpaidLeaveBalance(tx, {
        employeeId: lr.employeeId,
        policyCode: lr.policyCode,
        fyYear: lr.fyYear,
        usedDelta: -lopDays,
      });
      await tx.leaveLedger.create({
        data: {
          employeeId: lr.employeeId,
          policyId: lr.policyId,
          policyCode: lr.policyCode,
          leaveType: lr.leaveType,
          fyYear: lr.fyYear,
          entryType: "REVERSAL",
          days: lopDays,
          balanceAfter: availAfter,
          reason: `Approved unpaid leave cancelled (${formatDateIso(lr.fromDate)} to ${formatDateIso(
            lr.toDate
          )})`,
          referenceType: "LEAVE_REQUEST",
          referenceId: lr.id,
          actorId: actor.user.id,
        },
      });
    }

    // Revert attendance records for counted days
    for (const dayRow of lr.daysBreakdown.filter((d) => d.isCounted)) {
      const att = await tx.attendanceRecord.findUnique({
        where: { employeeId_date: { employeeId: lr.employeeId, date: dayRow.date } },
      });
      if (!att) continue;
      if (dayRow.previousAttendanceStatus) {
        await tx.attendanceRecord.update({
          where: { id: att.id },
          data: {
            status: dayRow.previousAttendanceStatus,
            remarks: `Reverted on cancellation of leave ${lr.id}`,
          },
        });
      } else if (!att.checkInAt && !att.checkOutAt) {
        await tx.attendanceRecord.delete({ where: { id: att.id } });
      } else {
        await tx.attendanceRecord.update({
          where: { id: att.id },
          data: {
            status: AttendanceStatus.PRESENT,
            remarks: `Reverted on cancellation of leave ${lr.id}`,
          },
        });
      }
    }

    return updated;
  });

  if (lr.employee.userId) {
    await prisma.notification.create({
      data: {
        userId: lr.employee.userId,
        title: `Leave Cancelled & Balance Restored: ${lr.policy.name}`,
        message: `Your leave (${formatDateIso(lr.fromDate)} to ${formatDateIso(
          lr.toDate
        )}) has been cancelled and ${paidDays}d paid balance restored.`,
        type: "LEAVE_CANCELLED",
        link: "/hrm?tab=leave",
      },
    });
  }

  await logAudit({
    actorId: actor.user.id,
    action: "UPDATE",
    entityType: "LeaveRequest",
    entityId: lr.id,
    before: { status: lr.status, paidDays },
    after: { status: ApprovalStatus.CANCELLED, restoredDays: paidDays },
    request,
  });

  return cancelled;
}

export async function adjustEmployeeLeaveBalance(
  actor: HrmActor,
  input: {
    employeeId: string;
    policyCode: string;
    fyYear?: string;
    deltaDays: number;
    reason: string;
  },
  request?: Request
) {
  if (!isHrAdmin(actor)) throw new Error("FORBIDDEN");
  if (!input.reason || input.reason.trim().length < 3) {
    throw new Error("A reason is required for manual balance adjustment.");
  }
  if (input.deltaDays === 0) throw new Error("Adjustment days cannot be zero.");

  const fyYear = input.fyYear || getLeaveMonthKeyForDate();
  await ensureEmployeeFyBalances(input.employeeId, fyYear);

  const policy = await prisma.leavePolicy.findUnique({
    where: { code: input.policyCode },
  });
  if (!policy) throw new Error("Leave policy not found.");

  const bal = await prisma.leaveBalance.upsert({
    where: {
      employeeId_policyCode_fyYear: {
        employeeId: input.employeeId,
        policyCode: policy.code,
        fyYear,
      },
    },
    update: {},
    create: {
      employeeId: input.employeeId,
      policyId: policy.id,
      policyCode: policy.code,
      leaveType: policy.leaveType,
      fyYear,
    },
  });

  const beforeAvail = Number(bal.available);
  const delta = roundHalf(input.deltaDays);
  const nextAvail = Math.max(0, roundHalf(beforeAvail + delta));
  const nextAlloc = Math.max(0, roundHalf(Number(bal.allocated) + delta));

  const updated = await prisma.$transaction(async (tx) => {
    const up = await tx.leaveBalance.update({
      where: { id: bal.id },
      data: { allocated: nextAlloc, available: nextAvail },
    });
    await tx.leaveLedger.create({
      data: {
        employeeId: input.employeeId,
        policyId: policy.id,
        policyCode: policy.code,
        leaveType: policy.leaveType,
        fyYear,
        entryType: "ADJUSTMENT",
        days: delta,
        balanceAfter: nextAvail,
        reason: input.reason.trim(),
        referenceType: "MANUAL_ADJUSTMENT",
        referenceId: bal.id,
        actorId: actor.user.id,
      },
    });
    return up;
  });

  await logAudit({
    actorId: actor.user.id,
    action: "UPDATE",
    entityType: "LeaveBalance",
    entityId: bal.id,
    before: { allocated: Number(bal.allocated), available: beforeAvail },
    after: {
      allocated: Number(updated.allocated),
      available: Number(updated.available),
      delta,
      reason: input.reason.trim(),
    },
    request,
  });

  return updated;
}

export async function creditCompOffFromWork(
  actor: HrmActor,
  input: {
    employeeId: string;
    workedDate: string;
    days: number;
    sourceType?: "ATTENDANCE_RECORD" | "REGULARIZATION" | "OVERTIME";
    attendanceRecordId?: string;
    reason: string;
  },
  request?: Request
) {
  if (!isManagerOrHr(actor)) throw new Error("FORBIDDEN");

  const [settings, emp, policy] = await Promise.all([
    getOrCreateLeaveSettings(),
    prisma.employee.findUnique({
      where: { id: input.employeeId },
      include: { shift: true },
    }),
    prisma.leavePolicy.findUnique({ where: { code: "COMP_OFF" } }),
  ]);
  if (!emp || !policy) throw new Error("Employee or COMP_OFF policy not found.");

  const worked = toUtcDateOnly(input.workedDate);
  const holiday = await prisma.holiday.findFirst({
    where: {
      date: worked,
      isOptional: false,
      OR: [{ locationId: null }, ...(emp.workLocationId ? [{ locationId: emp.workLocationId }] : [])],
    },
  });

  const weeklyOffDays = Array.isArray(emp.shift?.weeklyOffDays)
    ? (emp.shift.weeklyOffDays as number[])
    : [0];
  const istSample = new Date(
    Date.UTC(worked.getUTCFullYear(), worked.getUTCMonth(), worked.getUTCDate(), 6, 30)
  );
  const eligible = isEligibleCompOffWorkDay({
    date: istSample,
    weeklyOffDays,
    secondFourthSatOff: emp.shift?.secondFourthSatOff ?? settings.secondFourthSatOff,
    isHoliday: Boolean(holiday),
    empGroup: emp.empGroup,
  });

  const attRecord =
    input.attendanceRecordId
      ? await prisma.attendanceRecord.findUnique({ where: { id: input.attendanceRecordId } })
      : await prisma.attendanceRecord.findUnique({
          where: { employeeId_date: { employeeId: emp.id, date: worked } },
        });

  if (!eligible && !attRecord) {
    throw new Error(
      "Comp-off can only be credited when an employee works on a Holiday or Weekly Off (linked to approved attendance/overtime)."
    );
  }

  const fyYear = getLeaveMonthKeyForDate(worked);
  await ensureEmployeeFyBalances(emp.id, fyYear);

  const days = roundHalf(input.days);
  const expiresAt = new Date(worked.getTime() + settings.compOffExpiryDays * 86_400_000);

  const credit = await prisma.$transaction(async (tx) => {
    const c = await tx.compOffCredit.create({
      data: {
        employeeId: emp.id,
        workedDate: worked,
        sourceType: input.sourceType || "ATTENDANCE_RECORD",
        attendanceRecordId: attRecord?.id ?? null,
        days,
        remainingDays: days,
        reason: input.reason.trim(),
        expiresAt,
        createdById: actor.user.id,
      },
    });

    const bal = await tx.leaveBalance.findUnique({
      where: {
        employeeId_policyCode_fyYear: {
          employeeId: emp.id,
          policyCode: "COMP_OFF",
          fyYear,
        },
      },
    });
    const nextAvail = roundHalf(Number(bal?.available ?? 0) + days);
    await tx.leaveBalance.upsert({
      where: {
        employeeId_policyCode_fyYear: {
          employeeId: emp.id,
          policyCode: "COMP_OFF",
          fyYear,
        },
      },
      update: {
        allocated: { increment: days },
        accrued: { increment: days },
        available: { increment: days },
      },
      create: {
        employeeId: emp.id,
        policyId: policy.id,
        policyCode: "COMP_OFF",
        leaveType: LeaveType.COMP_OFF,
        fyYear,
        allocated: days,
        accrued: days,
        available: days,
      },
    });

    await tx.leaveLedger.create({
      data: {
        employeeId: emp.id,
        policyId: policy.id,
        policyCode: "COMP_OFF",
        leaveType: LeaveType.COMP_OFF,
        fyYear,
        entryType: "COMP_OFF_CREDIT",
        days,
        balanceAfter: nextAvail,
        reason: `${input.reason.trim()} (worked ${formatDateIso(worked)}, expires ${formatDateIso(
          expiresAt
        )})`,
        referenceType: "COMP_OFF_CREDIT",
        referenceId: c.id,
        actorId: actor.user.id,
      },
    });

    return c;
  });

  if (emp.userId) {
    await prisma.notification.create({
      data: {
        userId: emp.userId,
        title: `Comp-off Credited: +${days}d`,
        message: `Earned ${days}d Comp-off for working on ${formatDateIso(worked)}. Valid until ${formatDateIso(
          expiresAt
        )}.`,
        type: "LEAVE_COMPOFF_CREDIT",
        link: "/hrm?tab=leave",
      },
    });
  }

  await logAudit({
    actorId: actor.user.id,
    action: "CREATE",
    entityType: "CompOffCredit",
    entityId: credit.id,
    after: {
      employeeId: emp.id,
      workedDate: formatDateIso(worked),
      days,
      expiresAt: formatDateIso(expiresAt),
    },
    request,
  });

  return credit;
}

export async function runMonthlyLeaveAccrualJob(params: {
  year: number;
  month: number;
  actorUserId?: string | null;
  request?: Request;
}) {
  const runKey = `ACCRUAL-${params.year}-${String(params.month).padStart(2, "0")}`;
  const existingRun = await prisma.leaveJobRun.findUnique({ where: { runKey } });
  if (existingRun) {
    return {
      skipped: true,
      runKey,
      message: `Monthly accrual for ${params.month}/${params.year} already ran at ${existingRun.executedAt.toISOString()}.`,
      summary: existingRun.summaryJson,
    };
  }

  const refDate = new Date(Date.UTC(params.year, params.month - 1, 1));
  const fyYear = getLeaveMonthKeyForDate(refDate);

  const [policies, employees] = await Promise.all([
    prisma.leavePolicy.findMany({
      where: {
        isActive: true,
        deletedAt: null,
        accrualMode: "MONTHLY",
        accrualPerMonth: { gt: 0 },
      },
    }),
    prisma.employee.findMany({
      where: {
        deletedAt: null,
        status: { not: EmployeeStatus.EXITED },
        joiningDate: { lte: new Date(Date.UTC(params.year, params.month, 0)) },
      },
      select: { id: true, status: true, employmentType: true, gender: true, probationEndDate: true },
    }),
  ]);

  let creditsCount = 0;
  let totalDaysCredited = 0;

  for (const emp of employees) {
    for (const p of policies) {
      const elig = validatePolicyEligibility({
        policy: {
          name: p.name,
          isActive: p.isActive,
          effectiveFrom: p.effectiveFrom,
          allowProbation: p.allowProbation,
          applicableGender: p.applicableGender,
          applicableEmploymentTypes: Array.isArray(p.applicableEmploymentTypes)
            ? (p.applicableEmploymentTypes as string[])
            : [],
        },
        employee: emp,
        fromDate: refDate,
      });
      if (!elig.eligible) continue;

      const inc = Number(p.accrualPerMonth);
      const existing = await prisma.leaveBalance.findUnique({
        where: {
          employeeId_policyCode_fyYear: {
            employeeId: emp.id,
            policyCode: p.code,
            fyYear,
          },
        },
      });
      const prevAccrued = Number(existing?.accrued ?? 0);
      const prevAvail = Number(existing?.available ?? 0);
      const nextAccrued = roundTwo(prevAccrued + inc);
      const nextAvail = roundTwo(prevAvail + inc);

      await prisma.$transaction(async (tx) => {
        await tx.leaveBalance.upsert({
          where: {
            employeeId_policyCode_fyYear: {
              employeeId: emp.id,
              policyCode: p.code,
              fyYear,
            },
          },
          update: {
            accrued: nextAccrued,
            allocated: { increment: inc },
            available: nextAvail,
          },
          create: {
            employeeId: emp.id,
            policyId: p.id,
            policyCode: p.code,
            leaveType: p.leaveType,
            fyYear,
            allocated: inc,
            accrued: inc,
            available: inc,
          },
        });
        await tx.leaveLedger.create({
          data: {
            employeeId: emp.id,
            policyId: p.id,
            policyCode: p.code,
            leaveType: p.leaveType,
            fyYear,
            entryType: "ACCRUAL",
            days: inc,
            balanceAfter: nextAvail,
            reason: `Monthly accrual for ${params.month}/${params.year}`,
            referenceType: "MONTHLY_ACCRUAL_JOB",
            referenceId: runKey,
            actorId: params.actorUserId ?? null,
          },
        });
      });
      creditsCount += 1;
      totalDaysCredited = roundTwo(totalDaysCredited + inc);
    }
  }

  const summary = {
    fyYear,
    month: params.month,
    year: params.year,
    creditsCount,
    totalDaysCredited,
  };
  await prisma.leaveJobRun.create({
    data: {
      jobType: "MONTHLY_ACCRUAL",
      runKey,
      status: "COMPLETED",
      summaryJson: summary,
      executedById: params.actorUserId ?? null,
    },
  });
  await logAudit({
    actorId: params.actorUserId ?? null,
    action: "CREATE",
    entityType: "LeaveJobRun",
    entityId: runKey,
    after: summary,
    request: params.request,
  });

  return { skipped: false, runKey, summary };
}

export async function runYearEndRolloverJob(params: {
  closingFyYear: string;
  processEncashment?: boolean;
  actorUserId?: string | null;
  request?: Request;
}) {
  const isMonthlyKey = /^\d{4}-\d{2}$/.test(params.closingFyYear);
  const nextFyYear = isMonthlyKey
    ? getNextLeaveMonthKey(params.closingFyYear)
    : getNextFyYear(params.closingFyYear);
  const runKey = `ROLLOVER-${params.closingFyYear}-TO-${nextFyYear}`;
  const existingRun = await prisma.leaveJobRun.findUnique({ where: { runKey } });
  if (existingRun) {
    return {
      skipped: true,
      runKey,
      message: `Rollover from ${params.closingFyYear} to ${nextFyYear} already executed.`,
      summary: existingRun.summaryJson,
    };
  }

  const [policies, balances, employees] = await Promise.all([
    prisma.leavePolicy.findMany({ where: { isActive: true, deletedAt: null } }),
    prisma.leaveBalance.findMany({ where: { fyYear: params.closingFyYear } }),
    prisma.employee.findMany({
      where: { deletedAt: null, status: { not: EmployeeStatus.EXITED } },
      select: { id: true },
    }),
  ]);

  const policyMap = new Map(policies.map((p) => [p.code, p]));
  const balMap = new Map(balances.map((b) => [`${b.employeeId}:${b.policyCode}`, b]));

  let processedCount = 0;
  let totalCarriedForward = 0;
  let totalEncashed = 0;
  let totalLapsed = 0;

  for (const emp of employees) {
    for (const p of policies) {
      if (p.leaveType === LeaveType.MATERNITY_PATERNITY) continue;
      const closingBal = balMap.get(`${emp.id}:${p.code}`);
      const avail = Number(closingBal?.available ?? 0);
      const calc = isMonthlyKey
        ? computeMonthEndRollover({
            availableClosing: avail,
            carryForwardMax: Number(p.carryForwardMax),
            encashmentAllowed: p.encashmentAllowed,
            encashmentMax: Number(p.encashmentMax),
            processEncashment: params.processEncashment ?? true,
            nextMonthQuota:
              Number(p.accrualPerMonth) > 0
                ? Number(p.accrualPerMonth)
                : roundHalf(Number(p.yearlyQuota) / 12),
          })
        : computeYearEndRollover({
            availableClosing: avail,
            carryForwardMax: Number(p.carryForwardMax),
            encashmentAllowed: p.encashmentAllowed,
            encashmentMax: Number(p.encashmentMax),
            processEncashment: params.processEncashment ?? true,
            nextFyYearlyQuota: Number(p.yearlyQuota),
            nextFyAccrualMode: p.accrualMode,
          });

      await prisma.$transaction(async (tx) => {
        if (closingBal && (calc.encashed > 0 || calc.lapsed > 0)) {
          await tx.leaveBalance.update({
            where: { id: closingBal.id },
            data: {
              encashed: { increment: calc.encashed },
              lapsed: { increment: calc.lapsed },
              available: 0,
            },
          });
          if (calc.encashed > 0) {
            await tx.leaveLedger.create({
              data: {
                employeeId: emp.id,
                policyId: p.id,
                policyCode: p.code,
                leaveType: p.leaveType,
                fyYear: params.closingFyYear,
                entryType: "ENCASHMENT",
                days: -calc.encashed,
                balanceAfter: roundHalf(avail - calc.encashed),
                reason: `FY ${params.closingFyYear} year-end encashment`,
                referenceType: "YEAR_END_ROLLOVER_JOB",
                referenceId: runKey,
                actorId: params.actorUserId ?? null,
              },
            });
          }
          if (calc.lapsed > 0) {
            await tx.leaveLedger.create({
              data: {
                employeeId: emp.id,
                policyId: p.id,
                policyCode: p.code,
                leaveType: p.leaveType,
                fyYear: params.closingFyYear,
                entryType: "LAPSE",
                days: -calc.lapsed,
                balanceAfter: calc.carriedForward,
                reason: `FY ${params.closingFyYear} year-end lapse above carry-forward cap (${Number(
                  p.carryForwardMax
                )}d)`,
                referenceType: "YEAR_END_ROLLOVER_JOB",
                referenceId: runKey,
                actorId: params.actorUserId ?? null,
              },
            });
          }
        }

        const nextBal = await tx.leaveBalance.upsert({
          where: {
            employeeId_policyCode_fyYear: {
              employeeId: emp.id,
              policyCode: p.code,
              fyYear: nextFyYear,
            },
          },
          update: {},
          create: {
            employeeId: emp.id,
            policyId: p.id,
            policyCode: p.code,
            leaveType: p.leaveType,
            fyYear: nextFyYear,
            opening: calc.nextOpening,
            carriedForward: calc.carriedForward,
            allocated: calc.nextAllocated,
            accrued: calc.nextAllocated,
            available: calc.nextAvailable,
          },
        });

        if (calc.carriedForward > 0) {
          await tx.leaveLedger.create({
            data: {
              employeeId: emp.id,
              policyId: p.id,
              policyCode: p.code,
              leaveType: p.leaveType,
              fyYear: nextFyYear,
              entryType: "CARRY_FORWARD",
              days: calc.carriedForward,
              balanceAfter: Number(nextBal.available),
              reason: `Carried forward from FY ${params.closingFyYear}`,
              referenceType: "YEAR_END_ROLLOVER_JOB",
              referenceId: runKey,
              actorId: params.actorUserId ?? null,
            },
          });
        }
        if (calc.nextAllocated > 0) {
          await tx.leaveLedger.create({
            data: {
              employeeId: emp.id,
              policyId: p.id,
              policyCode: p.code,
              leaveType: p.leaveType,
              fyYear: nextFyYear,
              entryType: "OPENING",
              days: calc.nextAllocated,
              balanceAfter: Number(nextBal.available),
              reason: `FY ${nextFyYear} opening upfront quota`,
              referenceType: "YEAR_END_ROLLOVER_JOB",
              referenceId: runKey,
              actorId: params.actorUserId ?? null,
            },
          });
        }
      });

      processedCount += 1;
      totalCarriedForward = roundHalf(totalCarriedForward + calc.carriedForward);
      totalEncashed = roundHalf(totalEncashed + calc.encashed);
      totalLapsed = roundHalf(totalLapsed + calc.lapsed);
    }
  }

  void policyMap;
  const summary = {
    closingFyYear: params.closingFyYear,
    nextFyYear,
    processedCount,
    totalCarriedForward,
    totalEncashed,
    totalLapsed,
  };
  await prisma.leaveJobRun.create({
    data: {
      jobType: "FY_ROLLOVER",
      runKey,
      status: "COMPLETED",
      summaryJson: summary,
      executedById: params.actorUserId ?? null,
    },
  });
  await logAudit({
    actorId: params.actorUserId ?? null,
    action: "CREATE",
    entityType: "LeaveJobRun",
    entityId: runKey,
    after: summary,
    request: params.request,
  });

  return { skipped: false, runKey, summary };
}

export async function runLeaveAutomationSweep(
  now = new Date(),
  actorUserId?: string | null
) {
  const settings = await getOrCreateLeaveSettings();
  const todayIst = getIstDateOnlyUtc(now);
  const tomorrowIst = new Date(todayIst.getTime() + 86_400_000);

  // 1. Auto-escalate pending leaves > autoEscalateDays (default 3)
  const pendingLeaves = await prisma.leaveRequest.findMany({
    where: {
      status: ApprovalStatus.PENDING,
      approvalStage: "MANAGER_PENDING",
      deletedAt: null,
    },
    include: {
      employee: { select: { id: true, fullName: true } },
      policy: { select: { name: true } },
    },
  });

  const toEscalate = pendingLeaves.filter((lr) =>
    shouldAutoEscalateLeavePending({
      createdAt: lr.createdAt,
      now,
      autoEscalateDays: settings.autoEscalateDays,
      approvalStage: lr.approvalStage,
    })
  );

  let escalatedCount = 0;
  if (toEscalate.length > 0) {
    const hrAdmins = await prisma.employee.findMany({
      where: { hrmRole: HrmRole.HR_ADMIN, userId: { not: null }, deletedAt: null },
      select: { userId: true },
    });
    for (const lr of toEscalate) {
      const reason = lr.escalationReason
        ? `${lr.escalationReason}, AUTO_ESCALATED_${settings.autoEscalateDays}D`
        : `AUTO_ESCALATED_${settings.autoEscalateDays}D`;
      await prisma.leaveRequest.update({
        where: { id: lr.id },
        data: {
          requiresHrApproval: true,
          approvalStage: "HR_PENDING",
          escalatedToHrAt: now,
          escalationReason: reason,
        },
      });
      await Promise.all([
        ...hrAdmins
          .filter((h) => h.userId)
          .map((h) =>
            prisma.notification.create({
              data: {
                userId: h.userId!,
                title: `Auto-Escalated Leave: ${lr.employee.fullName}`,
                message: `${lr.policy.name} (${formatDateIso(lr.fromDate)} to ${formatDateIso(
                  lr.toDate
                )}) pending >${settings.autoEscalateDays} days. Escalated to HR.`,
                type: "LEAVE_AUTO_ESCALATED",
                link: "/hrm?tab=leave",
              },
            })
          ),
        logAudit({
          actorId: actorUserId ?? null,
          action: "UPDATE",
          entityType: "LeaveRequest",
          entityId: lr.id,
          before: { approvalStage: "MANAGER_PENDING" },
          after: { approvalStage: "HR_PENDING", escalationReason: reason },
        }),
      ]);
      escalatedCount += 1;
    }
  }

  // 2. Expire Comp-off credits past expiresAt
  const activeCredits = await prisma.compOffCredit.findMany({
    where: { status: "ACTIVE", remainingDays: { gt: 0 } },
  });
  const expired = findExpiredCompOffCredits(
    activeCredits.map((c) => ({ ...c, remainingDays: Number(c.remainingDays) })),
    now
  );
  let lapsedCompOffDays = 0;
  const compOffPolicy = await prisma.leavePolicy.findUnique({ where: { code: "COMP_OFF" } });

  for (const credit of expired) {
    const lapseAmt = Number(credit.remainingDays);
    const fyYear = getLeaveMonthKeyForDate(now);
    await prisma.$transaction(async (tx) => {
      await tx.compOffCredit.update({
        where: { id: credit.id },
        data: { status: "EXPIRED", remainingDays: 0, lapsedAt: now },
      });
      if (compOffPolicy) {
        const bal = await tx.leaveBalance.findUnique({
          where: {
            employeeId_policyCode_fyYear: {
              employeeId: credit.employeeId,
              policyCode: "COMP_OFF",
              fyYear,
            },
          },
        });
        if (bal) {
          const nextAvail = Math.max(0, roundHalf(Number(bal.available) - lapseAmt));
          await tx.leaveBalance.update({
            where: { id: bal.id },
            data: {
              lapsed: { increment: lapseAmt },
              available: nextAvail,
            },
          });
          await tx.leaveLedger.create({
            data: {
              employeeId: credit.employeeId,
              policyId: compOffPolicy.id,
              policyCode: "COMP_OFF",
              leaveType: LeaveType.COMP_OFF,
              fyYear,
              entryType: "LAPSE",
              days: -lapseAmt,
              balanceAfter: nextAvail,
              reason: `Comp-off credit expired on ${formatDateIso(credit.expiresAt)}`,
              referenceType: "COMP_OFF_CREDIT",
              referenceId: credit.id,
              actorId: actorUserId ?? null,
            },
          });
        }
      }
    });
    lapsedCompOffDays = roundHalf(lapsedCompOffDays + lapseAmt);
  }

  // 3. Notify team lead / reporting manager about leaves starting tomorrow (idempotent per date)
  const reminderKey = `REMINDERS-${formatDateIso(todayIst)}`;
  let tomorrowRemindersSent = 0;
  const alreadyReminded = await prisma.leaveJobRun.findUnique({ where: { runKey: reminderKey } });
  if (!alreadyReminded) {
    const startingTomorrow = await prisma.leaveRequest.findMany({
      where: {
        status: ApprovalStatus.APPROVED,
        deletedAt: null,
        fromDate: tomorrowIst,
      },
      include: {
        employee: {
          select: {
            fullName: true,
            reportingManager: { select: { userId: true } },
          },
        },
        policy: { select: { name: true } },
      },
    });
    for (const lr of startingTomorrow) {
      const mgrUserId = lr.employee.reportingManager?.userId;
      if (!mgrUserId) continue;
      await prisma.notification.create({
        data: {
          userId: mgrUserId,
          title: `Upcoming Leave Tomorrow: ${lr.employee.fullName}`,
          message: `${lr.employee.fullName} starts ${Number(lr.days)}d ${lr.policy.name} tomorrow (${formatDateIso(
            tomorrowIst
          )}).`,
          type: "LEAVE_TOMORROW_REMINDER",
          link: "/hrm?tab=leave",
        },
      });
      tomorrowRemindersSent += 1;
    }
    await prisma.leaveJobRun.create({
      data: {
        jobType: "REMINDERS",
        runKey: reminderKey,
        status: "COMPLETED",
        summaryJson: { tomorrowRemindersSent },
        executedById: actorUserId ?? null,
      },
    });
  }

  return {
    escalatedCount,
    expiredCompOffCount: expired.length,
    lapsedCompOffDays,
    tomorrowRemindersSent,
  };
}

export async function listLeaveWorkspace(
  actor: HrmActor,
  params: {
    fyYear?: string;
    month?: number;
    year?: number;
    status?: string;
    policyCode?: string;
    departmentId?: string;
    employeeId?: string;
    fromDate?: string;
    toDate?: string;
  }
) {
  await ensureDefaultLeavePolicies();
  const settings = await getOrCreateLeaveSettings();
  const istNow = getIstDateParts(new Date());
  const calYear = params.year || istNow.year;
  const calMonth = params.month || istNow.month + 1;
  const calStart = new Date(Date.UTC(calYear, calMonth - 1, 1));
  const calEnd = new Date(Date.UTC(calYear, calMonth, 0));
  const fyYear = params.fyYear || `${calYear}-${String(calMonth).padStart(2, "0")}`;
  const monthLabel = getLeaveMonthBounds(fyYear).label;

  if (actor.employeeId) {
    await ensureEmployeeFyBalances(actor.employeeId, fyYear);
  }

  const scope = employeeScopeWhere(actor);
  const isManager = isManagerOrHr(actor);
  const isHr = isHrAdmin(actor);
  const isAcct = actor.hrmRole === HrmRole.ACCOUNTANT;

  const requestFilter: Prisma.LeaveRequestWhereInput = {
    deletedAt: null,
    employee: isHr
      ? params.departmentId
        ? { departmentId: params.departmentId, deletedAt: null }
        : { deletedAt: null }
      : isManager
      ? {
          ...scope,
          ...(params.departmentId ? { departmentId: params.departmentId } : {}),
        }
      : { id: actor.employeeId || "__none__" },
    ...(params.status && params.status !== "ALL"
      ? { status: params.status as ApprovalStatus }
      : {}),
    ...(params.policyCode && params.policyCode !== "ALL"
      ? { policyCode: params.policyCode }
      : {}),
    ...(params.employeeId ? { employeeId: params.employeeId } : {}),
    ...(params.fromDate
      ? { toDate: { gte: toUtcDateOnly(params.fromDate) } }
      : !params.toDate
      ? { OR: [{ toDate: { gte: calStart }, fromDate: { lte: calEnd } }, { status: ApprovalStatus.PENDING }] }
      : {}),
    ...(params.toDate ? { fromDate: { lte: toUtcDateOnly(params.toDate) } } : {}),
  };

  const todayIst = getIstDateOnlyUtc(new Date());
  const weekAhead = new Date(todayIst.getTime() + 7 * 86_400_000);
  const monthStart = calStart;
  const monthEnd = calEnd;

  // Ensure monthly LeaveBalance rows exist for active employees in the selected month
  if ((isManager || isAcct) && /^\d{4}-\d{2}$/.test(fyYear)) {
    const activeScoped = await prisma.employee.findMany({
      where: { ...scope, deletedAt: null, status: { not: EmployeeStatus.EXITED } },
      select: { id: true },
    });
    const existingPeriodEmps = new Set(
      (
        await prisma.leaveBalance.findMany({
          where: { fyYear },
          select: { employeeId: true },
          distinct: ["employeeId"],
        })
      ).map((b) => b.employeeId)
    );
    for (const empRow of activeScoped) {
      if (!existingPeriodEmps.has(empRow.id)) {
        await ensureEmployeeFyBalances(empRow.id, fyYear);
      }
    }
  }

  const [
    policies,
    holidays,
    departments,
    myBalances,
    myRequests,
    myCompOffs,
    myLedger,
    scopedRequests,
    teamActivity,
    scopedBalances,
    calendarLeaves,
    deptActiveCountsRaw,
    jobRuns,
  ] = await Promise.all([
    prisma.leavePolicy.findMany({
      where: { deletedAt: null },
      orderBy: [{ isCustom: "asc" }, { createdAt: "asc" }],
    }),
    prisma.holiday.findMany({
      where: {
        date: { gte: new Date(Date.UTC(calYear, 0, 1)), lte: new Date(Date.UTC(calYear, 11, 31)) },
      },
      include: { location: { select: { id: true, name: true } } },
      orderBy: { date: "asc" },
    }),
    prisma.department.findMany({
      where: { isActive: true },
      orderBy: { name: "asc" },
    }),
    actor.employeeId
      ? prisma.leaveBalance.findMany({
          where: { employeeId: actor.employeeId, fyYear },
          include: { policy: true },
          orderBy: { policy: { isCustom: "asc" } },
        })
      : Promise.resolve([]),
    actor.employeeId
      ? prisma.leaveRequest.findMany({
          where: { employeeId: actor.employeeId, deletedAt: null },
          include: {
            policy: { select: { name: true, colorHex: true, isPaid: true } },
            approver: { select: { id: true, fullName: true } },
            daysBreakdown: { orderBy: { date: "asc" } },
          },
          orderBy: { createdAt: "desc" },
          take: 50,
        })
      : Promise.resolve([]),
    actor.employeeId
      ? prisma.compOffCredit.findMany({
          where: { employeeId: actor.employeeId },
          orderBy: { workedDate: "desc" },
        })
      : Promise.resolve([]),
    actor.employeeId
      ? prisma.leaveLedger.findMany({
          where: { employeeId: actor.employeeId, fyYear },
          include: { policy: { select: { name: true, colorHex: true } } },
          orderBy: { createdAt: "desc" },
          take: 50,
        })
      : Promise.resolve([]),
    isManager
      ? prisma.leaveRequest.findMany({
          where: requestFilter,
          include: {
            employee: {
              select: {
                id: true,
                empCode: true,
                fullName: true,
                designation: true,
                hrmRole: true,
                departmentId: true,
                department: { select: { id: true, name: true, minStaffingCount: true, minStaffingPercent: true } },
                reportingManagerId: true,
                reportingManager: { select: { id: true, fullName: true } },
              },
            },
            policy: { select: { id: true, code: true, name: true, colorHex: true, isPaid: true } },
            approver: { select: { id: true, fullName: true } },
            daysBreakdown: { orderBy: { date: "asc" } },
          },
          orderBy: [{ status: "asc" }, { createdAt: "desc" }],
        })
      : Promise.resolve([]),
    // The approval queue filters must not hide staffing conflicts or change the team totals.
    isManager
      ? prisma.leaveRequest.findMany({
          where: {
            deletedAt: null,
            employee: scope,
            OR: [
              { status: ApprovalStatus.PENDING },
              { status: ApprovalStatus.APPROVED, OR: [
                { fromDate: { lte: calEnd }, toDate: { gte: calStart } },
                { toDate: { gte: todayIst } },
                ...(params.fromDate || params.toDate ? [{
                  fromDate: params.toDate ? { lte: toUtcDateOnly(params.toDate) } : undefined,
                  toDate: params.fromDate ? { gte: toUtcDateOnly(params.fromDate) } : undefined,
                }] : []),
              ] },
            ],
          },
          select: {
            id: true, employeeId: true, fromDate: true, toDate: true, status: true,
            employee: { select: { departmentId: true, fullName: true, empCode: true } },
          },
        })
      : Promise.resolve([]),
    isManager || isAcct
      ? prisma.leaveBalance.findMany({
          where: {
            fyYear,
            employee: {
              ...scope,
              status: { not: EmployeeStatus.EXITED },
            },
          },
          include: {
            employee: {
              select: {
                id: true,
                empCode: true,
                fullName: true,
                designation: true,
                department: { select: { id: true, name: true } },
              },
            },
            policy: { select: { code: true, name: true, colorHex: true, isPaid: true } },
          },
          orderBy: [{ employee: { empCode: "asc" } }],
        })
      : Promise.resolve([]),
    isManager
      ? prisma.leaveRequest.findMany({
          where: {
            deletedAt: null,
            status: { in: [ApprovalStatus.APPROVED, ApprovalStatus.PENDING] },
            fromDate: { lte: calEnd },
            toDate: { gte: calStart },
            employee: isHr
              ? params.departmentId
                ? { departmentId: params.departmentId, deletedAt: null }
                : { deletedAt: null }
              : {
                  ...scope,
                  ...(params.departmentId ? { departmentId: params.departmentId } : {}),
                },
          },
          include: {
            employee: {
              select: {
                id: true,
                fullName: true,
                empCode: true,
                departmentId: true,
                department: { select: { id: true, name: true } },
              },
            },
            policy: { select: { name: true, colorHex: true, code: true } },
            daysBreakdown: true,
          },
        })
      : Promise.resolve([]),
    isManager
      ? prisma.employee.groupBy({
          by: ["departmentId"],
          where: { deletedAt: null, status: { not: EmployeeStatus.EXITED } },
          _count: true,
        })
      : Promise.resolve([]),
    isHr
      ? prisma.leaveJobRun.findMany({ orderBy: { executedAt: "desc" }, take: 15 })
      : Promise.resolve([]),
  ]);

  // Company Summary KPIs (Manager/HR)
  const pendingApprovals = teamActivity.filter(
    (r) => r.status === ApprovalStatus.PENDING
  ).length;
  const onLeaveToday = teamActivity.filter(
    (r) =>
      r.status === ApprovalStatus.APPROVED &&
      r.fromDate.getTime() <= todayIst.getTime() &&
      r.toDate.getTime() >= todayIst.getTime()
  ).length;
  const upcomingThisWeek = teamActivity.filter(
    (r) =>
      r.status === ApprovalStatus.APPROVED &&
      r.fromDate.getTime() > todayIst.getTime() &&
      r.fromDate.getTime() <= weekAhead.getTime()
  ).length;
  const approvedThisMonth = teamActivity.filter(
    (r) =>
      r.status === ApprovalStatus.APPROVED &&
      r.fromDate.getTime() <= monthEnd.getTime() &&
      r.toDate.getTime() >= monthStart.getTime()
  ).length;

  // Enrich team requests with balance & overlapping teammates for detail panel
  const deptCountMap = new Map(
    deptActiveCountsRaw.map((d) => [d.departmentId || "NONE", d._count])
  );
  const empBalByKey = new Map(
    scopedBalances.map((b) => [`${b.employeeId}:${b.policyCode}`, Number(b.available)])
  );

  const enrichedTeamRequests = scopedRequests.map((r) => {
    const overlaps = teamActivity
      .filter(
        (other) =>
          other.id !== r.id &&
          other.employeeId !== r.employeeId &&
          (other.status === ApprovalStatus.APPROVED || other.status === ApprovalStatus.PENDING) &&
          other.employee.departmentId === r.employee.departmentId &&
          other.fromDate.getTime() <= r.toDate.getTime() &&
          other.toDate.getTime() >= r.fromDate.getTime()
      )
      .map((o) => ({
        id: o.id,
        fullName: o.employee.fullName,
        empCode: o.employee.empCode,
        status: o.status,
        fromDate: formatDateIso(o.fromDate),
        toDate: formatDateIso(o.toDate),
      }));

    const criticalKeywords = ["manager", "supervisor", "chemist", "lead", "head"];
    const isCriticalRole = criticalKeywords.some((kw) =>
      r.employee.designation.toLowerCase().includes(kw)
    );

    const perm = canActorApproveLeave({
      actorHrmRole: actor.hrmRole,
      actorEmployeeId: actor.employeeId,
      actorDepartmentId: actor.departmentId,
      actorActingDepartmentIds: actor.actingDepartmentIds,
      actorActingForHeadIds: actor.actingForHeadEmployeeIds,
      actorIsSuperAdmin: isAdminRole(actor.user),
      targetEmployeeId: r.employeeId,
      targetManagerId: r.employee.reportingManagerId,
      targetDepartmentId: r.employee.departmentId,
      targetHrmRole: r.employee.hrmRole,
      approvalStage: r.approvalStage,
      requiresHrApproval: r.requiresHrApproval,
      status: r.status,
    });

    return {
      ...r,
      days: Number(r.days),
      paidDays: Number(r.paidDays),
      lopDays: Number(r.lopDays),
      calendarDays: Number(r.calendarDays),
      fromDate: formatDateIso(r.fromDate),
      toDate: formatDateIso(r.toDate),
      reviewedAt: r.reviewedAt?.toISOString() ?? null,
      createdAt: r.createdAt.toISOString(),
      currentAvailableBalance: empBalByKey.get(`${r.employeeId}:${r.policyCode}`) ?? 0,
      teamOverlaps: overlaps,
      isCriticalRole,
      canApprove: perm.allowed,
      cannotApproveReason: perm.reason ?? null,
      daysBreakdown: r.daysBreakdown.map((d) => ({
        ...d,
        date: formatDateIso(d.date),
        dayValue: Number(d.dayValue),
      })),
    };
  });

  // Compute day-level Team Calendar entries + Minimum Staffing alerts
  const deptMap = new Map(departments.map((d) => [d.id, d]));
  const calendarDayMap = new Map<
    string,
    {
      date: string;
      entries: Array<{
        requestId: string;
        employeeId: string;
        fullName: string;
        empCode: string;
        departmentId: string | null;
        departmentName: string;
        policyName: string;
        colorHex: string;
        dayPart: string;
        status: ApprovalStatus;
      }>;
      staffingAlerts: Array<{
        departmentId: string;
        departmentName: string;
        onLeaveCount: number;
        totalStaff: number;
        remainingStaff: number;
        staffingPercent: number;
      }>;
    }
  >();

  for (const lr of calendarLeaves) {
    const counted = lr.daysBreakdown.filter((d) => d.isCounted);
    const iterDates =
      counted.length > 0
        ? counted.map((d) => ({ iso: formatDateIso(d.date), dayPart: d.dayPart }))
        : (() => {
            const arr: Array<{ iso: string; dayPart: string }> = [];
            let cur = toUtcDateOnly(lr.fromDate);
            const end = toUtcDateOnly(lr.toDate);
            while (cur.getTime() <= end.getTime()) {
              arr.push({ iso: formatDateIso(cur), dayPart: lr.isHalfDay ? lr.halfDaySession || "FIRST_HALF" : "FULL" });
              cur = new Date(cur.getTime() + 86_400_000);
            }
            return arr;
          })();

    for (const item of iterDates) {
      if (item.iso < formatDateIso(calStart) || item.iso > formatDateIso(calEnd)) continue;
      if (!calendarDayMap.has(item.iso)) {
        calendarDayMap.set(item.iso, { date: item.iso, entries: [], staffingAlerts: [] });
      }
      calendarDayMap.get(item.iso)!.entries.push({
        requestId: lr.id,
        employeeId: lr.employee.id,
        fullName: lr.employee.fullName,
        empCode: lr.employee.empCode,
        departmentId: lr.employee.departmentId,
        departmentName: lr.employee.department?.name ?? "Unassigned",
        policyName: lr.policy.name,
        colorHex: lr.policy.colorHex,
        dayPart: item.dayPart,
        status: lr.status,
      });
    }
  }

  for (const dayObj of calendarDayMap.values()) {
    const byDept = new Map<string, Set<string>>();
    for (const e of dayObj.entries) {
      if (!e.departmentId) continue;
      if (!byDept.has(e.departmentId)) byDept.set(e.departmentId, new Set());
      byDept.get(e.departmentId)!.add(e.employeeId);
    }
    for (const [deptId, empSet] of byDept.entries()) {
      const dept = deptMap.get(deptId);
      const total = deptCountMap.get(deptId) ?? 0;
      if (!dept || total === 0) continue;
      const st = evaluateTeamStaffing({
        totalDepartmentActive: total,
        onLeaveCount: empSet.size,
        minStaffingCount: dept.minStaffingCount,
        minStaffingPercent: dept.minStaffingPercent,
      });
      if (st.isUnderstaffed) {
        dayObj.staffingAlerts.push({
          departmentId: deptId,
          departmentName: dept.name,
          onLeaveCount: empSet.size,
          totalStaff: total,
          remainingStaff: st.remainingStaff,
          staffingPercent: st.staffingPercent,
        });
      }
    }
  }

  return {
    fyYear,
    monthLabel,
    calendarMonth: calMonth,
    calendarYear: calYear,
    permissions: {
      hrmRole: actor.hrmRole,
      isHrAdmin: isHr,
      isManagerOrHr: isManager,
      isAccountantOrHr: isAccountantOrHr(actor),
      isAccountantReadOnly: isAcct,
    },
    settings: {
      ...settings,
      lowBalanceThreshold: Number(settings.lowBalanceThreshold),
      weeklyOffDays: Array.isArray(settings.weeklyOffDays)
        ? (settings.weeklyOffDays as number[])
        : [0],
    },
    policies: policies.map((p) => ({
      ...p,
      yearlyQuota: Number(p.yearlyQuota),
      carryForwardMax: Number(p.carryForwardMax),
      accrualPerMonth: Number(p.accrualPerMonth),
      encashmentMax: Number(p.encashmentMax),
      documentRequiredAfterDays: Number(p.documentRequiredAfterDays),
      effectiveFrom: formatDateIso(p.effectiveFrom),
      applicableEmploymentTypes: Array.isArray(p.applicableEmploymentTypes)
        ? (p.applicableEmploymentTypes as string[])
        : [],
    })),
    holidays: holidays.map((h) => ({
      id: h.id,
      name: h.name,
      date: formatDateIso(h.date),
      isOptional: h.isOptional,
      locationId: h.locationId,
      locationName: h.location?.name ?? "All Locations",
    })),
    departments: departments.map((d) => ({
      id: d.id,
      name: d.name,
      code: d.code,
      minStaffingCount: d.minStaffingCount,
      minStaffingPercent: d.minStaffingPercent,
      activeCount: deptCountMap.get(d.id) ?? 0,
    })),
    myBalances: myBalances.map((b) => ({
      id: b.id,
      policyId: b.policyId,
      policyCode: b.policyCode,
      policyName: b.policy.name,
      colorHex: b.policy.colorHex,
      isPaid: b.policy.isPaid,
      leaveType: b.leaveType,
      fyYear: b.fyYear,
      opening: Number(b.opening),
      allocated: Number(b.allocated),
      carriedForward: Number(b.carriedForward),
      accrued: Number(b.accrued),
      used: Number(b.used),
      pending: Number(b.pending),
      lapsed: Number(b.lapsed),
      encashed: Number(b.encashed),
      available: Number(b.available),
    })),
    myRequests: myRequests.map((r) => ({
      ...r,
      days: Number(r.days),
      paidDays: Number(r.paidDays),
      lopDays: Number(r.lopDays),
      calendarDays: Number(r.calendarDays),
      fromDate: formatDateIso(r.fromDate),
      toDate: formatDateIso(r.toDate),
      reviewedAt: r.reviewedAt?.toISOString() ?? null,
      createdAt: r.createdAt.toISOString(),
      daysBreakdown: r.daysBreakdown.map((d) => ({
        ...d,
        date: formatDateIso(d.date),
        dayValue: Number(d.dayValue),
      })),
    })),
    myCompOffs: myCompOffs.map((c) => ({
      ...c,
      workedDate: formatDateIso(c.workedDate),
      expiresAt: formatDateIso(c.expiresAt),
      days: Number(c.days),
      remainingDays: Number(c.remainingDays),
    })),
    myLedger: myLedger.map((l) => ({
      ...l,
      days: Number(l.days),
      balanceAfter: Number(l.balanceAfter),
      createdAt: l.createdAt.toISOString(),
    })),
    summary: {
      pendingApprovals,
      onLeaveToday,
      upcomingThisWeek,
      approvedThisMonth,
    },
    teamRequests: enrichedTeamRequests,
    teamCalendarDays: Array.from(calendarDayMap.values()),
    employeeBalances: scopedBalances.map((b) => ({
      id: b.id,
      employeeId: b.employeeId,
      empCode: b.employee.empCode,
      fullName: b.employee.fullName,
      designation: b.employee.designation,
      departmentName: b.employee.department?.name ?? "Unassigned",
      policyCode: b.policy.code,
      policyName: b.policy.name,
      colorHex: b.policy.colorHex,
      isPaid: b.policy.isPaid,
      fyYear: b.fyYear,
      opening: Number(b.opening),
      allocated: Number(b.allocated),
      accrued: Number(b.accrued),
      used: Number(b.used),
      pending: Number(b.pending),
      available: Number(b.available),
    })),
    jobRuns: jobRuns.map((j) => ({
      ...j,
      executedAt: j.executedAt.toISOString(),
    })),
  };
}
