import { ApprovalStatus, PayrollRunStatus } from "@prisma/client";
import type {
  CustomPayComponent,
  SalaryOvertimeConfig,
  StandardPayrollRuleSet,
  StandardPayrollRuleVersion,
} from "@/modules/hrm/payroll/calculations";

export interface PayrollItemRow {
  id: string;
  employeeId: string;
  empCode: string;
  fullName: string;
  designation: string;
  departmentName: string;
  joiningDate?: string;
  exitDate?: string | null;
  bankMasked: string | null;
  bankIfsc: string | null;
  uanNumber: string | null;
  esicNumber: string | null;
  workingDays: number;
  presentDays: number;
  paidLeaveDays: number;
  lopDays: number;
  overtimeHours: number;
  basicEarned: number;
  hraEarned: number;
  allowancesEarned: number;
  overtimePay: number;
  incentiveBonus: number;
  arrearsEarned: number;
  otherEarnings: number;
  manualAdjustment: number;
  manualAdjustmentReason: string | null;
  expenseReimbursement: number;
  grossEarnings: number;
  pfEmployee: number;
  pfEmployer: number;
  pfEmployerEps: number;
  pfEmployerEpf: number;
  esiEmployee: number;
  esiEmployer: number;
  esiContinuationApplied: boolean;
  professionalTax: number;
  tds: number;
  advanceRecovery: number;
  loanEmiDeducted: number;
  otherDeductions: number;
  totalDeductions: number;
  netPay: number;
  employerCost: number;
  prevNetPay?: number | null;
  variancePercent: number | null;
  isHeld: boolean;
  holdReason: string | null;
  isFnf: boolean;
  warnings: string[];
    tdsWorking: {
      taxRegime?: string;
      projectedAnnualGross?: number;
      standardDeduction?: number;
      chapter6ADeductions?: number;
      taxableIncome?: number;
      annualTotalTax?: number;
      monthlyTds?: number;
      remainingMonths?: number;
    } | null;
    breakdown?: {
      pf?: { pfEdli?: number; pfAdminCharges?: number; isSplitMonth?: boolean; effectiveCeiling?: number };
    } | null;
}

export interface PayrollRunDetail {
  id: string;
  month: number;
  year: number;
  periodLabel: string;
  runType: string;
  cycleKey: string;
  label: string;
  status: PayrollRunStatus;
  totalEmployees: number;
  totalGross: number;
  totalDeductions: number;
  totalNetPay: number;
  totalEmployerCost: number;
  heldCount: number;
  accountantConfirmedAt: string | null;
  lockedAt: string | null;
  paidAt: string | null;
  paymentDate: string | null;
  paymentRef: string | null;
  overrideFlagBlock: boolean;
  overrideReason: string | null;
  unlockedReason: string | null;
  createdAt: string;
  items: PayrollItemRow[];
}

export interface MyPayslipRow {
  id: string;
  payrollRunId: string;
  month: number;
  year: number;
  periodLabel: string;
  runType: string;
  runStatus: PayrollRunStatus;
  paymentDate: string | null;
  paymentRef: string | null;
  workingDays: number;
  presentDays: number;
  paidLeaveDays: number;
  lopDays: number;
  overtimeHours: number;
  basicEarned: number;
  hraEarned: number;
  allowancesEarned: number;
  overtimePay: number;
  incentiveBonus: number;
  arrearsEarned: number;
  expenseReimbursement: number;
  grossEarnings: number;
  pfEmployee: number;
  esiEmployee: number;
  professionalTax: number;
  tds: number;
  advanceRecovery: number;
  loanEmiDeducted: number;
  otherDeductions: number;
  totalDeductions: number;
  netPay: number;
  isHeld: boolean;
  tdsWorkingJson: PayrollItemRow["tdsWorking"];
}

