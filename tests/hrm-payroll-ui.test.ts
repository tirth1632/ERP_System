import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { EmployeeGroup, EmploymentType, PayrollRunStatus } from "@prisma/client";
import {
  calculateOvertimePay,
  DEFAULT_STANDARD_PAYROLL_RULES,
  parseSalaryOvertimeConfig,
  serializeSalaryOvertimeConfig,
  validateSalaryStructureQuality,
} from "@/modules/hrm/payroll/calculations";
import {
  buildChecklistItems,
  canProceedFromCheckStep,
  computeStatutorySummary,
  evaluateNeedsAttention,
  filterPayslipItems,
  getDefaultStepForRun,
  getPrimaryNextStepConfig,
  getRunStatusMeta,
  validateAdjustmentInput,
  validateHoldInput,
} from "@/components/hrm/payroll/payroll-ui-helpers";
import {
  PayrollApprovePayStep,
  PayrollCalculateStep,
  PayrollCheckStep,
  PayrollEmployeeSidePanel,
  PayrollReviewStep,
} from "@/components/hrm/payroll/payroll-this-month-steps";
import {
  SalaryManagementView,
  StandardRulesView,
} from "@/components/hrm/payroll/payroll-subtabs";
import type {
  PayrollItemRow,
  PayrollRunDetail,
  PayrollWorkspacePayload,
} from "@/components/hrm/payroll/payroll-types";

function makeItem(overrides: Partial<PayrollItemRow> = {}): PayrollItemRow {
  return {
    id: "item-1",
    employeeId: "emp-1",
    empCode: "JI-EMP-001",
    fullName: "Aarav Patel",
    designation: "Operator",
    departmentName: "Plant & Production",
    joiningDate: "2023-01-10",
    exitDate: null,
    bankMasked: "XXXXXX1234",
    bankIfsc: "HDFC0000123",
    uanNumber: "100123456789",
    esicNumber: "3100123456",
    workingDays: 31,
    presentDays: 27,
    paidLeaveDays: 4,
    lopDays: 0,
    overtimeHours: 0,
    basicEarned: 25000,
    hraEarned: 10000,
    allowancesEarned: 15000,
    overtimePay: 0,
    incentiveBonus: 0,
    arrearsEarned: 0,
    otherEarnings: 0,
    manualAdjustment: 0,
    manualAdjustmentReason: null,
    expenseReimbursement: 0,
    grossEarnings: 50000,
    pfEmployee: 1800,
    pfEmployer: 1800,
    pfEmployerEps: 1250,
    pfEmployerEpf: 550,
    esiEmployee: 0,
    esiEmployer: 0,
    esiContinuationApplied: false,
    professionalTax: 200,
    tds: 0,
    advanceRecovery: 0,
    loanEmiDeducted: 0,
    otherDeductions: 0,
    totalDeductions: 2000,
    netPay: 48000,
    employerCost: 51800,
    prevNetPay: 48000,
    variancePercent: 0,
    isHeld: false,
    holdReason: null,
    isFnf: false,
    warnings: [],
    tdsWorking: { taxRegime: "NEW", taxableIncome: 525000, monthlyTds: 0 },
    ...overrides,
  };
}

function makeRun(
  status: PayrollRunStatus,
  items: PayrollItemRow[] = [makeItem()]
): PayrollRunDetail {
  return {
    id: `run-${status}`,
    month: 12,
    year: 2026,
    periodLabel: "December 2026",
    runType: "REGULAR",
    cycleKey: "REGULAR",
    label: "Regular December 2026",
    status,
    totalEmployees: items.length,
    totalGross: items.reduce((s, i) => s + i.grossEarnings, 0),
    totalDeductions: items.reduce((s, i) => s + i.totalDeductions, 0),
    totalNetPay: items.reduce((s, i) => s + i.netPay, 0),
    totalEmployerCost: items.reduce((s, i) => s + i.employerCost, 0),
    heldCount: items.filter((i) => i.isHeld).length,
    accountantConfirmedAt: null,
    lockedAt:
      status === PayrollRunStatus.APPROVED || status === PayrollRunStatus.PAID
        ? "2026-12-28T10:00:00.000Z"
        : null,
    paidAt: status === PayrollRunStatus.PAID ? "2026-12-30T10:00:00.000Z" : null,
    paymentDate: status === PayrollRunStatus.PAID ? "2026-12-30" : null,
    paymentRef: status === PayrollRunStatus.PAID ? "HDFC-UTR-99" : null,
    overrideFlagBlock: false,
    overrideReason: null,
    unlockedReason: null,
    createdAt: "2026-12-26T09:00:00.000Z",
    items,
  };
}

