import { checkCommissionQueue } from "@/lib/commission";
import { payrollCost } from "@/modules/hrm/payroll/report-cost";
import {
  ApprovalStatus,
  AttendanceFlagStatus,
  AttendanceStatus,
  EmployeeStatus,
  ExpenseStatus,
  HrmRole,
  PayrollRunStatus,
  Prisma,
  SalesOrderStatus,
} from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { getFinancialYearForDate } from "@/modules/hrm/leave/rules";
import { getMonthlyLopForPayroll } from "@/modules/hrm/services/leave-reports.service";
import {
  calculateEsiContribution,
  calculateLoanDeductionForRun,
  calculateMonthlyPayableDays,
  calculateMonthlyTdsProjection,
  calculateOvertimePay,
  calculatePfContribution,
  calculateProfessionalTax,
  calculateRevisionArrears,
  calculateStructureFromCtc,
  canTransitionPayrollRunStatus,
  checkNewRegimeTdsRebateAnomaly,
  CustomPayComponent,
  DEFAULT_GUJARAT_MINIMUM_WAGES,
  DEFAULT_GUJARAT_PT_SLABS,
  DEFAULT_STANDARD_PAYROLL_RULES,
  evaluateCustomComponents,
  getCalendarDaysInMonth,
  getEsiContributionPeriodKey,
  HourlyRateFormula,
  parseSalaryOvertimeConfig,
  PtSlabInput,
  resolveStandardRulesForMonth,
  roundAmount,
  RoundingRule,
  roundTwo,
  SalaryOvertimeConfig,
  serializeSalaryOvertimeConfig,
  StandardPayrollRuleSet,
  StandardPayrollRuleVersion,
  validateSalaryStructureQuality,
} from "@/modules/hrm/payroll/calculations";
import { isAdminRole } from "@/lib/rbac";
import {
  HrmActor,
  canProcessPayments, isAccountantOrHr,
  isHrAdmin,
} from "@/modules/hrm/rbac";

