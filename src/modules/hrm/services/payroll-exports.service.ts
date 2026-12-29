import { ApprovalStatus, EmployeeStatus, HrmRole, PayrollRunStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { isAdminRole } from "@/lib/rbac";
import { getFinancialYearForDate } from "@/modules/hrm/leave/rules";
import {
  canViewUnmaskedBank,
  employeeScopeWhere,
  HrmActor,
  canProcessPayments, isAccountantOrHr,
  isHrAdmin,
  maskBankAccount,
} from "@/modules/hrm/rbac";
import {
  ensureSalaryTemplatesAndPtSlabs,
  getOrCreatePayrollSettings,
  getPreRunChecklist,
  getStandardRuleVersions,
} from "@/modules/hrm/services/payroll.service";
import {
  buildBrandedPayslipPdf,
  buildZipArchive,
  PayslipPdfInput,
} from "@/modules/hrm/payroll/pdf-zip";
import {
  parseSalaryOvertimeConfig,
  resolveStandardRulesForMonth,
  roundTwo,
} from "@/modules/hrm/payroll/calculations";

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

// Sliding-window export rate limiter (per user+bucket: max 25 exports per 60 seconds)
const exportRateStore = new Map<string, number[]>();

export function assertExportRateLimit(userId: string, bucket: string, maxPerMinute = 25) {
  const key = `${userId}:${bucket}`;
  const now = Date.now();
  const windowStart = now - 60_000;
  const recent = (exportRateStore.get(key) ?? []).filter((t) => t > windowStart);
  if (recent.length >= maxPerMinute) {
    throw new Error("RATE_LIMIT_EXCEEDED: Too many payroll exports in 1 minute. Please wait briefly.");
  }
  recent.push(now);
  exportRateStore.set(key, recent);
}

function resolvePayslipPassword(
  mode: string,
  emp: { dateOfBirth: Date | null; panNumber: string | null },
  explicitOverride?: string
): string | null {
  if (explicitOverride && explicitOverride.trim().length > 0) {
    return explicitOverride.trim();
  }
  if (mode === "DOB_DDMMYYYY" && emp.dateOfBirth) {
    const d = emp.dateOfBirth;
    const dd = String(d.getUTCDate()).padStart(2, "0");
    const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
    const yyyy = String(d.getUTCFullYear());
    return `${dd}${mm}${yyyy}`;
  }
  if (mode === "PAN_LAST4" && emp.panNumber && emp.panNumber.trim().length >= 4) {
    return emp.panNumber.trim().slice(-4).toUpperCase();
  }
  return null;
}

export async function getPayrollWorkspace(
  actor: HrmActor,
  params: { month?: number; year?: number; fyYear?: string },
  request?: Request
) {
  await ensureSalaryTemplatesAndPtSlabs();
  const now = new Date();
  const month = params.month || now.getMonth() + 1;
  const year = params.year || now.getFullYear();
  const fyYear = params.fyYear || getFinancialYearForDate();
  const fyStartYear = Number(fyYear.split("-")[0]);

  const isHr = isHrAdmin(actor);
  const isAcctOrHr = isAccountantOrHr(actor);
  const isSuperAdmin = isAdminRole(actor.user);
  const isManagerOnly = actor.hrmRole === HrmRole.MANAGER && !isAcctOrHr;

  // Always load employee's own payslips & tax declaration if linked
  const [settings, company] = await Promise.all([
    getOrCreatePayrollSettings(),
    prisma.companyProfile.findUnique({ where: { id: "default" } }),
  ]);

  let myPayroll: unknown = null;
  if (actor.employeeId) {
    const [myEmp, myPayslips, myLoans, myDecl, myStructures] = await Promise.all([
      prisma.employee.findUnique({
        where: { id: actor.employeeId },
        select: {
          id: true,
          empCode: true,
          fullName: true,
          designation: true,
          bankName: true,
          bankAccountNumber: true,
          bankIfsc: true,
          panNumber: true,
          uanNumber: true,
          esicNumber: true,
        },
      }),
      prisma.payrollItem.findMany({
        where: {
          employeeId: actor.employeeId,
          payrollRun: {
            status: { in: [PayrollRunStatus.APPROVED, PayrollRunStatus.LOCKED, PayrollRunStatus.PAID] },
          },
        },
        include: {
          payrollRun: {
            select: {
              id: true,
              month: true,
              year: true,
              runType: true,
              label: true,
              status: true,
              paymentDate: true,
              paymentRef: true,
            },
          },
        },
        orderBy: [{ payrollRun: { year: "desc" } }, { payrollRun: { month: "desc" } }],
      }),
      prisma.employeeLoanAdvance.findMany({
        where: { employeeId: actor.employeeId },
        include: { installments: { orderBy: [{ year: "desc" }, { month: "desc" }], take: 6 } },
        orderBy: { createdAt: "desc" },
      }),
      prisma.taxDeclaration.findUnique({
        where: { employeeId_fyYear: { employeeId: actor.employeeId, fyYear } },
      }),
      prisma.salaryStructure.findMany({
        where: { employeeId: actor.employeeId },
        orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }],
        take: 5,
      }),
    ]);

    const ytdTotals = myPayslips
      .filter((p) => {
        const y = p.payrollRun.year;
        const m = p.payrollRun.month;
        return (y === fyStartYear && m >= 4) || (y === fyStartYear + 1 && m <= 3);
      })
      .reduce(
        (acc, p) => {
          acc.gross += Number(p.grossEarnings);
          acc.deductions += Number(p.totalDeductions);
          acc.pf += Number(p.pfEmployee);
          acc.tds += Number(p.tds);
          acc.net += Number(p.netPay);
          return acc;
        },
        { gross: 0, deductions: 0, pf: 0, tds: 0, net: 0 }
      );

    myPayroll = {
      employee: myEmp
        ? {
            ...myEmp,
            bankAccountNumber: canViewUnmaskedBank(actor)
              ? myEmp.bankAccountNumber
              : maskBankAccount(myEmp.bankAccountNumber),
          }
        : null,
      payslips: myPayslips.map((p) => ({
        id: p.id,
        payrollRunId: p.payrollRunId,
        month: p.payrollRun.month,
        year: p.payrollRun.year,
        periodLabel: `${MONTH_NAMES[p.payrollRun.month]} ${p.payrollRun.year}`,
        runType: p.payrollRun.runType,
        runStatus: p.payrollRun.status,
        paymentDate: p.payrollRun.paymentDate?.toISOString().slice(0, 10) ?? null,
        paymentRef: p.payrollRun.paymentRef,
        workingDays: Number(p.workingDays),
        presentDays: Number(p.presentDays),
        paidLeaveDays: Number(p.paidLeaveDays),
        lopDays: Number(p.lopDays),
        overtimeHours: Number(p.overtimeHours),
        basicEarned: Number(p.basicEarned),
        hraEarned: Number(p.hraEarned),
        allowancesEarned: Number(p.allowancesEarned),
        overtimePay: Number(p.overtimePay),
        incentiveBonus: Number(p.incentiveBonus),
        arrearsEarned: Number(p.arrearsEarned),
        expenseReimbursement: Number(p.expenseReimbursement),
        grossEarnings: Number(p.grossEarnings),
        pfEmployee: Number(p.pfEmployee),
        esiEmployee: Number(p.esiEmployee),
        professionalTax: Number(p.professionalTax),
        tds: Number(p.tds),
        advanceRecovery: Number(p.advanceRecovery),
        loanEmiDeducted: Number(p.loanEmiDeducted),
        otherDeductions: Number(p.otherDeductions),
        totalDeductions: Number(p.totalDeductions),
        netPay: Number(p.netPay),
        isHeld: p.isHeld,
        tdsWorkingJson: p.tdsWorkingJson,
      })),
      ytdTotals,
      loans: myLoans.map((l) => ({
        ...l,
        amount: Number(l.amount),
        monthlyEmi: Number(l.monthlyEmi),
        recoveredAmount: Number(l.recoveredAmount),
        remainingAmount: Number(l.remainingAmount),
        issuedDate: l.issuedDate.toISOString().slice(0, 10),
      })),
      taxDeclaration: myDecl
        ? {
            ...myDecl,
            section80C: Number(myDecl.section80C),
            section80D: Number(myDecl.section80D),
            hraRentPaid: Number(myDecl.hraRentPaid),
            homeLoanInterest: Number(myDecl.homeLoanInterest),
            otherDeductions: Number(myDecl.otherDeductions),
            previousEmployerIncome: Number(myDecl.previousEmployerIncome),
            previousEmployerTds: Number(myDecl.previousEmployerTds),
          }
        : null,
      structures: myStructures.map((s) => ({
        id: s.id,
        effectiveFrom: s.effectiveFrom.toISOString().slice(0, 10),
        isCurrent: s.isCurrent,
        basic: Number(s.basic),
        hra: Number(s.hra),
        conveyanceAllowance: Number(s.conveyanceAllowance),
        medicalAllowance: Number(s.medicalAllowance),
        specialAllowance: Number(s.specialAllowance),
        otherAllowances: Number(s.otherAllowances),
        grossMonthly: Number(s.grossMonthly),
        ctcMonthly: Number(s.ctcMonthly),
        pfApplicable: s.pfApplicable,
        esiApplicable: s.esiApplicable,
        ptApplicable: s.ptApplicable,
        taxRegime: s.taxRegime,
        revisionReason: s.revisionReason,
      })),
    };
  }

  // Manager: headcount-level team summary only (strictly NO salary numbers)
  if (isManagerOnly) {
    const scope = employeeScopeWhere(actor);
    const monthStart = new Date(Date.UTC(year, month - 1, 1));
    const monthEnd = new Date(Date.UTC(year, month, 0));
    const [teamEmps, attAgg] = await Promise.all([
      prisma.employee.findMany({
        where: { ...scope, status: { not: EmployeeStatus.EXITED } },
        select: {
          id: true,
          department: { select: { name: true } },
        },
      }),
      prisma.attendanceRecord.findMany({
        where: {
          date: { gte: monthStart, lte: monthEnd },
          employee: scope,
        },
        select: { employeeId: true, status: true, overtimeApproved: true, overtimeMinutes: true },
      }),
    ]);

    const deptCounts = new Map<string, { department: string; headcount: number }>();
    for (const e of teamEmps) {
      const name = e.department?.name ?? "Unassigned";
      if (!deptCounts.has(name)) deptCounts.set(name, { department: name, headcount: 0 });
      deptCounts.get(name)!.headcount += 1;
    }
    const otEmployees = new Set(
      attAgg.filter((a) => a.overtimeApproved && a.overtimeMinutes > 0).map((a) => a.employeeId)
    );
    const leaveEmployees = new Set(
      attAgg.filter((a) => a.status === "ON_LEAVE").map((a) => a.employeeId)
    );

    return {
      month,
      year,
      fyYear,
      permissions: {
        hrmRole: actor.hrmRole,
        isHrAdmin: false,
        isSuperAdmin: false,
        isAccountantOrHr: false,
        isManagerHeadcountOnly: true,
        canUnlock: false,
        canEditStructures: false,
        canMarkPaid: false,
      },
      companyName: company?.companyName ?? "Joyous Industries",
      managerHeadcountSummary: {
        totalTeamHeadcount: teamEmps.length,
        employeesWithApprovedOt: otEmployees.size,
        employeesWithLeaveDays: leaveEmployees.size,
        byDepartment: Array.from(deptCounts.values()),
      },
      myPayroll,
    };
  }

  if (!isAcctOrHr) {
    return {
      month,
      year,
      fyYear,
      permissions: {
        hrmRole: actor.hrmRole,
        isHrAdmin: false,
        isSuperAdmin: false,
        isAccountantOrHr: false,
        isManagerHeadcountOnly: false,
        canUnlock: false,
        canEditStructures: false,
        canMarkPaid: false,
      },
      companyName: company?.companyName ?? "Joyous Industries",
      myPayroll,
    };
  }

  // HR Admin / Super Admin / Accountant: full Payroll Workspace (audit sensitive salary view)
  await logAudit({
    actorId: actor.user.id,
    action: "VIEW_SENSITIVE",
    entityType: "PayrollWorkspace",
    entityId: `${year}-${month}`,
    after: { role: actor.hrmRole, month, year },
    request,
  });

  const standardRuleVersions = await getStandardRuleVersions();
  const standardRules = resolveStandardRulesForMonth(month, year, standardRuleVersions);

  const [
    checklist,
    runs,
    templates,
    ptSlabs,
    employeesWithStructures,
    loans,
    incentives,
    taxDeclarations,
    departments,
    latestSetupAudit,
  ] = await Promise.all([
    getPreRunChecklist(month, year, standardRules.minBasicPercent),
    prisma.payrollRun.findMany({
      orderBy: [{ year: "desc" }, { month: "desc" }, { createdAt: "desc" }],
      take: 18,
      include: {
        items: {
          include: {
            employee: {
              select: {
                id: true,
                empCode: true,
                fullName: true,
                designation: true,
                joiningDate: true,
                exitDate: true,
                departmentId: true,
                department: { select: { id: true, name: true } },
                bankName: true,
                bankAccountNumber: true,
                bankIfsc: true,
                uanNumber: true,
                esicNumber: true,
                panNumber: true,
                dateOfBirth: true,
              },
            },
          },
          orderBy: { employee: { empCode: "asc" } },
        },
      },
    }),
    prisma.salaryTemplate.findMany({ where: { isActive: true }, orderBy: { grade: "asc" } }),
    prisma.professionalTaxSlab.findMany({
      where: { state: "Gujarat", isActive: true },
      orderBy: { minGross: "asc" },
    }),
    prisma.employee.findMany({
      where: { deletedAt: null, status: { not: EmployeeStatus.EXITED } },
      include: {
        department: { select: { id: true, name: true } },
        shift: { select: { overtimeEligible: true } },
        salaryStructures: {
          orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }],
          take: 5,
        },
      },
      orderBy: { empCode: "asc" },
    }),
    prisma.employeeLoanAdvance.findMany({
      include: {
        employee: {
          select: {
            id: true,
            empCode: true,
            fullName: true,
            department: { select: { name: true } },
          },
        },
        installments: { orderBy: [{ year: "desc" }, { month: "desc" }], take: 6 },
      },
      orderBy: { createdAt: "desc" },
    }),
    prisma.incentiveBonusEntry.findMany({
      include: {
        employee: {
          select: {
            id: true,
            empCode: true,
            fullName: true,
            department: { select: { name: true } },
          },
        },
      },
      orderBy: [{ year: "desc" }, { month: "desc" }, { createdAt: "desc" }],
      take: 100,
    }),
    prisma.taxDeclaration.findMany({
      where: { fyYear },
      include: {
        employee: { select: { id: true, empCode: true, fullName: true } },
      },
      orderBy: { updatedAt: "desc" },
    }),
    prisma.department.findMany({ where: { isActive: true }, orderBy: { name: "asc" } }),
    prisma.auditLog.findFirst({
      where: {
        entityType: {
          in: [
            "PayrollSettings",
            "SalaryStructure",
            "EmployeeLoanAdvance",
            "IncentiveBonusEntry",
            "TaxDeclaration",
          ],
        },
      },
      orderBy: { createdAt: "desc" },
      include: {
        actor: { select: { name: true, email: true } },
      },
    }),
  ]);

  const activeRun =
    runs.find((r) => r.month === month && r.year === year && r.cycleKey === "REGULAR") ??
    runs[0] ??
    null;

  // Department-wise cost breakdown for selected run
  const deptCostMap = new Map<
    string,
    { department: string; headcount: number; gross: number; net: number; employerCost: number }
  >();
  if (activeRun) {
    for (const it of activeRun.items) {
      const deptName = it.employee.department?.name ?? "Unassigned";
      if (!deptCostMap.has(deptName)) {
        deptCostMap.set(deptName, {
          department: deptName,
          headcount: 0,
          gross: 0,
          net: 0,
          employerCost: 0,
        });
      }
      const b = deptCostMap.get(deptName)!;
      b.headcount += 1;
      b.gross = roundTwo(b.gross + Number(it.grossEarnings));
      b.net = roundTwo(b.net + Number(it.netPay));
      b.employerCost = roundTwo(b.employerCost + Number(it.employerCost));
    }
  }

  // Month-on-month comparison for Recharts (chronological regular runs)
  const monthlyComparison = runs
    .filter((r) => r.cycleKey === "REGULAR")
    .slice(0, 6)
    .reverse()
    .map((r) => ({
      label: `${MONTH_NAMES[r.month].slice(0, 3)} ${r.year}`,
      gross: Number(r.totalGross),
      deductions: Number(r.totalDeductions),
      netPay: Number(r.totalNetPay),
      employerCost: Number(r.totalEmployerCost) || Number(r.totalGross),
      pfTotal: r.items.reduce(
        (s, i) => s + Number(i.pfEmployee) + Number(i.pfEmployer),
        0
      ),
      esiTotal: r.items.reduce(
        (s, i) => s + Number(i.esiEmployee) + Number(i.esiEmployer),
        0
      ),
      ptTotal: r.items.reduce((s, i) => s + Number(i.professionalTax), 0),
      tdsTotal: r.items.reduce((s, i) => s + Number(i.tds), 0),
    }));

  const unmaskedBank = canViewUnmaskedBank(actor);

  const regularNetByMonthEmp = new Map<string, Map<string, number>>();
  for (const r of runs) {
    if (r.cycleKey !== "REGULAR") continue;
    const key = `${r.year}-${r.month}`;
    const empMap = new Map<string, number>();
    for (const it of r.items) {
      empMap.set(it.employeeId, Number(it.netPay));
    }
    regularNetByMonthEmp.set(key, empMap);
  }

  return {
    month,
    year,
    fyYear,
    permissions: {
      hrmRole: actor.hrmRole,
      isHrAdmin: isHr,
      isSuperAdmin,
      isAccountantOrHr: isAcctOrHr,
      isManagerHeadcountOnly: false,
      canUnlock: isSuperAdmin,
      canEditStructures: isHr,
      canMarkPaid: canProcessPayments(actor),
    },
    companyName: company?.companyName ?? "Joyous Industries",
    settings: {
      ...settings,
      pfWageCeiling: Number(settings.pfWageCeiling),
      pfEmployeePercent: Number(settings.pfEmployeePercent),
      pfEmployerPercent: Number(settings.pfEmployerPercent),
      esiWageCeiling: Number(settings.esiWageCeiling),
      esiEmployeePercent: Number(settings.esiEmployeePercent),
      esiEmployerPercent: Number(settings.esiEmployerPercent),
      effectiveFrom: settings.effectiveFrom.toISOString().slice(0, 10),
    },
    ptSlabs: ptSlabs.map((s) => ({
      ...s,
      minGross: Number(s.minGross),
      maxGross: s.maxGross !== null ? Number(s.maxGross) : null,
      monthlyTax: Number(s.monthlyTax),
      effectiveFrom: s.effectiveFrom.toISOString().slice(0, 10),
    })),
    templates: templates.map((t) => ({
      ...t,
      basicPercent: Number(t.basicPercent),
      hraPercent: Number(t.hraPercent),
      conveyanceFixed: Number(t.conveyanceFixed),
      medicalFixed: Number(t.medicalFixed),
      otherAllowancesFixed: Number(t.otherAllowancesFixed),
    })),
    standardRules,
    standardRuleHistory: standardRuleVersions,
    departments,
    checklist,
    setupLastChanged: latestSetupAudit
      ? {
          actorName:
            latestSetupAudit.actor?.name ||
            latestSetupAudit.actor?.email ||
            "HR Admin",
          changedAt: latestSetupAudit.createdAt.toISOString(),
          entityType: latestSetupAudit.entityType,
        }
      : null,
    runs: runs.map((r) => {
      const prevM = r.month === 1 ? 12 : r.month - 1;
      const prevY = r.month === 1 ? r.year - 1 : r.year;
      const prevEmpNetMap = regularNetByMonthEmp.get(`${prevY}-${prevM}`);
      return {
      id: r.id,
      month: r.month,
      year: r.year,
      periodLabel: `${MONTH_NAMES[r.month]} ${r.year}`,
      runType: r.runType,
      cycleKey: r.cycleKey,
      label: r.label || `${MONTH_NAMES[r.month]} ${r.year}`,
      status: r.status,
      totalEmployees: r.totalEmployees,
      totalGross: Number(r.totalGross),
      totalDeductions: Number(r.totalDeductions),
      totalNetPay: Number(r.totalNetPay),
      totalEmployerCost: Number(r.totalEmployerCost),
      heldCount: r.items.filter((i) => i.isHeld).length,
      accountantConfirmedAt: r.accountantConfirmedAt?.toISOString() ?? null,
      lockedAt: r.lockedAt?.toISOString() ?? null,
      paidAt: r.paidAt?.toISOString() ?? null,
      paymentDate: r.paymentDate?.toISOString().slice(0, 10) ?? null,
      paymentRef: r.paymentRef,
      overrideFlagBlock: r.overrideFlagBlock,
      overrideReason: r.overrideReason,
      unlockedReason: r.unlockedReason,
      createdAt: r.createdAt.toISOString(),
      items: r.items.map((it) => ({
        id: it.id,
        employeeId: it.employeeId,
        empCode: it.employee.empCode,
        fullName: it.employee.fullName,
        designation: it.employee.designation,
        departmentName: it.employee.department?.name ?? "Unassigned",
        joiningDate: it.employee.joiningDate.toISOString().slice(0, 10),
        exitDate: it.employee.exitDate?.toISOString().slice(0, 10) ?? null,
        bankMasked: unmaskedBank
          ? it.employee.bankAccountNumber
          : maskBankAccount(it.employee.bankAccountNumber),
        bankIfsc: it.employee.bankIfsc,
        uanNumber: it.employee.uanNumber,
        esicNumber: it.employee.esicNumber,
        workingDays: Number(it.workingDays),
        presentDays: Number(it.presentDays),
        paidLeaveDays: Number(it.paidLeaveDays),
        lopDays: Number(it.lopDays),
        overtimeHours: Number(it.overtimeHours),
        basicEarned: Number(it.basicEarned),
        hraEarned: Number(it.hraEarned),
        allowancesEarned: Number(it.allowancesEarned),
        overtimePay: Number(it.overtimePay),
        incentiveBonus: Number(it.incentiveBonus),
        arrearsEarned: Number(it.arrearsEarned),
        otherEarnings: Number(it.otherEarnings),
        manualAdjustment: Number(it.manualAdjustment),
        manualAdjustmentReason: it.manualAdjustmentReason,
        expenseReimbursement: Number(it.expenseReimbursement),
        grossEarnings: Number(it.grossEarnings),
        pfEmployee: Number(it.pfEmployee),
        pfEmployer: Number(it.pfEmployer),
        pfEmployerEps: Number(it.pfEmployerEps),
        pfEmployerEpf: Number(it.pfEmployerEpf),
        esiEmployee: Number(it.esiEmployee),
        esiEmployer: Number(it.esiEmployer),
        esiContinuationApplied: it.esiContinuationApplied,
        professionalTax: Number(it.professionalTax),
        tds: Number(it.tds),
        advanceRecovery: Number(it.advanceRecovery),
        loanEmiDeducted: Number(it.loanEmiDeducted),
        otherDeductions: Number(it.otherDeductions),
        totalDeductions: Number(it.totalDeductions),
        netPay: Number(it.netPay),
        employerCost: Number(it.employerCost),
        prevNetPay: prevEmpNetMap?.get(it.employeeId) ?? null,
        variancePercent: it.variancePercent !== null ? Number(it.variancePercent) : null,
        isHeld: it.isHeld,
        holdReason: it.holdReason,
        isFnf: it.isFnf,
        warnings: Array.isArray(it.warningsJson) ? (it.warningsJson as string[]) : [],
        tdsWorking: it.tdsWorkingJson,
        breakdown: it.breakdownJson,
      })),
    };
    }),
    departmentCosts: Array.from(deptCostMap.values()),
    monthlyComparison,
    employeeStructures: employeesWithStructures.map((e) => {
      const cur = e.salaryStructures[0];
      const otCfg = cur ? parseSalaryOvertimeConfig(cur.notes) : {};
      const resolvedOtEligible =
        otCfg.overtimeEligible ??
        (e.shift ? e.shift.overtimeEligible : null) ??
        (e.empGroup === "PLANT" || e.employmentType === "CONTRACT");
      const hasVerifiedDecl = taxDeclarations.some(
        (d) => d.employeeId === e.id && d.status === "VERIFIED" && d.taxRegime === "OLD"
      );
      return {
        employeeId: e.id,
        empCode: e.empCode,
        fullName: e.fullName,
        designation: e.designation,
        grade: e.grade,
        departmentId: e.departmentId,
        departmentName: e.department?.name ?? "Unassigned",
        bankName: e.bankName,
        bankAccountMasked: unmaskedBank
          ? e.bankAccountNumber
          : maskBankAccount(e.bankAccountNumber),
        bankIfsc: e.bankIfsc,
        uanNumber: e.uanNumber,
        esicNumber: e.esicNumber,
        overtimeEligible: resolvedOtEligible,
        hasVerifiedOldDecl: hasVerifiedDecl,
        current: cur
          ? {
              id: cur.id,
              effectiveFrom: cur.effectiveFrom.toISOString().slice(0, 10),
              basic: Number(cur.basic),
              hra: Number(cur.hra),
              conveyanceAllowance: Number(cur.conveyanceAllowance),
              medicalAllowance: Number(cur.medicalAllowance),
              specialAllowance: Number(cur.specialAllowance),
              otherAllowances: Number(cur.otherAllowances),
              customComponentsJson: cur.customComponentsJson,
              grossMonthly: Number(cur.grossMonthly),
              ctcMonthly: Number(cur.ctcMonthly),
              pfApplicable: cur.pfApplicable,
              pfOnFullBasic: cur.pfOnFullBasic,
              esiApplicable: cur.esiApplicable,
              ptApplicable: cur.ptApplicable,
              taxRegime: cur.taxRegime,
              otherDeductions: Number(cur.otherDeductions),
              revisionReason: cur.revisionReason,
              overtimeConfig: otCfg,
            }
          : null,
        history: e.salaryStructures.map((s) => ({
          id: s.id,
          effectiveFrom: s.effectiveFrom.toISOString().slice(0, 10),
          isCurrent: s.isCurrent,
          basic: Number(s.basic),
          grossMonthly: Number(s.grossMonthly),
          ctcMonthly: Number(s.ctcMonthly),
          revisionReason: s.revisionReason,
        })),
      };
    }),
    loans: loans.map((l) => ({
      ...l,
      amount: Number(l.amount),
      monthlyEmi: Number(l.monthlyEmi),
      recoveredAmount: Number(l.recoveredAmount),
      remainingAmount: Number(l.remainingAmount),
      issuedDate: l.issuedDate.toISOString().slice(0, 10),
    })),
    incentives: incentives.map((i) => ({
      ...i,
      crmWonValue: Number(i.crmWonValue),
      incentivePercent: Number(i.incentivePercent),
      amount: Number(i.amount),
      createdAt: i.createdAt.toISOString(),
    })),
    taxDeclarations: taxDeclarations.map((d) => ({
      ...d,
      section80C: Number(d.section80C),
      section80D: Number(d.section80D),
      hraRentPaid: Number(d.hraRentPaid),
      homeLoanInterest: Number(d.homeLoanInterest),
      otherDeductions: Number(d.otherDeductions),
      previousEmployerIncome: Number(d.previousEmployerIncome),
      previousEmployerTds: Number(d.previousEmployerTds),
    })),
    myPayroll,
  };
}