const mockWorkspace: PayrollWorkspacePayload = {
  month: 12,
  year: 2026,
  fyYear: "2026-27",
  companyName: "Joyous Industries",
  permissions: {
    hrmRole: "SUPER_ADMIN",
    isHrAdmin: true,
    isSuperAdmin: true,
    isAccountantOrHr: true,
    isManagerHeadcountOnly: false,
    canUnlock: true,
    canEditStructures: true,
    canMarkPaid: true,
  },
  standardRules: DEFAULT_STANDARD_PAYROLL_RULES,
  standardRuleHistory: [
    {
      id: "v1",
      effectiveFrom: "2026-09-17",
      reason: "Updated EPFO wage ceiling to Rs 25,000",
      actorName: "Rajesh Patel",
      changedAt: "2026-09-17T09:00:00.000Z",
      rules: DEFAULT_STANDARD_PAYROLL_RULES,
    },
  ],
  settings: {
    effectiveFrom: "2026-04-01",
    hourlyRateFormula: "GROSS_26_8",
    hourlyRateDivisorDays: 26,
    hourlyRateDivisorHours: 8,
    roundingRule: "NEAREST_RUPEE",
    varianceAlertPercent: 20,
    payslipPasswordMode: "NONE",
    defaultSalesIncentivePct: 2,
    pfEstablishmentCode: "GJ/123",
    pfWageCeiling: 25000,
    pfEmployeePercent: 12,
    pfEmployerPercent: 12,
    pfComputeOnFullBasic: false,
    esiCode: "31-00",
    esiWageCeiling: 21000,
    esiEmployeePercent: 0.75,
    esiEmployerPercent: 3.25,
    ptState: "Gujarat",
  },
  setupLastChanged: {
    actorName: "Rajesh Patel",
    changedAt: "2026-12-06T12:00:00.000Z",
    entityType: "PayrollStandardRule",
  },
  employeeStructures: [
    {
      employeeId: "emp-1",
      empCode: "JI-EMP-001",
      fullName: "Aarav Patel",
      designation: "Operator",
      grade: "L3",
      departmentId: "d1",
      departmentName: "Plant & Production",
      bankName: "HDFC Bank",
      bankAccountMasked: "XXXXXX1234",
      bankIfsc: "HDFC0000123",
      uanNumber: "100123456789",
      esicNumber: null,
      overtimeEligible: true,
      hasVerifiedOldDecl: false,
      current: {
        id: "s1",
        effectiveFrom: "2026-04-01",
        basic: 25000,
        hra: 10000,
        conveyanceAllowance: 0,
        medicalAllowance: 0,
        specialAllowance: 15000,
        otherAllowances: 0,
        customComponentsJson: [],
        grossMonthly: 50000,
        ctcMonthly: 52500,
        pfApplicable: true,
        pfOnFullBasic: false,
        esiApplicable: false,
        ptApplicable: true,
        taxRegime: "NEW",
        otherDeductions: 0,
        revisionReason: "Initial",
      },
      history: [],
    },
  ],
  loans: [],
  incentives: [],
  taxDeclarations: [],
  ptSlabs: [{ id: "pt1", minGross: 0, maxGross: 12000, monthlyTax: 0, effectiveFrom: "2026-04-01" }],
  monthlyComparison: [],
  departmentCosts: [],
};