const MONTH_NAMES = [
  "",
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

export const DEFAULT_SALARY_TEMPLATES = [
  { name: "Executive Leadership (L1)", grade: "L1", basicPercent: 50, hraPercent: 40, conveyanceFixed: 3000, medicalFixed: 2500, otherAllowancesFixed: 0, pfApplicable: true, pfOnFullBasic: false, esiApplicable: false, ptApplicable: true },
  { name: "Department / Plant Manager (L2)", grade: "L2", basicPercent: 52, hraPercent: 40, conveyanceFixed: 2500, medicalFixed: 1500, otherAllowancesFixed: 0, pfApplicable: true, pfOnFullBasic: false, esiApplicable: false, ptApplicable: true },
  { name: "Senior Officer (L3)", grade: "L3", basicPercent: 55, hraPercent: 40, conveyanceFixed: 1800, medicalFixed: 1500, otherAllowancesFixed: 0, pfApplicable: true, pfOnFullBasic: false, esiApplicable: false, ptApplicable: true },
  { name: "Field / Executive (L4)", grade: "L4", basicPercent: 55, hraPercent: 40, conveyanceFixed: 2000, medicalFixed: 1200, otherAllowancesFixed: 0, pfApplicable: true, pfOnFullBasic: false, esiApplicable: false, ptApplicable: true },
  { name: "Supervisor / Coordinator (L5)", grade: "L5", basicPercent: 60, hraPercent: 40, conveyanceFixed: 1200, medicalFixed: 800, otherAllowancesFixed: 0, pfApplicable: true, pfOnFullBasic: false, esiApplicable: true, ptApplicable: true },
  { name: "Plant Operator (L6)", grade: "L6", basicPercent: 65, hraPercent: 32, conveyanceFixed: 800, medicalFixed: 600, otherAllowancesFixed: 0, pfApplicable: true, pfOnFullBasic: false, esiApplicable: true, ptApplicable: true },
  { name: "Trainee / Apprentice (L7)", grade: "L7", basicPercent: 70, hraPercent: 28, conveyanceFixed: 500, medicalFixed: 500, otherAllowancesFixed: 0, pfApplicable: true, pfOnFullBasic: false, esiApplicable: true, ptApplicable: true },
];

export async function getOrCreatePayrollSettings() {
  return prisma.payrollSettings.upsert({
    where: { id: "default" },
    update: {},
    create: { id: "default" },
  });
}

export async function ensureSalaryTemplatesAndPtSlabs() {
  for (const tpl of DEFAULT_SALARY_TEMPLATES) {
    await prisma.salaryTemplate.upsert({
      where: { grade: tpl.grade },
      update: {},
      create: tpl,
    });
  }

  const ptCount = await prisma.professionalTaxSlab.count({ where: { isActive: true } });
  if (ptCount === 0) {
    await prisma.professionalTaxSlab.createMany({
      data: DEFAULT_GUJARAT_PT_SLABS.map((s) => ({
        state: "Gujarat",
        minGross: s.minGross,
        maxGross: s.maxGross,
        monthlyTax: s.monthlyTax,
        effectiveFrom: new Date("2026-04-01"),
        isActive: true,
      })),
    });
  }
}

export async function getStandardRuleVersions(): Promise<StandardPayrollRuleVersion[]> {
  const rows = await prisma.auditLog.findMany({
    where: { entityType: "PayrollStandardRule" },
    orderBy: { createdAt: "desc" },
    include: { actor: { select: { name: true, email: true } } },
  });
  return rows.map((r) => {
    const after = (r.after ?? {}) as {
      effectiveFrom?: string;
      reason?: string;
      rules?: Partial<StandardPayrollRuleSet>;
    };
    return {
      id: r.id,
      effectiveFrom: after.effectiveFrom || r.createdAt.toISOString().slice(0, 10),
      reason: after.reason || "Standard rule update",
      actorName: r.actor?.name || r.actor?.email || "Super Admin",
      changedAt: r.createdAt.toISOString(),
      rules: {
        ...DEFAULT_STANDARD_PAYROLL_RULES,
        ...(after.rules ?? {}),
      },
    };
  });
}

export async function updateStandardPayrollRules(
  actor: HrmActor,
  input: {
    effectiveFrom: string;
    reason: string;
    rules: Partial<StandardPayrollRuleSet>;
  },
  request?: Request
) {
  if (!isAdminRole(actor.user)) {
    throw new Error("FORBIDDEN");
  }
  if (!input.reason || input.reason.trim().length < 3) {
    throw new Error("A reason is required to edit Standard Rules.");
  }

  const versions = await getStandardRuleVersions();
  const prevEffective = versions[0]?.rules ?? DEFAULT_STANDARD_PAYROLL_RULES;
  const mergedRules: StandardPayrollRuleSet = {
    ...prevEffective,
    ...input.rules,
  };

  const todayIso = new Date().toISOString().slice(0, 10);
  if (input.effectiveFrom.slice(0, 10) <= todayIso) {
    await prisma.payrollSettings.upsert({
      where: { id: "default" },
      update: {
        effectiveFrom: new Date(`${input.effectiveFrom.slice(0, 10)}T00:00:00Z`),
        pfEmployeePercent: mergedRules.pfEmployeePercent,
        pfEmployerPercent: mergedRules.pfEmployerPercent,
        pfWageCeiling: mergedRules.pfCeilingFromSep17,
        esiEmployeePercent: mergedRules.esiEmployeePercent,
        esiEmployerPercent: mergedRules.esiEmployerPercent,
        esiWageCeiling: mergedRules.esiWageCeiling,
        hourlyRateDivisorDays: mergedRules.overtimeDivisorDays,
        hourlyRateDivisorHours: mergedRules.overtimeDivisorHours,
        roundingRule: mergedRules.roundingRule,
      },
      create: {
        id: "default",
        effectiveFrom: new Date(`${input.effectiveFrom.slice(0, 10)}T00:00:00Z`),
        pfEmployeePercent: mergedRules.pfEmployeePercent,
        pfEmployerPercent: mergedRules.pfEmployerPercent,
        pfWageCeiling: mergedRules.pfCeilingFromSep17,
        esiEmployeePercent: mergedRules.esiEmployeePercent,
        esiEmployerPercent: mergedRules.esiEmployerPercent,
        esiWageCeiling: mergedRules.esiWageCeiling,
        hourlyRateDivisorDays: mergedRules.overtimeDivisorDays,
        hourlyRateDivisorHours: mergedRules.overtimeDivisorHours,
        roundingRule: mergedRules.roundingRule,
      },
    });
  }

  await logAudit({
    actorId: actor.user.id,
    action: "UPDATE",
    entityType: "PayrollStandardRule",
    entityId: "default",
    before: prevEffective,
    after: {
      effectiveFrom: input.effectiveFrom.slice(0, 10),
      reason: input.reason.trim(),
      rules: mergedRules,
    },
    request,
  });

  return mergedRules;
}

/**
 * Safe idempotent migration: preserves all historical locked/approved runs and aligns
 * current SalaryStructure components so components sum to grossMonthly without data loss.
 */
export async function migrateExistingSalaryStructures() {
  const structures = await prisma.salaryStructure.findMany({
    where: { isCurrent: true },
  });
  let repairedCount = 0;
  for (const s of structures) {
    const basic = Number(s.basic);
    const hra = Number(s.hra);
    const conv = Number(s.conveyanceAllowance);
    const med = Number(s.medicalAllowance);
    const spec = Number(s.specialAllowance);
    const otherAll = Number(s.otherAllowances);
    const gross = Number(s.grossMonthly);
    const sum = roundTwo(basic + hra + conv + med + spec + otherAll);
    if (gross > 0 && Math.abs(sum - gross) > 1 && s.customComponentsJson == null) {
      const nextSpec = Math.max(0, roundTwo(gross - basic - hra - conv - med - otherAll));
      await prisma.salaryStructure.update({
        where: { id: s.id },
        data: { specialAllowance: nextSpec },
      });
      repairedCount += 1;
    }
  }
  return { checked: structures.length, repairedCount };
}

export async function getPreRunChecklist(month: number, year: number, minBasicPercent = 50) {
  const monthStart = new Date(Date.UTC(year, month - 1, 1));
  const monthEnd = new Date(Date.UTC(year, month, 0));
  const nextMonthStart = new Date(Date.UTC(year, month, 1));

  const [
    unresolvedHighFlags,
    pendingRegularizations,
    pendingOvertime,
    pendingLeaves,
    approvedExpenseCount,
    activeEmployees,
    activeLoans,
    skippedLoans,
  ] = await Promise.all([
    prisma.attendanceFlag.count({
      where: {
        status: AttendanceFlagStatus.OPEN,
        severity: "HIGH",
        OR: [
          { attendanceRecord: { date: { gte: monthStart, lte: monthEnd } } },
          { punch: { serverTimestamp: { gte: monthStart, lt: nextMonthStart } } },
        ],
      },
    }),
    prisma.attendanceRegularization.count({
      where: {
        status: ApprovalStatus.PENDING,
        date: { gte: monthStart, lte: monthEnd },
      },
    }),
    prisma.attendanceRecord.count({
      where: {
        date: { gte: monthStart, lte: monthEnd },
        overtimeMinutes: { gt: 0 },
        overtimeApproved: false, overtimeRejectedAt: null,
      },
    }),
    prisma.leaveRequest.count({
      where: {
        deletedAt: null,
        status: ApprovalStatus.PENDING,
        fromDate: { lte: monthEnd },
        toDate: { gte: monthStart },
      },
    }),
    prisma.expenseClaim.count({
      where: {
        status: ExpenseStatus.APPROVED,
        payrollItemId: null,
        paidAt: null,
      },
    }),
    prisma.employee.findMany({
      where: {
        deletedAt: null,
        status: { not: EmployeeStatus.EXITED },
        joiningDate: { lte: monthEnd },
      },
      select: {
        id: true,
        empCode: true,
        fullName: true,
        bankAccountNumber: true,
        bankIfsc: true,
        uanNumber: true,
        esicNumber: true,
        salaryStructures: {
          where: { isCurrent: true },
          take: 1,
        },
      },
      orderBy: { empCode: "asc" },
    }),
    prisma.employeeLoanAdvance.findMany({
      where: {
        status: "ACTIVE",
        approvalStatus: ApprovalStatus.APPROVED,
        remainingAmount: { gt: 0 },
        OR: [
          { startYear: { lt: year } },
          { startYear: year, startMonth: { lte: month } },
        ],
      },
      select: {
        id: true,
        employeeId: true,
        type: true,
        monthlyEmi: true,
        employee: { select: { empCode: true, fullName: true } },
      },
    }),
    prisma.loanInstallment.findMany({
      where: { month, year, status: "SKIPPED" },
      select: { loanId: true },
    }),
  ]);

  const skippedLoanIds = new Set(skippedLoans.map((s) => s.loanId));
  const loansDueEmployees = activeLoans
    .filter((l) => !skippedLoanIds.has(l.id))
    .map((l) => ({
      employeeId: l.employeeId,
      empCode: l.employee.empCode,
      fullName: l.employee.fullName,
      detail: `${l.type} EMI ₹${Number(l.monthlyEmi).toLocaleString("en-IN")}`,
    }));

  const missingBankEmployees: Array<{ employeeId: string; empCode: string; fullName: string; detail: string }> = [];
  const missingUanEsicEmployees: Array<{ employeeId: string; empCode: string; fullName: string; detail: string }> = [];
  const noSalaryStructureEmployees: Array<{ employeeId: string; empCode: string; fullName: string; detail: string }> = [];
  const structureErrorEmployees: Array<{
    employeeId: string;
    empCode: string;
    fullName: string;
    detail: string;
    severity: "red" | "amber";
  }> = [];
  const tdsRebateAnomalyEmployees: Array<{
    employeeId: string;
    empCode: string;
    fullName: string;
    detail: string;
  }> = [];

  for (const emp of activeEmployees) {
    if (!emp.bankAccountNumber || !emp.bankIfsc) {
      missingBankEmployees.push({
        employeeId: emp.id,
        empCode: emp.empCode,
        fullName: emp.fullName,
        detail: !emp.bankAccountNumber ? "Missing account number" : "Missing IFSC",
      });
    }
    const struct = emp.salaryStructures[0];
    if (!struct) {
      noSalaryStructureEmployees.push({
        employeeId: emp.id,
        empCode: emp.empCode,
        fullName: emp.fullName,
        detail: "No active salary structure",
      });
      continue;
    }
    const missingIds: string[] = [];
    if (struct.pfApplicable && !emp.uanNumber) missingIds.push("UAN");
    if (struct.esiApplicable && !emp.esicNumber) missingIds.push("ESIC");
    if (missingIds.length > 0) {
      missingUanEsicEmployees.push({
        employeeId: emp.id,
        empCode: emp.empCode,
        fullName: emp.fullName,
        detail: `Missing ${missingIds.join(" & ")}`,
      });
    }

    const customComps = Array.isArray(struct.customComponentsJson)
      ? (struct.customComponentsJson as unknown as CustomPayComponent[])
      : [];
    const quality = validateSalaryStructureQuality({
      basic: Number(struct.basic),
      hra: Number(struct.hra),
      conveyanceAllowance: Number(struct.conveyanceAllowance),
      medicalAllowance: Number(struct.medicalAllowance),
      specialAllowance: Number(struct.specialAllowance),
      otherAllowances: Number(struct.otherAllowances),
      customComponents: customComps,
      grossMonthly: Number(struct.grossMonthly),
      minBasicPercent,
    });
    if (!quality.valid) {
      const hasRed = quality.issues.some((i) => i.severity === "red");
      structureErrorEmployees.push({
        employeeId: emp.id,
        empCode: emp.empCode,
        fullName: emp.fullName,
        detail: quality.issues.map((i) => i.message).join(" "),
        severity: hasRed ? "red" : "amber",
      });
    }

    const tdsCheck = checkNewRegimeTdsRebateAnomaly({
      taxRegime: (struct.taxRegime || "NEW") as "NEW" | "OLD",
      month,
      grossMonthly: Number(struct.grossMonthly),
      overrideTdsMonthly: Number(struct.tdsMonthly),
    });
    if (tdsCheck.hasAnomaly) {
      tdsRebateAnomalyEmployees.push({
        employeeId: emp.id,
        empCode: emp.empCode,
        fullName: emp.fullName,
        detail: `${tdsCheck.reason} (${tdsCheck.workingSummary})`,
      });
    }
  }

  const blocked =
    unresolvedHighFlags > 0 ||
    pendingRegularizations > 0 ||
    pendingOvertime > 0 ||
    pendingLeaves > 0;

  return {
    month,
    year,
    blocked,
    unresolvedHighFlags,
    pendingRegularizations,
    pendingOvertime,
    pendingLeaves,
    approvedExpenseCount,
    missingBankCount: missingBankEmployees.length,
    missingBankEmployees: missingBankEmployees.slice(0, 15),
    missingUanEsicCount: missingUanEsicEmployees.length,
    missingUanEsicEmployees: missingUanEsicEmployees.slice(0, 15),
    noSalaryStructureCount: noSalaryStructureEmployees.length,
    noSalaryStructureEmployees: noSalaryStructureEmployees.slice(0, 15),
    structureErrorsCount: structureErrorEmployees.length,
    structureErrorEmployees: structureErrorEmployees.slice(0, 15),
    tdsRebateAnomaliesCount: tdsRebateAnomalyEmployees.length,
    tdsRebateAnomalyEmployees: tdsRebateAnomalyEmployees.slice(0, 15),
    loansDueCount: loansDueEmployees.length,
    loansDueEmployees: loansDueEmployees.slice(0, 15),
  };
}

export async function createOrRecalculatePayrollRun(
  actor: HrmActor,
  input: {
    month: number;
    year: number;
    runType?: "REGULAR" | "OFF_CYCLE" | "BONUS" | "ARREARS" | "FNF";
    label?: string;
    overrideFlagBlock?: boolean;
    overrideReason?: string;
    targetEmployeeIds?: string[];
  },
  request?: Request
) {
  if (!isHrAdmin(actor)) throw new Error("FORBIDDEN");

  await ensureSalaryTemplatesAndPtSlabs();
  const [settings, ptSlabRows, ruleVersions] = await Promise.all([
    getOrCreatePayrollSettings(),
    prisma.professionalTaxSlab.findMany({
      where: { state: "Gujarat", isActive: true },
      orderBy: { minGross: "asc" },
    }),
    getStandardRuleVersions(),
  ]);
  const stdRules = resolveStandardRulesForMonth(input.month, input.year, ruleVersions);

  const runType = input.runType ?? "REGULAR";
  const cycleKey =
    runType === "REGULAR"
      ? "REGULAR"
      : `${runType}-${Date.now()}`;

  const checklist = await getPreRunChecklist(input.month, input.year);
  if (runType === "REGULAR" && checklist.blocked && !input.overrideFlagBlock) {
    throw new Error(
      `PRE_RUN_BLOCKED: Resolve ${checklist.unresolvedHighFlags} high flag(s), ${checklist.pendingRegularizations} regularization(s), ${checklist.pendingOvertime} overtime request(s), and ${checklist.pendingLeaves} pending leave(s) — or supply an explicit override reason.`
    );
  }
  if (input.overrideFlagBlock && (!input.overrideReason || input.overrideReason.trim().length < 3)) {
    throw new Error("Override reason is required when bypassing pre-run checklist blockers.");
  }

  const existingRun =
    runType === "REGULAR"
      ? await prisma.payrollRun.findUnique({
          where: {
            month_year_cycleKey: {
              month: input.month,
              year: input.year,
              cycleKey: "REGULAR",
            },
          },
          include: { items: true },
        })
      : null;

  if (existingRun && existingRun.status !== PayrollRunStatus.DRAFT) {
    throw new Error(
      `Payroll run for ${MONTH_NAMES[input.month]} ${input.year} is ${existingRun.status} and cannot be overwritten silently.`
    );
  }

  const monthStart = new Date(Date.UTC(input.year, input.month - 1, 1));
  const calDays = getCalendarDaysInMonth(input.month, input.year);
  const monthEnd = new Date(Date.UTC(input.year, input.month - 1, calDays));
  const fyYear = getFinancialYearForDate(monthStart);
  const fyStartYear = Number(fyYear.split("-")[0]);
  const fyStart = new Date(Date.UTC(fyStartYear, 3, 1));

  // Previous month for MoM variance calculation
  const prevDate = new Date(Date.UTC(input.year, input.month - 2, 1));
  const prevMonth = prevDate.getUTCMonth() + 1;
  const prevYear = prevDate.getUTCFullYear();

  // ESI contribution period lookup
  const esiPeriodKey = getEsiContributionPeriodKey(input.month, input.year);
  const esiPeriodMonths: Array<{ month: number; year: number }> = [];
  if (esiPeriodKey.includes("APR-SEP")) {
    for (let m = 4; m < input.month; m++) esiPeriodMonths.push({ month: m, year: input.year });
  } else {
    const startYr = input.month >= 10 ? input.year : input.year - 1;
    const seq = [
      { month: 10, year: startYr },
      { month: 11, year: startYr },
      { month: 12, year: startYr },
      { month: 1, year: startYr + 1 },
      { month: 2, year: startYr + 1 },
      { month: 3, year: startYr + 1 },
    ];
    for (const item of seq) {
      if (item.year * 12 + item.month < input.year * 12 + input.month) {
        esiPeriodMonths.push(item);
      }
    }
  }

  // Query all relevant payroll data sources
  const [
    employees,
    leaveSummary,
    attendanceRows,
    expenseClaims,
    loans,
    skippedInstallments,
    incentives,
    taxDeclarations,
    prevRunItems,
    ytdItems,
    esiPeriodItems,
    priorRegularRuns,
  ] = await Promise.all([
    prisma.employee.findMany({
      where: {
        deletedAt: null,
        joiningDate: { lte: monthEnd },
        OR: [{ exitDate: null }, { exitDate: { gte: monthStart } }],
        ...(input.targetEmployeeIds && input.targetEmployeeIds.length > 0
          ? { id: { in: input.targetEmployeeIds } }
          : {}),
      },
      include: {
        department: { select: { id: true, name: true } },
        shift: true,
        salaryStructures: {
          where: { effectiveFrom: { lte: monthEnd } },
          orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }],
        },
      },
      orderBy: { empCode: "asc" },
    }),
    getMonthlyLopForPayroll(input.month, input.year),
    prisma.attendanceRecord.findMany({
      where: { date: { gte: monthStart, lte: monthEnd } },
      select: {
        employeeId: true,
        date: true,
        status: true,
        overtimeMinutes: true,
        overtimeApproved: true,
      },
    }),
    prisma.expenseClaim.findMany({
      where: {
        status: ExpenseStatus.APPROVED,
        OR: [{ payrollItemId: null }, ...(existingRun ? [{ payrollItem: { payrollRunId: existingRun.id } }] : [])],
        paidAt: null,
      },
    }),
    prisma.employeeLoanAdvance.findMany({
      where: { status: "ACTIVE", approvalStatus: ApprovalStatus.APPROVED },
    }),
    prisma.loanInstallment.findMany({
      where: { month: input.month, year: input.year, status: "SKIPPED" },
      select: { loanId: true },
    }),
    prisma.incentiveBonusEntry.findMany({
      where: {
        month: input.month,
        year: input.year,
        status: ApprovalStatus.APPROVED,
        ...(runType === "REGULAR" ? {} : { sourceType: { not: "COMMISSION" } }),
        OR: [{ payrollItemId: null }, ...(existingRun ? [{ payrollItem: { payrollRunId: existingRun.id } }] : [])],
      },
    }),
    prisma.taxDeclaration.findMany({
      where: { fyYear },
    }),
    prisma.payrollItem.findMany({
      where: { payrollRun: { month: prevMonth, year: prevYear, cycleKey: "REGULAR" } },
      select: { employeeId: true, netPay: true },
    }),
    prisma.payrollItem.findMany({
      where: {
        payrollRun: {
          status: { in: [PayrollRunStatus.APPROVED, PayrollRunStatus.LOCKED, PayrollRunStatus.PAID] },
          OR: [
            { year: fyStartYear, month: { gte: 4 } },
            { year: fyStartYear + 1, month: { lte: 3 } },
          ],
          NOT: { month: input.month, year: input.year },
        },
      },
      select: {
        employeeId: true,
        grossEarnings: true,
        tds: true,
        pfEmployee: true,
        payrollRun: { select: { month: true, year: true } },
      },
    }),
    esiPeriodMonths.length > 0
      ? prisma.payrollItem.findMany({
          where: {
            esiEmployee: { gt: 0 },
            payrollRun: {
              OR: esiPeriodMonths.map((p) => ({ month: p.month, year: p.year })),
            },
          },
          select: { employeeId: true },
        })
      : Promise.resolve([]),
    prisma.payrollRun.findMany({
      where: {
        cycleKey: "REGULAR",
        status: { in: [PayrollRunStatus.APPROVED, PayrollRunStatus.LOCKED, PayrollRunStatus.PAID] },
        year: { gte: fyStart.getUTCFullYear() },
      },
      include: {
        items: { select: { employeeId: true, workingDays: true, presentDays: true, paidLeaveDays: true, lopDays: true } },
      },
    }),
  ]);

  const getRequiredMinWage = (zone: string, skillLevel: string) => {
    return DEFAULT_GUJARAT_MINIMUM_WAGES.find((d) => d.zone === zone && d.skillLevel === skillLevel)?.monthlyRate ?? 13897;
  };

  const lopByEmp = new Map(leaveSummary.employees.map((l) => [l.employeeId, l]));
  const prevNetByEmp = new Map(prevRunItems.map((i) => [i.employeeId, Number(i.netPay)]));
  const declByEmp = new Map(taxDeclarations.map((d) => [d.employeeId, d]));
  const esiPrevEmpSet = new Set(esiPeriodItems.map((e) => e.employeeId));
  const skippedLoanSet = new Set(skippedInstallments.map((s) => s.loanId));

  // Preserve manual edits / hold flags if recalculating an existing DRAFT run
  const prevDraftMap = new Map(
    (existingRun?.items ?? []).map((it) => [it.employeeId, it])
  );

  const ptSlabs: PtSlabInput[] = ptSlabRows.map((s) => ({
    minGross: Number(s.minGross),
    maxGross: s.maxGross !== null ? Number(s.maxGross) : null,
    monthlyTax: Number(s.monthlyTax),
  }));

  const roundingRule = (settings.roundingRule || "NEAREST_RUPEE") as RoundingRule;
  const hourlyFormula = (settings.hourlyRateFormula || "GROSS_26_8") as HourlyRateFormula;

  const attAggByEmp = new Map<
    string,
    {
      present: number;
      halfDay: number;
      holiday: number;
      weeklyOff: number;
      absent: number;
      approvedOtMins: number;
      totalRecords: number;
      lastWorkedDate: Date | null;
    }
  >();
  for (const a of attendanceRows) {
    if (!attAggByEmp.has(a.employeeId)) {
      attAggByEmp.set(a.employeeId, {
        present: 0,
        halfDay: 0,
        holiday: 0,
        weeklyOff: 0,
        absent: 0,
        approvedOtMins: 0,
        totalRecords: 0,
        lastWorkedDate: null,
      });
    }
    const bucket = attAggByEmp.get(a.employeeId)!;
    bucket.totalRecords += 1;
    if (
      a.status === AttendanceStatus.PRESENT ||
      a.status === AttendanceStatus.LATE ||
      a.status === AttendanceStatus.FIELD_VISIT
    ) {
      bucket.present += 1;
      if (!bucket.lastWorkedDate || a.date.getTime() > bucket.lastWorkedDate.getTime()) {
        bucket.lastWorkedDate = a.date;
      }
    } else if (a.status === AttendanceStatus.HALF_DAY) {
      bucket.halfDay += 0.5;
      if (!bucket.lastWorkedDate || a.date.getTime() > bucket.lastWorkedDate.getTime()) {
        bucket.lastWorkedDate = a.date;
      }
    } else if (a.status === AttendanceStatus.HOLIDAY) {
      bucket.holiday += 1;
    } else if (a.status === AttendanceStatus.WEEKLY_OFF) {
      bucket.weeklyOff += 1;
    } else if (a.status === AttendanceStatus.ABSENT) {
      bucket.absent += 1;
    }
    if (a.overtimeApproved && a.overtimeMinutes > 0) {
      bucket.approvedOtMins += a.overtimeMinutes;
    }
  }

  // Group linked items by employee
  const expensesByEmp = new Map<string, typeof expenseClaims>();
  for (const ex of expenseClaims) {
    if (!expensesByEmp.has(ex.employeeId)) expensesByEmp.set(ex.employeeId, []);
    expensesByEmp.get(ex.employeeId)!.push(ex);
  }
  const incentivesByEmp = new Map<string, typeof incentives>();
  for (const inc of incentives) {
    if (!incentivesByEmp.has(inc.employeeId)) incentivesByEmp.set(inc.employeeId, []);
    incentivesByEmp.get(inc.employeeId)!.push(inc);
  }
  const loansByEmp = new Map<string, typeof loans>();
  for (const ln of loans) {
    if (!loansByEmp.has(ln.employeeId)) loansByEmp.set(ln.employeeId, []);
    loansByEmp.get(ln.employeeId)!.push(ln);
  }

  const ytdAggByEmp = new Map<string, { gross: number; tds: number }>();
  for (const yi of ytdItems) {
    if (!ytdAggByEmp.has(yi.employeeId)) ytdAggByEmp.set(yi.employeeId, { gross: 0, tds: 0 });
    const b = ytdAggByEmp.get(yi.employeeId)!;
    b.gross += Number(yi.grossEarnings);
    b.tds += Number(yi.tds);
  }

  let totalGross = 0;
  let totalDeductions = 0;
  let totalNetPay = 0;
  let totalEmployerCost = 0;

  const computedItems: Array<{
    employeeId: string;
    expenseIds: string[];
    incentiveIds: string[];
    loanDeductions: Array<{ loanId: string; type: string; amount: number }>;
    data: Omit<Prisma.PayrollItemUncheckedCreateInput, "payrollRunId">;
  }> = [];

  for (const emp of employees) {
    const struct = emp.salaryStructures[0];
    if (!struct) continue;

    const prevStruct = emp.salaryStructures[1] ?? null;
    const prevDraft = prevDraftMap.get(emp.id);
    const leaveData = lopByEmp.get(emp.id);
    const attAgg = attAggByEmp.get(emp.id);

    // If employee has left without an exitDate and has 0 attendance in this month, skip payroll
    if (emp.status === EmployeeStatus.EXITED && !emp.exitDate && (!attAgg || attAgg.totalRecords === 0)) {
      continue;
    }

    const effectiveExitDate =
      emp.exitDate ??
      (emp.status === EmployeeStatus.EXITED ? attAgg?.lastWorkedDate ?? null : null);

    const baseLopDays = runType === "REGULAR" ? leaveData?.lopDays ?? 0 : 0;
    const paidLeaveDays = runType === "REGULAR" ? leaveData?.paidLeaveDays ?? 0 : 0;

    // For employees who have left, pay strictly for the days they worked (deducting recorded absences)
    const preliminaryPayable = calculateMonthlyPayableDays({
      month: input.month,
      year: input.year,
      joiningDate: emp.joiningDate,
      exitDate: effectiveExitDate,
      lopDays: baseLopDays,
    });
    let lopDays = baseLopDays;
    if (
      runType === "REGULAR" &&
      (emp.status === EmployeeStatus.EXITED || Boolean(effectiveExitDate)) &&
      attAgg &&
      attAgg.totalRecords > 0
    ) {
      const workedAndPaidDays =
        attAgg.present + attAgg.halfDay + attAgg.holiday + attAgg.weeklyOff + paidLeaveDays;
      const unpaidAbsentDays = Math.max(0, roundTwo(preliminaryPayable.activeDays - workedAndPaidDays));
      lopDays = Math.max(baseLopDays, unpaidAbsentDays);
    }

    const payable = calculateMonthlyPayableDays({
      month: input.month,
      year: input.year,
      joiningDate: emp.joiningDate,
      exitDate: effectiveExitDate,
      lopDays,
    });

    const isOffCycleOnlyBonus = runType === "BONUS";
    const payFactor = isOffCycleOnlyBonus ? 0 : payable.payFactor;

    const basicBase = Number(struct.basic);
    const hraBase = Number(struct.hra);
    const convBase = Number(struct.conveyanceAllowance);
    const medBase = Number(struct.medicalAllowance);
    const specBase = Number(struct.specialAllowance);
    const otherAllBase = Number(struct.otherAllowances);
    const grossMonthlyBase = Number(struct.grossMonthly);

    const basicEarned = roundAmount(basicBase * payFactor, roundingRule);
    const hraEarned = roundAmount(hraBase * payFactor, roundingRule);
    const convEarned = roundAmount(convBase * payFactor, roundingRule);
    const medEarned = roundAmount(medBase * payFactor, roundingRule);
    const specEarned = roundAmount(specBase * payFactor, roundingRule);
    const otherAllEarned = roundAmount(otherAllBase * payFactor, roundingRule);

    const customComps = Array.isArray(struct.customComponentsJson)
      ? (struct.customComponentsJson as unknown as CustomPayComponent[])
      : [];
    const customEval = evaluateCustomComponents({
      components: customComps,
      basic: basicBase,
      grossBeforeCustom: grossMonthlyBase,
      payFactor,
      roundingRule,
    });

    const allowancesEarned = roundAmount(
      convEarned + medEarned + specEarned + otherAllEarned,
      roundingRule
    );

    const otConfig = parseSalaryOvertimeConfig(struct.notes);
    const resolvedOtEligible =
      otConfig.overtimeEligible ??
      (emp.shift ? emp.shift.overtimeEligible : null) ??
      (emp.empGroup === "PLANT" || emp.employmentType === "CONTRACT");
    const otCalc =
      runType === "REGULAR"
        ? calculateOvertimePay({
            approvedOvertimeMinutes: attAgg?.approvedOtMins ?? 0,
            grossMonthly: grossMonthlyBase,
            basicMonthly: basicBase,
            calendarDaysInMonth: payable.calendarDays,
            empGroup: emp.empGroup,
            employmentType: emp.employmentType,
            overtimeEligible: resolvedOtEligible,
            shiftMultiplier: stdRules.overtimeMultiplier,
            shiftDivisorDays: emp.shift?.hourlyRateDivisorDays ?? stdRules.overtimeDivisorDays,
            shiftDivisorHours: emp.shift?.hourlyRateDivisorHours ?? stdRules.overtimeDivisorHours,
            formula: hourlyFormula,
            roundingRule,
            customHourlyRate: otConfig.hourlyRateOverride,
            customMultiplier: otConfig.multiplierOverride,
            extraOtPay: otConfig.extraOtAllowance,
          })
        : { overtimeHours: 0, hourlyRate: 0, multiplier: 1, overtimePay: 0 };

    // Arrears calculation if salary revision is backdated vs paid prior months
    let arrearsEarned = 0;
    let arrearsMeta: { monthsCovered: number; breakdown: Array<{ month: number; year: number; delta: number }> } = {
      monthsCovered: 0,
      breakdown: [],
    };
    if (runType === "REGULAR" || runType === "ARREARS") {
      if (prevStruct) {
        const paidPrior = priorRegularRuns.map((pr) => {
          const item = pr.items.find((i) => i.employeeId === emp.id);
          const prCal = getCalendarDaysInMonth(pr.month, pr.year);
          const pDays = item ? prCal - Number(item.lopDays) : 0;
          return { month: pr.month, year: pr.year, paidDays: pDays, calendarDays: prCal };
        });
        const arr = calculateRevisionArrears({
          effectiveFrom: struct.effectiveFrom,
          currentRunMonth: input.month,
          currentRunYear: input.year,
          oldGrossMonthly: Number(prevStruct.grossMonthly),
          newGrossMonthly: grossMonthlyBase,
          paidPriorMonths: paidPrior,
          roundingRule,
        });
        arrearsEarned = arr.arrearsAmount;
        arrearsMeta = { monthsCovered: arr.monthsCovered, breakdown: arr.breakdown };
      }
    }

    const empExpenses = expensesByEmp.get(emp.id) ?? [];
    const expenseReimbursement = roundAmount(
      empExpenses.reduce((s, e) => s + Number(e.netPayableAmount ?? e.approvedAmount ?? e.amount), 0),
      roundingRule
    );

    const empIncentives = incentivesByEmp.get(emp.id) ?? [];
    const incentiveBonus = roundAmount(
      empIncentives.reduce((s, i) => s + Number(i.amount), 0),
      roundingRule
    );

    const manualAdjustment = Number(prevDraft?.manualAdjustment ?? 0);
    const manualAdjustmentReason = prevDraft?.manualAdjustmentReason ?? null;

    const grossBeforeManual =
      basicEarned +
      hraEarned +
      allowancesEarned +
      customEval.extraEarnings +
      otCalc.overtimePay +
      incentiveBonus +
      arrearsEarned +
      expenseReimbursement;
    const grossEarnings = roundAmount(
      grossBeforeManual + (manualAdjustment > 0 ? manualAdjustment : 0),
      roundingRule
    );

    // Statutory: PF, ESI, PT, TDS
    const pf = calculatePfContribution({
      pfApplicable: struct.pfApplicable && !isOffCycleOnlyBonus,
      pfOnFullBasic: struct.pfOnFullBasic || settings.pfComputeOnFullBasic,
      earnedBasic: basicEarned,
      month: input.month,
      year: input.year,
      ceilingBeforeSep17: stdRules.pfCeilingBeforeSep17,
      ceilingFromSep17: stdRules.pfCeilingFromSep17,
      employeePercent: stdRules.pfEmployeePercent,
      employerPercent: stdRules.pfEmployerPercent,
      edliPercent: stdRules.pfEdliPercent,
      adminPercent: stdRules.pfAdminPercent,
      roundingRule,
    });

    const earnedTaxableForEsi = Math.max(0, grossEarnings - expenseReimbursement);
    const esi = calculateEsiContribution({
      esiApplicable: struct.esiApplicable && !isOffCycleOnlyBonus,
      structureGrossMonthly: grossMonthlyBase,
      earnedGrossForEsi: earnedTaxableForEsi,
      wasEligibleEarlierInPeriod: esiPrevEmpSet.has(emp.id),
      wageCeiling: stdRules.esiWageCeiling,
      employeePercent: stdRules.esiEmployeePercent,
      employerPercent: stdRules.esiEmployerPercent,
      roundingRule: "CEIL_RUPEE",
    });

    const professionalTax = calculateProfessionalTax({
      ptApplicable: struct.ptApplicable && !isOffCycleOnlyBonus,
      earnedGross: earnedTaxableForEsi,
      slabs: ptSlabs.length > 0 ? ptSlabs : stdRules.ptSlabs,
    });

    const decl = declByEmp.get(emp.id);
    const ytd = ytdAggByEmp.get(emp.id) ?? { gross: 0, tds: 0 };
    // Old regime ONLY if the employee has a verified TaxDeclaration
    const hasVerifiedOldDecl = Boolean(
      decl && decl.status === "VERIFIED" && decl.taxRegime === "OLD"
    );
    const effectiveRegime: "NEW" | "OLD" = hasVerifiedOldDecl ? "OLD" : "NEW";
    const tdsProj = calculateMonthlyTdsProjection({
      month: input.month,
      taxRegime: effectiveRegime,
      ytdEarnedGross: ytd.gross,
      currentMonthGross: earnedTaxableForEsi,
      recurringMonthlyGross: grossMonthlyBase,
      ytdTdsDeducted: ytd.tds,
      annualPtEstimate: professionalTax * 12,
      declaration: hasVerifiedOldDecl && decl
        ? {
            section80C: Number(decl.section80C),
            section80D: Number(decl.section80D),
            hraRentPaid: Number(decl.hraRentPaid),
            homeLoanInterest: Number(decl.homeLoanInterest),
            otherDeductions: Number(decl.otherDeductions),
            previousEmployerIncome: Number(decl.previousEmployerIncome),
            previousEmployerTds: Number(decl.previousEmployerTds),
          }
        : null,
      roundingRule,
    });

    const tds = isOffCycleOnlyBonus
      ? roundAmount(grossEarnings * 0.1, roundingRule)
      : Number(struct.tdsMonthly) > 0 && tdsProj.monthlyTds === 0
      ? Number(struct.tdsMonthly)
      : tdsProj.monthlyTds;

    const empLoans = (loansByEmp.get(emp.id) ?? []).map((l) => ({
      id: l.id,
      type: l.type,
      monthlyEmi: Number(l.monthlyEmi),
      remainingAmount: Number(l.remainingAmount),
      startMonth: l.startMonth,
      startYear: l.startYear,
      status: l.status,
      approvalStatus: l.approvalStatus,
      skippedThisMonth: skippedLoanSet.has(l.id),
    }));
    const loanCalc = calculateLoanDeductionForRun({
      loans: empLoans,
      month: input.month,
      year: input.year,
      isFnf: runType === "FNF",
    });

    const advRecovery = loanCalc.deductions
      .filter((d) => d.type === "ADVANCE")
      .reduce((s, d) => s + d.amount, 0);
    const loanEmiDed = loanCalc.deductions
      .filter((d) => d.type !== "ADVANCE")
      .reduce((s, d) => s + d.amount, 0);

    const otherDeductions = roundAmount(
      Number(struct.otherDeductions) * payFactor +
        customEval.extraDeductions +
        (manualAdjustment < 0 ? Math.abs(manualAdjustment) : 0),
      roundingRule
    );

    const totalItemDeductions = roundAmount(
      pf.pfEmployee +
        esi.esiEmployee +
        professionalTax +
        tds +
        advRecovery +
        loanEmiDed +
        otherDeductions,
      roundingRule
    );
    const netPay = roundAmount(grossEarnings - totalItemDeductions, roundingRule);
    const employerCost = roundAmount(
      grossEarnings +
        pf.pfEmployerTotal +
        pf.pfEmployerEdli +
        pf.pfEmployerAdmin +
        esi.esiEmployer,
      roundingRule
    );

    // Month-on-month variance & employee warnings
    const prevNet = prevNetByEmp.get(emp.id);
    const variancePercent =
      prevNet && prevNet > 0
        ? roundTwo(((netPay - prevNet) / prevNet) * 100)
        : null;

    const warnings: string[] = [];
    if (netPay === 0) warnings.push("ZERO_NET_PAY");
    if (netPay < 0) warnings.push("NEGATIVE_NET_PAY");
    if (!emp.bankAccountNumber || !emp.bankIfsc) warnings.push("MISSING_BANK_DETAILS");
    if (struct.pfApplicable && !emp.uanNumber) warnings.push("MISSING_UAN");
    if (esi.eligible && !emp.esicNumber) warnings.push("MISSING_ESIC");
    const requiredMinWage = getRequiredMinWage(emp.wageZone || "Zone I", emp.skillCategory || "SKILLED");
    if (runType === "REGULAR" && grossMonthlyBase > 0 && grossMonthlyBase < requiredMinWage) {
      warnings.push("BELOW_MINIMUM_WAGE");
    }

    const presentDaysFinal =
      attAgg && (attAgg.present + attAgg.halfDay + attAgg.holiday + attAgg.weeklyOff) > 0
        ? Math.max(0, roundTwo(payable.paidDays - paidLeaveDays))
        : Math.max(0, roundTwo(payable.paidDays - paidLeaveDays));

    const isHeld = Boolean(prevDraft?.isHeld);
    const holdReason = prevDraft?.holdReason ?? null;

    totalGross = roundTwo(totalGross + grossEarnings);
    totalDeductions = roundTwo(totalDeductions + totalItemDeductions);
    totalNetPay = roundTwo(totalNetPay + netPay);
    totalEmployerCost = roundTwo(totalEmployerCost + employerCost);

    computedItems.push({
      employeeId: emp.id,
      expenseIds: empExpenses.map((e) => e.id),
      incentiveIds: empIncentives.map((i) => i.id),
      loanDeductions: loanCalc.deductions,
      data: {
        employeeId: emp.id,
        workingDays: payable.calendarDays,
        presentDays: presentDaysFinal,
        paidLeaveDays,
        lopDays: payable.lopDays,
        overtimeHours: otCalc.overtimeHours,
        basicEarned,
        hraEarned,
        allowancesEarned,
        overtimePay: otCalc.overtimePay,
        incentiveBonus,
        arrearsEarned,
        otherEarnings: customEval.extraEarnings,
        manualAdjustment,
        manualAdjustmentReason,
        expenseReimbursement,
        grossEarnings,
        pfEmployee: pf.pfEmployee,
        pfEmployer: pf.pfEmployerTotal,
        pfEmployerEps: pf.pfEmployerEps,
        pfEmployerEpf: pf.pfEmployerEpf,
        esiEmployee: esi.esiEmployee,
        esiEmployer: esi.esiEmployer,
        esiContinuationApplied: esi.continuationApplied,
        professionalTax,
        tds,
        advanceRecovery: advRecovery,
        loanEmiDeducted: loanEmiDed,
        otherDeductions,
        totalDeductions: totalItemDeductions,
        netPay,
        employerCost,
        variancePercent,
        isHeld,
        holdReason,
        isFnf: runType === "FNF",
        tdsWorkingJson: { ...tdsProj, taxRegime: effectiveRegime } as unknown as Prisma.InputJsonValue,
        warningsJson: warnings as unknown as Prisma.InputJsonValue,
        breakdownJson: {
          payFactor: roundTwo(payFactor),
          activeDays: payable.activeDays,
          components: {
            conveyance: convEarned,
            medical: medEarned,
            special: specEarned,
            otherAllowances: otherAllEarned,
            custom: customEval.items,
          },
          overtime: otCalc,
          arrears: arrearsMeta,
          pf: {
            pfWage: pf.pfWage,
            effectiveCeiling: pf.effectiveCeiling,
            isSplitMonth: pf.isSplitMonth,
            pfEdli: pf.pfEmployerEdli,
            pfAdminCharges: pf.pfEmployerAdmin,
            onFullBasic: struct.pfOnFullBasic,
          },
        } as unknown as Prisma.InputJsonValue,
      },
    });
  }

  const run = await prisma.$transaction(async (tx) => {
    if (existingRun) {
      await tx.expenseClaim.updateMany({
        where: { payrollItem: { payrollRunId: existingRun.id } },
        data: { payrollItemId: null },
      });
      await tx.incentiveBonusEntry.updateMany({
        where: { payrollItem: { payrollRunId: existingRun.id } },
        data: { payrollItemId: null },
      });
      await tx.payrollItem.deleteMany({ where: { payrollRunId: existingRun.id } });
    }

    const savedRun = existingRun
      ? await tx.payrollRun.update({
          where: { id: existingRun.id, status: PayrollRunStatus.DRAFT, updatedAt: existingRun.updatedAt },
          data: {
            totalEmployees: computedItems.length,
            totalGross,
            totalDeductions,
            totalNetPay,
            totalEmployerCost,
            overrideFlagBlock: Boolean(input.overrideFlagBlock),
            overrideReason: input.overrideReason?.trim() || null,
            checklistJson: checklist as unknown as Prisma.InputJsonValue,
          },
        })
      : await tx.payrollRun.create({
          data: {
            month: input.month,
            year: input.year,
            runType,
            cycleKey,
            label: input.label?.trim() || `${MONTH_NAMES[input.month]} ${input.year} ${runType}`,
            status: PayrollRunStatus.DRAFT,
            totalEmployees: computedItems.length,
            totalGross,
            totalDeductions,
            totalNetPay,
            totalEmployerCost,
            overrideFlagBlock: Boolean(input.overrideFlagBlock),
            overrideReason: input.overrideReason?.trim() || null,
            checklistJson: checklist as unknown as Prisma.InputJsonValue,
          },
        });

    for (const item of computedItems) {
      const createdItem = await tx.payrollItem.create({
        data: {
          payrollRunId: savedRun.id,
          ...item.data,
        },
      });
      if (item.expenseIds.length > 0) {
        const attached = await tx.expenseClaim.updateMany({
          where: { id: { in: item.expenseIds }, payrollItemId: null, status: ExpenseStatus.APPROVED, paidAt: null },
          data: { payrollItemId: createdItem.id },
        });
        if (attached.count !== item.expenseIds.length) throw new Error("Payroll inputs changed. Please recalculate.");
      }
      if (item.incentiveIds.length > 0) {
        const attached = await tx.incentiveBonusEntry.updateMany({
          where: { id: { in: item.incentiveIds }, payrollItemId: null, status: ApprovalStatus.APPROVED },
          data: { payrollItemId: createdItem.id },
        });
        if (attached.count !== item.incentiveIds.length) throw new Error("Payroll inputs changed. Please recalculate.");
      }
    }

    return savedRun;
  });

  await logAudit({
    actorId: actor.user.id,
    action: existingRun ? "UPDATE" : "CREATE",
    entityType: "PayrollRun",
    entityId: run.id,
    after: {
      month: input.month,
      year: input.year,
      runType,
      totalEmployees: computedItems.length,
      totalGross,
      totalNetPay,
      overrideFlagBlock: Boolean(input.overrideFlagBlock),
    },
    request,
  });

  return run;
}

