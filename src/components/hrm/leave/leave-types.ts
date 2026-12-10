import { ApprovalStatus, LeaveType } from "@prisma/client";

export interface LeavePolicyItem {
  id: string;
  code: string;
  leaveType: LeaveType;
  name: string;
  description: string | null;
  isCustom: boolean;
  colorHex: string;
  yearlyQuota: number;
  accrualMode: "UPFRONT" | "MONTHLY" | "NONE";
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
  applicableGender: "ALL" | "FEMALE" | "MALE";
  applicableEmploymentTypes: string[];
  proRataEnabled: boolean;
  effectiveFrom: string;
  isActive: boolean;
}

export interface LeaveSettingsItem {
  id: string;
  managerApprovalMaxDays: number;
  autoEscalateDays: number;
  backdatedMaxDays: number;
  autoConvertExcessToUnpaid: boolean;
  compOffExpiryDays: number;
  lowBalanceThreshold: number;
  weeklyOffDays: number[];
  secondFourthSatOff: boolean;
}

export interface HolidayItem {
  id: string;
  name: string;
  date: string;
  isOptional: boolean;
  locationId: string | null;
  locationName: string;
}

export interface DepartmentStaffingItem {
  id: string;
  name: string;
  code: string;
  minStaffingCount: number;
  minStaffingPercent: number;
  activeCount: number;
}

export interface LeaveBalanceItem {
  id: string;
  policyId: string;
  policyCode: string;
  policyName: string;
  colorHex: string;
  isPaid: boolean;
  leaveType: LeaveType;
  fyYear: string;
  opening: number;
  allocated: number;
  carriedForward: number;
  accrued: number;
  used: number;
  pending: number;
  lapsed: number;
  encashed: number;
  available: number;
}

export interface LeaveDayBreakdownItem {
  id?: string;
  date: string;
  dayPart: string;
  dayValue: number;
  isCounted: boolean;
  nonCountedReason: string | null;
  isPaid?: boolean;
  isLop?: boolean;
  holidayName?: string | null;
}

export interface LeaveRequestItem {
  id: string;
  employeeId: string;
  policyId: string;
  policyCode: string;
  leaveType: LeaveType;
  fyYear: string;
  fromDate: string;
  toDate: string;
  fromDayPart: string;
  toDayPart: string;
  calendarDays: number;
  days: number;
  paidDays: number;
  lopDays: number;
  isHalfDay: boolean;
  halfDaySession: string | null;
  reason: string;
  attachmentUrl: string | null;
  status: ApprovalStatus;
  approvalStage: string;
  requiresHrApproval: boolean;
  escalationReason: string | null;
  managerApprovedAt: string | null;
  managerComment: string | null;
  approverId: string | null;
  approverComment: string | null;
  rejectionReasonCode: string | null;
  reviewedAt: string | null;
  cancellationStatus: string;
  cancellationReason: string | null;
  createdAt: string;
  policy: {
    name: string;
    colorHex: string;
    isPaid: boolean;
    code?: string;
  };
  approver: { id: string; fullName: string } | null;
  daysBreakdown: LeaveDayBreakdownItem[];
}

export interface TeamLeaveRequestItem extends LeaveRequestItem {
  employee: {
    id: string;
    empCode: string;
    fullName: string;
    designation: string;
    departmentId: string | null;
    department: {
      id: string;
      name: string;
      minStaffingCount: number;
      minStaffingPercent: number;
    } | null;
    reportingManagerId: string | null;
    reportingManager: { id: string; fullName: string } | null;
  };
  currentAvailableBalance: number;
  teamOverlaps: Array<{
    id: string;
    fullName: string;
    empCode: string;
    status: ApprovalStatus;
    fromDate: string;
    toDate: string;
  }>;
  isCriticalRole: boolean;
  canApprove: boolean;
  cannotApproveReason: string | null;
}

