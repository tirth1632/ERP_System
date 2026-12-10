import { ReportPreset, ReportTabKey } from "@/modules/hrm/reports/calculations";

export interface ReportFilterState {
  preset: ReportPreset;
  from: string;
  to: string;
  departmentId: string;
  locationId: string;
  employmentType: string;
  grade: string;
  managerId: string;
  status: string;
}

export interface ReportsWorkspacePayload {
  role: string;
  allowedTabs: ReportTabKey[];
  canSeeSalary: boolean;
  isHr: boolean;
  isProvisional: boolean;
  dataAsOf: string;
  rangeLabel: string;
  metricDefinitions: Record<string, { label: string; formula: string }>;
  settings: {
    minGroupSizeForAnonymity: number;
    monthlyOvertimeLimitHours: number;
    payrollMonthlyBudget: number;
  };
  masters: {
    departments: Array<{ id: string; name: string; sanctionedStrength: number | null }>;
    locations: Array<{ id: string; name: string }>;
    managers: Array<{ id: string; empCode: string; fullName: string }>;
    grades: string[];
    employmentTypes: string[];
    statuses: string[];
  };
  savedViews: Array<{ id: string; name: string; isShared: boolean; filters: Partial<ReportFilterState> }>;
  dataHealth: {
    missingFieldsCount: number;
    missingFieldsSample: Array<{ empCode: string; fullName: string; missing: string[] }>;
    unresolvedAttendanceFlagsCount: number;
    unlockedPayrollMonthsCount: number;
    isProvisional: boolean;
  };
  overview: {
    kpis: {
      headcount: { value: number; delta: { pctChange: number; direction: string } };
      attritionRate: { value: number; delta: { pctChange: number; direction: string } };
      absenteeismPct: { value: number; delta: { pctChange: number; direction: string } };
      payrollCost: { value: number | null; delta: { pctChange: number; direction: string } | null };
      overtimeCost: { value: number | null; delta: { pctChange: number; direction: string } | null };
      costPerEmployee: { value: number | null; delta: { pctChange: number; direction: string } | null };
    };
    trends12m: Array<{
      period: string;
      headcount: number;
      attritionRate: number;
      absenteeismPct: number;
      payrollCost: number | null;
      overtimeCost: number | null;
    }>;
    payrollByDepartment: Array<{ department: string; gross: number; employerCost: number; ctc: number; count: number }>;
    needsAttention: {
      pendingApprovalsCount: number;
      highFlagsCount: number;
      employeesOnNoticeCount: number;
      lowLeaveBalanceCount: number;
    };
  };
  headcount: {
    cards: { total: number; active: number; probation: number; notice: number; exited: number; contractRatioPct: number };
    byDepartment: Array<{ department: string; count: number; sanctioned: number | null; vacancy: number | null }>;
    byLocation: Array<{ label: string; count: number }>;
    byEmploymentType: Array<{ label: string; count: number }>;
    byGrade: Array<{ label: string; count: number }>;
    byGender: Array<{ label: string; count: number }>;
    byTenureBand: Array<{ label: string; count: number }>;
    byAgeBand: Array<{ label: string; count: number }>;
    joinersVsLeavers: Array<{ period: string; joiners: number; leavers: number; netChange: number }>;
    upcomingEvents: Array<{ empCode: string; fullName: string; eventType: string; date: string }>;
  };
  attrition: {
    formula: string;
    averageHeadcount: number;
    attritionRatePct: number;
    annualizedRatePct: number;
    rolling12mRatePct: number;
    leaversPeriod: number;
    earlyAttritionUnder1Yr: number;
    byDepartment: Array<{ label: string; count: number }>;
    byGrade: Array<{ label: string; count: number }>;
    byLocation: Array<{ label: string; count: number }>;
    byTenure: Array<{ label: string; count: number }>;
    minGroupSize: number;
  } | null;
  attendance: {
    cards: { presentDays: number; halfDays: number; absentDays: number; onLeaveDays: number; holidayDays: number; lateDays: number; absenteeismPct: number; punctualityPct: number; fieldVisitsCount: number };
    dailyTrend: Array<{ date: string; present: number; absent: number; late: number }>;
    weekdayPattern: Array<{ day: string; absent: number; leave: number; late: number }>;
    flagTuning: Array<{ code: string; severity: string; total: number; approved: number; rejected: number; open: number }>;
    regularizationByType: Array<{ label: string; count: number }>;
    fieldVisits: Array<{ id: string; empCode: string; employeeName: string; customerId: string | null; customerName: string; city: string; visitDate: string; latitude: number | null; longitude: number | null; address: string | null; purpose: string }>;
    fieldVisitsByCity: Array<{ label: string; count: number }>;
    faceAggregate: { totalPunches: number; successRatePct: number; mismatchRatePct: number; retryRatePct: number; notEnrolledCount: number } | null;
  };
  leave: {
    usageByType: Array<{ name: string; days: number }>;
    usageByDepartment: Array<{ department: string; days: number }>;
    monthlyTrend: Array<{ month: string; paidDays: number; lopDays: number }>;
    encashmentLiabilityTotal: number;
    totalLopDays: number;
    compOff: { earnedDays: number; usedDays: number; expiredDays: number; availableDays: number };
    upcoming30DayAbsences: Array<{ date: string; empCode: string; employeeName: string; departmentName: string; dayValue: number }>;
  } | null;
  overtime: {
    approvedHours: number;
    approvedCost: number | null;
    overtimePctOfPayroll: number | null;
    pendingApprovalsCount: number;
    monthlyLimitHours: number;
    employeesOverLimit: Array<{ empCode: string; employeeName: string; hours: number }>;
    byEmployee: Array<{ empCode: string; employeeName: string; departmentName: string; hours: number; cost: number | null; pendingHours: number }>;
  };
  payrollCost: {
    reconciliation: { reconciled: boolean; difference: number };
    currentRun: { month: number; year: number; status: string; isProvisional: boolean; employeeCount: number; totalGross: number; totalDeductions: number; totalNetPay: number; totalEmployerCost: number; totalCtcCost: number; costPerEmployee: number; budgetMonthly: number; budgetVariance: number; momVariance: { absoluteDiff: number; pctChange: number; direction: string } } | null;
    byDepartment: Array<{ department: string; gross: number; employerCost: number; ctc: number; count: number }>;
    salaryBands: Array<{ band: string; count: number }>;
    componentTotals: { basic: number; hra: number; allowances: number; overtime: number; incentives: number; reimbursements: number; pfEmployee: number; esiEmployee: number; pt: number; tds: number } | null;
    monthlySeries: Array<{ period: string; gross: number; net: number; ctc: number }>;
    employeeWise: Array<{ empCode: string | null; employeeName: string | null; departmentName: string; grossEarnings: number; totalDeductions: number; employerCost: number; netPay: number }>;
  } | null;
  expenses: {
    claimsCount: number;
    spendByCategory: Array<{ category: string; amount: number }>;
    spendByDepartment: Array<{ department: string; amount: number }>;
    budgetVsActual: Array<{ department: string; budget: number; actual: number }>;
    ageingBuckets: Array<{ bucket: string; amount: number }>;
    outstandingAdvancesTotal: number;
    outstandingAdvancesCount: number;
    flaggedCount: number;
    reducedOrRejectedCount: number;
  } | null;
  customReports: {
    allowedSources: string[];
    columnsBySource: Record<string, Array<{ key: string; label: string; type: string }>>;
    savedReports: Array<{ id: string; name: string; description: string | null; dataSource: string; columns: string[]; groupBy: string | null; sortBy: string | null; sortDir: string; chartType: string; visibility: string }>;
  };
  scheduledReports: {
    schedules: Array<{ id: string; name: string; reportKey: string; frequency: string; format: string; isActive: boolean; lastRunAt: string | null; nextRunAt: string | null; recentRuns: Array<{ id: string; status: string; rowCount: number; deliveredCount: number; skippedCount: number; ranAt: string }> }>;
    exportJobs: Array<{ id: string; reportKey: string; format: string; status: string; rowCount: number; fileName: string; createdAt: string }>;
  };
}