export async function updatePayrollItemAdjustment(
  actor: HrmActor,
  input: {
    payrollItemId: string;
    manualAdjustment?: number;
    manualAdjustmentReason?: string;
    isHeld?: boolean;
    holdReason?: string;
  },
  request?: Request
) {
  if (!isHrAdmin(actor)) throw new Error("FORBIDDEN");

  const item = await prisma.payrollItem.findUnique({
    where: { id: input.payrollItemId },
    include: { payrollRun: true },
  });
  if (!item) throw new Error("Payroll item not found.");
  if (
    item.payrollRun.status !== PayrollRunStatus.DRAFT &&
    item.payrollRun.status !== PayrollRunStatus.REVIEWED
  ) {
    throw new Error("Adjustments or holds can only be edited on DRAFT or REVIEWED payroll runs.");
  }

  if (
    input.manualAdjustment !== undefined &&
    input.manualAdjustment !== Number(item.manualAdjustment) &&
    (!input.manualAdjustmentReason || input.manualAdjustmentReason.trim().length < 3)
  ) {
    throw new Error("A reason is required for any manual salary adjustment.");
  }
  if (input.isHeld && (!input.holdReason || input.holdReason.trim().length < 3)) {
    throw new Error("A reason is required to hold an employee's salary.");
  }

  const prevAdj = Number(item.manualAdjustment);
  const nextAdj = input.manualAdjustment ?? prevAdj;
  const delta = nextAdj - prevAdj;

  const baseGross = Number(item.grossEarnings) - (prevAdj > 0 ? prevAdj : 0);
  const baseDed = Number(item.totalDeductions) - (prevAdj < 0 ? Math.abs(prevAdj) : 0);
  const nextGross = roundTwo(baseGross + (nextAdj > 0 ? nextAdj : 0));
  const nextDed = roundTwo(baseDed + (nextAdj < 0 ? Math.abs(nextAdj) : 0));
  const nextNet = roundTwo(nextGross - nextDed);
  const pfBd = (item.breakdownJson as { pf?: { pfEdli?: number; pfAdminCharges?: number } } | null)?.pf;
  const nextEmployerCost = roundTwo(
    nextGross +
      Number(item.pfEmployer) +
      Number(pfBd?.pfEdli ?? 0) +
      Number(pfBd?.pfAdminCharges ?? 0) +
      Number(item.esiEmployer)
  );

  const updated = await prisma.$transaction(async (tx) => {
    const it = await tx.payrollItem.update({
      where: { id: item.id },
      data: {
        manualAdjustment: nextAdj,
        manualAdjustmentReason:
          input.manualAdjustmentReason?.trim() ?? item.manualAdjustmentReason,
        grossEarnings: nextGross,
        totalDeductions: nextDed,
        netPay: nextNet,
        employerCost: nextEmployerCost,
        isHeld: input.isHeld ?? item.isHeld,
        holdReason:
          input.isHeld === false
            ? null
            : input.holdReason?.trim() ?? item.holdReason,
      },
    });

    if (delta !== 0) {
      const allItems = await tx.payrollItem.findMany({
        where: { payrollRunId: item.payrollRunId },
        select: { grossEarnings: true, totalDeductions: true, netPay: true, employerCost: true },
      });
      await tx.payrollRun.update({
        where: { id: item.payrollRunId },
        data: {
          totalGross: allItems.reduce((s, r) => s + Number(r.grossEarnings), 0),
          totalDeductions: allItems.reduce((s, r) => s + Number(r.totalDeductions), 0),
          totalNetPay: allItems.reduce((s, r) => s + Number(r.netPay), 0),
          totalEmployerCost: allItems.reduce((s, r) => s + Number(r.employerCost), 0),
        },
      });
    }
    return it;
  });

  await logAudit({
    actorId: actor.user.id,
    action: "UPDATE",
    entityType: "PayrollItem",
    entityId: item.id,
    before: {
      manualAdjustment: prevAdj,
      netPay: Number(item.netPay),
      isHeld: item.isHeld,
    },
    after: {
      manualAdjustment: nextAdj,
      netPay: nextNet,
      isHeld: updated.isHeld,
      reason: input.manualAdjustmentReason || input.holdReason,
    },
    request,
  });

  return updated;
}