describe("Payroll 3-Status Stepper States & Next-Step Actions", () => {
  it("maps Draft, Approved, Paid statuses to steps and three clean badges", () => {
    expect(getDefaultStepForRun(null)).toBe(1);
    expect(getDefaultStepForRun(makeRun(PayrollRunStatus.DRAFT))).toBe(3);
    expect(getDefaultStepForRun(makeRun(PayrollRunStatus.APPROVED))).toBe(4);
    expect(getDefaultStepForRun(makeRun(PayrollRunStatus.PAID))).toBe(4);

    expect(getRunStatusMeta(null).label).toBe("Not Started");
    expect(getRunStatusMeta(PayrollRunStatus.DRAFT).label).toBe("Draft");
    expect(getRunStatusMeta(PayrollRunStatus.APPROVED).label).toBe("Approved");
    expect(getRunStatusMeta(PayrollRunStatus.PAID).label).toBe("Paid");
  });

  it("returns exact primary Next step button per step, status, and role", () => {
    const step1Blocked = getPrimaryNextStepConfig({
      step: 1,
      run: null,
      canProceedFromCheck: false,
      hasRedChecklist: true,
      isHrAdmin: true,
      canMarkPaid: true,
    });
    expect(step1Blocked.label).toBe("Override & Continue");
    expect(step1Blocked.disabled).toBe(true);

    const step1Ready = getPrimaryNextStepConfig({
      step: 1,
      run: null,
      canProceedFromCheck: true,
      hasRedChecklist: false,
      isHrAdmin: true,
      canMarkPaid: true,
    });
    expect(step1Ready.label).toBe("Next step: Calculate");
    expect(step1Ready.actionType).toBe("GO_CALCULATE");

    const step3Draft = getPrimaryNextStepConfig({
      step: 3,
      run: makeRun(PayrollRunStatus.DRAFT),
      canProceedFromCheck: true,
      hasRedChecklist: false,
      isHrAdmin: true,
      canMarkPaid: true,
    });
    expect(step3Draft.label).toBe("Next step: Approve & Pay");
    expect(step3Draft.actionType).toBe("GO_APPROVE_PAY");

    const step4Draft = getPrimaryNextStepConfig({
      step: 4,
      run: makeRun(PayrollRunStatus.DRAFT),
      canProceedFromCheck: true,
      hasRedChecklist: false,
      isHrAdmin: false,
      canMarkPaid: true,
    });
    expect(step4Draft.label).toBe("Approve Payroll");
    expect(step4Draft.actionType).toBe("APPROVE");

    const step4Approved = getPrimaryNextStepConfig({
      step: 4,
      run: makeRun(PayrollRunStatus.APPROVED),
      canProceedFromCheck: true,
      hasRedChecklist: false,
      isHrAdmin: false,
      canMarkPaid: true,
    });
    expect(step4Approved.label).toBe("Mark Paid");
    expect(step4Approved.actionType).toBe("OPEN_MARK_PAID");

    const step4Paid = getPrimaryNextStepConfig({
      step: 4,
      run: makeRun(PayrollRunStatus.PAID),
      canProceedFromCheck: true,
      hasRedChecklist: false,
      isHrAdmin: true,
      canMarkPaid: true,
    });
    expect(step4Paid.label).toBe("Payslips & History");
    expect(step4Paid.actionType).toBe("OPEN_PAYSLIPS");
    expect(step4Paid.disabled).toBe(false);
  });
});

