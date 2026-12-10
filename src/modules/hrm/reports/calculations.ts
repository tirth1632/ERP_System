import { HrmRole } from "@prisma/client";

export type ReportPreset =
  | "THIS_MONTH"
  | "LAST_MONTH"
  | "THIS_QUARTER"
  | "THIS_FY"
  | "LAST_FY"
  | "CUSTOM";

export type ReportTabKey =
  | "OVERVIEW"
  | "HEADCOUNT"
  | "ATTRITION"
  | "ATTENDANCE"
  | "LEAVE"
  | "OVERTIME"
  | "PAYROLL_COST"
  | "EXPENSES"
  | "CUSTOM_REPORTS"
  | "SCHEDULED_REPORTS";

export type CustomReportDataSource =
  | "EMPLOYEES"
  | "ATTENDANCE"
  | "LEAVE"
  | "OVERTIME"
  | "PAYROLL_SUMMARY"
  | "EXPENSES";

export type ColumnSensitivity = "GENERAL" | "SALARY" | "DISCIPLINARY" | "HR_ONLY";

export interface CustomReportColumnDef {
  key: string;
  label: string;
  type: "string" | "number" | "date" | "boolean";
  sensitivity: ColumnSensitivity;
  aggregatable?: boolean;
}

export const METRIC_DEFINITIONS: Record<string, { label: string; formula: string; note?: string }> = {
  headcount: {
    label: "Active Headcount",
    formula: "Count of employees with status in [ACTIVE, ON_PROBATION, NOTICE_PERIOD, ON_LEAVE]",
  },
  attritionRate: {
    label: "Attrition Rate (%)",
    formula: "(Leavers in period / Average Headcount) x 100; Average Headcount = (Opening + Closing) / 2",
  },
  absenteeismPct: {
    label: "Absenteeism (%)",
    formula: "(Absent Days / Scheduled Working Days) x 100",
  },
  punctualityPct: {
    label: "Punctuality (%)",
    formula: "((Present + Half-Day Non-Late Days) / Total Present Days) x 100",
  },
  payrollCost: {
    label: "Total Payroll Cost (CTC)",
    formula: "Sum of Gross Earnings + Employer Contributions (EPF + EPS + EDLI + ESIC) from Payroll Runs",
  },
  overtimeCost: {
    label: "Approved Overtime Cost",
    formula: "Sum of (Approved OT Hours x Hourly Rate x Shift Multiplier) across approved OT records",
  },
  overtimePctPayroll: {
    label: "Overtime % of Payroll",
    formula: "(Approved Overtime Cost / Total Payroll Gross) x 100",
  },
  costPerEmployee: {
    label: "Payroll Cost per Employee",
    formula: "Total Payroll Cost / Paid Employee Count in Run (or Active Headcount if run pending)",
  },
  leaveEncashmentLiability: {
    label: "Earned Leave Encashment Liability",
    formula: "Sum over employees of min(Available Earned Leave, Max Encashable Cap) x (Monthly Basic / 26)",
  },
};