export async function transitionPayrollRun(
  actor: HrmActor,
  input: {
    id: string;
    action:
      | "MARK_REVIEWED"
      | "APPROVE"
      | "ACCOUNTANT_CONFIRM"
      | "LOCK"
      | "UNLOCK"
      | "MARK_PAID";
    reason?: string;
    paymentDate?: string;
    paymentRef?: string;
  },
  request?: Request
) {
  const run = await prisma.payrollRun.findUnique({
    where: { id: input.id },
    include: {
      items: {
        include: {
          employee: { select: { id: true, userId: true, fullName: true } },
          expenseClaims: { select: { id: true } },
        },
      },
    },
  });
  if (!run) throw new Error("Payroll run not found.");

  const isHr = isHrAdmin(actor);
  const isSuper = isAdminRole(actor.user);
  const isAcctOrHr = canProcessPayments(actor);
  const now = new Date();

  if (input.action === "ACCOUNTANT_CONFIRM") {
    if (!isAcctOrHr) throw new Error("Only Accountant or HR Admin can confirm payroll.");
    if (
      run.status !== PayrollRunStatus.APPROVED &&
      run.status !== PayrollRunStatus.REVIEWED
    ) {
      throw new Error("Payroll run must be REVIEWED or APPROVED before Accountant confirmation.");
    }
    const updated = await prisma.payrollRun.update({
      where: { id: run.id, status: run.status, updatedAt: run.updatedAt },
      data: {
        accountantConfirmedById: actor.employeeId || actor.user.id,
        accountantConfirmedAt: now,
      },
    });
    await logAudit({
      actorId: actor.user.id,
      action: "UPDATE",
      entityType: "PayrollRun",
      entityId: run.id,
      before: { accountantConfirmedAt: run.accountantConfirmedAt },
      after: { accountantConfirmedAt: now, actorRole: actor.hrmRole },
      request,
    });
    return updated;
  }

  let targetStatus: PayrollRunStatus = run.status;
  if (input.action === "MARK_REVIEWED") {
    if (!isHr) throw new Error("Only HR Admin can mark payroll reviewed.");
    targetStatus = PayrollRunStatus.REVIEWED;
  } else if (input.action === "APPROVE") {
    if (!isAcctOrHr) throw new Error("Only HR Manager, Accountant, or Super Admin can approve payroll.");
    targetStatus = PayrollRunStatus.APPROVED;
  } else if (input.action === "LOCK") {
    if (!isAcctOrHr) throw new Error("Only HR Admin or Accountant can lock payroll.");
    targetStatus = PayrollRunStatus.LOCKED;
  } else if (input.action === "UNLOCK") {
    targetStatus = PayrollRunStatus.DRAFT;
  } else if (input.action === "MARK_PAID") {
    if (!isAcctOrHr) throw new Error("Only Accountant or HR Admin can mark payroll paid.");
    targetStatus = PayrollRunStatus.PAID;
  }

  const check = canTransitionPayrollRunStatus({
    from: run.status,
    to: targetStatus,
    isSuperAdmin: isSuper,
    unlockReason: input.reason,
  });
  if (!check.allowed) {
    throw new Error(check.reason || "Invalid state transition");
  }

  if (input.action === "MARK_PAID") {
    if (!input.paymentRef || input.paymentRef.trim().length < 2) {
      throw new Error("Bank transfer reference is required to mark payroll as PAID.");
    }
    const payDate = input.paymentDate ? new Date(`${input.paymentDate}T00:00:00Z`) : now;
    if (input.paymentDate && (!Number.isFinite(payDate.getTime()) || payDate.toISOString().slice(0, 10) !== input.paymentDate || input.paymentDate > new Date(Date.now() + 19800000).toISOString().slice(0, 10))) throw new Error("Choose a valid payment date up to today.");

    const paidRun = await prisma.$transaction(async (tx) => {
      await checkCommissionQueue(tx, run);
      const up = await tx.payrollRun.update({
        where: { id: run.id, status: run.status, updatedAt: run.updatedAt },
        data: {
          status: PayrollRunStatus.PAID,
          paidById: actor.employeeId || actor.user.id,
          paidAt: now,
          paymentDate: payDate,
          paymentRef: input.paymentRef!.trim(),
        },
      });

      const payableItemIds = run.items.filter((i) => !i.isHeld).map((i) => i.id);
      if (payableItemIds.length > 0) {
        await tx.payrollItem.updateMany({
          where: { id: { in: payableItemIds } },
          data: { paidAt: now, paymentRef: input.paymentRef!.trim() },
        });
        await tx.expenseClaim.updateMany({
          where: { payrollItemId: { in: payableItemIds }, status: ExpenseStatus.APPROVED, paidAt: null },
          data: { status: ExpenseStatus.PAID, paidAt: payDate, payoutMode: "PAYROLL", payoutRef: input.paymentRef!.trim() },
        });
      }

      // Record loan EMI installments as RECOVERED & decrement loan balance
      for (const item of run.items) {
        if (item.isHeld) continue;
        const totalLoanDed = Number(item.advanceRecovery) + Number(item.loanEmiDeducted);
        if (totalLoanDed <= 0) continue;

        const empLoans = await tx.employeeLoanAdvance.findMany({
          where: {
            employeeId: item.employeeId,
            status: "ACTIVE",
            approvalStatus: ApprovalStatus.APPROVED,
          },
          orderBy: { issuedDate: "asc" },
        });
        let remToRecover = totalLoanDed;
        for (const loan of empLoans) {
          if (remToRecover <= 0) break;
          const take = Math.min(
            remToRecover,
            run.runType === "FNF" ? Number(loan.remainingAmount) : Number(loan.monthlyEmi),
            Number(loan.remainingAmount)
          );
          if (take <= 0) continue;

          const nextRem = Math.max(0, roundTwo(Number(loan.remainingAmount) - take));
          await tx.employeeLoanAdvance.update({
            where: { id: loan.id },
            data: {
              recoveredAmount: { increment: take },
              remainingAmount: nextRem,
              status: nextRem <= 0 ? "CLOSED" : "ACTIVE",
            },
          });
          await tx.loanInstallment.upsert({
            where: {
              loanId_month_year: { loanId: loan.id, month: run.month, year: run.year },
            },
            update: {
              deductedAmount: take,
              status: "RECOVERED",
              payrollItemId: item.id,
            },
            create: {
              loanId: loan.id,
              employeeId: item.employeeId,
              month: run.month,
              year: run.year,
              scheduledAmount: Number(loan.monthlyEmi),
              deductedAmount: take,
              status: "RECOVERED",
              payrollItemId: item.id,
            },
          });
          remToRecover = roundTwo(remToRecover - take);
        }
      }

      return up;
    });

    // Notify employees of payslip availability
    await Promise.all([
      ...run.items
        .filter((i) => !i.isHeld && i.employee.userId)
        .map((i) =>
          prisma.notification.create({
            data: {
              userId: i.employee.userId!,
              title: `Payslip Ready (${MONTH_NAMES[run.month]} ${run.year})`,
              message: `Salary credited (${input.paymentRef}) — Net Pay Rs.${Number(
                i.netPay
              ).toLocaleString("en-IN")}. Download your branded PDF payslip in HRM.`,
              type: "PAYSLIP_RELEASED",
              link: "/hrm?tab=payroll",
            },
          })
        ),
      logAudit({
        actorId: actor.user.id,
        action: "UPDATE",
        entityType: "PayrollRun",
        entityId: run.id,
        before: { status: run.status },
        after: {
          status: PayrollRunStatus.PAID,
          paymentDate: payDate.toISOString().slice(0, 10),
          paymentRef: input.paymentRef,
        },
        request,
      }),
    ]);

    return paidRun;
  }

  const updated = await prisma.$transaction(async (tx) => {
    const changed = await tx.payrollRun.update({
      where: { id: run.id, status: run.status, updatedAt: run.updatedAt },
      data: {
        status: targetStatus,
        ...(input.action === "MARK_REVIEWED"
          ? { reviewedById: actor.employeeId || actor.user.id }
          : {}),
        ...(input.action === "APPROVE"
          ? { approvedById: actor.employeeId || actor.user.id, lockedAt: now }
          : {}),
        ...(input.action === "LOCK" ? { lockedAt: now } : {}),
        ...(input.action === "UNLOCK"
          ? {
              lockedAt: null,
              unlockedById: actor.user.id,
              unlockedAt: now,
              unlockedReason: input.reason!.trim(),
            }
          : {}),
      },
    });
    if (input.action !== "UNLOCK") await checkCommissionQueue(tx, run);
    return changed;
  });

  if (input.action === "APPROVE") {
    const accountants = await prisma.employee.findMany({
      where: { hrmRole: HrmRole.ACCOUNTANT, userId: { not: null }, deletedAt: null },
      select: { userId: true },
    });
    await Promise.all(
      accountants
        .filter((a) => a.userId)
        .map((a) =>
          prisma.notification.create({
            data: {
              userId: a.userId!,
              title: `Payroll Approved for Payment (${MONTH_NAMES[run.month]} ${run.year})`,
              message: `HR approved payroll for ${run.totalEmployees} employees (Net Rs.${Number(
                run.totalNetPay
              ).toLocaleString("en-IN")}). Ready for Accountant confirmation & payout.`,
              type: "PAYROLL_APPROVED",
              link: "/hrm?tab=payroll",
            },
          })
        )
    );
  }

  await logAudit({
    actorId: actor.user.id,
    action: "UPDATE",
    entityType: "PayrollRun",
    entityId: run.id,
    before: { status: run.status, lockedAt: run.lockedAt },
    after: { status: targetStatus, lockedAt: updated.lockedAt, reason: input.reason },
    request,
  });

  return updated;
}