describe("Checklist Deep Links, 50% Basic & TDS Rebate Checks", () => {
  it("flags component mismatch and Basic below configurable 50% threshold", () => {
    const mismatch = validateSalaryStructureQuality({
      basic: 20000,
      hra: 8000,
      conveyanceAllowance: 0,
      medicalAllowance: 0,
      specialAllowance: 2000,
      otherAllowances: 0,
      grossMonthly: 40000,
      minBasicPercent: 50,
    });
    expect(mismatch.valid).toBe(false);
    expect(mismatch.issues.map((i) => i.code)).toContain("COMPONENTS_MISMATCH");

    const lowBasic = validateSalaryStructureQuality({
      basic: 10000,
      hra: 4000,
      conveyanceAllowance: 0,
      medicalAllowance: 0,
      specialAllowance: 26000,
      otherAllowances: 0,
      grossMonthly: 40000,
      minBasicPercent: 50,
    });
    expect(lowBasic.valid).toBe(false);
    expect(lowBasic.basicPercentOfGross).toBe(25);
    expect(lowBasic.issues[0].code).toBe("BASIC_BELOW_MIN_PERCENT");
  });

  it("deep-links salary checks to Salary screen and flags New Regime TDS anomalies", () => {
    const items = buildChecklistItems({
      checklist: {
        blocked: false,
        unresolvedHighFlags: 0,
        pendingRegularizations: 0,
        pendingOvertime: 0,
        pendingLeaves: 0,
        approvedExpenseCount: 0,
        missingBankCount: 1,
        missingUanEsicCount: 1,
        loansDueCount: 0,
        tdsRebateAnomaliesCount: 1,
        tdsRebateAnomalyEmployees: [
          {
            employeeId: "emp-9",
            empCode: "JI-EMP-019",
            fullName: "Ravi Dave",
            detail: "New Regime TDS appears high despite Section 87A rebate threshold",
          },
        ],
      },
      employeeStructures: [
        {
          ...mockWorkspace.employeeStructures![0],
          current: {
            ...mockWorkspace.employeeStructures![0].current!,
            basic: 10000,
            specialAllowance: 30000,
            grossMonthly: 50000,
          },
        },
      ],
      minBasicPercent: 50,
    });

    expect(items.find((i) => i.id === "no_salary_structure")?.fixTarget).toMatchObject({ type: "salary" });
    expect(items.find((i) => i.id === "structure_errors")?.fixTarget).toMatchObject({ type: "salary" });
    const tdsItem = items.find((i) => i.id === "tds_rebate_check");
    expect(tdsItem?.severity).toBe("amber");
    expect(tdsItem?.affectedEmployees[0]?.fullName).toContain("Ravi Dave");

    const redItems = items.map((it) =>
      it.id === "pending_leaves" ? { ...it, count: 2, severity: "red" as const } : it
    );
    expect(canProceedFromCheckStep(redItems, "").allowed).toBe(false);
    expect(canProceedFromCheckStep(redItems, "Director approved emergency cut").allowed).toBe(true);
  });
});

