import type { ExpenseLineMeta } from "@/modules/hrm/expenses/calculations";

export interface ExpenseReceiptItem {
  url: string;
  fileName: string;
  fileHash: string;
  mimeType?: string;
  size?: number;
}

export interface ExpenseLineItem {
  id?: string;
  lineDate: string;
  category: string;
  amount: number;
  approvedAmount: number;
  gstAmount: number;
  vendorName: string | null;
  description: string;
  paymentMode: string;
  fieldVisitId: string | null;
  customerId: string | null;
  vehicleType: string | null;
  odometerStart: number | null;
  odometerEnd: number | null;
  claimedKm: number | null;
  gpsRefKm: number | null;
  perKmRate: number | null;
  cityTier: string | null;
  noReceiptReason: string | null;
  travelAdvanceId: string | null;
  meta: ExpenseLineMeta | null;
  status: string;
  decisionReason: string | null;
  receipts: ExpenseReceiptItem[];
}

export interface ExpensePolicyFlag {
  code: string;
  severity: "BLOCK" | "WARN" | "INFO";
  message: string;
  lineIndex?: number;
}

export interface ExpenseCommentItem {
  id: string;
  actorName: string;
  role: string;
  action: string;
  text: string;
  createdAt: string;
}

export interface ExpenseClaimItem {
  id: string;
  claimNumber: string;
  employeeId: string;
  empCode: string;
  employeeName: string;
  employeeGrade: string;
  departmentName: string;
  title: string;
  category: string;
  expenseDate: string;
  periodFrom: string | null;
  periodTo: string | null;
  amount: number;
  approvedAmount: number;
  advanceAdjustedAmount: number;
  netPayableAmount: number;
  description: string;
  receiptUrl: string | null;
  fieldVisit: { id: string; visitDate: string; customerName: string; address: string | null } | null;
  customer: { id: string; companyName: string; customerCode: string } | null;
  status: string;
  policyFlags: ExpensePolicyFlag[];
  hasBlockFlags: boolean;
  comments: ExpenseCommentItem[];
  managerName: string | null;
  managerComment: string | null;
  managerReviewedAt: string | null;
  accountsName: string | null;
  accountsComment: string | null;
  accountsReviewedAt: string | null;
  hrComment: string | null;
  hrReviewedAt: string | null;
  escalatedAt: string | null;
  submittedAt: string;
  paidAt: string | null;
  payoutRef: string | null;
  payoutMode: string | null;
  payoutBatchNumber: string | null;
  payrollItemId: string | null;
  payrollRouting: { month: number; year: number; deferredDueToLock: boolean } | null;
  reversalOfClaimId: string | null;
  reversalReason: string | null;
  requiresStage3Hr: boolean;
  settlementPreview: {
    adjustedAgainstAdvance: number;
    netPayableToEmployee: number;
    remainingAdvanceOwedByEmployee: number;
    balanceDirection: string;
    balanceLabel: string;
  };
  lines: ExpenseLineItem[];
}

export interface TravelAdvanceItem {
  id: string;
  advanceNumber: string;
  employeeId: string;
  empCode: string;
  employeeName: string;
  departmentName: string;
  amount: number;
  settledAmount: number;
  recoveredAmount: number;
  remainingAmount: number;
  purpose: string;
  expectedFromDate: string;
  expectedToDate: string;
  status: string;
  paidAt: string | null;
  paymentRef: string | null;
  batchNumber: string | null;
}

export interface ExpensePayoutBatchItem {
  id: string;
  batchNumber: string;
  payoutDate: string;
  paymentRef: string;
  paymentMode: string;
  totalAmount: number;
  claimCount: number;
  advanceCount: number;
  notes: string | null;
}

export interface ExpenseWorkspacePayload {
  scope: "COMPANY" | "TEAM" | "SELF";
  actorEmployeeId: string | null;
  actorHrmRole: string;
  canApproveManager: boolean;
  canApproveAccounts: boolean;
  readOnly: boolean;
  canEditPolicies: boolean;
  dashboard: {
    cards: {
      pendingManager: number;
      pendingAccounts: number;
      approvedAwaitingPayout: number;
      paidThisMonth: number;
      policyViolationsFlagged: number;
    };
    spendByCategory: Array<{ category: string; amount: number }>;
    spendByDepartment: Array<{ department: string; actual: number; budget: number }>;
    spendByMonth: Array<{ month: string; amount: number }>;
    topClaimants: Array<{ name: string; total: number; count: number }>;
  };
  myAdvanceOutstanding: number;
  claims: ExpenseClaimItem[];
  advances: TravelAdvanceItem[];
  payoutBatches: ExpensePayoutBatchItem[];
  masters: {
    employees: Array<{ id: string; empCode: string; fullName: string; grade: string }>;
    departments: Array<{ id: string; name: string }>;
    fieldVisits: Array<{
      id: string;
      employeeId: string;
      visitDate: string;
      customerName: string;
      address: string | null;
      customerId: string | null;
      latitude?: number | null;
      longitude?: number | null;
      gpsRefKm?: number | null;
    }>;
    customers: Array<{ id: string; companyName: string; customerCode: string }>;
  };
  policy: {
    effectiveFrom: string;
    noReceiptLimit: number;
    claimWindowDays: number;
    stage3ApprovalLimit: number;
    autoEscalateDays: number;
    distanceMismatchPercent: number;
    advanceSettlementDays: number;
    vehicleRates: Record<string, number>;
    cityTierRates: Record<string, { label: string; lodgingMax: number; daMax: number }>;
    categoryRules: Record<string, {
      label: string;
      enabled: boolean;
      taxableTreatment: string;
      perDayLimit: number;
      perClaimLimit: number;
      perMonthLimit: number;
      overLimitSeverity: string;
      missingReceiptSeverity: string;
    }>;
    departmentBudgets: Record<string, number>;
    changeHistory: Array<{ date: string; actorName: string; reason: string }>;
  };
}