export async function createSalaryStructure(
  actor: HrmActor,
  input: {
    employeeId: string;
    effectiveFrom: string;
    basic: number;
    hra: number;
    conveyanceAllowance: number;
    medicalAllowance: number;
    specialAllowance: number;
    otherAllowances: number;
    customComponentsJson?: CustomPayComponent[];
    pfApplicable: boolean;
    pfOnFullBasic: boolean;
    esiApplicable?: boolean;
    ptApplicable?: boolean;
    taxRegime: "NEW" | "OLD";
    otherDeductions?: number;
    templateGrade?: string;
    revisionReason?: string;
    overtimeConfig?: SalaryOvertimeConfig;
    overtimeEligible?: boolean;
    bankName?: string | null;
    bankAccountNumber?: string | null;
    bankIfsc?: string | null;
    uanNumber?: string | null;
    esicNumber?: string | null;
  },
  request?: Request
) {
  if (!isHrAdmin(actor)) throw new Error("FORBIDDEN");

  const payrollSettings = await getOrCreatePayrollSettings();
  const customExtraEarnings = (input.customComponentsJson ?? [])
    .filter((c) => c.kind === "EARNING")
    .reduce(
      (s, c) =>
        s +
        (c.mode === "PERCENT_BASIC" ? (input.basic * c.value) / 100 : c.value),
      0
    );

  const grossMonthly = roundTwo(
    input.basic +
      input.hra +
      input.conveyanceAllowance +
      input.medicalAllowance +
      input.specialAllowance +
      input.otherAllowances +
      customExtraEarnings
  );
  const pfCap = Number(payrollSettings.pfWageCeiling);
  const pfEr = input.pfApplicable
    ? Math.round(
        (input.pfOnFullBasic ? input.basic : Math.min(input.basic, pfCap)) *
          (Number(payrollSettings.pfEmployerPercent) / 100)
      )
    : 0;
  const esiApplicableResolved =
    input.esiApplicable ?? grossMonthly <= Number(payrollSettings.esiWageCeiling);
  const esiEr =
    esiApplicableResolved && grossMonthly <= Number(payrollSettings.esiWageCeiling)
      ? Math.round(grossMonthly * (Number(payrollSettings.esiEmployerPercent) / 100))
      : 0;
  const ctcMonthly = roundTwo(grossMonthly + pfEr + esiEr);

  const prev = await prisma.salaryStructure.findFirst({
    where: { employeeId: input.employeeId, isCurrent: true },
  });
  const prevOtCfg = parseSalaryOvertimeConfig(prev?.notes);
  const mergedOtConfig: SalaryOvertimeConfig = {
    ...prevOtCfg,
    ...(input.overtimeConfig ?? {}),
    ...(input.overtimeEligible !== undefined
      ? { overtimeEligible: input.overtimeEligible }
      : {}),
  };
  const nextNotes = serializeSalaryOvertimeConfig(mergedOtConfig);

  const empUpdateData: Record<string, string | null> = {};
  if (input.bankName !== undefined) empUpdateData.bankName = input.bankName?.trim() || null;
  if (
    input.bankAccountNumber !== undefined &&
    !/^[X*]{3,}/i.test(input.bankAccountNumber?.trim() || "")
  ) {
    empUpdateData.bankAccountNumber = input.bankAccountNumber?.trim() || null;
  }
  if (input.bankIfsc !== undefined) {
    empUpdateData.bankIfsc = input.bankIfsc?.trim().toUpperCase() || null;
  }
  if (input.uanNumber !== undefined) empUpdateData.uanNumber = input.uanNumber?.trim() || null;
  if (input.esicNumber !== undefined) empUpdateData.esicNumber = input.esicNumber?.trim() || null;

  const created = await prisma.$transaction(async (tx) => {
    if (Object.keys(empUpdateData).length > 0) {
      await tx.employee.update({
        where: { id: input.employeeId },
        data: empUpdateData,
      });
    }
    await tx.salaryStructure.updateMany({
      where: { employeeId: input.employeeId, isCurrent: true },
      data: { isCurrent: false },
    });
    const structure = await tx.salaryStructure.create({
      data: {
        employeeId: input.employeeId,
        effectiveFrom: new Date(`${input.effectiveFrom.slice(0, 10)}T00:00:00Z`),
        isCurrent: true,
        basic: input.basic,
        hra: input.hra,
        conveyanceAllowance: input.conveyanceAllowance,
        medicalAllowance: input.medicalAllowance,
        specialAllowance: input.specialAllowance,
        otherAllowances: input.otherAllowances,
        customComponentsJson:
          (input.customComponentsJson as unknown as Prisma.InputJsonValue) ?? undefined,
        grossMonthly,
        pfApplicable: input.pfApplicable,
        pfOnFullBasic: input.pfOnFullBasic,
        esiApplicable: esiApplicableResolved,
        ptApplicable: input.ptApplicable ?? true,
        taxRegime: input.taxRegime,
        otherDeductions: input.otherDeductions ?? 0,
        ctcMonthly,
        templateGrade: input.templateGrade || null,
        revisionReason: input.revisionReason?.trim() || "Salary structure revision",
        notes: nextNotes,
        createdById: actor.user.id !== "guest-admin" ? actor.user.id : null,
      },
    });
    if (prev && Number(prev.grossMonthly) !== grossMonthly) {
      await tx.employmentHistory.create({
        data: {
          employeeId: input.employeeId,
          eventType: "INCREMENT",
          effectiveDate: new Date(`${input.effectiveFrom.slice(0, 10)}T00:00:00Z`),
          fromValue: `Gross ₹${Number(prev.grossMonthly).toLocaleString("en-IN")}`,
          toValue: `Gross ₹${grossMonthly.toLocaleString("en-IN")}`,
          remarks: structure.revisionReason,
          createdById: actor.user.id !== "guest-admin" ? actor.user.id : null,
        },
      });
    }
    return structure;
  });

  await logAudit({
    actorId: actor.user.id,
    action: prev ? "REVISE" : "CREATE",
    entityType: "SalaryStructure",
    entityId: created.id,
    before: prev
      ? {
          basic: Number(prev.basic),
          grossMonthly: Number(prev.grossMonthly),
          ctcMonthly: Number(prev.ctcMonthly),
        }
      : null,
    after: {
      employeeId: input.employeeId,
      effectiveFrom: input.effectiveFrom,
      basic: input.basic,
      grossMonthly,
      ctcMonthly,
      revisionReason: created.revisionReason,
    },
    request,
  });

  return created;
}