export interface TeamCalendarDayItem {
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

export interface LeaveLedgerEntry {
  id: string;
  employeeId: string;
  policyCode: string;
  leaveType: LeaveType;
  fyYear: string;
  entryType: string;
  days: number;
  balanceAfter: number;
  reason: string;
  referenceType: string | null;
  createdAt: string;
  policy?: { name: string; colorHex: string };
}

export interface CompOffCreditItem {
  id: string;
  workedDate: string;
  sourceType: string;
  days: number;
  remainingDays: number;
  reason: string;
  expiresAt: string;
  status: string;
}

export interface LeaveWorkspacePayload {
  fyYear: string;
  monthLabel?: string;
  calendarMonth: number;
  calendarYear: number;
  permissions: {
    hrmRole: string;
    isHrAdmin: boolean;
    isManagerOrHr: boolean;
    isAccountantOrHr: boolean;
    isAccountantReadOnly: boolean;
  };
  settings: LeaveSettingsItem;
  policies: LeavePolicyItem[];
  holidays: HolidayItem[];
  departments: DepartmentStaffingItem[];
  myBalances: LeaveBalanceItem[];
  myRequests: LeaveRequestItem[];
  myCompOffs: CompOffCreditItem[];
  myLedger: LeaveLedgerEntry[];
  summary: {
    pendingApprovals: number;
    onLeaveToday: number;
    upcomingThisWeek: number;
    approvedThisMonth: number;
  };
  teamRequests: TeamLeaveRequestItem[];
  teamCalendarDays: TeamCalendarDayItem[];
  employeeBalances: Array<{
    id: string;
    employeeId: string;
    empCode: string;
    fullName: string;
    designation: string;
    departmentName: string;
    policyCode: string;
    policyName: string;
    colorHex: string;
    isPaid: boolean;
    fyYear: string;
    opening: number;
    allocated: number;
    accrued: number;
    used: number;
    pending: number;
    available: number;
  }>;
  jobRuns: Array<{
    id: string;
    jobType: string;
    runKey: string;
    status: string;
    summaryJson: unknown;
    executedAt: string;
  }>;
  report?: {
    fyYear: string;
    payrollMonth: number;
    payrollYear: number;
    payrollLocked: boolean;
    usageByType: Array<{
      policyCode: string;
      policyName: string;
      requests: number;
      totalDays: number;
      lopDays: number;
    }>;
    usageByDepartment: Array<{
      department: string;
      requests: number;
      totalDays: number;
      paidDays: number;
      lopDays: number;
    }>;
    usageByMonth: Array<{
      fyMonthIndex: number;
      monthLabel: string;
      days: number;
      lopDays: number;
    }>;
    bradfordReport: Array<{
      employeeId: string;
      empCode: string;
      fullName: string;
      department: string;
      spells: number;
      shortSpells: number;
      totalDays: number;
      bradfordScore: number;
      riskLevel: string;
    }>;
    mondayFridayTrend: Array<{
      employeeId: string;
      empCode: string;
      fullName: string;
      department: string;
      mondayDays: number;
      fridayDays: number;
      monFriTotal: number;
      totalLeaveDays: number;
      monFriSharePercent: number;
    }>;
    encashmentLiability: Array<{
      employeeId: string;
      empCode: string;
      fullName: string;
      departmentName: string;
      encashableEarnedDays: number;
      dailyBasicRate: number;
      estimatedEncashmentLiability: number;
    }>;
    payrollLopRows: Array<{
      employeeId: string;
      empCode: string;
      fullName: string;
      departmentName: string;
      paidLeaveDays: number;
      unpaidLeaveDays: number;
      autoLopDays: number;
      lopDays: number;
      encashableEarnedDays: number;
      dailyBasicRate: number;
      estimatedEncashmentLiability: number;
      payrollLocked: boolean;
    }>;
    totals: {
      totalApprovedLeaves: number;
      totalApprovedDays: number;
      totalMondayDays: number;
      totalFridayDays: number;
      totalEncashmentLiability: number;
      totalMonthLopDays: number;
    };
  };
}