export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function resolveReportDateRange(
  preset: ReportPreset,
  referenceNow = new Date(),
  customFrom?: string,
  customTo?: string
): {
  from: Date;
  to: Date;
  prevFrom: Date;
  prevTo: Date;
  label: string;
} {
  const y = referenceNow.getUTCFullYear();
  const m = referenceNow.getUTCMonth(); // 0-11

  let from: Date;
  let to: Date;
  let label = "";

  switch (preset) {
    case "LAST_MONTH": {
      from = new Date(Date.UTC(y, m - 1, 1));
      to = new Date(Date.UTC(y, m, 0, 23, 59, 59, 999));
      label = `${from.toLocaleString("en-US", { month: "short", timeZone: "UTC" })} ${from.getUTCFullYear()}`;
      break;
    }
    case "THIS_QUARTER": {
      const qStartMonth = Math.floor(m / 3) * 3;
      from = new Date(Date.UTC(y, qStartMonth, 1));
      to = new Date(Date.UTC(y, qStartMonth + 3, 0, 23, 59, 59, 999));
      label = `Q${Math.floor(qStartMonth / 3) + 1} ${y}`;
      break;
    }
    case "THIS_FY": {
      const fyStartYear = m >= 3 ? y : y - 1;
      from = new Date(Date.UTC(fyStartYear, 3, 1));
      to = new Date(Date.UTC(fyStartYear + 1, 2, 31, 23, 59, 59, 999));
      label = `FY ${fyStartYear}-${String(fyStartYear + 1).slice(-2)}`;
      break;
    }
    case "LAST_FY": {
      const fyStartYear = (m >= 3 ? y : y - 1) - 1;
      from = new Date(Date.UTC(fyStartYear, 3, 1));
      to = new Date(Date.UTC(fyStartYear + 1, 2, 31, 23, 59, 59, 999));
      label = `FY ${fyStartYear}-${String(fyStartYear + 1).slice(-2)}`;
      break;
    }
    case "CUSTOM": {
      from = customFrom ? new Date(`${customFrom.slice(0, 10)}T00:00:00Z`) : new Date(Date.UTC(y, m, 1));
      to = customTo
        ? new Date(`${customTo.slice(0, 10)}T23:59:59.999Z`)
        : new Date(Date.UTC(y, m + 1, 0, 23, 59, 59, 999));
      if (to < from) to = new Date(from.getTime() + 86_400_000 - 1);
      label = `${from.toISOString().slice(0, 10)} to ${to.toISOString().slice(0, 10)}`;
      break;
    }
    case "THIS_MONTH":
    default: {
      from = new Date(Date.UTC(y, m, 1));
      to = new Date(Date.UTC(y, m + 1, 0, 23, 59, 59, 999));
      label = `${from.toLocaleString("en-US", { month: "short", timeZone: "UTC" })} ${from.getUTCFullYear()}`;
      break;
    }
  }

  const spanMs = Math.max(86_400_000, to.getTime() - from.getTime() + 1);
  const prevTo = new Date(from.getTime() - 1);
  const prevFrom = new Date(from.getTime() - spanMs);

  return { from, to, prevFrom, prevTo, label };
}

export function computeAverageHeadcount(openingHeadcount: number, closingHeadcount: number): number {
  return round2(Math.max(0, openingHeadcount + closingHeadcount) / 2);
}

export function computeAttritionRate(params: {
  leaversCount: number;
  openingHeadcount: number;
  closingHeadcount: number;
  annualizeMonths?: number;
}): {
  averageHeadcount: number;
  attritionRatePct: number;
  annualizedRatePct: number;
} {
  const avg = computeAverageHeadcount(params.openingHeadcount, params.closingHeadcount);
  if (avg <= 0 || params.leaversCount <= 0) {
    return { averageHeadcount: avg, attritionRatePct: 0, annualizedRatePct: 0 };
  }
  const periodRate = round2((params.leaversCount / avg) * 100);
  const factor = params.annualizeMonths && params.annualizeMonths > 0 ? 12 / params.annualizeMonths : 1;
  return {
    averageHeadcount: avg,
    attritionRatePct: periodRate,
    annualizedRatePct: round2(periodRate * factor),
  };
}

export function computeAbsenteeismPct(absentDays: number, scheduledWorkingDays: number): number {
  if (scheduledWorkingDays <= 0 || absentDays <= 0) return 0;
  return round2(Math.min(100, (absentDays / scheduledWorkingDays) * 100));
}

export function computePunctualityPct(onTimePresentDays: number, totalPresentDays: number): number {
  if (totalPresentDays <= 0) return 100;
  return round2(Math.max(0, Math.min(100, (onTimePresentDays / totalPresentDays) * 100)));
}

export function classifyTenureBand(joiningDate: Date, asOfDate = new Date()): "< 1 yr" | "1-2 yrs" | "2-5 yrs" | "5+ yrs" {
  const years = (asOfDate.getTime() - joiningDate.getTime()) / (365.25 * 86_400_000);
  if (years < 1) return "< 1 yr";
  if (years < 2) return "1-2 yrs";
  if (years < 5) return "2-5 yrs";
  return "5+ yrs";
}

export function classifyAgeBand(
  dateOfBirth: Date | null | undefined,
  asOfDate = new Date()
): "< 25" | "25-34" | "35-44" | "45+" | "Unspecified" {
  if (!dateOfBirth) return "Unspecified";
  const age = (asOfDate.getTime() - dateOfBirth.getTime()) / (365.25 * 86_400_000);
  if (age < 25) return "< 25";
  if (age < 35) return "25-34";
  if (age < 45) return "35-44";
  return "45+";
}