export async function updateEmployeeOvertimeConfig(
  actor: HrmActor,
  input: {
    employeeId: string;
    overtimeConfig: SalaryOvertimeConfig;
  },
  request?: Request
) {
  if (!isHrAdmin(actor)) throw new Error("FORBIDDEN");

  const current = await prisma.salaryStructure.findFirst({
    where: { employeeId: input.employeeId, isCurrent: true },
  });
  if (!current) {
    throw new Error("Employee does not have an active salary structure yet.");
  }

  const prevConfig = parseSalaryOvertimeConfig(current.notes);
  const mergedConfig: SalaryOvertimeConfig = {
    ...prevConfig,
    ...input.overtimeConfig,
    overtimeEligible:
      input.overtimeConfig.overtimeEligible !== undefined
        ? input.overtimeConfig.overtimeEligible
        : prevConfig.overtimeEligible,
  };
  const nextNotes = serializeSalaryOvertimeConfig(mergedConfig);
  const updated = await prisma.salaryStructure.update({
    where: { id: current.id },
    data: { notes: nextNotes },
  });

  await logAudit({
    actorId: actor.user.id,
    action: "UPDATE",
    entityType: "SalaryStructureOvertime",
    entityId: current.id,
    before: { notes: current.notes },
    after: { employeeId: input.employeeId, overtimeConfig: mergedConfig },
    request,
  });

  return updated;
}

