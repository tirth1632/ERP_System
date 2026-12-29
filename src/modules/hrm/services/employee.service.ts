import { getIstDateOnlyUtc } from "./shift-attendance.service";
import {
  AttendanceStatus,
  EmployeeGroup,
  EmployeeStatus,
  EmploymentEventType,
  EmploymentType,
  ApprovalStatus,
  LeaveType,
  Prisma,
} from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { deleteBiometricsOnExit } from "@/modules/hrm/services/face.service";
import {
  calculateMonthlyQuotaAllocation,
  getFyBounds,
  getLeaveMonthKeyForDate,
  roundTwo,
} from "@/modules/hrm/leave/rules";
import {
  canAccessEmployeeById,
  canViewEmployeeCompensation,
  canViewUnmaskedAadhaar,
  canViewUnmaskedBank,
  employeeScopeWhere,
  HrmActor,
  isHrAdmin,
  maskAadhaar,
  maskBankAccount,
  maskPan,
} from "@/modules/hrm/rbac";
import { z } from "zod";
import {
  createEmployeeSchema,
  createHistorySchema,
  updateEmployeeSchema,
} from "@/modules/hrm/validators/employee";

export function getTodayUtcDate(): Date {
  return getIstDateOnlyUtc(new Date());
}

export function getCurrentFinancialYear(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth(); // 0-indexed: 3 = April
  const startYear = m >= 3 ? y : y - 1;
  return `${startYear}-${String(startYear + 1).slice(-2)}`;
}

export async function getHrmSummary(actor: HrmActor) {
  const today = getTodayUtcDate();
  const scope = employeeScopeWhere(actor);

  const [
    totalEmployees,
    activeEmployees,
    todayAttendance,
    pendingLeaves,
    pendingRegularizations,
  ] = await Promise.all([
    prisma.employee.count({ where: { ...scope, status: { not: EmployeeStatus.EXITED } } }),
    prisma.employee.count({ where: { ...scope, status: EmployeeStatus.ACTIVE } }),
    prisma.attendanceRecord.findMany({
      where: {
        date: today,
        employee: scope,
      },
      select: { status: true },
    }),
    prisma.leaveRequest.count({
      where: {
        status: ApprovalStatus.PENDING,
        deletedAt: null,
        employee: scope,
      },
    }),
    prisma.attendanceRegularization.count({
      where: {
        status: ApprovalStatus.PENDING,
        employee: scope,
      },
    }),
  ]);

  let presentToday = 0;
  let onLeaveToday = 0;
  let lateToday = 0;
  let fieldVisitsToday = 0;

  for (const row of todayAttendance) {
    if (
      row.status === AttendanceStatus.PRESENT ||
      row.status === AttendanceStatus.LATE ||
      row.status === AttendanceStatus.FIELD_VISIT ||
      row.status === AttendanceStatus.HALF_DAY
    ) {
      presentToday++;
    }
    if (row.status === AttendanceStatus.LATE) lateToday++;
    if (row.status === AttendanceStatus.FIELD_VISIT) fieldVisitsToday++;
    if (row.status === AttendanceStatus.ON_LEAVE) onLeaveToday++;
  }

  return {
    totalEmployees,
    activeEmployees,
    presentToday,
    onLeaveToday,
    lateToday,
    fieldVisitsToday,
    pendingApprovals: pendingLeaves + pendingRegularizations,
    pendingBreakdown: {
      leaves: pendingLeaves,
      regularizations: pendingRegularizations,
    },
  };
}

