import { describe, expect, it } from "vitest";
import { EmployeeGroup, EmploymentType, PayrollRunStatus } from "@prisma/client";
import {
  amountInIndianWords,
  calculateEsiContribution,
  calculateFullAndFinalSettlement,
  calculateLoanDeductionForRun,
  calculateMonthlyPayableDays,
  calculateMonthlyTdsProjection,
  calculateOvertimePay,
  calculatePfContribution,
  calculateProfessionalTax,
  calculateRevisionArrears,
  calculateSalarySplitFromGross,
  calculateStructureFromCtc,
  canTransitionPayrollRunStatus,
  checkNewRegimeTdsRebateAnomaly,
  DEFAULT_GUJARAT_PT_SLABS,
  DEFAULT_STANDARD_PAYROLL_RULES,
  resolveStandardRulesForMonth,
  roundAmount,
} from "@/modules/hrm/payroll/calculations";
import {
  buildBrandedPayslipPdf,
  buildZipArchive,
} from "@/modules/hrm/payroll/pdf-zip";

describe("Pro-rata Payable Days, LOP & Mid-Month Joiners/Leavers", () => {
  it("calculates full month minus LOP days", () => {
    const res = calculateMonthlyPayableDays({
      month: 12,
      year: 2026,
      joiningDate: "2022-04-01",
      lopDays: 2,
    });
    expect(res.calendarDays).toBe(31);
    expect(res.activeDays).toBe(31);
    expect(res.paidDays).toBe(29);
    expect(res.isMidMonthJoiner).toBe(false);
    expect(res.isMidMonthLeaver).toBe(false);
  });

  it("pro-rates mid-month joiners and mid-month leavers accurately", () => {
    const joiner = calculateMonthlyPayableDays({
      month: 12,
      year: 2026,
      joiningDate: "2026-12-16",
      lopDays: 0,
    });
    expect(joiner.isMidMonthJoiner).toBe(true);
    expect(joiner.activeDays).toBe(16); // Dec 16..31 inclusive
    expect(joiner.paidDays).toBe(16);

    const leaver = calculateMonthlyPayableDays({
      month: 12,
      year: 2026,
      joiningDate: "2023-01-10",
      exitDate: "2026-12-15",
      lopDays: 1,
    });
    expect(leaver.isMidMonthLeaver).toBe(true);
    expect(leaver.activeDays).toBe(15); // Dec 1..15
    expect(leaver.paidDays).toBe(14);
  });
});

describe("Overtime Pay & Hourly Rate Formula", () => {
  it("computes hourly rate (gross / 26 / 8) and 2x multiplier for Plant & Contract staff", () => {
    // 20,800 / 26 / 8 = Rs 100/hr * 2x * 3 hours = Rs 600
    const res = calculateOvertimePay({
      approvedOvertimeMinutes: 180,
      grossMonthly: 20800,
      basicMonthly: 10400,
      calendarDaysInMonth: 31,
      empGroup: EmployeeGroup.PLANT,
      employmentType: EmploymentType.CONTRACT,
      formula: "GROSS_26_8",
    });
    expect(res.overtimeHours).toBe(3);
    expect(res.hourlyRate).toBe(100);
    expect(res.multiplier).toBe(2);
    expect(res.overtimePay).toBe(600);
  });
});