export async function bulkUpdateEmployeeOvertimeConfig(
  actor: HrmActor,
  input: {
    employeeIds: string[];
    overtimeConfig: SalaryOvertimeConfig;
  },
  request?: Request
) {
  if (!isHrAdmin(actor)) throw new Error("FORBIDDEN");
  const uniqueIds = Array.from(new Set(input.employeeIds.filter(Boolean)));
  if (uniqueIds.length === 0) {
    throw new Error("Select at least one employee to apply overtime payment adjustment.");
  }

  const structures = await prisma.salaryStructure.findMany({
    where: { employeeId: { in: uniqueIds }, isCurrent: true },
  });

  const updates = structures.map((current) => {
    const prevConfig = parseSalaryOvertimeConfig(current.notes);
    const merged: SalaryOvertimeConfig = {
      ...prevConfig,
      ...input.overtimeConfig,
      overtimeEligible:
        input.overtimeConfig.overtimeEligible !== undefined
          ? input.overtimeConfig.overtimeEligible
          : prevConfig.overtimeEligible,
    };
    return prisma.salaryStructure.update({
      where: { id: current.id },
      data: { notes: serializeSalaryOvertimeConfig(merged) },
    });
  });

  await prisma.$transaction(updates);

  await logAudit({
    actorId: actor.user.id,
    action: "UPDATE",
    entityType: "SalaryStructureOvertime",
    entityId: "bulk",
    after: {
      bulkAction: "BULK_UPDATE_OVERTIME_CONFIG",
      employeeCount: structures.length,
      employeeIds: structures.map((s) => s.employeeId),
      overtimeConfig: input.overtimeConfig,
    },
    request,
  });

  return {
    updatedCount: structures.length,
    skippedCount: uniqueIds.length - structures.length,
  };
}