export function classifySalaryBand(monthlyGross: number): "< 20k" | "20k-35k" | "35k-60k" | "60k+" {
  if (monthlyGross < 20000) return "< 20k";
  if (monthlyGross < 35000) return "20k-35k";
  if (monthlyGross < 60000) return "35k-60k";
  return "60k+";
}

export function computeMomVariance(currentValue: number, previousValue: number): {
  absoluteDiff: number;
  pctChange: number;
  direction: "UP" | "DOWN" | "FLAT";
} {
  const absoluteDiff = round2(currentValue - previousValue);
  const pctChange =
    previousValue === 0
      ? currentValue === 0
        ? 0
        : 100
      : round2(((currentValue - previousValue) / Math.abs(previousValue)) * 100);
  const direction = absoluteDiff > 0.01 ? "UP" : absoluteDiff < -0.01 ? "DOWN" : "FLAT";
  return { absoluteDiff, pctChange, direction };
}

export function computeOvertimePctOfPayroll(overtimeCost: number, totalPayrollGross: number): number {
  if (totalPayrollGross <= 0 || overtimeCost <= 0) return 0;
  return round2((overtimeCost / totalPayrollGross) * 100);
}

export function computeCostPerEmployee(totalCost: number, employeeCount: number): number {
  if (employeeCount <= 0) return 0;
  return round2(totalCost / employeeCount);
}

export interface GroupBreakdownItem {
  label: string;
  count: number;
  suppressed?: boolean;
  extra?: Record<string, number | string>;
}

/**
 * Enforces minimum group-size suppression (default 5) for anonymised analytics (e.g. exit interviews).
 * Groups below minGroupSize have their detail suppressed so individuals cannot be re-identified.
 */
export function applyMinimumGroupSizeSuppression(
  groups: GroupBreakdownItem[],
  minGroupSize = 5
): Array<GroupBreakdownItem & { suppressed: boolean }> {
  const safeMin = Math.max(1, Math.floor(minGroupSize));
  return groups.map((g) => {
    const tooSmall = g.count > 0 && g.count < safeMin;
    if (tooSmall) {
      return {
        label: `${g.label} (< ${safeMin} — Suppressed)`,
        count: 0,
        suppressed: true,
        extra: undefined,
      };
    }
    return {
      ...g,
      suppressed: false,
    };
  });
}

export function checkReportReconciliation(params: {
  reportTotal: number;
  sourceTotal: number;
  tolerance?: number;
}): { reconciled: boolean; difference: number } {
  const tol = params.tolerance ?? 1;
  const difference = round2(params.reportTotal - params.sourceTotal);
  return {
    reconciled: Math.abs(difference) <= tol,
    difference,
  };
}

// ==========================================
// RBAC & TEAM SCOPE HELPERS (SERVER-ENFORCED)
// ==========================================

export function getAllowedReportTabsForRole(hrmRole: HrmRole): ReportTabKey[] {
  if (hrmRole === HrmRole.HR_ADMIN) {
    return [
      "OVERVIEW",
      "HEADCOUNT",
      "ATTRITION",
      "ATTENDANCE",
      "LEAVE",
      "OVERTIME",
      "PAYROLL_COST",
      "EXPENSES",
      "CUSTOM_REPORTS",
      "SCHEDULED_REPORTS",
    ];
  }
  if (hrmRole === HrmRole.ACCOUNTANT) {
    return [
      "OVERVIEW",
      "PAYROLL_COST",
      "EXPENSES",
      "CUSTOM_REPORTS",
      "SCHEDULED_REPORTS",
    ];
  }
  if (hrmRole === HrmRole.MANAGER) {
    return [
      "OVERVIEW",
      "HEADCOUNT",
      "ATTENDANCE",
      "LEAVE",
      "OVERTIME",
      "CUSTOM_REPORTS",
      "SCHEDULED_REPORTS",
    ];
  }
  // Regular EMPLOYEE cannot access company-wide Reports tab
  return [];
}

export function canActorViewReportTab(hrmRole: HrmRole, tab: ReportTabKey): boolean {
  return getAllowedReportTabsForRole(hrmRole).includes(tab);
}

export function filterRecordsByActorScope<
  T extends { employeeId?: string | null; reportingManagerId?: string | null }