describe("Statutory Calculations: PF, ESI Boundary/Continuation, Gujarat PT Slabs & TDS", () => {
  it("handles PF capped at Rs 15,000 (exact boundary) and full-basic mode", () => {
    const exactCap = calculatePfContribution({
      pfApplicable: true,
      pfOnFullBasic: false,
      earnedBasic: 15000,
    });
    expect(exactCap.pfWage).toBe(15000);
    expect(exactCap.pfEmployee).toBe(1800);
    expect(exactCap.pfEmployerTotal).toBe(1800);
    expect(exactCap.pfEmployerEps).toBe(1250); // 8.33% of 15000
    expect(exactCap.pfEmployerEpf).toBe(550);

    const cappedAbove = calculatePfContribution({
      pfApplicable: true,
      pfOnFullBasic: false,
      earnedBasic: 30000,
    });
    expect(cappedAbove.pfEmployee).toBe(1800);

    const fullBasic = calculatePfContribution({
      pfApplicable: true,
      pfOnFullBasic: true,
      earnedBasic: 30000,
    });
    expect(fullBasic.pfWage).toBe(30000);
    expect(fullBasic.pfEmployee).toBe(3600);
    expect(fullBasic.pfEmployerTotal).toBe(3600);
    expect(fullBasic.pfEmployerEps).toBe(1250); // EPS still capped at 15k statutory wage
    expect(fullBasic.pfEmployerEpf).toBe(2350);
  });

  it("handles ESI threshold at exact Rs 21,000 boundary and contribution-period continuation", () => {
    const exact21k = calculateEsiContribution({
      esiApplicable: true,
      structureGrossMonthly: 21000,
      earnedGrossForEsi: 21000,
      wasEligibleEarlierInPeriod: false,
    });
    expect(exact21k.eligible).toBe(true);
    expect(exact21k.continuationApplied).toBe(false);
    expect(exact21k.esiEmployee).toBe(158); // ceil(21000 * 0.0075 = 157.5)
    expect(exact21k.esiEmployer).toBe(683); // ceil(21000 * 0.0325 = 682.5)

    const aboveFresh = calculateEsiContribution({
      esiApplicable: true,
      structureGrossMonthly: 21001,
      earnedGrossForEsi: 21001,
      wasEligibleEarlierInPeriod: false,
    });
    expect(aboveFresh.eligible).toBe(false);
    expect(aboveFresh.esiEmployee).toBe(0);

    const aboveContinued = calculateEsiContribution({
      esiApplicable: true,
      structureGrossMonthly: 22500,
      earnedGrossForEsi: 22500,
      wasEligibleEarlierInPeriod: true,
    });
    expect(aboveContinued.eligible).toBe(true);
    expect(aboveContinued.continuationApplied).toBe(true);
    expect(aboveContinued.esiEmployee).toBeGreaterThan(0);
  });

  it("applies Gujarat Professional Tax slabs accurately (<=12000 Nil, >12000 Rs 200)", () => {
    expect(
      calculateProfessionalTax({
        ptApplicable: true,
        earnedGross: 12000,
        slabs: DEFAULT_GUJARAT_PT_SLABS,
      })
    ).toBe(0);
    expect(
      calculateProfessionalTax({
        ptApplicable: true,
        earnedGross: 12001,
        slabs: DEFAULT_GUJARAT_PT_SLABS,
      })
    ).toBe(200);
    expect(
      calculateProfessionalTax({
        ptApplicable: false,
        earnedGross: 50000,
        slabs: DEFAULT_GUJARAT_PT_SLABS,
      })
    ).toBe(0);
  });

  it("projects Section 192 TDS under New vs Old regime cleanly", () => {
    // New Regime: 1,00,000/mo = 12L/yr - 75,000 std deduction = 11.25L <= 12L -> Rebate 87A zero tax!
    const underNewRebate = calculateMonthlyTdsProjection({
      month: 12,
      taxRegime: "NEW",
      ytdEarnedGross: 800000,
      currentMonthGross: 100000,
      recurringMonthlyGross: 100000,
      ytdTdsDeducted: 0,
      annualPtEstimate: 2400,
    });
    expect(underNewRebate.annualTotalTax).toBe(0);
    expect(underNewRebate.monthlyTds).toBe(0);

    // High earner: 2,00,000/mo = 24L/yr -> New regime positive monthly TDS
    const highNew = calculateMonthlyTdsProjection({
      month: 12, // 4 months remaining (Dec, Jan, Feb, Mar)
      taxRegime: "NEW",
      ytdEarnedGross: 1600000,
      currentMonthGross: 200000,
      recurringMonthlyGross: 200000,
      ytdTdsDeducted: 120000,
      annualPtEstimate: 2400,
    });
    expect(highNew.projectedAnnualGross).toBe(2400000);
    expect(highNew.annualTotalTax).toBeGreaterThan(150000);
    expect(highNew.monthlyTds).toBeGreaterThan(0);

    // Old regime with 80C + HRA deductions reduces taxable income
    const oldWithDecl = calculateMonthlyTdsProjection({
      month: 12,
      taxRegime: "OLD",
      ytdEarnedGross: 800000,
      currentMonthGross: 100000,
      recurringMonthlyGross: 100000,
      ytdTdsDeducted: 10000,
      annualPtEstimate: 2400,
      declaration: {
        section80C: 150000,
        section80D: 25000,
        hraRentPaid: 180000,
      },
    });
    expect(oldWithDecl.chapter6ADeductions).toBe(150000 + 25000 + 180000 + 2400);
    expect(oldWithDecl.taxableIncome).toBe(1200000 - 50000 - 357400);
  });
});