export async function previewOrApplyBulkRevision(
  actor: HrmActor,
  input: {
    departmentId?: string;
    incrementPercent: number;
    effectiveFrom: string;
    reason: string;
    apply: boolean;
  },
  request?: Request
) {
  if (!isHrAdmin(actor)) throw new Error("FORBIDDEN");

  const payrollSettings = await getOrCreatePayrollSettings();
  const emps = await prisma.employee.findMany({
    where: {
      deletedAt: null,
      status: { not: EmployeeStatus.EXITED },
      ...(input.departmentId ? { departmentId: input.departmentId } : {}),
    },
    include: {
      department: { select: { name: true } },
      salaryStructures: { where: { isCurrent: true }, take: 1 },
    },
    orderBy: { empCode: "asc" },
  });

  const mult = 1 + input.incrementPercent / 100;
  const previews = emps
    .filter((e) => e.salaryStructures[0])
    .map((e) => {
      const s = e.salaryStructures[0];
      const oldGross = Number(s.grossMonthly);
      const newBasic = Math.round(Number(s.basic) * mult);
      const newHra = Math.round(Number(s.hra) * mult);
      const newConv = Math.round(Number(s.conveyanceAllowance) * mult);
      const newMed = Math.round(Number(s.medicalAllowance) * mult);
      const newSpec = Math.round(Number(s.specialAllowance) * mult);
      const newOther = Math.round(Number(s.otherAllowances) * mult);
      const newGross = newBasic + newHra + newConv + newMed + newSpec + newOther;
      const newCtc = calculateStructureFromCtc({
        targetMonthlyCtc: newGross * 1.08,
        basicPercent: 50,
        hraPercentOfBasic: 40,
        conveyanceFixed: newConv,
        medicalFixed: newMed,
        pfApplicable: s.pfApplicable,
        pfOnFullBasic: s.pfOnFullBasic,
        pfCeiling: Number(payrollSettings.pfWageCeiling),
        esiApplicable: newGross <= Number(payrollSettings.esiWageCeiling),
      });
      void newCtc;

      const pfEr = s.pfApplicable
        ? Math.round(
            (s.pfOnFullBasic ? newBasic : Math.min(newBasic, Number(payrollSettings.pfWageCeiling))) *
              0.12
          )
        : 0;
      const esiEr =
        newGross <= Number(payrollSettings.esiWageCeiling)
          ? Math.round(newGross * 0.0325)
          : 0;

      return {
        employeeId: e.id,
        empCode: e.empCode,
        fullName: e.fullName,
        departmentName: e.department?.name ?? "Unassigned",
        oldBasic: Number(s.basic),
        oldGross,
        newBasic,
        newHra,
        newConv,
        newMed,
        newSpec,
        newOther,
        newGross,
        newCtc: newGross + pfEr + esiEr,
        pfApplicable: s.pfApplicable,
        pfOnFullBasic: s.pfOnFullBasic,
        esiApplicable: newGross <= Number(payrollSettings.esiWageCeiling),
        ptApplicable: s.ptApplicable,
        taxRegime: s.taxRegime as "NEW" | "OLD",
      };
    });

  if (!input.apply) {
    return { applied: false, count: previews.length, rows: previews };
  }

  for (const r of previews) {
    await createSalaryStructure(
      actor,
      {
        employeeId: r.employeeId,
        effectiveFrom: input.effectiveFrom,
        basic: r.newBasic,
        hra: r.newHra,
        conveyanceAllowance: r.newConv,
        medicalAllowance: r.newMed,
        specialAllowance: r.newSpec,
        otherAllowances: r.newOther,
        pfApplicable: r.pfApplicable,
        pfOnFullBasic: r.pfOnFullBasic,
        esiApplicable: r.esiApplicable,
        ptApplicable: r.ptApplicable,
        taxRegime: r.taxRegime,
        revisionReason: `${input.reason.trim()} (+${input.incrementPercent}%)`,
        overtimeConfig: parseSalaryOvertimeConfig(
          emps.find((x) => x.id === r.employeeId)?.salaryStructures[0]?.notes
        ),
      },
      request
    );
  }

  return { applied: true, count: previews.length, rows: previews };
}

export async function syncCrmSalesIncentivesForMonth(
  actor: HrmActor,
  input: { month: number; year: number; incentivePercent?: number },
  request?: Request
) {
  if (!isHrAdmin(actor)) throw new Error("FORBIDDEN");

  const settings = await getOrCreatePayrollSettings();
  const pct = input.incentivePercent ?? settings.defaultSalesIncentivePct;
  const monthStart = new Date(Date.UTC(input.year, input.month - 1, 1));
  const monthEnd = new Date(Date.UTC(input.year, input.month, 0, 23, 59, 59));

  const orders = await prisma.salesOrder.findMany({
    where: {
      orderDate: { gte: monthStart, lte: monthEnd },
      status: {
        in: [
          SalesOrderStatus.CONFIRMED,
          SalesOrderStatus.DISPATCHED,
          SalesOrderStatus.INVOICED,
        ],
      },
    },
    include: {
      quotation: { select: { assignedToId: true, createdById: true } },
    },
  });

  const wonByUser = new Map<string, number>();
  for (const so of orders) {
    const ownerUserId = so.quotation?.assignedToId || so.createdById || so.createdById;
    if (!ownerUserId) continue;
    wonByUser.set(ownerUserId, (wonByUser.get(ownerUserId) ?? 0) + Number(so.grandTotal));
  }

  if (wonByUser.size === 0) {
    return { syncedCount: 0, totalIncentive: 0 };
  }

  const emps = await prisma.employee.findMany({
    where: { userId: { in: Array.from(wonByUser.keys()) }, deletedAt: null },
    select: { id: true, userId: true, fullName: true },
  });

  let syncedCount = 0;
  let totalIncentive = 0;

  for (const emp of emps) {
    if (!emp.userId) continue;
    const wonVal = wonByUser.get(emp.userId) ?? 0;
    const amt = Math.round((wonVal * pct) / 100);
    if (amt <= 0) continue;

    const entry = await prisma.$transaction(async tx=>{
      await tx.$queryRaw`SELECT id FROM "Employee" WHERE id=${emp.id} FOR UPDATE`;
      const existing = await tx.incentiveBonusEntry.findFirst({
        where: {
          employeeId: emp.id,
          month: input.month,
          year: input.year,
          sourceType: {in:["CRM_WON_VALUE","COMMISSION"]},
        },
      });
      if (existing) return null;

      return tx.incentiveBonusEntry.create({
        data: {
          employeeId: emp.id,
          month: input.month,
          year: input.year,
          category: "SALES_INCENTIVE",
          sourceType: "CRM_WON_VALUE",
          crmWonValue: wonVal,
          incentivePercent: pct,
          amount: amt,
          description: `CRM Sales Incentive (${pct}% on Rs.${wonVal.toLocaleString("en-IN")} won orders)`,
          status: ApprovalStatus.APPROVED,
          createdById: actor.user.id,
        },
      });
    });
    if(!entry)continue;
    await logAudit({
      actorId: actor.user.id,
      action: "CREATE",
      entityType: "IncentiveBonusEntry",
      entityId: entry.id,
      after: { employeeId: emp.id, crmWonValue: wonVal, amount: amt },
      request,
    });
    syncedCount += 1;
    totalIncentive += amt;
  }

  return { syncedCount, totalIncentive };
}

/**
 * Clean read interface for Phase 5 Reports (reads strictly from PayrollRun & PayrollItem register).
 * Enforces salary access: returns detailed rows only for HR_ADMIN / ACCOUNTANT.
 */
export async function getPayrollCostAnalyticsFeed(
  actor: HrmActor,
  params: { from: Date; to: Date }
) {
  const canSeeSalaries = isAccountantOrHr(actor);
  const runs = await prisma.payrollRun.findMany({
    where: {
      OR: [
        { year: { gte: params.from.getUTCFullYear(), lte: params.to.getUTCFullYear() } },
      ],
    },
    include: {
      items: {
        select: {
          employeeId: true,
          basicEarned: true,
          hraEarned: true,
          allowancesEarned: true,
          overtimePay: true,
          incentiveBonus: true,
          expenseReimbursement: true,
          grossEarnings: true,
          pfEmployee: true,
          esiEmployee: true,
          professionalTax: true,
          tds: true,
          totalDeductions: true,
          employerCost: true,
          pfEmployerEpf: true,
          pfEmployerEps: true,
          esiEmployer: true,
          netPay: true,
          employee: {
            select: {
              empCode: true,
              fullName: true,
              grade: true,
              department: { select: { name: true } },
              workLocation: { select: { name: true } },
            },
          },
        },
      },
    },
    orderBy: [{ year: "asc" }, { month: "asc" }],
  });

  return {
    canSeeSalaries,
    runs: runs.map((r) => {
      const registerGross = Number(r.totalGross);
      const registerNet = Number(r.totalNetPay);
      const registerEmployerCost = Number(r.totalEmployerCost);
      const itemsGrossSum = r.items.reduce((s, i) => s + Number(i.grossEarnings), 0);
      return {
        id: r.id,
        month: r.month,
        year: r.year,
        runType: r.runType,
        status: r.status,
        isProvisional: r.status !== PayrollRunStatus.LOCKED && r.status !== PayrollRunStatus.PAID,
        employeeCount: r.totalEmployees || r.items.length,
        totalGross: registerGross,
        totalDeductions: Number(r.totalDeductions),
        totalNetPay: registerNet,
        totalEmployerCost: roundTwo(payrollCost(registerGross, registerEmployerCost) - registerGross),
        totalCtcCost: payrollCost(registerGross, registerEmployerCost),
        itemsGrossSum: roundTwo(itemsGrossSum),
        items: r.items.map((it) => ({
          employeeId: it.employeeId,
          empCode: canSeeSalaries ? it.employee.empCode : null,
          employeeName: canSeeSalaries ? it.employee.fullName : null,
          grade: it.employee.grade || "L4",
          departmentName: it.employee.department?.name ?? "Unassigned",
          locationName: it.employee.workLocation?.name ?? "Unassigned",
          basicEarned: Number(it.basicEarned),
          hraEarned: Number(it.hraEarned),
          allowancesEarned: Number(it.allowancesEarned),
          overtimePay: Number(it.overtimePay),
          incentiveBonus: Number(it.incentiveBonus),
          reimbursements: Number(it.expenseReimbursement),
          grossEarnings: Number(it.grossEarnings),
          pfEmployee: Number(it.pfEmployee),
          esiEmployee: Number(it.esiEmployee),
          ptTax: Number(it.professionalTax),
          tdsTax: Number(it.tds),
          totalDeductions: Number(it.totalDeductions),
          employerCost: Number(it.employerCost) > 0
            ? roundTwo(payrollCost(Number(it.grossEarnings), Number(it.employerCost)) - Number(it.grossEarnings))
            : roundTwo(Number(it.pfEmployerEpf) + Number(it.pfEmployerEps) + Number(it.esiEmployer)),
          netPay: Number(it.netPay),
        })),
      };
    }),
  };
}