export async function getHrmMasters(actor: HrmActor) {
  const [branches, departments, workLocations, shifts, managers, users, directoryLocations] = await Promise.all([
    prisma.orgBranch.findMany({ where: { isActive: true }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    prisma.department.findMany({
      where: { isActive: true },
      select: { id: true, name: true, code: true },
      orderBy: { name: "asc" },
    }),
    prisma.workLocation.findMany({
      where: { isActive: true },
      select: {
        id: true,
        name: true,
        code: true,
        type: true,
        city: true,
        state: true,
        latitude: true,
        longitude: true,
        radiusMeters: true,
        selfieRequired: true,
      },
      orderBy: { name: "asc" },
    }),
    prisma.shift.findMany({
      where: { isActive: true },
      select: {
        id: true,
        name: true,
        code: true,
        type: true,
        startTime: true,
        endTime: true,
        graceMinutes: true,
        secondFourthSatOff: true,
        overtimeEligible: true,
        overtimeMultiplier: true,
      },
      orderBy: { name: "asc" },
    }),
    prisma.employee.findMany({
      where: { ...employeeScopeWhere(actor), status: { not: EmployeeStatus.EXITED } },
      select: { id: true, empCode: true, fullName: true, designation: true },
      orderBy: { fullName: "asc" },
    }),
    !isHrAdmin(actor) ? [] : prisma.user.findMany({
      where: { isActive: true, employee: null },
      select: { id: true, name: true, email: true, role: true },
      orderBy: { name: "asc" },
    }),
    prisma.workLocation.findMany({
      where: { OR: [{ isActive: true }, { employees: { some: employeeScopeWhere(actor) } }] },
      select: { id: true, name: true, isActive: true },
      orderBy: [{ isActive: "desc" }, { name: "asc" }],
    }),
  ]);

  return {
    departments,
    directoryLocations,
    workLocations: workLocations.map((w) => ({
      ...w,
      latitude: w.latitude !== null ? Number(w.latitude) : null,
      longitude: w.longitude !== null ? Number(w.longitude) : null,
    })),
    shifts: shifts.map((s) => ({
      ...s,
      overtimeMultiplier: Number(s.overtimeMultiplier),
    })),
    managers,
    branches,
    unlinkedUsers: users,
  };
}

export interface ListEmployeesParams {
  orgBranchId?: string;
  search?: string;
  departmentId?: string;
  status?: EmployeeStatus | "ALL";
  workLocationId?: string;
  employmentType?: EmploymentType | "ALL";
  empGroup?: EmployeeGroup | "ALL";
  sortBy?: "fullName" | "empCode" | "joiningDate" | "department";
  sortOrder?: "asc" | "desc";
  page?: number;
  pageSize?: number;
}

export async function listEmployees(actor: HrmActor, params: ListEmployeesParams) {
  const page = Math.max(1, params.page ?? 1);
  const pageSize = Math.min(50, Math.max(1, params.pageSize ?? 12));
  const today = getTodayUtcDate();

  const where: Prisma.EmployeeWhereInput = {
    ...employeeScopeWhere(actor),
    ...(params.departmentId ? { departmentId: params.departmentId } : {}),
    ...(params.status && params.status !== "ALL" ? { status: params.status } : {}),
    ...(params.orgBranchId ? { orgBranchId: params.orgBranchId } : {}),
    ...(params.workLocationId ? { workLocationId: params.workLocationId } : {}),
    ...(params.employmentType && params.employmentType !== "ALL"
      ? { employmentType: params.employmentType }
      : {}),
    ...(params.empGroup && params.empGroup !== "ALL" ? { empGroup: params.empGroup } : {}),
  };

  if (params.search?.trim()) {
    const q = params.search.trim();
    where.AND = [
      {
        OR: [
          { fullName: { contains: q, mode: "insensitive" } },
          { empCode: { contains: q, mode: "insensitive" } },
          { designation: { contains: q, mode: "insensitive" } },
          { email: { contains: q, mode: "insensitive" } },
          { phone: { contains: q, mode: "insensitive" } },
        ],
      },
    ];
  }

  let orderBy: Prisma.EmployeeOrderByWithRelationInput = { empCode: "asc" };
  const dir = params.sortOrder === "desc" ? "desc" : "asc";
  if (params.sortBy === "fullName") orderBy = { fullName: dir };
  else if (params.sortBy === "joiningDate") orderBy = { joiningDate: dir };
  else if (params.sortBy === "department") orderBy = { department: { name: dir } };
  else orderBy = { empCode: dir };

  const [total, rows] = await Promise.all([
    prisma.employee.count({ where }),
    prisma.employee.findMany({
      where,
      select: {
        id: true, empCode: true, fullName: true, firstName: true, lastName: true,
        photoUrl: true, email: true, phone: true, designation: true, grade: true,
        empGroup: true, employmentType: true, status: true, faceStatus: true,
        orgBranch: { select: { name: true } },
        documentRequests: { where: {status:{not:"CANCELLED"}}, select:{status:true,expiresOn:true} },
        hrmRole: true, joiningDate: true,
        department: { select: { id: true, name: true, code: true } },
        workLocation: { select: { id: true, name: true, type: true, selfieRequired: true } },
        shift: { select: { id: true, name: true, type: true } },
        reportingManager: { select: { id: true, fullName: true, empCode: true } },
        attendanceRecords: {
          where: { date: today },
          take: 1,
          select: { status: true, checkInAt: true, checkInOutsideGeofence: true },
        },
      },
      orderBy: [orderBy, { id: "asc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
  ]);

  const employees = rows.map((emp) => ({
    id: emp.id,
    empCode: emp.empCode,
    branch: emp.orgBranch?.name,
    verifiedDocs: emp.documentRequests.filter(d=>d.status==="VERIFIED" && (!d.expiresOn || d.expiresOn >= today)).length,
    requiredDocs: emp.documentRequests.length,
    fullName: emp.fullName,
    firstName: emp.firstName,
    lastName: emp.lastName,
    photoUrl: emp.photoUrl,
    email: emp.email,
    phone: emp.phone,
    designation: emp.designation,
    grade: emp.grade,
    empGroup: emp.empGroup,
    employmentType: emp.employmentType,
    status: emp.status,
    faceStatus: emp.faceStatus,
    hrmRole: emp.hrmRole,
    joiningDate: emp.joiningDate.toISOString(),
    department: emp.department,
    workLocation: emp.workLocation,
    shift: emp.shift,
    reportingManager: emp.reportingManager,
    todayAttendance: emp.attendanceRecords[0]
      ? {
          status: emp.attendanceRecords[0].status,
          checkInAt: emp.attendanceRecords[0].checkInAt?.toISOString() ?? null,
          outsideGeofence: emp.attendanceRecords[0].checkInOutsideGeofence,
        }
      : {
          status: emp.status === EmployeeStatus.ON_LEAVE ? AttendanceStatus.ON_LEAVE : AttendanceStatus.ABSENT,
          checkInAt: null,
          outsideGeofence: false,
        },
  }));

  return {
    employees,
    pagination: {
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    },
  };
}

export async function getEmployeeProfile(
  actor: HrmActor,
  id: string,
  options?: { revealSensitive?: boolean; request?: Request }
) {
  const allowed = await canAccessEmployeeById(actor, id);
  if (!allowed) return { forbidden: true as const, employee: null };

  const emp = await prisma.employee.findFirst({
    where: { id, deletedAt: null },
    include: {
      user: { select: { id: true, name: true, email: true, role: true } },
      department: true,
      workLocation: true,
      shift: true,
      reportingManager: {
        select: { id: true, empCode: true, fullName: true, designation: true, email: true },
      },
      subordinates: {
        where: { deletedAt: null },
        select: { id: true, empCode: true, fullName: true, designation: true, status: true },
      },
      orgBranch: { select: { name: true } },
      documents: { orderBy: { createdAt: "desc" } },
      documentRequests: {
        where: { status: { not: "CANCELLED" } },
        orderBy: [{ status: "asc" }, { createdAt: "desc" }],
      },
      history: { orderBy: [{ effectiveDate: "desc" }, { createdAt: "desc" }] },
      salaryStructures: { orderBy: { effectiveFrom: "desc" } },
      payrollItems: {
        where: { payrollRun: { status: { in: ["APPROVED", "LOCKED", "PAID"] } } },
        include: { payrollRun: { select: { month: true, year: true, status: true, runType: true } } },
        orderBy: [{ payrollRun: { year: "desc" } }, { payrollRun: { month: "desc" } }],
        take: 12,
      },
      loansAdvances: { orderBy: { createdAt: "desc" }, take: 5 },
      leaveBalances: {
        where: { fyYear: getCurrentFinancialYear() },
        include: { policy: { select: { name: true, colorHex: true, isPaid: true } } },
      },
      attendanceRecords: {
        orderBy: { date: "desc" },
        take: 15,
      },
      leaveRequests: {
        where: { deletedAt: null },
        include: {
          policy: { select: { name: true, colorHex: true, isPaid: true, code: true } },
          approver: { select: { fullName: true } },
        },
        orderBy: [{ fromDate: "desc" }, { createdAt: "desc" }],
        take: 40,
      },
      expenseClaims: {
        orderBy: { createdAt: "desc" },
        take: 10,
      },
      consentLogs: { orderBy: { consentedAt: "desc" }, take: 5 },
    },
  });

  if (!emp) return { forbidden: false as const, employee: null };

  const currentFy = getCurrentFinancialYear();
  const currentMonthKey = getLeaveMonthKeyForDate();
  const fyBounds = getFyBounds(currentFy);

  const [activePolicies, monthBalances, fyRequests, fyAdjustments, compOffCredits] =
    await Promise.all([
      prisma.leavePolicy.findMany({
        where: { isActive: true, deletedAt: null },
        orderBy: [{ isCustom: "asc" }, { code: "asc" }],
      }),
      prisma.leaveBalance.findMany({
        where: { employeeId: emp.id, fyYear: currentMonthKey },
      }),
      prisma.leaveRequest.findMany({
        where: {
          employeeId: emp.id,
          deletedAt: null,
          fromDate: { gte: fyBounds.start, lte: fyBounds.end },
          status: { in: [ApprovalStatus.APPROVED, ApprovalStatus.PENDING] },
        },
        select: {
          policyCode: true,
          status: true,
          days: true,
          paidDays: true,
          lopDays: true,
        },
      }),
      prisma.leaveLedger.findMany({
        where: {
          employeeId: emp.id,
          entryType: "ADJUSTMENT",
          createdAt: { gte: fyBounds.start, lte: fyBounds.end },
        },
        select: { policyCode: true, days: true },
      }),
      prisma.compOffCredit.findMany({
        where: { employeeId: emp.id, status: { in: ["ACTIVE", "USED"] } },
        select: { days: true, remainingDays: true, status: true },
      }),
    ]);

  const monthBalMap = new Map(monthBalances.map((b) => [b.policyCode, b]));
  const fyReqStatsMap = new Map<
    string,
    { usedPaid: number; usedAll: number; pendingPaid: number; pendingAll: number; lopDays: number }
  >();

  for (const r of fyRequests) {
    const entry = fyReqStatsMap.get(r.policyCode) ?? {
      usedPaid: 0,
      usedAll: 0,
      pendingPaid: 0,
      pendingAll: 0,
      lopDays: 0,
    };
    const daysNum = Number(r.days);
    const paidNum = Number(r.paidDays);
    const lopNum = Number(r.lopDays);
    if (r.status === ApprovalStatus.APPROVED) {
      entry.usedPaid = roundTwo(entry.usedPaid + paidNum);
      entry.usedAll = roundTwo(entry.usedAll + daysNum);
      entry.lopDays = roundTwo(entry.lopDays + lopNum);
    } else if (r.status === ApprovalStatus.PENDING) {
      entry.pendingPaid = roundTwo(entry.pendingPaid + paidNum);
      entry.pendingAll = roundTwo(entry.pendingAll + daysNum);
    }
    fyReqStatsMap.set(r.policyCode, entry);
  }

  const adjMap = new Map<string, number>();
  for (const a of fyAdjustments) {
    adjMap.set(a.policyCode, roundTwo((adjMap.get(a.policyCode) ?? 0) + Number(a.days)));
  }

  const compOffTotalEarned = roundTwo(
    compOffCredits.reduce((sum, c) => sum + Number(c.days), 0)
  );
  const compOffRemaining = roundTwo(
    compOffCredits
      .filter((c) => c.status === "ACTIVE")
      .reduce((sum, c) => sum + Number(c.remainingDays), 0)
  );

  const existingFyBalMap = new Map(emp.leaveBalances.map((b) => [b.policyCode, b]));

  const computedLeaveBalances = activePolicies
    .filter((p) => {
      if (p.leaveType !== LeaveType.MATERNITY_PATERNITY) return true;
      const stats = fyReqStatsMap.get(p.code);
      return Boolean(
        monthBalMap.get(p.code) ||
          (stats && (stats.usedAll > 0 || stats.pendingAll > 0))
      );
    })
    .map((p) => {
      const monthBal = monthBalMap.get(p.code);
      const existingFy = existingFyBalMap.get(p.code);
      const stats = fyReqStatsMap.get(p.code) ?? {
        usedPaid: 0,
        usedAll: 0,
        pendingPaid: 0,
        pendingAll: 0,
        lopDays: 0,
      };
      const manualAdj = adjMap.get(p.code) ?? 0;
      const monthlyQuota = Number(p.accrualPerMonth || 0);
      const isUnlimited = !p.isPaid;

      // Annual leave quota strictly equals monthly leaves * 12 when monthly accrual is set
      let annualTotal =
        monthlyQuota > 0 ? roundTwo(monthlyQuota * 12) : Number(p.yearlyQuota || 0);
      let used = stats.usedPaid;
      let pending = stats.pendingPaid;
      let currentAvailable = 0;

      if (p.leaveType === LeaveType.COMP_OFF) {
        const compEarned = Math.max(
          compOffTotalEarned,
          monthBal ? Number(monthBal.allocated) : 0
        );
        annualTotal = roundTwo(compEarned);
        currentAvailable = roundTwo(
          Math.max(
            0,
            (compOffCredits.length > 0
              ? compOffRemaining
              : monthBal
              ? Number(monthBal.available)
              : 0) - stats.pendingAll
          )
        );
        used = stats.usedAll;
        pending = stats.pendingAll;
      } else if (isUnlimited) {
        annualTotal = 0;
        currentAvailable = 0;
        used = stats.usedAll;
        pending = stats.pendingAll;
      } else {
        currentAvailable = Math.max(
          0,
          roundTwo(annualTotal + manualAdj - used - pending)
        );
      }

      const monthAvailable = monthBal
        ? Number(monthBal.available)
        : isUnlimited
        ? 0
        : monthlyQuota > 0
        ? monthlyQuota
        : annualTotal;

      return {
        id: monthBal?.id ?? existingFy?.id ?? `policy-${p.id}`,
        leaveType: p.leaveType,
        policyCode: p.code,
        fyYear: currentFy,
        monthKey: currentMonthKey,
        monthlyQuota,
        annualTotal,
        opening: monthBal ? Number(monthBal.opening) : 0,
        accrued: annualTotal,
        allocated: annualTotal,
        carriedForward: monthBal ? Number(monthBal.carriedForward) : 0,
        used,
        pending,
        available: currentAvailable,
        monthAvailable,
        monthUsed: monthBal ? Number(monthBal.used) : 0,
        monthPending: monthBal ? Number(monthBal.pending) : 0,
        isUnlimited,
        policy: {
          name: p.name,
          colorHex: p.colorHex,
          isPaid: p.isPaid,
        },
      };
    });

  const reveal = Boolean(options?.revealSensitive);
  const canUnmaskAadhaar = reveal && canViewUnmaskedAadhaar(actor);
  const canUnmaskBank = reveal && canViewUnmaskedBank(actor);
  const privateProfile = isHrAdmin(actor) || actor.employeeId === emp.id;
  const canViewSalaryNumbers = canViewEmployeeCompensation(actor, emp.id);

  if (reveal && (canUnmaskAadhaar || canUnmaskBank)) {
    await logAudit({
      actorId: actor.user.id,
      action: "VIEW_SENSITIVE",
      entityType: "Employee",
      entityId: emp.id,
      after: {
        revealedAadhaar: canUnmaskAadhaar,
        revealedBank: canUnmaskBank,
      },
      request: options?.request,
    });
  }

  return {
    forbidden: false as const,
    permissions: {
      canEdit: isHrAdmin(actor),
      canEditPersonal: isHrAdmin(actor) || actor.employeeId === emp.id,
      canRevealAadhaar: canViewUnmaskedAadhaar(actor),
      canRevealBank: canViewUnmaskedBank(actor),
    },
    employee: {
      ...emp,
      ...(!privateProfile ? {
        documents: [], documentRequests: [], history: [], faceReferencePhotoUrl: null,
        permanentAddress: null, currentAddress: null, maritalStatus: null, bloodGroup: null,
        bankName: null, bankIfsc: null, bankBranch: null,
      } : {}),
      aadhaarNumber: canUnmaskAadhaar ? emp.aadhaarNumber : maskAadhaar(emp.aadhaarNumber),
      aadhaarMasked: !canUnmaskAadhaar,
      panNumber: canViewSalaryNumbers ? emp.panNumber : maskPan(emp.panNumber),
      uanNumber: canViewSalaryNumbers ? emp.uanNumber : maskBankAccount(emp.uanNumber),
      esicNumber: canViewSalaryNumbers ? emp.esicNumber : maskBankAccount(emp.esicNumber),
      bankAccountNumber: canUnmaskBank
        ? emp.bankAccountNumber
        : maskBankAccount(emp.bankAccountNumber),
      bankMasked: !canUnmaskBank,
      dateOfBirth: emp.dateOfBirth?.toISOString() ?? null,
      joiningDate: emp.joiningDate.toISOString(),
      probationEndDate: emp.probationEndDate?.toISOString() ?? null,
      exitDate: emp.exitDate?.toISOString() ?? null,
      dpdpConsentAt: emp.dpdpConsentAt?.toISOString() ?? null,
      salaryStructures: canViewSalaryNumbers
        ? emp.salaryStructures.map((s) => ({
            ...s,
            basic: Number(s.basic),
            hra: Number(s.hra),
            conveyanceAllowance: Number(s.conveyanceAllowance),
            medicalAllowance: Number(s.medicalAllowance),
            specialAllowance: Number(s.specialAllowance),
            otherAllowances: Number(s.otherAllowances),
            grossMonthly: Number(s.grossMonthly),
            tdsMonthly: Number(s.tdsMonthly),
            otherDeductions: Number(s.otherDeductions),
            ctcMonthly: Number(s.ctcMonthly),
          }))
        : [],
      payrollItems: canViewSalaryNumbers
        ? emp.payrollItems.map((pi) => ({
            id: pi.id,
            month: pi.payrollRun.month,
            year: pi.payrollRun.year,
            status: pi.payrollRun.status,
            runType: pi.payrollRun.runType,
            grossEarnings: Number(pi.grossEarnings),
            totalDeductions: Number(pi.totalDeductions),
            netPay: Number(pi.netPay),
          }))
        : [],
      loansAdvances: canViewSalaryNumbers
        ? emp.loansAdvances.map((ln) => ({
            id: ln.id,
            type: ln.type,
            amount: Number(ln.amount),
            monthlyEmi: Number(ln.monthlyEmi),
            remainingAmount: Number(ln.remainingAmount),
            status: ln.status,
          }))
        : [],
      leaveBalances: computedLeaveBalances,
      leaveRequests: emp.leaveRequests.map((lr) => ({
        ...lr,
        fromDate: lr.fromDate.toISOString(),
        toDate: lr.toDate.toISOString(),
        createdAt: lr.createdAt.toISOString(),
        updatedAt: lr.updatedAt.toISOString(),
        reviewedAt: lr.reviewedAt?.toISOString() ?? null,
        days: Number(lr.days),
        calendarDays: Number(lr.calendarDays),
        paidDays: Number(lr.paidDays),
        lopDays: Number(lr.lopDays),
      })),
      expenseClaims: canViewSalaryNumbers
        ? emp.expenseClaims.map((ex) => ({
            ...ex,
            amount: Number(ex.amount),
          }))
        : [],
    },
  };
}

export async function createEmployee(
  actor: HrmActor,
  input: z.infer<typeof createEmployeeSchema>,
  request?: Request
) {
  const email = input.email.trim().toLowerCase();
  const existing = await prisma.employee.findUnique({ where: { email } });
  if (existing) {
    throw new Error("An employee with this email already exists");
  }

  let empCode = input.empCode?.trim().toUpperCase();
  if (!empCode) {
    const count = await prisma.employee.count();
    empCode = `JI-EMP-${String(count + 1).padStart(3, "0")}`;
    while (await prisma.employee.findUnique({ where: { empCode } })) {
      empCode = `JI-EMP-${String(Math.floor(100 + Math.random() * 900))}`;
    }
  } else {
    const codeDup = await prisma.employee.findUnique({ where: { empCode } });
    if (codeDup) throw new Error("Employee code already exists");
  }

  const grossMonthly =
    input.basicSalary +
    input.hra +
    input.conveyanceAllowance +
    input.medicalAllowance +
    input.specialAllowance;
  const pfEmployer = input.pfApplicable
    ? Math.round(Math.min(input.basicSalary, 15000) * 0.12)
    : 0;
  const esiEmployer =
    input.esiApplicable && grossMonthly <= 21000 ? Math.round(grossMonthly * 0.0325) : 0;
  const ctcMonthly = grossMonthly + pfEmployer + esiEmployer;
  const fullName = `${input.firstName.trim()} ${input.lastName.trim()}`;
  const joiningDate = new Date(input.joiningDate);
  const fyYear = getCurrentFinancialYear();

  const policies = await prisma.leavePolicy.findMany({
    where: { isActive: true, deletedAt: null },
  });

  const created = await prisma.$transaction(async (tx) => {
    const emp = await tx.employee.create({
      data: {
        empCode,
        userId: input.userId || null,
        firstName: input.firstName.trim(),
        lastName: input.lastName.trim(),
        fullName,
        email,
        personalEmail: input.personalEmail || null,
        phone: input.phone.trim(),
        dateOfBirth: input.dateOfBirth ? new Date(input.dateOfBirth) : null,
        gender: input.gender || null,
        maritalStatus: input.maritalStatus || null,
        bloodGroup: input.bloodGroup || null,
        currentAddress: input.currentAddress || null,
        permanentAddress: input.permanentAddress || null,
        emergencyContactName: input.emergencyContactName || null,
        emergencyContactRelation: input.emergencyContactRelation || null,
        emergencyContactPhone: input.emergencyContactPhone || null,
        aadhaarNumber: input.aadhaarNumber || null,
        panNumber: input.panNumber?.toUpperCase() || null,
        uanNumber: input.uanNumber || null,
        esicNumber: input.esicNumber || null,
        bankName: input.bankName || null,
        bankAccountNumber: input.bankAccountNumber || null,
        bankIfsc: input.bankIfsc?.toUpperCase() || null,
        bankBranch: input.bankBranch || null,
        departmentId: input.departmentId,
        designation: input.designation.trim(),
        grade: input.grade || null,
        empGroup: input.empGroup,
        reportingManagerId: input.reportingManagerId || null,
        orgBranchId: input.orgBranchId || null,
        employmentType: input.employmentType,
        workLocationId: input.workLocationId,
        shiftId: input.shiftId,
        status: input.status,
        hrmRole: input.hrmRole,
        selfieRequiredOverride: input.selfieRequiredOverride ?? null,
        joiningDate,
        probationEndDate: input.probationEndDate ? new Date(input.probationEndDate) : null,
        dpdpConsentGiven: input.dpdpConsentGiven,
        dpdpConsentAt: input.dpdpConsentGiven ? new Date() : null,
      },
    });

    await tx.salaryStructure.create({
      data: {
        employeeId: emp.id,
        effectiveFrom: joiningDate,
        isCurrent: true,
        basic: input.basicSalary,
        hra: input.hra,
        conveyanceAllowance: input.conveyanceAllowance,
        medicalAllowance: input.medicalAllowance,
        specialAllowance: input.specialAllowance,
        grossMonthly,
        pfApplicable: input.pfApplicable,
        esiApplicable: input.esiApplicable,
        ptApplicable: input.ptApplicable,
        ctcMonthly,
        createdById: actor.user.id,
      },
    });

    await tx.employmentHistory.create({
      data: {
        employeeId: emp.id,
        eventType: EmploymentEventType.JOINED,
        effectiveDate: joiningDate,
        toValue: input.designation.trim(),
        remarks: "Initial onboarding record",
        createdById: actor.user.id,
      },
    });

    if (policies.length > 0) {
      const monthKey = getLeaveMonthKeyForDate(joiningDate);
      const annualAllocRows = policies
        .filter((p) => p.leaveType !== LeaveType.MATERNITY_PATERNITY)
        .map((p) => {
          const monthly = Number(p.accrualPerMonth || 0);
          const annualQuota = monthly > 0 ? roundTwo(monthly * 12) : Number(p.yearlyQuota || 0);
          return {
            policy: p,
            quota: annualQuota,
          };
        });

      await tx.leaveBalance.createMany({
        data: annualAllocRows.map((row) => ({
          employeeId: emp.id,
          policyId: row.policy.id,
          policyCode: row.policy.code,
          leaveType: row.policy.leaveType,
          fyYear,
          opening: 0,
          allocated: row.quota,
          accrued: row.quota,
          available: row.quota,
        })),
        skipDuplicates: true,
      });

      const monthlyAllocRows = policies
        .filter((p) => p.leaveType !== LeaveType.MATERNITY_PATERNITY)
        .map((p) => {
          const quota = p.isPaid
            ? calculateMonthlyQuotaAllocation({
                yearlyQuota: Number(p.yearlyQuota),
                accrualPerMonth: Number(p.accrualPerMonth),
                joiningDate,
                monthKey,
                proRataEnabled: p.proRataEnabled,
              }).quota
            : 0;
          return {
            policy: p,
            quota,
          };
        });

      await tx.leaveBalance.createMany({
        data: monthlyAllocRows.map((row) => ({
          employeeId: emp.id,
          policyId: row.policy.id,
          policyCode: row.policy.code,
          leaveType: row.policy.leaveType,
          fyYear: monthKey,
          opening: 0,
          allocated: row.quota,
          accrued: row.quota,
          available: row.quota,
        })),
        skipDuplicates: true,
      });

      const ledgerData = annualAllocRows
        .filter((r) => r.quota > 0)
        .map((row) => ({
          employeeId: emp.id,
          policyId: row.policy.id,
          policyCode: row.policy.code,
          leaveType: row.policy.leaveType,
          fyYear,
          entryType: "OPENING",
          days: row.quota,
          balanceAfter: row.quota,
          reason: `Onboarding FY ${fyYear} annual allocation (${row.quota}d)`,
          referenceType: "EMPLOYEE_ONBOARDING",
          referenceId: emp.id,
          actorId: actor.user.id,
        }));
      if (ledgerData.length > 0) {
        await tx.leaveLedger.createMany({ data: ledgerData });
      }
    }

    if (input.dpdpConsentGiven) {
      await tx.locationConsentLog.create({
        data: {
          employeeId: emp.id,
          consentVersion: "DPDP-2026-v1",
          consentText:
            "Consent granted during onboarding for check-in, check-out, and field visit GPS capture under India DPDP Act.",
          accepted: true,
        },
      });
    }

    return emp;
  });

  await logAudit({
    actorId: actor.user.id,
    action: "CREATE",
    entityType: "Employee",
    entityId: created.id,
    after: { empCode: created.empCode, fullName: created.fullName, designation: created.designation },
    request,
  });

  return created;
}

export async function updateEmployee(
  actor: HrmActor,
  id: string,
  input: z.infer<typeof updateEmployeeSchema>,
  request?: Request
) {
  const existing = await prisma.employee.findFirst({
    where: { id, deletedAt: null },
    include: {
      department: { select: { name: true } },
      workLocation: { select: { name: true } },
      shift: { select: { name: true } },
      reportingManager: { select: { fullName: true } },
    },
  });
  if (!existing) return null;

  const hr = isHrAdmin(actor);
  if (!hr && actor.employeeId !== id) {
    throw new Error("FORBIDDEN");
  }

  // Non-HR employees can only update personal contact/address/emergency info
  const data: Prisma.EmployeeUpdateInput = {};

  if (input.personalEmail !== undefined) data.personalEmail = input.personalEmail || null;
  if (input.phone !== undefined) data.phone = input.phone.trim();
  if (input.currentAddress !== undefined) data.currentAddress = input.currentAddress || null;
  if (input.permanentAddress !== undefined) data.permanentAddress = input.permanentAddress || null;
  if (input.emergencyContactName !== undefined)
    data.emergencyContactName = input.emergencyContactName || null;
  if (input.emergencyContactRelation !== undefined)
    data.emergencyContactRelation = input.emergencyContactRelation || null;
  if (input.emergencyContactPhone !== undefined)
    data.emergencyContactPhone = input.emergencyContactPhone || null;

  if (input.dpdpConsentGiven !== undefined) {
    data.dpdpConsentGiven = input.dpdpConsentGiven;
    data.dpdpConsentAt = input.dpdpConsentGiven ? new Date() : null;
  }

  if (hr) {
    if (input.firstName !== undefined || input.lastName !== undefined) {
      const fn = input.firstName?.trim() ?? existing.firstName;
      const ln = input.lastName?.trim() ?? existing.lastName;
      data.firstName = fn;
      data.lastName = ln;
      data.fullName = `${fn} ${ln}`;
    }
    if (input.dateOfBirth !== undefined)
      data.dateOfBirth = input.dateOfBirth ? new Date(input.dateOfBirth) : null;
    if (input.gender !== undefined) data.gender = input.gender || null;
    if (input.maritalStatus !== undefined) data.maritalStatus = input.maritalStatus || null;
    if (input.bloodGroup !== undefined) data.bloodGroup = input.bloodGroup || null;
    if (input.aadhaarNumber !== undefined) data.aadhaarNumber = input.aadhaarNumber || null;
    if (input.panNumber !== undefined) data.panNumber = input.panNumber?.toUpperCase() || null;
    if (input.uanNumber !== undefined) data.uanNumber = input.uanNumber || null;
    if (input.esicNumber !== undefined) data.esicNumber = input.esicNumber || null;
    if (input.bankName !== undefined) data.bankName = input.bankName || null;
    if (input.bankAccountNumber !== undefined)
      data.bankAccountNumber = input.bankAccountNumber || null;
    if (input.bankIfsc !== undefined) data.bankIfsc = input.bankIfsc?.toUpperCase() || null;
    if (input.bankBranch !== undefined) data.bankBranch = input.bankBranch || null;
    if (input.departmentId !== undefined) {
      data.department = input.departmentId
        ? { connect: { id: input.departmentId } }
        : { disconnect: true };
    }
    if (input.designation !== undefined) data.designation = input.designation.trim();
    if (input.grade !== undefined) data.grade = input.grade || null;
    if (input.empGroup !== undefined) data.empGroup = input.empGroup;
    if (input.reportingManagerId !== undefined) {
      data.reportingManager =
        input.reportingManagerId && input.reportingManagerId !== id
          ? { connect: { id: input.reportingManagerId } }
          : { disconnect: true };
    }
    if (input.orgBranchId !== undefined) data.orgBranch = input.orgBranchId ? { connect: { id: input.orgBranchId } } : { disconnect: true };
    if (input.trackingEnabled !== undefined) data.trackingEnabled = input.trackingEnabled;
    if (input.employmentType !== undefined) data.employmentType = input.employmentType;
    if (input.workLocationId !== undefined) {
      data.workLocation = input.workLocationId
        ? { connect: { id: input.workLocationId } }
        : { disconnect: true };
    }
    if (input.shiftId !== undefined) {
      data.shift = input.shiftId ? { connect: { id: input.shiftId } } : { disconnect: true };
    }
    if (input.status !== undefined) data.status = input.status;
    if (input.hrmRole !== undefined) data.hrmRole = input.hrmRole;
    if (input.selfieRequiredOverride !== undefined)
      data.selfieRequiredOverride = input.selfieRequiredOverride;
    if (input.joiningDate !== undefined) data.joiningDate = new Date(input.joiningDate);
    if (input.probationEndDate !== undefined)
      data.probationEndDate = input.probationEndDate ? new Date(input.probationEndDate) : null;
  }

  const updated = await prisma.employee.update({
    where: { id },
    data,
    include: {
      department: { select: { name: true } },
      workLocation: { select: { name: true } },
      shift: { select: { name: true } },
      reportingManager: { select: { fullName: true } },
    },
  });

  if (input.status === EmployeeStatus.EXITED && existing.status !== EmployeeStatus.EXITED) {
    const rawExit = existing.exitDate ?? updated.exitDate ?? new Date();
    const effectiveExit = rawExit instanceof Date ? rawExit : new Date(rawExit);
    if (!existing.exitDate && !updated.exitDate) {
      await prisma.employee.update({
        where: { id },
        data: { exitDate: effectiveExit },
      });
    }
    await deleteBiometricsOnExit(id, actor.user.id);

    // Auto-deactivate portal user once last working day is reached
    const todayEnd = new Date();
    todayEnd.setUTCHours(23, 59, 59, 999);
    if (updated.userId && effectiveExit <= todayEnd) {
      await prisma.user.update({
        where: { id: updated.userId },
        data: { isActive: false, sessionVersion: { increment: 1 } },
      });
      await logAudit({
        actorId: actor.user.id !== "guest-admin" ? actor.user.id : null,
        action: "USER_AUTO_DEACTIVATE",
        entityType: "User",
        entityId: updated.userId,
        after: { employeeId: id, exitDate: effectiveExit.toISOString() },
        request,
      });
    }
  }

  // Record even small edits onto the Employment History Timeline
  const createdById = actor.user.id !== "guest-admin" ? actor.user.id : null;
  const actorLabel = actor.user.name || actor.user.email || "Admin";
  const today = getTodayUtcDate();
  const fmtDate = (d?: Date | null) => (d ? d.toISOString().slice(0, 10) : "—");
  const str = (v?: string | null) => (v && v.trim() ? v.trim() : "—");

  const transferDiffs: Array<{ label: string; from: string; to: string }> = [];
  if ((existing.departmentId ?? null) !== (updated.departmentId ?? null)) {
    transferDiffs.push({
      label: "Department",
      from: existing.department?.name ?? "—",
      to: updated.department?.name ?? "—",
    });
  }
  if ((existing.workLocationId ?? null) !== (updated.workLocationId ?? null)) {
    transferDiffs.push({
      label: "Work Location",
      from: existing.workLocation?.name ?? "—",
      to: updated.workLocation?.name ?? "—",
    });
  }
  if ((existing.shiftId ?? null) !== (updated.shiftId ?? null)) {
    transferDiffs.push({
      label: "Shift",
      from: existing.shift?.name ?? "—",
      to: updated.shift?.name ?? "—",
    });
  }

  const roleDiffs: Array<{ label: string; from: string; to: string }> = [];
  if (existing.designation !== updated.designation) {
    roleDiffs.push({ label: "Designation", from: existing.designation, to: updated.designation });
  }
  if ((existing.grade ?? null) !== (updated.grade ?? null)) {
    roleDiffs.push({ label: "Grade", from: str(existing.grade), to: str(updated.grade) });
  }
  if (existing.hrmRole !== updated.hrmRole) {
    roleDiffs.push({ label: "HRM Role", from: existing.hrmRole, to: updated.hrmRole });
  }
  if (existing.employmentType !== updated.employmentType) {
    roleDiffs.push({
      label: "Employment Type",
      from: existing.employmentType,
      to: updated.employmentType,
    });
  }
  if (existing.empGroup !== updated.empGroup) {
    roleDiffs.push({ label: "Employee Group", from: existing.empGroup, to: updated.empGroup });
  }
  if ((existing.reportingManagerId ?? null) !== (updated.reportingManagerId ?? null)) {
    roleDiffs.push({
      label: "Reporting Manager",
      from: existing.reportingManager?.fullName ?? "Top Management",
      to: updated.reportingManager?.fullName ?? "Top Management",
    });
  }

  const profileDiffs: Array<{ label: string; from: string; to: string }> = [];
  if (existing.fullName !== updated.fullName) {
    profileDiffs.push({ label: "Name", from: existing.fullName, to: updated.fullName });
  }
  if (existing.phone !== updated.phone) {
    profileDiffs.push({ label: "Phone", from: existing.phone, to: updated.phone });
  }
  if ((existing.personalEmail ?? null) !== (updated.personalEmail ?? null)) {
    profileDiffs.push({
      label: "Personal Email",
      from: str(existing.personalEmail),
      to: str(updated.personalEmail),
    });
  }
  if ((existing.currentAddress ?? null) !== (updated.currentAddress ?? null)) {
    profileDiffs.push({
      label: "Current Address",
      from: str(existing.currentAddress),
      to: str(updated.currentAddress),
    });
  }
  if ((existing.permanentAddress ?? null) !== (updated.permanentAddress ?? null)) {
    profileDiffs.push({
      label: "Permanent Address",
      from: str(existing.permanentAddress),
      to: str(updated.permanentAddress),
    });
  }
  if ((existing.emergencyContactName ?? null) !== (updated.emergencyContactName ?? null)) {
    profileDiffs.push({
      label: "Emergency Contact",
      from: str(existing.emergencyContactName),
      to: str(updated.emergencyContactName),
    });
  }
  if ((existing.emergencyContactRelation ?? null) !== (updated.emergencyContactRelation ?? null)) {
    profileDiffs.push({
      label: "Emergency Relation",
      from: str(existing.emergencyContactRelation),
      to: str(updated.emergencyContactRelation),
    });
  }
  if ((existing.emergencyContactPhone ?? null) !== (updated.emergencyContactPhone ?? null)) {
    profileDiffs.push({
      label: "Emergency Phone",
      from: str(existing.emergencyContactPhone),
      to: str(updated.emergencyContactPhone),
    });
  }
  if (fmtDate(existing.dateOfBirth) !== fmtDate(updated.dateOfBirth)) {
    profileDiffs.push({
      label: "Date of Birth",
      from: fmtDate(existing.dateOfBirth),
      to: fmtDate(updated.dateOfBirth),
    });
  }
  if ((existing.gender ?? null) !== (updated.gender ?? null)) {
    profileDiffs.push({ label: "Gender", from: str(existing.gender), to: str(updated.gender) });
  }
  if ((existing.maritalStatus ?? null) !== (updated.maritalStatus ?? null)) {
    profileDiffs.push({
      label: "Marital Status",
      from: str(existing.maritalStatus),
      to: str(updated.maritalStatus),
    });
  }
  if ((existing.bloodGroup ?? null) !== (updated.bloodGroup ?? null)) {
    profileDiffs.push({
      label: "Blood Group",
      from: str(existing.bloodGroup),
      to: str(updated.bloodGroup),
    });
  }
  if ((existing.bankName ?? null) !== (updated.bankName ?? null)) {
    profileDiffs.push({ label: "Bank Name", from: str(existing.bankName), to: str(updated.bankName) });
  }
  if ((existing.bankAccountNumber ?? null) !== (updated.bankAccountNumber ?? null)) {
    profileDiffs.push({
      label: "Bank Account",
      from: maskBankAccount(existing.bankAccountNumber) || "—",
      to: maskBankAccount(updated.bankAccountNumber) || "—",
    });
  }
  if ((existing.bankIfsc ?? null) !== (updated.bankIfsc ?? null)) {
    profileDiffs.push({ label: "IFSC", from: str(existing.bankIfsc), to: str(updated.bankIfsc) });
  }
  if ((existing.bankBranch ?? null) !== (updated.bankBranch ?? null)) {
    profileDiffs.push({
      label: "Bank Branch",
      from: str(existing.bankBranch),
      to: str(updated.bankBranch),
    });
  }
  if ((existing.aadhaarNumber ?? null) !== (updated.aadhaarNumber ?? null)) {
    profileDiffs.push({
      label: "Aadhaar",
      from: maskAadhaar(existing.aadhaarNumber) || "—",
      to: maskAadhaar(updated.aadhaarNumber) || "—",
    });
  }
  if ((existing.panNumber ?? null) !== (updated.panNumber ?? null)) {
    profileDiffs.push({ label: "PAN", from: str(existing.panNumber), to: str(updated.panNumber) });
  }
  if ((existing.uanNumber ?? null) !== (updated.uanNumber ?? null)) {
    profileDiffs.push({ label: "EPF UAN", from: str(existing.uanNumber), to: str(updated.uanNumber) });
  }
  if ((existing.esicNumber ?? null) !== (updated.esicNumber ?? null)) {
    profileDiffs.push({
      label: "ESIC Number",
      from: str(existing.esicNumber),
      to: str(updated.esicNumber),
    });
  }
  if (fmtDate(existing.joiningDate) !== fmtDate(updated.joiningDate)) {
    profileDiffs.push({
      label: "Joining Date",
      from: fmtDate(existing.joiningDate),
      to: fmtDate(updated.joiningDate),
    });
  }
  if (fmtDate(existing.probationEndDate) !== fmtDate(updated.probationEndDate)) {
    profileDiffs.push({
      label: "Probation End",
      from: fmtDate(existing.probationEndDate),
      to: fmtDate(updated.probationEndDate),
    });
  }
  if (existing.dpdpConsentGiven !== updated.dpdpConsentGiven) {
    profileDiffs.push({
      label: "DPDP Consent",
      from: existing.dpdpConsentGiven ? "Granted" : "Pending",
      to: updated.dpdpConsentGiven ? "Granted" : "Pending",
    });
  }

  const timelineEntries: Prisma.EmploymentHistoryCreateManyInput[] = [];

  if (existing.status !== updated.status) {
    if (updated.status === EmployeeStatus.EXITED) {
      timelineEntries.push({
        employeeId: id,
        eventType: EmploymentEventType.EXIT,
        effectiveDate: today,
        fromValue: existing.status,
        toValue: updated.status,
        remarks: `Employee status updated to EXITED by ${actorLabel}`,
        createdById,
      });
    } else if (
      existing.status === EmployeeStatus.ON_PROBATION &&
      updated.status === EmployeeStatus.ACTIVE
    ) {
      timelineEntries.push({
        employeeId: id,
        eventType: EmploymentEventType.PROBATION_CONFIRMED,
        effectiveDate: today,
        fromValue: existing.status,
        toValue: updated.status,
        remarks: `Probation confirmed to ACTIVE by ${actorLabel}`,
        createdById,
      });
    } else {
      roleDiffs.push({ label: "Status", from: existing.status, to: updated.status });
    }
  }

  if (transferDiffs.length > 0) {
    timelineEntries.push({
      employeeId: id,
      eventType: EmploymentEventType.TRANSFER,
      effectiveDate: today,
      fromValue: transferDiffs.map((d) => `${d.label}: ${d.from}`).join(" • "),
      toValue: transferDiffs.map((d) => `${d.label}: ${d.to}`).join(" • "),
      remarks: `Updated by ${actorLabel}`,
      createdById,
    });
  }

  if (roleDiffs.length > 0) {
    timelineEntries.push({
      employeeId: id,
      eventType: EmploymentEventType.ROLE_CHANGE,
      effectiveDate: today,
      fromValue: roleDiffs.map((d) => `${d.label}: ${d.from}`).join(" • "),
      toValue: roleDiffs.map((d) => `${d.label}: ${d.to}`).join(" • "),
      remarks: `Job details updated by ${actorLabel}`,
      createdById,
    });
  }

  if (profileDiffs.length > 0) {
    timelineEntries.push({
      employeeId: id,
      eventType: EmploymentEventType.ROLE_CHANGE,
      effectiveDate: today,
      fromValue: profileDiffs.map((d) => `${d.label}: ${d.from}`).join(" • "),
      toValue: profileDiffs.map((d) => `${d.label}: ${d.to}`).join(" • "),
      remarks: `[Profile Edit] ${profileDiffs.map((d) => d.label).join(", ")} edited by ${actorLabel}`,
      createdById,
    });
  }

  if (timelineEntries.length > 0) {
    await prisma.employmentHistory.createMany({ data: timelineEntries });
  }

  await logAudit({
    actorId: actor.user.id,
    action: "UPDATE",
    entityType: "Employee",
    entityId: updated.id,
    before: { designation: existing.designation, status: existing.status, phone: existing.phone },
    after: { designation: updated.designation, status: updated.status, phone: updated.phone },
    request,
  });

  return updated;
}

export async function addEmploymentHistory(
  actor: HrmActor,
  employeeId: string,
  input: z.infer<typeof createHistorySchema>,
  request?: Request
) {
  const event = await prisma.employmentHistory.create({
    data: {
      employeeId,
      eventType: input.eventType,
      effectiveDate: new Date(input.effectiveDate),
      fromValue: input.fromValue || null,
      toValue: input.toValue || null,
      remarks: input.remarks || null,
      createdById: actor.user.id !== "guest-admin" ? actor.user.id : null,
    },
  });

  await logAudit({
    actorId: actor.user.id,
    action: "CREATE",
    entityType: "EmploymentHistory",
    entityId: event.id,
    after: event,
    request,
  });

  return event;
}

/**
 * Clean read interface for Phase 5 HR Analytics & Reports.
 */
export async function getEmployeeHeadcountFeed(actor: HrmActor) {
  const scope = employeeScopeWhere(actor);
  const [employees, departments] = await Promise.all([
    prisma.employee.findMany({
      where: scope,
      select: {
        id: true,
        empCode: true,
        fullName: true,
        designation: true,
        grade: true,
        gender: true,
        dateOfBirth: true,
        employmentType: true,
        status: true,
        hrmRole: true,
        joiningDate: true,
        probationEndDate: true,
        exitDate: true,
        reportingManagerId: true,
        reportingManager: { select: { id: true, fullName: true } },
        departmentId: true,
        department: { select: { id: true, name: true, sanctionedStrength: true } },
        workLocationId: true,
        workLocation: { select: { id: true, name: true } },
        aadhaarNumber: true,
        panNumber: true,
        uanNumber: true,
        esicNumber: true,
        bankAccountNumber: true,
        faceStatus: true,
      },
      orderBy: { empCode: "asc" },
    }),
    prisma.department.findMany({
      where: { isActive: true },
      select: { id: true, name: true, sanctionedStrength: true },
      orderBy: { name: "asc" },
    }),
  ]);

  return {
    employees: employees.map((e) => ({
      id: e.id,
      empCode: e.empCode,
      fullName: e.fullName,
      designation: e.designation,
      grade: e.grade || "L4",
      gender: e.gender || "Unspecified",
      dateOfBirth: e.dateOfBirth,
      employmentType: e.employmentType,
      status: e.status,
      hrmRole: e.hrmRole,
      joiningDate: e.joiningDate,
      probationEndDate: e.probationEndDate,
      exitDate: e.exitDate,
      reportingManagerId: e.reportingManagerId,
      reportingManagerName: e.reportingManager?.fullName ?? "Direct / Executive",
      departmentId: e.departmentId,
      departmentName: e.department?.name ?? "Unassigned",
      workLocationId: e.workLocationId,
      workLocationName: e.workLocation?.name ?? "Unassigned",
      hasAadhaar: Boolean(e.aadhaarNumber?.trim()),
      hasPan: Boolean(e.panNumber?.trim()),
      hasUan: Boolean(e.uanNumber?.trim()),
      hasEsic: Boolean(e.esicNumber?.trim()),
      hasBank: Boolean(e.bankAccountNumber?.trim()),
      faceStatus: e.faceStatus,
    })),
    departments,
  };
}

/**
 * Employee self-analytics summary rendered on Employee Profile shell (safe for self-access).
 */
export async function getEmployeeSelfAnalyticsSummary(employeeId: string) {
  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const [attCount, presentCount, lateCount, otMins, leaveAvail, expTotal] = await Promise.all([
    prisma.attendanceRecord.count({ where: { employeeId, date: { gte: monthStart } } }),
    prisma.attendanceRecord.count({ where: { employeeId, date: { gte: monthStart }, status: { in: ["PRESENT", "HALF_DAY"] } } }),
    prisma.attendanceRecord.count({ where: { employeeId, date: { gte: monthStart }, status: "LATE" } }),
    prisma.attendanceRecord.aggregate({ where: { employeeId, date: { gte: monthStart }, overtimeApproved: true }, _sum: { overtimeMinutes: true } }),
    prisma.leaveBalance.aggregate({ where: { employeeId }, _sum: { available: true } }),
    prisma.expenseClaim.aggregate({ where: { employeeId, expenseDate: { gte: monthStart }, status: { in: ["APPROVED", "PAID"] } }, _sum: { approvedAmount: true } }),
  ]);
  return {
    attendanceDaysThisMonth: attCount,
    presentDaysThisMonth: presentCount,
    lateMarksThisMonth: lateCount,
    approvedOtHoursThisMonth: Math.round(((otMins._sum.overtimeMinutes ?? 0) / 60) * 100) / 100,
    totalLeaveBalanceAvailable: Number(leaveAvail._sum.available ?? 0),
    approvedExpensesThisMonth: Number(expTotal._sum.approvedAmount ?? 0),
  };
}