describe("Review Needs Attention Rules, Side Panel & Statutory Totals", () => {
  it("flags all 9 Needs Attention triggers cleanly", () => {
    const normalEmp = makeItem({ id: "i-norm", employeeId: "e-norm" });
    const varEmp = makeItem({ id: "i-var", employeeId: "e-var", variancePercent: 25 });
    const bankEmp = makeItem({
      id: "i-bank",
      employeeId: "e-bank",
      bankMasked: null,
      bankIfsc: null,
    });
    const holdEmp = makeItem({
      id: "i-hold",
      employeeId: "e-hold",
      isHeld: true,
      holdReason: "Exit verification",
    });
    const otLoanIncEmp = makeItem({
      id: "i-oli",
      employeeId: "e-oli",
      overtimeHours: 3,
      overtimePay: 548,
      loanEmiDeducted: 4000,
      incentiveBonus: 5000,
    });
    const joinerLeaverZero = makeItem({
      id: "i-jlz",
      employeeId: "e-jlz",
      joiningDate: "2026-12-16",
      exitDate: "2026-12-20",
      netPay: 0,
    });

    const res = evaluateNeedsAttention({
      items: [normalEmp, varEmp, bankEmp, holdEmp, otLoanIncEmp, joinerLeaverZero],
      employeeStructures: [],
      varianceAlertPercent: 20,
      minBasicPercent: 50,
      runMonth: 12,
      runYear: 2026,
    });

    expect(res.normalCount).toBe(1);
    expect(res.attentionEntries).toHaveLength(5);
    expect(res.attentionEntries.find((e) => e.item.id === "i-var")?.reasons[0]).toContain("+25%");
    expect(res.attentionEntries.find((e) => e.item.id === "i-bank")?.reasons).toContain("Missing bank details");
    expect(res.attentionEntries.find((e) => e.item.id === "i-hold")?.reasons[0]).toContain("On Hold");
    const oliReasons = res.attentionEntries.find((e) => e.item.id === "i-oli")?.reasons ?? [];
    expect(oliReasons).toContain("Overtime 3h");
    expect(oliReasons).toContain("Loan / Advance EMI");
    expect(oliReasons).toContain("Incentive / Bonus");
    const jlzReasons = res.attentionEntries.find((e) => e.item.id === "i-jlz")?.reasons ?? [];
    expect(jlzReasons).toContain("Joiner this month");
    expect(jlzReasons).toContain("Leaver this month");
    expect(jlzReasons).toContain("Zero Take-home");
  });

  it("checks overtime-eligible flag, adjustment/hold reasons, payslip filters, and statutory sums", () => {
    const noOt = calculateOvertimePay({
      approvedOvertimeMinutes: 180,
      grossMonthly: 19000,
      basicMonthly: 9500,
      calendarDaysInMonth: 31,
      empGroup: EmployeeGroup.PLANT,
      employmentType: EmploymentType.PERMANENT,
      overtimeEligible: false,
    });
    expect(noOt.overtimePay).toBe(0);

    const eligibleOt = calculateOvertimePay({
      approvedOvertimeMinutes: 180,
      grossMonthly: 19000,
      basicMonthly: 9500,
      calendarDaysInMonth: 31,
      empGroup: EmployeeGroup.PLANT,
      employmentType: EmploymentType.PERMANENT,
      overtimeEligible: true,
    });
    expect(eligibleOt.overtimePay).toBe(548);

    expect(validateAdjustmentInput({ amount: 500, reason: "" }).valid).toBe(false);
    expect(validateAdjustmentInput({ amount: -500, reason: "Late damage fine" }).valid).toBe(true);
    expect(validateHoldInput({ hold: true, reason: "  " }).valid).toBe(false);
    expect(validateHoldInput({ hold: true, reason: "Asset clearance" }).valid).toBe(true);

    const filtered = filterPayslipItems([makeItem(), makeItem({ id: "i2", fullName: "Neha Desai" })], "neha");
    expect(filtered).toHaveLength(1);

    const stat = computeStatutorySummary([makeItem()]);
    expect(stat.pfTotal).toBe(3600);
    expect(stat.ptTotal).toBe(200);
  });
});