>(rows: T[], params: { hrmRole: HrmRole; actorEmployeeId: string | null }): T[] {
  if (params.hrmRole === HrmRole.HR_ADMIN || params.hrmRole === HrmRole.ACCOUNTANT) {
    return rows;
  }
  if (params.hrmRole === HrmRole.MANAGER && params.actorEmployeeId) {
    return rows.filter(
      (r) => r.employeeId === params.actorEmployeeId || r.reportingManagerId === params.actorEmployeeId
    );
  }
  return [];
}

// ==========================================
// CUSTOM REPORT COLUMN WHITELIST (NO RAW SQL)
// ==========================================

export const CUSTOM_REPORT_WHITELIST: Record<CustomReportDataSource, CustomReportColumnDef[]> = {
  EMPLOYEES: [
    { key: "empCode", label: "Employee Code", type: "string", sensitivity: "GENERAL" },
    { key: "fullName", label: "Employee Name", type: "string", sensitivity: "GENERAL" },
    { key: "departmentName", label: "Department", type: "string", sensitivity: "GENERAL" },
    { key: "locationName", label: "Location", type: "string", sensitivity: "GENERAL" },
    { key: "employmentType", label: "Employment Type", type: "string", sensitivity: "GENERAL" },
    { key: "grade", label: "Grade", type: "string", sensitivity: "GENERAL" },
    { key: "status", label: "Status", type: "string", sensitivity: "GENERAL" },
    { key: "tenureBand", label: "Tenure Band", type: "string", sensitivity: "GENERAL" },
    { key: "joiningDate", label: "Joining Date", type: "date", sensitivity: "GENERAL" },
    { key: "grossMonthly", label: "Monthly Gross (INR)", type: "number", sensitivity: "SALARY", aggregatable: true },
  ],
  ATTENDANCE: [
    { key: "date", label: "Date", type: "date", sensitivity: "GENERAL" },
    { key: "empCode", label: "Emp Code", type: "string", sensitivity: "GENERAL" },
    { key: "employeeName", label: "Employee Name", type: "string", sensitivity: "GENERAL" },
    { key: "departmentName", label: "Department", type: "string", sensitivity: "GENERAL" },
    { key: "status", label: "Status", type: "string", sensitivity: "GENERAL" },
    { key: "isLate", label: "Late?", type: "boolean", sensitivity: "GENERAL" },
    { key: "workHours", label: "Work Hours", type: "number", sensitivity: "GENERAL", aggregatable: true },
    { key: "hasOpenFlag", label: "Open Flag?", type: "boolean", sensitivity: "GENERAL" },
  ],
  LEAVE: [
    { key: "empCode", label: "Emp Code", type: "string", sensitivity: "GENERAL" },
    { key: "employeeName", label: "Employee Name", type: "string", sensitivity: "GENERAL" },
    { key: "departmentName", label: "Department", type: "string", sensitivity: "GENERAL" },
    { key: "leaveType", label: "Leave Type", type: "string", sensitivity: "GENERAL" },
    { key: "days", label: "Days", type: "number", sensitivity: "GENERAL", aggregatable: true },
    { key: "status", label: "Status", type: "string", sensitivity: "GENERAL" },
    { key: "fromDate", label: "From Date", type: "date", sensitivity: "GENERAL" },
  ],
  OVERTIME: [
    { key: "date", label: "Date", type: "date", sensitivity: "GENERAL" },
    { key: "empCode", label: "Emp Code", type: "string", sensitivity: "GENERAL" },
    { key: "employeeName", label: "Employee Name", type: "string", sensitivity: "GENERAL" },
    { key: "departmentName", label: "Department", type: "string", sensitivity: "GENERAL" },
    { key: "shiftName", label: "Shift", type: "string", sensitivity: "GENERAL" },
    { key: "overtimeHours", label: "OT Hours", type: "number", sensitivity: "GENERAL", aggregatable: true },
    { key: "overtimeApproved", label: "Approved?", type: "boolean", sensitivity: "GENERAL" },
    { key: "estimatedCost", label: "OT Cost (INR)", type: "number", sensitivity: "SALARY", aggregatable: true },
  ],
  PAYROLL_SUMMARY: [
    { key: "period", label: "Month-Year", type: "string", sensitivity: "SALARY" },
    { key: "empCode", label: "Emp Code", type: "string", sensitivity: "SALARY" },
    { key: "employeeName", label: "Employee Name", type: "string", sensitivity: "SALARY" },
    { key: "departmentName", label: "Department", type: "string", sensitivity: "SALARY" },
    { key: "grossEarnings", label: "Gross Earnings", type: "number", sensitivity: "SALARY", aggregatable: true },
    { key: "totalDeductions", label: "Deductions", type: "number", sensitivity: "SALARY", aggregatable: true },
    { key: "netPay", label: "Net Pay", type: "number", sensitivity: "SALARY", aggregatable: true },
    { key: "employerCost", label: "Employer PF/ESI", type: "number", sensitivity: "SALARY", aggregatable: true },
    { key: "runStatus", label: "Run Status", type: "string", sensitivity: "SALARY" },
  ],
  EXPENSES: [
    { key: "claimNumber", label: "Claim #", type: "string", sensitivity: "GENERAL" },
    { key: "empCode", label: "Emp Code", type: "string", sensitivity: "GENERAL" },
    { key: "employeeName", label: "Employee Name", type: "string", sensitivity: "GENERAL" },
    { key: "departmentName", label: "Department", type: "string", sensitivity: "GENERAL" },
    { key: "category", label: "Category", type: "string", sensitivity: "GENERAL" },
    { key: "amount", label: "Claimed Amount", type: "number", sensitivity: "GENERAL", aggregatable: true },
    { key: "approvedAmount", label: "Approved Amount", type: "number", sensitivity: "GENERAL", aggregatable: true },
    { key: "status", label: "Status", type: "string", sensitivity: "GENERAL" },
  ],
};

