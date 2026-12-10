import {
  AttendanceStatus,
  EmployeeGroup,
  EmployeeStatus,
  EmploymentEventType,
  EmploymentType,
  ExpenseStatus,
  ApprovalStatus,
  LeaveType,
  Prisma,
} from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { deleteBiometricsOnExit } from "@/modules/hrm/services/face.service";
import { calculateProRataQuota } from "@/modules/hrm/leave/rules";
import {
  canAccessEmployeeById,
  canViewUnmaskedAadhaar,
  canViewUnmaskedBank,
  employeeScopeWhere,
  HrmActor,
  isHrAdmin,
  maskAadhaar,
  maskBankAccount,
} from "@/modules/hrm/rbac";
import { z } from "zod";
import {
  createEmployeeSchema,
  createHistorySchema,
  updateEmployeeSchema,
} from "@/modules/hrm/validators/employee";

export function getTodayUtcDate(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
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
  const now = new Date();
  const month = now.getMonth() + 1;
  const year = now.getFullYear();
  const scope = employeeScopeWhere(actor);

  const [
    totalEmployees,
    activeEmployees,
    todayAttendance,
    pendingLeaves,
    pendingRegularizations,
    pendingExpenses,
    currentPayroll,
    latestPayroll,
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
    prisma.expenseClaim.count({
      where: {
        status: { in: [ExpenseStatus.PENDING_MANAGER, ExpenseStatus.PENDING_ACCOUNTS] },
        employee: scope,
      },
    }),
    prisma.payrollRun.findUnique({
      where: { month_year_cycleKey: { month, year, cycleKey: "REGULAR" } },
      select: { status: true, month: true, year: true, totalNetPay: true },
    }),
    prisma.payrollRun.findFirst({
      orderBy: [{ year: "desc" }, { month: "desc" }],
      select: { status: true, month: true, year: true, totalNetPay: true },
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
    pendingApprovals: pendingLeaves + pendingRegularizations + pendingExpenses,
    pendingBreakdown: {
      leaves: pendingLeaves,
      regularizations: pendingRegularizations,
      expenses: pendingExpenses,
    },
    payrollStatus: currentPayroll
      ? {
          status: currentPayroll.status,
          month: currentPayroll.month,
          year: currentPayroll.year,
          totalNetPay: Number(currentPayroll.totalNetPay),
        }
      : latestPayroll
      ? {
          status: "NOT_RUN" as const,
          lastRunStatus: latestPayroll.status,
          month,
          year,
          lastRunMonth: latestPayroll.month,
          lastRunYear: latestPayroll.year,
          totalNetPay: Number(latestPayroll.totalNetPay),
        }
      : {
          status: "NOT_RUN" as const,
          month,
          year,
          totalNetPay: 0,
        },
  };
}

export async function getHrmMasters() {
  const [departments, workLocations, shifts, managers, users] = await Promise.all([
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
      where: { deletedAt: null, status: { not: EmployeeStatus.EXITED } },
      select: { id: true, empCode: true, fullName: true, designation: true },
      orderBy: { fullName: "asc" },
    }),
    prisma.user.findMany({
      where: { isActive: true, employee: null },
      select: { id: true, name: true, email: true, role: true },
      orderBy: { name: "asc" },
    }),
  ]);

  return {
    departments,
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
    unlinkedUsers: users,
  };
}

export interface ListEmployeesParams {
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
      include: {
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
      orderBy,
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
  ]);

  const employees = rows.map((emp) => ({
    id: emp.id,
    empCode: emp.empCode,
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
      documents: { orderBy: { createdAt: "desc" } },
      history: { orderBy: { effectiveDate: "desc" } },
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
        include: { policy: { select: { name: true, colorHex: true, isPaid: true } } },
        orderBy: { createdAt: "desc" },
        take: 10,
      },
      expenseClaims: {
        orderBy: { createdAt: "desc" },
        take: 10,
      },
      consentLogs: { orderBy: { consentedAt: "desc" }, take: 5 },
    },
  });

  if (!emp) return { forbidden: false as const, employee: null };

  const reveal = Boolean(options?.revealSensitive);
  const canUnmaskAadhaar = reveal && canViewUnmaskedAadhaar(actor);
  const canUnmaskBank = reveal && canViewUnmaskedBank(actor);
  const canViewSalaryNumbers =
    isHrAdmin(actor) || actor.hrmRole === "ACCOUNTANT" || actor.employeeId === emp.id;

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
      aadhaarNumber: canUnmaskAadhaar ? emp.aadhaarNumber : maskAadhaar(emp.aadhaarNumber),
      aadhaarMasked: !canUnmaskAadhaar,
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
      leaveBalances: emp.leaveBalances.map((lb) => ({
        ...lb,
        allocated: Number(lb.allocated),
        carriedForward: Number(lb.carriedForward),
        accrued: Number(lb.accrued),
        used: Number(lb.used),
        pending: Number(lb.pending),
        available: Number(lb.available),
      })),
      leaveRequests: emp.leaveRequests.map((lr) => ({
        ...lr,
        days: Number(lr.days),
      })),
      expenseClaims: emp.expenseClaims.map((ex) => ({
        ...ex,
        amount: Number(ex.amount),
      })),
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
      const allocRows = policies
        .filter((p) => p.leaveType !== LeaveType.MATERNITY_PATERNITY)
        .map((p) => {
          const proRata = calculateProRataQuota({
            yearlyQuota: Number(p.yearlyQuota),
            joiningDate,
            fyYear,
            proRataEnabled: p.proRataEnabled,
          });
          return {
            policy: p,
            quota: proRata.quota,
            isProRated: proRata.isProRated,
            eligibleMonths: proRata.eligibleMonths,
          };
        });

      await tx.leaveBalance.createMany({
        data: allocRows.map((row) => ({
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
      });

      const ledgerData = allocRows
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
          reason: row.isProRated
            ? `Onboarding pro-rata FY ${fyYear} quota (${row.eligibleMonths} eligible months)`
            : `Onboarding FY ${fyYear} allocation`,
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
  });

  if (input.status === EmployeeStatus.EXITED && existing.status !== EmployeeStatus.EXITED) {
    if (!existing.exitDate && !data.exitDate) {
      await prisma.employee.update({
        where: { id },
        data: { exitDate: new Date() },
      });
    }
    await deleteBiometricsOnExit(id, actor.user.id);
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
      createdById: actor.user.id,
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