function escapeXml(val: string | number | null | undefined): string {
  if (val === null || val === undefined) return "";
  return String(val)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildWorksheetXml(
  name: string,
  headers: string[],
  dataRows: Array<Array<string | number | null>>
) {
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

export async function exportPayrollRegisterExcel(
  actor: HrmActor,
  runId: string,
  request?: Request
) {
  if (!isAccountantOrHr(actor)) throw new Error("FORBIDDEN");
  assertExportRateLimit(actor.user.id, "PAYROLL_EXCEL");

  const run = await prisma.payrollRun.findUnique({
    where: { id: runId },
    include: {
      items: {
        include: {
          employee: {
            select: {
              empCode: true,
              fullName: true,
              designation: true,
              department: { select: { name: true } },
            },
          },
        },
        orderBy: { employee: { empCode: "asc" } },
      },
    },
  });
  if (!run) throw new Error("Payroll run not found.");

  await logAudit({
    actorId: actor.user.id,
    action: "VIEW_SENSITIVE",
    entityType: "PayrollRegisterExport",
    entityId: run.id,
    after: { month: run.month, year: run.year, totalEmployees: run.totalEmployees },
    request,
  });

  const deptTotals = new Map<
    string,
    { empCount: number; gross: number; ded: number; net: number; pf: number; esi: number; pt: number; tds: number; employerCost: number }
  >();

  const itemRows: Array<Array<string | number | null>> = run.items.map((it) => {
    const dept = it.employee.department?.name ?? "Unassigned";
    if (!deptTotals.has(dept)) {
      deptTotals.set(dept, { empCount: 0, gross: 0, ded: 0, net: 0, pf: 0, esi: 0, pt: 0, tds: 0, employerCost: 0 });
    }
    const b = deptTotals.get(dept)!;
    b.empCount += 1;
    b.gross += Number(it.grossEarnings);
    b.ded += Number(it.totalDeductions);
    b.net += Number(it.netPay);
    b.pf += Number(it.pfEmployee) + Number(it.pfEmployer);
    b.esi += Number(it.esiEmployee) + Number(it.esiEmployer);
    b.pt += Number(it.professionalTax);
    b.tds += Number(it.tds);
    b.employerCost += Number(it.employerCost);

    return [
      it.employee.empCode,
      it.employee.fullName,
      dept,
      Number(it.workingDays),
      Number(it.presentDays),
      Number(it.paidLeaveDays),
      Number(it.lopDays),
      Number(it.overtimeHours),
      Number(it.basicEarned),
      Number(it.hraEarned),
      Number(it.allowancesEarned),
      Number(it.overtimePay),
      Number(it.incentiveBonus),
      Number(it.arrearsEarned),
      Number(it.expenseReimbursement),
      Number(it.manualAdjustment),
      Number(it.grossEarnings),
      Number(it.pfEmployee),
      Number(it.esiEmployee),
      Number(it.professionalTax),
      Number(it.tds),
      Number(it.advanceRecovery) + Number(it.loanEmiDeducted),
      Number(it.otherDeductions),
      Number(it.totalDeductions),
      Number(it.netPay),
      Number(it.pfEmployer),
      Number(it.esiEmployer),
      Number(it.employerCost),
      it.isHeld ? `HELD: ${it.holdReason || ""}` : "PAYABLE",
    ];
  });

  itemRows.push([
    "TOTAL",
    `${run.items.length} Employees`,
    "ALL",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    Number(run.totalGross),
    "",
    "",
    "",
    "",
    "",
    "",
    Number(run.totalDeductions),
    Number(run.totalNetPay),
    "",
    "",
    Number(run.totalEmployerCost),
    run.status,
  ]);

  const sheetReg = buildWorksheetXml(
    "Payroll Register",
    [
      "Emp Code",
      "Employee",
      "Department",
      "Cal Days",
      "Present",
      "Paid Leave",
      "LOP",
      "OT Hrs",
      "Basic",
      "HRA",
      "Allowances",
      "OT Pay",
      "Bonus/Inc",
      "Arrears",
      "Expenses",
      "Manual Adj",
      "Gross",
      "PF (Emp)",
      "ESI (Emp)",
      "Prof Tax",
      "TDS",
      "Loan/Adv",
      "Other Ded",
      "Total Ded",
      "Net Pay",
      "PF (Er)",
      "ESI (Er)",
      "Employer Cost",
      "Status",
    ],
    itemRows
  );

  const sheetDept = buildWorksheetXml(
    "Department Subtotals",
    ["Department", "Headcount", "Gross Earnings", "Total Deductions", "Net Payable", "Total PF", "Total ESI", "PT", "TDS", "Employer Cost"],
    Array.from(deptTotals.entries()).map(([dept, t]) => [
      dept,
      t.empCount,
      roundTwo(t.gross),
      roundTwo(t.ded),
      roundTwo(t.net),
      roundTwo(t.pf),
      roundTwo(t.esi),
      roundTwo(t.pt),
      roundTwo(t.tds),
      roundTwo(t.employerCost),
    ])
  );

  return {
    filename: `payroll-register-${run.year}-${String(run.month).padStart(2, "0")}.xls`,
    xml: `<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Styles>
  <Style ss:ID="hdr">
   <Font ss:Bold="1" ss:Color="#1E293B"/>
   <Interior ss:Color="#FEF3C7" ss:Pattern="Solid"/>
  </Style>
 </Styles>
 ${sheetReg}
 ${sheetDept}
</Workbook>`,
  };
}

export async function exportBankTransferCsv(
  actor: HrmActor,
  runId: string,
  request?: Request
) {
  if (!isAccountantOrHr(actor)) throw new Error("FORBIDDEN");
  assertExportRateLimit(actor.user.id, "BANK_CSV");

  const run = await prisma.payrollRun.findUnique({
    where: { id: runId },
    include: {
      items: {
        include: {
          employee: {
            select: {
              empCode: true,
              fullName: true,
              bankName: true,
              bankAccountNumber: true,
              bankIfsc: true,
            },
          },
        },
        orderBy: { employee: { empCode: "asc" } },
      },
    },
  });
  if (!run) throw new Error("Payroll run not found.");

  await logAudit({
    actorId: actor.user.id,
    action: "VIEW_SENSITIVE",
    entityType: "BankTransferCsvExport",
    entityId: run.id,
    after: { month: run.month, year: run.year },
    request,
  });

  const csvLines = ["Employee Code,Beneficiary Name,Bank Name,Account Number,IFSC Code,Amount (INR),Payment Reference"];
  const skipped: Array<{ empCode: string; fullName: string; reason: string; netPay: number }> = [];

  for (const it of run.items) {
    const net = Number(it.netPay);
    if (it.isHeld) {
      skipped.push({
        empCode: it.employee.empCode,
        fullName: it.employee.fullName,
        reason: `Salary Held (${it.holdReason || "No reason"})`,
        netPay: net,
      });
      continue;
    }
    if (!it.employee.bankAccountNumber || !it.employee.bankIfsc) {
      skipped.push({
        empCode: it.employee.empCode,
        fullName: it.employee.fullName,
        reason: "Missing Bank Account / IFSC",
        netPay: net,
      });
      continue;
    }
    if (net <= 0) {
      skipped.push({
        empCode: it.employee.empCode,
        fullName: it.employee.fullName,
        reason: `Non-positive net pay (${net})`,
        netPay: net,
      });
      continue;
    }
    const ref = run.paymentRef || `JI-SAL-${run.year}${String(run.month).padStart(2, "0")}-${it.employee.empCode}`;
    const q = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
    csvLines.push(
      [
        q(it.employee.empCode),
        q(it.employee.fullName),
        q(it.employee.bankName || ""),
        q(it.employee.bankAccountNumber),
        q(it.employee.bankIfsc),
        q(net.toFixed(2)),
        q(ref),
      ].join(",")
    );
  }

  if (skipped.length > 0) {
    csvLines.push("");
    csvLines.push("SKIPPED EMPLOYEES (NOT INCLUDED IN BANK TRANSFER),Reason,Amount (INR)");
    for (const s of skipped) {
      csvLines.push(`"${s.empCode} - ${s.fullName}","${s.reason.replace(/"/g, '""')}",${s.netPay.toFixed(2)}`);
    }
  }

  return {
    filename: `bank-transfer-${run.year}-${String(run.month).padStart(2, "0")}.csv`,
    csv: csvLines.join("\r\n"),
    skipped,
  };
}

async function buildPayslipInputForItem(params: {
  item: {
    id: string;
    employeeId: string;
    workingDays: unknown;
    presentDays: unknown;
    paidLeaveDays: unknown;
    lopDays: unknown;
    overtimeHours: unknown;
    basicEarned: unknown;
    hraEarned: unknown;
    allowancesEarned: unknown;
    overtimePay: unknown;
    incentiveBonus: unknown;
    arrearsEarned: unknown;
    otherEarnings: unknown;
    manualAdjustment: unknown;
    expenseReimbursement: unknown;
    grossEarnings: unknown;
    pfEmployee: unknown;
    pfEmployer: unknown;
    pfEmployerEps: unknown;
    pfEmployerEpf: unknown;
    esiEmployee: unknown;
    esiEmployer: unknown;
    professionalTax: unknown;
    tds: unknown;
    advanceRecovery: unknown;
    loanEmiDeducted: unknown;
    otherDeductions: unknown;
    totalDeductions: unknown;
    netPay: unknown;
    paymentRef: string | null;
    employee: {
      empCode: string;
      fullName: string;
      designation: string;
      joiningDate: Date;
      dateOfBirth: Date | null;
      panNumber: string | null;
      uanNumber: string | null;
      esicNumber: string | null;
      bankName: string | null;
      bankAccountNumber: string | null;
      bankIfsc: string | null;
      department: { name: string } | null;
    };
  };
  run: {
    month: number;
    year: number;
    runType: string;
    paymentDate: Date | null;
    paymentRef: string | null;
  };
  company: {
    companyName: string;
    tagline: string | null;
    addressLine1: string | null;
    city: string;
    state: string;
    gstin: string | null;
    pan: string | null;
  } | null;
  compliance: { pfEstablishmentCode: string; esiCode: string };
  passwordMode: string;
  explicitPassword?: string;
}): Promise<PayslipPdfInput> {
  const { item, run, company, compliance } = params;
  const fyYear = getFinancialYearForDate(new Date(Date.UTC(run.year, run.month - 1, 1)));
  const fyStartYear = Number(fyYear.split("-")[0]);

  const [ytdRows, activeLoans] = await Promise.all([
    prisma.payrollItem.findMany({
      where: {
        employeeId: item.employeeId,
        payrollRun: {
          status: { in: [PayrollRunStatus.APPROVED, PayrollRunStatus.LOCKED, PayrollRunStatus.PAID] },
          OR: [
            { year: fyStartYear, month: { gte: 4 } },
            { year: fyStartYear + 1, month: { lte: 3 } },
          ],
        },
      },
      select: {
        grossEarnings: true,
        totalDeductions: true,
        pfEmployee: true,
        tds: true,
        netPay: true,
      },
    }),
    prisma.employeeLoanAdvance.findMany({
      where: { employeeId: item.employeeId, status: "ACTIVE" },
      select: { remainingAmount: true },
    }),
  ]);

  const ytd = ytdRows.reduce(
    (acc, r) => {
      acc.grossEarnings += Number(r.grossEarnings);
      acc.totalDeductions += Number(r.totalDeductions);
      acc.pfEmployee += Number(r.pfEmployee);
      acc.tds += Number(r.tds);
      acc.netPay += Number(r.netPay);
      return acc;
    },
    { grossEarnings: 0, totalDeductions: 0, pfEmployee: 0, tds: 0, netPay: 0 }
  );

  const earnings: Array<{ label: string; amount: number }> = [];
  if (Number(item.basicEarned) > 0) earnings.push({ label: "Basic Pay", amount: Number(item.basicEarned) });
  if (Number(item.hraEarned) > 0) earnings.push({ label: "House Rent Allowance (HRA)", amount: Number(item.hraEarned) });
  if (Number(item.allowancesEarned) > 0)
    earnings.push({ label: "Conveyance & Special Allowances", amount: Number(item.allowancesEarned) });
  if (Number(item.otherEarnings) > 0)
    earnings.push({ label: "Custom Allowances", amount: Number(item.otherEarnings) });
  if (Number(item.overtimePay) > 0)
    earnings.push({ label: `Overtime Pay (${Number(item.overtimeHours)}h)`, amount: Number(item.overtimePay) });
  if (Number(item.incentiveBonus) > 0)
    earnings.push({ label: "Incentives & Bonus", amount: Number(item.incentiveBonus) });
  if (Number(item.arrearsEarned) > 0)
    earnings.push({ label: "Revision Arrears", amount: Number(item.arrearsEarned) });
  if (Number(item.expenseReimbursement) > 0)
    earnings.push({ label: "Expense Reimbursements (Non-Taxable)", amount: Number(item.expenseReimbursement) });
  if (Number(item.manualAdjustment) > 0)
    earnings.push({ label: "Manual Addition", amount: Number(item.manualAdjustment) });

  const deductions: Array<{ label: string; amount: number }> = [];
  if (Number(item.pfEmployee) > 0)
    deductions.push({ label: "Provident Fund (EPF 12%)", amount: Number(item.pfEmployee) });
  if (Number(item.esiEmployee) > 0)
    deductions.push({ label: "ESIC Contribution (0.75%)", amount: Number(item.esiEmployee) });
  if (Number(item.professionalTax) > 0)
    deductions.push({ label: "Gujarat Professional Tax (PT)", amount: Number(item.professionalTax) });
  if (Number(item.tds) > 0) deductions.push({ label: "Income Tax TDS (Sec 192)", amount: Number(item.tds) });
  if (Number(item.advanceRecovery) > 0)
    deductions.push({ label: "Advance Recovery", amount: Number(item.advanceRecovery) });
  if (Number(item.loanEmiDeducted) > 0)
    deductions.push({ label: "Loan EMI Recovery", amount: Number(item.loanEmiDeducted) });
  if (Number(item.otherDeductions) > 0)
    deductions.push({ label: "Other Deductions", amount: Number(item.otherDeductions) });
  if (Number(item.manualAdjustment) < 0)
    deductions.push({ label: "Manual Deduction", amount: Math.abs(Number(item.manualAdjustment)) });

  const employerContributions: Array<{ label: string; amount: number }> = [
    { label: "Employer PF (EPS 8.33%)", amount: Number(item.pfEmployerEps) },
    { label: "Employer PF (EPF 3.67%)", amount: Number(item.pfEmployerEpf) },
    { label: "Employer ESIC (3.25%)", amount: Number(item.esiEmployer) },
  ];

  const password = resolvePayslipPassword(
    params.passwordMode,
    item.employee,
    params.explicitPassword
  );

  return {
    company: {
      companyName: company?.companyName ?? "Joyous Industries",
      tagline: company?.tagline ?? "Construction Chemicals & Building Material Solutions",
      address: `${company?.addressLine1 || "Thakkarbapanagar"}, ${company?.city || "Ahmedabad"}, ${company?.state || "Gujarat"}`,
      gstin: company?.gstin,
      pan: company?.pan,
      pfEstCode: compliance.pfEstablishmentCode,
      esiCode: compliance.esiCode,
    },
    periodLabel: `${MONTH_NAMES[run.month]} ${run.year}`,
    runLabel: run.runType,
    paymentDate: run.paymentDate?.toISOString().slice(0, 10) ?? null,
    paymentRef: item.paymentRef || run.paymentRef,
    employee: {
      empCode: item.employee.empCode,
      fullName: item.employee.fullName,
      designation: item.employee.designation,
      departmentName: item.employee.department?.name ?? "Unassigned",
      joiningDate: item.employee.joiningDate.toISOString().slice(0, 10),
      panNumber: item.employee.panNumber,
      uanNumber: item.employee.uanNumber,
      esicNumber: item.employee.esicNumber,
      bankName: item.employee.bankName,
      bankAccountMasked: maskBankAccount(item.employee.bankAccountNumber),
      bankIfsc: item.employee.bankIfsc,
    },
    attendance: {
      workingDays: Number(item.workingDays),
      presentDays: Number(item.presentDays),
      paidLeaveDays: Number(item.paidLeaveDays),
      lopDays: Number(item.lopDays),
      overtimeHours: Number(item.overtimeHours),
    },
    earnings,
    deductions,
    employerContributions,
    grossEarnings: Number(item.grossEarnings),
    totalDeductions: Number(item.totalDeductions),
    netPay: Number(item.netPay),
    ytd,
    loanRemainingBalance: activeLoans.reduce((s, l) => s + Number(l.remainingAmount), 0),
    password,
  };
}

export async function exportSinglePayslipPdf(
  actor: HrmActor,
  payrollItemId: string,
  options?: { passwordMode?: string; password?: string },
  request?: Request
) {
  assertExportRateLimit(actor.user.id, "PAYSLIP_PDF", 40);

  const item = await prisma.payrollItem.findUnique({
    where: { id: payrollItemId },
    include: {
      payrollRun: true,
      employee: {
        include: { department: { select: { name: true } } },
      },
    },
  });
  if (!item) throw new Error("Payslip not found.");

  const isOwn = actor.employeeId === item.employeeId;
  const canAll = isAccountantOrHr(actor);
  if (!isOwn && !canAll) throw new Error("FORBIDDEN");

  const releasedStatuses = new Set<PayrollRunStatus>([
    PayrollRunStatus.APPROVED,
    PayrollRunStatus.LOCKED,
    PayrollRunStatus.PAID,
  ]);
  if (isOwn && !canAll && !releasedStatuses.has(item.payrollRun.status)) {
    throw new Error("Payslip is not released yet.");
  }

  const [company, settings] = await Promise.all([
    prisma.companyProfile.findUnique({ where: { id: "default" } }),
    getOrCreatePayrollSettings(),
  ]);

  const input = await buildPayslipInputForItem({
    item,
    run: item.payrollRun,
    company,
    compliance: { pfEstablishmentCode: settings.pfEstablishmentCode, esiCode: settings.esiCode },
    passwordMode: options?.passwordMode ?? settings.payslipPasswordMode,
    explicitPassword: options?.password,
  });

  await logAudit({
    actorId: actor.user.id,
    action: "VIEW_SENSITIVE",
    entityType: "PayslipPdfDownload",
    entityId: item.id,
    after: { empCode: item.employee.empCode, month: item.payrollRun.month, year: item.payrollRun.year },
    request,
  });

  return {
    filename: `Payslip-${item.employee.empCode}-${item.payrollRun.year}-${String(
      item.payrollRun.month
    ).padStart(2, "0")}.pdf`,
    pdf: buildBrandedPayslipPdf(input),
    isPasswordProtected: Boolean(input.password),
  };
}

export async function exportSalaryStructurePdf(
  actor: HrmActor,
  employeeId: string,
  request?: Request
) {
  assertExportRateLimit(actor.user.id, "SALARY_STRUCTURE_PDF", 40);

  const isOwn = actor.employeeId === employeeId;
  const canAll = isAccountantOrHr(actor);
  if (!isOwn && !canAll) throw new Error("FORBIDDEN");

  const employee = await prisma.employee.findFirst({
    where: { id: employeeId, deletedAt: null },
    include: {
      department: { select: { name: true } },
      salaryStructures: {
        orderBy: [{ isCurrent: "desc" }, { effectiveFrom: "desc" }],
        take: 1,
      },
    },
  });
  if (!employee) throw new Error("Employee not found.");
  const s = employee.salaryStructures[0];
  if (!s) throw new Error("No salary structure configured for this employee.");

  const [company, settings] = await Promise.all([
    prisma.companyProfile.findUnique({ where: { id: "default" } }),
    getOrCreatePayrollSettings(),
  ]);

  const basic = Number(s.basic);
  const hra = Number(s.hra);
  const conveyance = Number(s.conveyanceAllowance);
  const medical = Number(s.medicalAllowance);
  const special = Number(s.specialAllowance);
  const otherAllowances = Number(s.otherAllowances);
  const grossMonthly = Number(s.grossMonthly);
  const ctcMonthly = Number(s.ctcMonthly);
  const tdsMonthly = Number(s.tdsMonthly);
  const otherDeductions = Number(s.otherDeductions);

  const employerDiff = Math.max(0, roundTwo(ctcMonthly - grossMonthly));
  const esiEmployer =
    s.esiApplicable && grossMonthly <= 21000 ? Math.round(grossMonthly * 0.0325) : 0;
  const pfEmployer = Math.max(0, roundTwo(employerDiff - esiEmployer));

  const pfEmployee = s.pfApplicable ? pfEmployer : 0;
  const esiEmployee =
    s.esiApplicable && grossMonthly <= 21000 ? Math.round(grossMonthly * 0.0075) : 0;
  const ptEmployee = s.ptApplicable ? (grossMonthly > 12000 ? 200 : 0) : 0;
  const totalDeductions = roundTwo(
    pfEmployee + esiEmployee + ptEmployee + tdsMonthly + otherDeductions
  );
  const estNetPay = roundTwo(grossMonthly - totalDeductions);

  const earnings: Array<{ label: string; amount: number }> = [
    { label: "Basic Salary", amount: basic },
    { label: "House Rent Allowance (HRA)", amount: hra },
  ];
  if (conveyance > 0) earnings.push({ label: "Conveyance Allowance", amount: conveyance });
  if (medical > 0) earnings.push({ label: "Medical Allowance", amount: medical });
  if (special > 0) earnings.push({ label: "Special Allowance", amount: special });
  if (otherAllowances > 0) earnings.push({ label: "Other Allowances", amount: otherAllowances });

  const deductions: Array<{ label: string; amount: number }> = [];
  if (pfEmployee > 0) deductions.push({ label: "Provident Fund (EPF 12%)", amount: pfEmployee });
  if (esiEmployee > 0) deductions.push({ label: "ESIC Contribution (0.75%)", amount: esiEmployee });
  if (ptEmployee > 0)
    deductions.push({ label: "Gujarat Professional Tax (PT)", amount: ptEmployee });
  if (tdsMonthly > 0) deductions.push({ label: "Income Tax TDS", amount: tdsMonthly });
  if (otherDeductions > 0) deductions.push({ label: "Other Deductions", amount: otherDeductions });

  const employerContributions: Array<{ label: string; amount: number }> = [];
  if (pfEmployer > 0) employerContributions.push({ label: "Employer PF (12%)", amount: pfEmployer });
  if (esiEmployer > 0)
    employerContributions.push({ label: "Employer ESIC (3.25%)", amount: esiEmployer });

  const input: PayslipPdfInput = {
    company: {
      companyName: company?.companyName ?? "Joyous Industries",
      tagline: company?.tagline ?? "Construction Chemicals & Building Material Solutions",
      address: `${company?.addressLine1 || "Thakkarbapanagar"}, ${company?.city || "Ahmedabad"}, ${company?.state || "Gujarat"}`,
      gstin: company?.gstin,
      pan: company?.pan,
      pfEstCode: settings.pfEstablishmentCode,
      esiCode: settings.esiCode,
    },
    periodLabel: "Salary Structure",
    runLabel: `Effective ${s.effectiveFrom.toISOString().slice(0, 10)}`,
    employee: {
      empCode: employee.empCode,
      fullName: employee.fullName,
      designation: employee.designation,
      departmentName: employee.department?.name ?? "Unassigned",
      joiningDate: employee.joiningDate.toISOString().slice(0, 10),
      panNumber: employee.panNumber,
      uanNumber: employee.uanNumber,
      esicNumber: employee.esicNumber,
      bankName: employee.bankName,
      bankAccountMasked: maskBankAccount(employee.bankAccountNumber),
      bankIfsc: employee.bankIfsc,
    },
    attendance: {
      workingDays: 26,
      presentDays: 26,
      paidLeaveDays: 0,
      lopDays: 0,
      overtimeHours: 0,
    },
    earnings,
    deductions,
    employerContributions,
    grossEarnings: grossMonthly,
    totalDeductions,
    netPay: estNetPay,
    ytd: {
      grossEarnings: roundTwo(grossMonthly * 12),
      totalDeductions: roundTwo(totalDeductions * 12),
      pfEmployee: roundTwo(pfEmployee * 12),
      tds: roundTwo(tdsMonthly * 12),
      netPay: roundTwo(estNetPay * 12),
    },
    loanRemainingBalance: 0,
  };

  await logAudit({
    actorId: actor.user.id,
    action: "VIEW_SENSITIVE",
    entityType: "SalaryStructurePdfDownload",
    entityId: s.id,
    after: { empCode: employee.empCode, grossMonthly, ctcMonthly },
    request,
  });

  return {
    filename: `Salary-Structure-${employee.empCode}.pdf`,
    pdf: buildBrandedPayslipPdf(input),
  };
}

export async function exportBulkPayslipsZip(
  actor: HrmActor,
  runId: string,
  options?: { passwordMode?: string },
  request?: Request
) {
  if (!isAccountantOrHr(actor)) throw new Error("FORBIDDEN");
  assertExportRateLimit(actor.user.id, "PAYSLIP_ZIP");

  const [run, company, settings] = await Promise.all([
    prisma.payrollRun.findUnique({
      where: { id: runId },
      include: {
        items: {
          include: {
            employee: {
              include: { department: { select: { name: true } } },
            },
          },
          orderBy: { employee: { empCode: "asc" } },
        },
      },
    }),
    prisma.companyProfile.findUnique({ where: { id: "default" } }),
    getOrCreatePayrollSettings(),
  ]);
  if (!run) throw new Error("Payroll run not found.");

  const files: Array<{ name: string; data: Buffer }> = [];
  for (const item of run.items) {
    if (item.isHeld) continue;
    const input = await buildPayslipInputForItem({
      item,
      run,
      company,
      compliance: { pfEstablishmentCode: settings.pfEstablishmentCode, esiCode: settings.esiCode },
      passwordMode: options?.passwordMode ?? settings.payslipPasswordMode,
    });
    files.push({
      name: `Payslip-${item.employee.empCode}-${item.employee.fullName.replace(/\s+/g, "_")}.pdf`,
      data: buildBrandedPayslipPdf(input),
    });
  }

  await logAudit({
    actorId: actor.user.id,
    action: "VIEW_SENSITIVE",
    entityType: "BulkPayslipsZip",
    entityId: run.id,
    after: { count: files.length, month: run.month, year: run.year },
    request,
  });

  return {
    filename: `Payslips-${run.year}-${String(run.month).padStart(2, "0")}.zip`,
    zip: buildZipArchive(files),
  };
}

export async function createOrManageLoanAdvance(
  actor: HrmActor,
  input:
    | {
        action: "CREATE";
        employeeId: string;
        type: "ADVANCE" | "LOAN";
        amount: number;
        monthlyEmi: number;
        startMonth: number;
        startYear: number;
        reason?: string;
      }
    | { action: "APPROVE"; id: string }
    | { action: "SKIP_EMI"; loanId: string; month: number; year: number; reason: string }
    | { action: "FORECLOSE"; id: string; reason: string },
  request?: Request
) {
  if (!canProcessPayments(actor)) throw new Error("FORBIDDEN");

  if (input.action === "CREATE") {
    if (!isHrAdmin(actor)) throw new Error("Only HR Admin can create loans/advances.");
    const created = await prisma.employeeLoanAdvance.create({
      data: {
        employeeId: input.employeeId,
        type: input.type,
        amount: input.amount,
        monthlyEmi: Math.min(input.amount, input.monthlyEmi),
        recoveredAmount: 0,
        remainingAmount: input.amount,
        issuedDate: new Date(),
        startMonth: input.startMonth,
        startYear: input.startYear,
        approvalStatus: ApprovalStatus.APPROVED,
        approvedById: actor.employeeId || actor.user.id,
        approvedAt: new Date(),
        reason: input.reason?.trim() || `${input.type} issued`,
        status: "ACTIVE",
      },
    });
    await logAudit({
      actorId: actor.user.id,
      action: "CREATE",
      entityType: "EmployeeLoanAdvance",
      entityId: created.id,
      after: { employeeId: input.employeeId, amount: input.amount, emi: input.monthlyEmi },
      request,
    });
    return created;
  }

  if (input.action === "APPROVE") {
    if (!isHrAdmin(actor)) throw new Error("FORBIDDEN");
    const up = await prisma.employeeLoanAdvance.update({
      where: { id: input.id },
      data: {
        approvalStatus: ApprovalStatus.APPROVED,
        approvedById: actor.employeeId || actor.user.id,
        approvedAt: new Date(),
      },
    });
    await logAudit({
      actorId: actor.user.id,
      action: "UPDATE",
      entityType: "EmployeeLoanAdvance",
      entityId: up.id,
      after: { approvalStatus: "APPROVED" },
      request,
    });
    return up;
  }

  if (input.action === "SKIP_EMI") {
    const loan = await prisma.employeeLoanAdvance.findUnique({ where: { id: input.loanId } });
    if (!loan) throw new Error("Loan not found.");
    const skip = await prisma.loanInstallment.upsert({
      where: {
        loanId_month_year: { loanId: loan.id, month: input.month, year: input.year },
      },
      update: { status: "SKIPPED", deductedAmount: 0, reason: input.reason },
      create: {
        loanId: loan.id,
        employeeId: loan.employeeId,
        month: input.month,
        year: input.year,
        scheduledAmount: Number(loan.monthlyEmi),
        deductedAmount: 0,
        status: "SKIPPED",
        reason: input.reason,
      },
    });
    await logAudit({
      actorId: actor.user.id,
      action: "UPDATE",
      entityType: "LoanInstallment",
      entityId: skip.id,
      after: { status: "SKIPPED", month: input.month, year: input.year, reason: input.reason },
      request,
    });
    return skip;
  }

  const loan = await prisma.employeeLoanAdvance.findUnique({ where: { id: input.id } });
  if (!loan) throw new Error("Loan not found.");
  const foreclosed = await prisma.employeeLoanAdvance.update({
    where: { id: loan.id },
    data: {
      recoveredAmount: Number(loan.amount),
      remainingAmount: 0,
      status: "FORECLOSED",
      foreclosedAt: new Date(),
      foreclosedReason: input.reason.trim(),
    },
  });
  await logAudit({
    actorId: actor.user.id,
    action: "UPDATE",
    entityType: "EmployeeLoanAdvance",
    entityId: loan.id,
    before: { remainingAmount: Number(loan.remainingAmount), status: loan.status },
    after: { remainingAmount: 0, status: "FORECLOSED", reason: input.reason },
    request,
  });
  return foreclosed;
}

export async function upsertTaxDeclaration(
  actor: HrmActor,
  input: {
    fyYear?: string;
    taxRegime: "NEW" | "OLD";
    section80C: number;
    section80D: number;
    hraRentPaid: number;
    homeLoanInterest: number;
    otherDeductions: number;
    previousEmployerIncome: number;
    previousEmployerTds: number;
    notes?: string;
  },
  request?: Request
) {
  if (!actor.employeeId) throw new Error("Employee profile required.");
  const fyYear = input.fyYear || getFinancialYearForDate();

  const saved = await prisma.taxDeclaration.upsert({
    where: { employeeId_fyYear: { employeeId: actor.employeeId, fyYear } },
    update: {
      taxRegime: input.taxRegime,
      section80C: input.section80C,
      section80D: input.section80D,
      hraRentPaid: input.hraRentPaid,
      homeLoanInterest: input.homeLoanInterest,
      otherDeductions: input.otherDeductions,
      previousEmployerIncome: input.previousEmployerIncome,
      previousEmployerTds: input.previousEmployerTds,
      notes: input.notes?.trim() || null,
      status: "PENDING",
    },
    create: {
      employeeId: actor.employeeId,
      fyYear,
      taxRegime: input.taxRegime,
      section80C: input.section80C,
      section80D: input.section80D,
      hraRentPaid: input.hraRentPaid,
      homeLoanInterest: input.homeLoanInterest,
      otherDeductions: input.otherDeductions,
      previousEmployerIncome: input.previousEmployerIncome,
      previousEmployerTds: input.previousEmployerTds,
      notes: input.notes?.trim() || null,
      status: "PENDING",
    },
  });

  await logAudit({
    actorId: actor.user.id,
    action: "UPDATE",
    entityType: "TaxDeclaration",
    entityId: saved.id,
    after: { fyYear, taxRegime: input.taxRegime, section80C: input.section80C },
    request,
  });
  return saved;
}