export function getAllowedCustomReportColumns(
  dataSource: CustomReportDataSource,
  hrmRole: HrmRole
): CustomReportColumnDef[] {
  const cols = CUSTOM_REPORT_WHITELIST[dataSource] ?? [];
  return cols.filter((c) => {
    if (hrmRole === HrmRole.HR_ADMIN) return true;
    if (hrmRole === HrmRole.ACCOUNTANT) {
      return c.sensitivity === "GENERAL" || c.sensitivity === "SALARY";
    }
    if (hrmRole === HrmRole.MANAGER) {
      return c.sensitivity === "GENERAL";
    }
    return false;
  });
}

export function projectCustomReportRows(params: {
  dataSource: CustomReportDataSource;
  hrmRole: HrmRole;
  requestedColumns: string[];
  rows: Array<Record<string, unknown>>;
  sortBy?: string;
  sortDir?: "asc" | "desc";
  groupBy?: string;
}): {
  columns: CustomReportColumnDef[];
  rows: Array<Record<string, unknown>>;
  groupedSummary: Array<{ group: string; count: number; totalMetric: number }>;
} {
  const allowedCols = getAllowedCustomReportColumns(params.dataSource, params.hrmRole);
  const allowedSet = new Set(allowedCols.map((c) => c.key));

  const selectedCols =
    params.requestedColumns.length > 0
      ? allowedCols.filter((c) => params.requestedColumns.includes(c.key))
      : allowedCols;

  const finalCols = selectedCols.length > 0 ? selectedCols : allowedCols;

  const projected = params.rows.map((row) => {
    const out: Record<string, unknown> = {};
    for (const col of finalCols) {
      out[col.key] = row[col.key] ?? null;
    }
    return out;
  });

  if (params.sortBy && allowedSet.has(params.sortBy)) {
    const dir = params.sortDir === "asc" ? 1 : -1;
    const key = params.sortBy;
    projected.sort((a, b) => {
      const av = a[key];
      const bv = b[key];
      if (typeof av === "number" && typeof bv === "number") return (av - bv) * dir;
      return String(av ?? "").localeCompare(String(bv ?? "")) * dir;
    });
  }

  const groupedSummary: Array<{ group: string; count: number; totalMetric: number }> = [];
  if (params.groupBy && allowedSet.has(params.groupBy)) {
    const numCol = finalCols.find((c) => c.aggregatable && c.type === "number")?.key;
    const map = new Map<string, { count: number; totalMetric: number }>();
    for (const r of projected) {
      const gKey = String(r[params.groupBy] ?? "Unspecified");
      const prev = map.get(gKey) ?? { count: 0, totalMetric: 0 };
      prev.count += 1;
      if (numCol) prev.totalMetric = round2(prev.totalMetric + Number(r[numCol] ?? 0));
      map.set(gKey, prev);
    }
    for (const [group, v] of map.entries()) {
      groupedSummary.push({ group, count: v.count, totalMetric: v.totalMetric });
    }
  }

  return { columns: finalCols, rows: projected, groupedSummary };
}