describe("Simplified 3-Screen Payroll UI & RBAC Rendering", () => {
  const sampleRun = makeRun(PayrollRunStatus.DRAFT, [
    makeItem(),
    makeItem({
      id: "item-2",
      employeeId: "emp-2",
      empCode: "JI-EMP-002",
      fullName: "Karan Shah",
      overtimeHours: 2,
      overtimePay: 500,
    }),
  ]);

  it("renders Check, Calculate, 6-column Review, Side Panel Show calculation, and Approve & Pay cleanly", () => {
    const checkHtml = renderToStaticMarkup(
      React.createElement(PayrollCheckStep, {
        monthLabel: "December",
        year: 2026,
        items: buildChecklistItems({ checklist: null, employeeStructures: [], minBasicPercent: 50 }),
        minBasicPercent: 50,
        onChangeMinBasicPercent: () => {},
        overrideReason: "",
        onChangeOverrideReason: () => {},
        onFixItem: () => {},
        onProceed: () => {},
        canProceed: true,
        hasRed: false,
        isHrAdmin: true,
      })
    );
    expect(checkHtml).toContain("Pending leave requests");
    expect(checkHtml).toContain("Min Basic % of Gross");

    const calcHtml = renderToStaticMarkup(
      React.createElement(PayrollCalculateStep, {
        monthLabel: "December",
        year: 2026,
        run: sampleRun,
        busy: false,
        calcSummary: { employeesProcessed: 2, warningsCount: 0 },
        isHrAdmin: true,
        canCalculate: true,
        onCalculate: () => {},
        onOpenOffCycle: () => {},
        onGoReview: () => {},
      })
    );
    expect(calcHtml).toContain("Employees Processed");
    expect(calcHtml).toContain("Cost to company");

    const reviewHtml = renderToStaticMarkup(
      React.createElement(PayrollReviewStep, {
        workspace: mockWorkspace,
        run: sampleRun,
        minBasicPercent: 50,
        onSelectEmployeeItem: () => {},
      })
    );
    expect(reviewHtml).toContain("Needs attention (1)");
    expect(reviewHtml).toContain("1 passed checks");
    expect(reviewHtml).toContain("1 with overtime");
    expect(reviewHtml).toContain("Overtime<strong>2h</strong>");
    expect(reviewHtml).toContain("Check and continue");
    expect(reviewHtml).toContain("Review progress");
    expect(reviewHtml).toContain("2h overtime");
    expect(reviewHtml).toContain("Overtime done (1)");
    expect(reviewHtml).toContain("Days Paid");
    expect(reviewHtml).toContain("Overtime");
    expect(reviewHtml).toContain("Take-home");

    const serialized = serializeSalaryOvertimeConfig({
      overtimeEligible: true,
      hourlyRateOverride: 220,
      multiplierOverride: 1.5,
      extraOtAllowance: 300,
    });
    expect(parseSalaryOvertimeConfig(serialized)).toEqual({
      overtimeEligible: true,
      hourlyRateOverride: 220,
      multiplierOverride: 1.5,
      extraOtAllowance: 300,
    });

    const panelHtml = renderToStaticMarkup(
      React.createElement(PayrollEmployeeSidePanel, {
        item: sampleRun.items[1],
        runStatus: PayrollRunStatus.DRAFT,
        canEdit: true,
        pwMode: "NONE",
        busy: false,
        onClose: () => {},
        onSaveAdjustment: async () => true,
      })
    );
    expect(panelHtml).toContain("Show calculation");
    expect(panelHtml).toContain("Add one-time addition");
    expect(panelHtml).toContain("Add one-time deduction");
    expect(panelHtml).toContain("Hold salary");
    expect(panelHtml).toContain("View payslip");

    const approvedHtml = renderToStaticMarkup(
      React.createElement(PayrollApprovePayStep, {
        run: makeRun(PayrollRunStatus.APPROVED, sampleRun.items),
        pwModeExport: "NONE",
        permissions: mockWorkspace.permissions,
        busy: false,
        onTransition: () => {},
        onOpenMarkPaid: () => {},
        onInspectSkipped: () => {},
        onNavigateReports: () => {},
      })
    );
    expect(approvedHtml).toContain("Total Take-home");
    expect(approvedHtml).toContain("Cost to company");
    expect(approvedHtml).toContain("Payroll Register (Excel)");
    expect(approvedHtml).toContain("Bank Transfer CSV");
    expect(approvedHtml).toContain("Skipped list");
    expect(approvedHtml).toContain("Payslips ZIP");
    expect(approvedHtml).toContain("Unlock");
  });

  it("renders Salary screen and Standard Rules view with Super Admin-only Edit button", () => {
    const salaryHtml = renderToStaticMarkup(
      React.createElement(SalaryManagementView, {
        workspace: mockWorkspace,
        minBasicPercent: 50,
        onReload: async () => {},
      })
    );
    expect(salaryHtml).toContain("Monthly Gross");
    expect(salaryHtml).toContain("Take-home estimate");
    expect(salaryHtml).toContain("Bulk increment");

    const superRulesHtml = renderToStaticMarkup(
      React.createElement(StandardRulesView, {
        workspace: mockWorkspace,
        onClose: () => {},
        onReload: async () => {},
      })
    );
    expect(superRulesHtml).toContain("Verify these rates with your CA");
    expect(superRulesHtml).toContain("> Edit<");
    expect(superRulesHtml).toContain("17 Sep 2026");

    const hrRulesHtml = renderToStaticMarkup(
      React.createElement(StandardRulesView, {
        workspace: {
          ...mockWorkspace,
          permissions: { ...mockWorkspace.permissions, isSuperAdmin: false, canUnlock: false },
        },
        onClose: () => {},
        onReload: async () => {},
      })
    );
    expect(hrRulesHtml).toContain("Verify these rates with your CA");
    expect(hrRulesHtml).not.toContain("> Edit<");
  });
});