describe("Arrears, CTC Calculator, Loans, FnF, State Transitions & Rounding", () => {
  it("computes arrears from backdated salary revision across paid months", () => {
    const arr = calculateRevisionArrears({
      effectiveFrom: "2026-10-01",
      currentRunMonth: 12,
      currentRunYear: 2026,
      oldGrossMonthly: 30000,
      newGrossMonthly: 33000,
      paidPriorMonths: [
        { month: 10, year: 2026, paidDays: 31, calendarDays: 31 },
        { month: 11, year: 2026, paidDays: 30, calendarDays: 30 },
      ],
    });
    expect(arr.monthsCovered).toBe(2);
    expect(arr.arrearsAmount).toBe(6000);
  });

  it("computes Loan EMI deduction, skipped month, and FnF foreclosure recovery", () => {
    const loans = [
      {
        id: "loan-1",
        type: "LOAN",
        monthlyEmi: 5000,
        remainingAmount: 12000,
        startMonth: 10,
        startYear: 2026,
        status: "ACTIVE",
        approvalStatus: "APPROVED",
      },
    ];
    const regular = calculateLoanDeductionForRun({ loans, month: 12, year: 2026 });
    expect(regular.totalDeduction).toBe(5000);

    const skipped = calculateLoanDeductionForRun({
      loans: [{ ...loans[0], skippedThisMonth: true }],
      month: 12,
      year: 2026,
    });
    expect(skipped.totalDeduction).toBe(0);

    const fnf = calculateLoanDeductionForRun({ loans, month: 12, year: 2026, isFnf: true });
    expect(fnf.totalDeduction).toBe(12000);
  });

  it("enforces run state transitions and Super Admin-only unlock rule", () => {
    expect(
      canTransitionPayrollRunStatus({
        from: PayrollRunStatus.DRAFT,
        to: PayrollRunStatus.REVIEWED,
      }).allowed
    ).toBe(true);
    expect(
      canTransitionPayrollRunStatus({
        from: PayrollRunStatus.DRAFT,
        to: PayrollRunStatus.LOCKED,
      }).allowed
    ).toBe(false);
    expect(
      canTransitionPayrollRunStatus({
        from: PayrollRunStatus.LOCKED,
        to: PayrollRunStatus.DRAFT,
        isSuperAdmin: false,
        unlockReason: "fix",
      }).allowed
    ).toBe(false);
    expect(
      canTransitionPayrollRunStatus({
        from: PayrollRunStatus.LOCKED,
        to: PayrollRunStatus.DRAFT,
        isSuperAdmin: true,
        unlockReason: "Re-running after late overtime fix",
      }).allowed
    ).toBe(true);
  });

  it("computes CTC breakdown, FnF settlement with gratuity, rounding rules & words", () => {
    const ctc = calculateStructureFromCtc({
      targetMonthlyCtc: 50000,
      basicPercent: 50,
      hraPercentOfBasic: 40,
      conveyanceFixed: 1600,
      medicalFixed: 1250,
      pfApplicable: true,
      pfOnFullBasic: false,
      esiApplicable: false,
    });
    expect(Math.abs(ctc.ctcMonthly - 50000)).toBeLessThanOrEqual(5);

    const fnf = calculateFullAndFinalSettlement({
      joiningDate: "2020-04-01",
      lastWorkingDate: "2026-12-15",
      basicMonthly: 26000,
      grossMonthly: 50000,
      pendingSalaryDays: 15,
      monthCalendarDays: 31,
      encashableEarnedDays: 10,
      noticePeriodDays: 30,
      noticeServedDays: 30,
      bonusDue: 5000,
      reimbursementsApproved: 2000,
      outstandingLoanBalance: 4000,
    });
    expect(fnf.gratuityEligible).toBe(true);
    expect(fnf.gratuityAmount).toBe(Math.round((15 / 26) * 26000 * 7)); // ~6.7 yrs rounds to 7
    expect(fnf.leaveEncashment).toBe(10000);
    expect(fnf.loanRecovery).toBe(4000);

    expect(roundAmount(123.4, "CEIL_RUPEE")).toBe(124);
    expect(roundAmount(123.6, "FLOOR_RUPEE")).toBe(123);
    expect(roundAmount(123.456, "EXACT_PAISE")).toBe(123.46);
    expect(amountInIndianWords(42350)).toBe(
      "Rupees Forty Two Thousand Three Hundred and Fifty Only"
    );
  });

  it("generates branded PDF payslips (plain & encrypted) and bundles bulk ZIP", () => {
    const baseInput = {
      company: {
        companyName: "Joyous Industries",
        tagline: "Construction Chemicals",
        address: "Ahmedabad, Gujarat",
        gstin: "24AUKPP1387P1ZW",
        pan: "AUKPP1387P",
        pfEstCode: "GJ/AHD/0048291",
      },
      periodLabel: "December 2026",
      runLabel: "REGULAR",
      employee: {
        empCode: "JI-EMP-003",
        fullName: "Karan Shah",
        designation: "Senior Sales Executive",
        departmentName: "Sales & Marketing",
        joiningDate: "2022-09-01",
      },
      attendance: {
        workingDays: 31,
        presentDays: 29,
        paidLeaveDays: 2,
        lopDays: 0,
        overtimeHours: 0,
      },
      earnings: [{ label: "Basic Pay", amount: 22000 }],
      deductions: [{ label: "Provident Fund (12%)", amount: 1800 }],
      employerContributions: [{ label: "Employer PF", amount: 1800 }],
      grossEarnings: 22000,
      totalDeductions: 1800,
      netPay: 20200,
      ytd: {
        grossEarnings: 198000,
        totalDeductions: 16200,
        pfEmployee: 16200,
        tds: 0,
        netPay: 181800,
      },
      loanRemainingBalance: 0,
    };

    const plainPdf = buildBrandedPayslipPdf(baseInput);
    expect(plainPdf.subarray(0, 8).toString("latin1")).toBe("%PDF-1.4");
    expect(plainPdf.includes("/Encrypt")).toBe(false);

    const encPdf = buildBrandedPayslipPdf({ ...baseInput, password: "12051995" });
    expect(encPdf.subarray(0, 8).toString("latin1")).toBe("%PDF-1.4");
    expect(encPdf.includes("/Encrypt")).toBe(true);

    const zip = buildZipArchive([{ name: "JI-EMP-003.pdf", data: encPdf }]);
    expect(zip.readUInt32LE(0)).toBe(0x04034b50);
  });

  it("handles 17 Sep 2026 PF ceiling transition (Rs 15k before, split in Sep 2026, Rs 25k from Oct 2026) and EDLI/Admin", () => {
    // Aug 2026: Rs 15,000 ceiling
    const aug = calculatePfContribution({
      pfApplicable: true,
      pfOnFullBasic: false,
      earnedBasic: 30000,
      month: 8,
      year: 2026,
    });
    expect(aug.effectiveCeiling).toBe(15000);
    expect(aug.pfEmployee).toBe(1800);
    expect(aug.isSplitMonth).toBe(false);

    // Sep 2026 split month: 16/30 * 15,000 + 14/30 * 25,000 = 19,666.67 => 12% = 2,360
    const sep = calculatePfContribution({
      pfApplicable: true,
      pfOnFullBasic: false,
      earnedBasic: 30000,
      month: 9,
      year: 2026,
    });
    expect(sep.isSplitMonth).toBe(true);
    expect(sep.pfWage).toBeCloseTo(19666.67, 1);
    expect(sep.pfEmployee).toBe(2360);
    expect(sep.pfEmployerTotal).toBe(2360);

    // Oct 2026+: Rs 25,000 ceiling => 12% of 25,000 = 3,000, EDLI 0.5% = 125, Admin 0.5% = 125
    const oct = calculatePfContribution({
      pfApplicable: true,
      pfOnFullBasic: false,
      earnedBasic: 30000,
      month: 10,
      year: 2026,
    });
    expect(oct.effectiveCeiling).toBe(25000);
    expect(oct.pfEmployee).toBe(3000);
    expect(oct.pfEmployerEdli).toBe(125);
    expect(oct.pfEmployerAdmin).toBe(125);
  });

  it("matches exact benchmark check: Basic 12,500 + HRA/allow 6,500 = 19,000 gross, 3h OT, 4,000 loan EMI", () => {
    const basic = 12500;
    const hraAndAllow = 6500;
    const grossMonthly = 19000;
    const ot = calculateOvertimePay({
      approvedOvertimeMinutes: 180,
      grossMonthly,
      basicMonthly: basic,
      calendarDaysInMonth: 30,
      empGroup: EmployeeGroup.PLANT,
      employmentType: EmploymentType.PERMANENT,
      overtimeEligible: true,
      formula: "GROSS_26_8",
      roundingRule: "NEAREST_RUPEE",
    });
    // 3 * (19000 / 26 / 8) * 2 = 548
    expect(ot.overtimePay).toBe(548);

    const grossEarnings = basic + hraAndAllow + ot.overtimePay;
    expect(grossEarnings).toBe(19548);

    const pf = calculatePfContribution({
      pfApplicable: true,
      pfOnFullBasic: false,
      earnedBasic: basic,
      month: 12,
      year: 2026,
      roundingRule: "NEAREST_RUPEE",
    });
    expect(pf.pfEmployee).toBe(1500);
    expect(pf.pfEmployerTotal).toBe(1500);

    const esi = calculateEsiContribution({
      esiApplicable: true,
      structureGrossMonthly: grossMonthly,
      earnedGrossForEsi: grossEarnings,
      wasEligibleEarlierInPeriod: false,
      roundingRule: "CEIL_RUPEE",
    });
    expect(esi.esiEmployee).toBe(147);
    expect(esi.esiEmployer).toBe(636);

    const pt = calculateProfessionalTax({
      ptApplicable: true,
      earnedGross: grossEarnings,
      slabs: DEFAULT_GUJARAT_PT_SLABS,
    });
    expect(pt).toBe(200);

    const tds = calculateMonthlyTdsProjection({
      month: 12,
      taxRegime: "NEW",
      ytdEarnedGross: grossEarnings * 8,
      currentMonthGross: grossEarnings,
      recurringMonthlyGross: grossMonthly,
      ytdTdsDeducted: 0,
      annualPtEstimate: pt * 12,
    });
    expect(tds.monthlyTds).toBe(0);

    const loanEmi = 4000;
    const totalDeductions = pf.pfEmployee + esi.esiEmployee + pt + tds.monthlyTds + loanEmi;
    const takeHome = grossEarnings - totalDeductions;
    expect(totalDeductions).toBe(5847);
    expect(takeHome).toBe(13701);
  });

  it("computes default 50% Basic / 40% of Basic HRA / rest Special Allowance split & checks New Regime TDS anomaly & rule versions", () => {
    const split = calculateSalarySplitFromGross({ grossMonthly: 30000 });
    expect(split.basic).toBe(15000);
    expect(split.hra).toBe(6000);
    expect(split.specialAllowance).toBe(9000);
    expect(split.basic + split.hra + split.specialAllowance).toBe(30000);

    const anomaly = checkNewRegimeTdsRebateAnomaly({
      taxRegime: "NEW",
      month: 12,
      grossMonthly: 80000,
      overrideTdsMonthly: 1500,
    });
    expect(anomaly.hasAnomaly).toBe(true);
    expect(anomaly.expectedMonthlyTds).toBe(0);

    const resolved = resolveStandardRulesForMonth(8, 2026, [
      {
        id: "v2",
        effectiveFrom: "2026-10-01",
        reason: "Updated policy",
        actorName: "Super Admin",
        changedAt: "2026-10-01T10:00:00.000Z",
        rules: { ...DEFAULT_STANDARD_PAYROLL_RULES, overtimeMultiplier: 1.5 },
      },
    ]);
    // Aug 2026 ignores Oct 2026 change so past months reproduce!
    expect(resolved.overtimeMultiplier).toBe(2);

    expect(
      canTransitionPayrollRunStatus({
        from: PayrollRunStatus.DRAFT,
        to: PayrollRunStatus.APPROVED,
      }).allowed
    ).toBe(true);
    expect(
      canTransitionPayrollRunStatus({
        from: PayrollRunStatus.APPROVED,
        to: PayrollRunStatus.DRAFT,
        isSuperAdmin: true,
        unlockReason: "Correction",
      }).allowed
    ).toBe(true);
  });
});