export interface PayrollWorkspacePayload {
  month: number;
  year: number;
  fyYear: string;
  companyName: string;
  permissions: {
    hrmRole: string;
    isHrAdmin: boolean;
    isSuperAdmin: boolean;
    isAccountantOrHr: boolean;
    isManagerHeadcountOnly: boolean;
    canUnlock: boolean;
    canEditStructures: boolean;
    canMarkPaid: boolean;
  };
  managerHeadcountSummary?: {
    totalTeamHeadcount: number;
    employeesWithApprovedOt: number;
    employeesWithLeaveDays: number;
    byDepartment: Array<{ department: string; headcount: number }>;
  };
  settings?: {
    effectiveFrom: string;
    hourlyRateFormula: string;
    hourlyRateDivisorDays: number;
    hourlyRateDivisorHours: number;
    roundingRule: string;
    varianceAlertPercent: number;
    payslipPasswordMode: string;
    defaultSalesIncentivePct: number;
    pfEstablishmentCode: string;
    pfWageCeiling: number;
    pfEmployeePercent: number;
    pfEmployerPercent: number;
    pfComputeOnFullBasic: boolean;
    esiCode: string;
    esiWageCeiling: number;
    esiEmployeePercent: number;
    esiEmployerPercent: number;
    ptState: string;
  };
  ptSlabs?: Array<{
    id: string;
    minGross: number;
    maxGross: number | null;
    monthlyTax: number;
    effectiveFrom: string;
  }>;
  templates?: Array<{
    id: string;
    name: string;
    grade: string;
    basicPercent: number;
    hraPercent: number;
    conveyanceFixed: number;
    medicalFixed: number;
    otherAllowancesFixed: number;
    pfApplicable: boolean;
    pfOnFullBasic: boolean;
    esiApplicable: boolean;
    ptApplicable: boolean;
  }>;
  departments?: Array<{ id: string; name: string; code: string }>;
  checklist?: {
    blocked: boolean;
    unresolvedHighFlags: number;
    pendingRegularizations: number;
    pendingOvertime: number;
    pendingLeaves: number;
    approvedExpenseCount: number;
    missingBankCount?: number;
    missingBankEmployees?: Array<{ employeeId: string; empCode: string; fullName: string; detail: string }>;
    missingUanEsicCount?: number;
    missingUanEsicEmployees?: Array<{ employeeId: string; empCode: string; fullName: string; detail: string }>;
    noSalaryStructureCount?: number;
    noSalaryStructureEmployees?: Array<{ employeeId: string; empCode: string; fullName: string; detail: string }>;
    structureErrorsCount?: number;
    structureErrorEmployees?: Array<{
      employeeId: string;
      empCode: string;
      fullName: string;
      detail: string;
      severity: "red" | "amber";
    }>;
    tdsRebateAnomaliesCount?: number;
    tdsRebateAnomalyEmployees?: Array<{ employeeId: string; empCode: string; fullName: string; detail: string }>;
    loansDueCount?: number;
    loansDueEmployees?: Array<{ employeeId: string; empCode: string; fullName: string; detail: string }>;
  };
  standardRules?: StandardPayrollRuleSet;
  standardRuleHistory?: StandardPayrollRuleVersion[];
  setupLastChanged?: {
    actorName: string;
    changedAt: string;
    entityType: string;
  } | null;
  runs?: PayrollRunDetail[];
  departmentCosts?: Array<{
    department: string;
    headcount: number;
    gross: number;
    net: number;
    employerCost: number;
  }>;
  monthlyComparison?: Array<{
    label: string;
    gross: number;
    deductions: number;
    netPay: number;
    employerCost: number;
    pfTotal: number;
    esiTotal: number;
    ptTotal: number;
    tdsTotal: number;
  }>;
  employeeStructures?: Array<{
    employeeId: string;
    empCode: string;
    fullName: string;
    designation: string;
    grade: string | null;
    departmentId: string | null;
    departmentName: string;
    bankName?: string | null;
    bankAccountMasked?: string | null;
    bankIfsc?: string | null;
    uanNumber?: string | null;
    esicNumber?: string | null;
    overtimeEligible?: boolean;
    hasVerifiedOldDecl?: boolean;
    current: {
      id: string;
      effectiveFrom: string;
      basic: number;
      hra: number;
      conveyanceAllowance: number;
      medicalAllowance: number;
      specialAllowance: number;
      otherAllowances: number;
      customComponentsJson: CustomPayComponent[] | null;
      grossMonthly: number;
      ctcMonthly: number;
      pfApplicable: boolean;
      pfOnFullBasic: boolean;
      esiApplicable: boolean;
      ptApplicable: boolean;
      taxRegime: string;
      otherDeductions: number;
      revisionReason: string | null;
      overtimeConfig?: SalaryOvertimeConfig;
    } | null;
    history: Array<{
      id: string;
      effectiveFrom: string;
      isCurrent: boolean;
      basic: number;
      grossMonthly: number;
      ctcMonthly: number;
      revisionReason: string | null;
    }>;
  }>;
  loans?: Array<{
    id: string;
    employeeId: string;
    type: string;
    amount: number;
    monthlyEmi: number;
    recoveredAmount: number;
    remainingAmount: number;
    issuedDate: string;
    startMonth: number;
    startYear: number;
    approvalStatus: ApprovalStatus;
    status: string;
    reason: string | null;
    employee: {
      id: string;
      empCode: string;
      fullName: string;
      department: { name: string } | null;
    };
    installments: Array<{
      id: string;
      month: number;
      year: number;
      deductedAmount: number;
      status: string;
      reason: string | null;
    }>;
  }>;
  incentives?: Array<{
    id: string;
    employeeId: string;
    month: number;
    year: number;
    category: string;
    sourceType: string;
    crmWonValue: number;
    incentivePercent: number;
    amount: number;
    description: string;
    status: ApprovalStatus;
    payrollItemId: string | null;
    employee: {
      id: string;
      empCode: string;
      fullName: string;
      department: { name: string } | null;
    };
  }>;
  taxDeclarations?: Array<{
    id: string;
    employeeId: string;
    fyYear: string;
    taxRegime: string;
    section80C: number;
    section80D: number;
    hraRentPaid: number;
    homeLoanInterest: number;
    otherDeductions: number;
    previousEmployerIncome: number;
    previousEmployerTds: number;
    status: string;
    hrComment: string | null;
    employee: { id: string; empCode: string; fullName: string };
  }>;
  myPayroll?: {
    employee: {
      id: string;
      empCode: string;
      fullName: string;
      designation: string;
      bankName: string | null;
      bankAccountNumber: string | null;
      bankIfsc: string | null;
      panNumber: string | null;
      uanNumber: string | null;
      esicNumber: string | null;
    } | null;
    payslips: MyPayslipRow[];
    ytdTotals: {
      gross: number;
      deductions: number;
      pf: number;
      tds: number;
      net: number;
    };
    loans: Array<{
      id: string;
      type: string;
      amount: number;
      monthlyEmi: number;
      recoveredAmount: number;
      remainingAmount: number;
      status: string;
    }>;
    taxDeclaration: {
      id: string;
      fyYear: string;
      taxRegime: string;
      section80C: number;
      section80D: number;
      hraRentPaid: number;
      homeLoanInterest: number;
      otherDeductions: number;
      previousEmployerIncome: number;
      previousEmployerTds: number;
      status: string;
      hrComment: string | null;
      notes: string | null;
    } | null;
    structures: Array<{
      id: string;
      effectiveFrom: string;
      isCurrent: boolean;
      basic: number;
      hra: number;
      conveyanceAllowance: number;
      medicalAllowance: number;
      specialAllowance: number;
      otherAllowances: number;
      grossMonthly: number;
      ctcMonthly: number;
      pfApplicable: boolean;
      esiApplicable: boolean;
      ptApplicable: boolean;
      taxRegime: string;
      revisionReason: string | null;
    }>;
  } | null;
}
