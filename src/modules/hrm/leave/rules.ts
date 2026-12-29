import {
  ApprovalStatus,
  EmployeeGroup,
  EmployeeStatus,
  EmploymentType,
  HrmRole,
  LeaveType,
  PayrollRunStatus,
} from "@prisma/client";
import { getIstDateOnlyUtc, getIstDateParts, isWeeklyOff, ShiftRule } from "@/modules/hrm/services/shift-attendance.service";

export type DayPart = "FULL" | "FIRST_HALF" | "SECOND_HALF";

export const LEAVE_REJECTION_REASONS = [
  { code: "TEAM_UNDERSTAFFED", label: "Insufficient team / shift staffing on requested dates" },
  { code: "PEAK_OPERATIONS", label: "Critical plant production or sales dispatch window" },
  { code: "NO_SUPPORTING_DOCUMENT", label: "Required supporting / medical document missing" },
  { code: "NOTICE_PERIOD_NOT_MET", label: "Minimum advance notice requirement not met" },
  { code: "INSUFFICIENT_BALANCE", label: "Insufficient leave balance and LOP not approved" },
  { code: "OVERLAPPING_SCHEDULE", label: "Conflicts with scheduled client/project handover" },
  { code: "OTHER", label: "Other (specified in comment)" },
] as const;

export const DEFAULT_WEEKLY_OFF_SHIFT: ShiftRule = {
  startTime: "09:30",
  endTime: "18:30",
  graceMinutes: 15,
  halfDayHours: 4.5,
  fullDayHours: 8.5,
  weeklyOffDays: [0],
  secondFourthSatOff: true,
  overtimeEligible: false,
  overtimeMultiplier: 1.0,
};

export function roundHalf(val: number): number {
  return Math.round(val * 2) / 2;
}

export function roundTwo(val: number): number {
  return Math.round(val * 100) / 100;
}

/**
 * Parse a YYYY-MM-DD date string or Date into a UTC midnight Date.
 */
export function toUtcDateOnly(input: Date | string): Date {
  if (typeof input === "string") {
    const clean = input.trim().slice(0, 10);
    const [y, m, d] = clean.split("-").map(Number);
    return new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  }
  return new Date(Date.UTC(input.getUTCFullYear(), input.getUTCMonth(), input.getUTCDate()));
}

export function formatDateIso(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/**
 * Return Indian Financial Year (1 April to 31 March), e.g. "2026-27".
 */
export function getFinancialYearForDate(date: Date | string = new Date()): string {
  let y: number;
  let m: number;
  if (typeof date === "string") {
    const dt = toUtcDateOnly(date);
    y = dt.getUTCFullYear();
    m = dt.getUTCMonth();
  } else {
    // Check if already UTC midnight or arbitrary timestamp in IST
    const parts = getIstDateParts(date);
    y = parts.year;
    m = parts.month;
  }
  const startYear = m >= 3 ? y : y - 1;
  return `${startYear}-${String(startYear + 1).slice(-2)}`;
}

export function getFyBounds(fyYear: string): {
  start: Date;
  end: Date;
  startYear: number;
  endYear: number;
} {
  const startYear = Number(fyYear.split("-")[0]);
  const endYear = startYear + 1;
  return {
    start: new Date(Date.UTC(startYear, 3, 1)),
    end: new Date(Date.UTC(endYear, 2, 31)),
    startYear,
    endYear,
  };
}

export function getNextFyYear(fyYear: string): string {
  const startYear = Number(fyYear.split("-")[0]) + 1;
  return `${startYear}-${String(startYear + 1).slice(-2)}`;
}

const MONTH_FULL_NAMES = [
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

/**
 * Return Monthly Leave Cycle key "YYYY-MM" in IST, e.g. "2026-12".
 */
export function getLeaveMonthKeyForDate(date: Date | string = new Date()): string {
  if (typeof date === "string") {
    if (/^\d{4}-\d{2}$/.test(date.trim())) return date.trim();
    const dt = toUtcDateOnly(date);
    return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}`;
  }
  const parts = getIstDateParts(date);
  return `${parts.year}-${String(parts.month + 1).padStart(2, "0")}`;
}

export function getLeaveMonthBounds(monthKey: string): {
  start: Date;
  end: Date;
  year: number;
  month: number;
  label: string;
} {
  if (!/^\d{4}-\d{2}$/.test(monthKey)) {
    const fy = getFyBounds(monthKey);
    return {
      start: fy.start,
      end: fy.end,
      year: fy.startYear,
      month: 4,
      label: `FY ${monthKey}`,
    };
  }
  const [yStr, mStr] = monthKey.split("-");
  const year = Number(yStr);
  const month = Number(mStr);
  return {
    start: new Date(Date.UTC(year, month - 1, 1)),
    end: new Date(Date.UTC(year, month, 0)),
    year,
    month,
    label: `${MONTH_FULL_NAMES[month - 1] ?? mStr} ${year}`,
  };
}

export function getPrevLeaveMonthKey(monthKey: string): string {
  const { year, month } = getLeaveMonthBounds(monthKey);
  const d = new Date(Date.UTC(year, month - 2, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function getNextLeaveMonthKey(monthKey: string): string {
  const { year, month } = getLeaveMonthBounds(monthKey);
  const d = new Date(Date.UTC(year, month, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/**
 * Compute monthly leave allocation for a policy in a specific YYYY-MM cycle, pro-rated for mid-month joiners.
 */
export function calculateMonthlyQuotaAllocation(params: {
  yearlyQuota: number;
  accrualPerMonth: number;
  joiningDate: Date | string;
  monthKey: string;
  proRataEnabled: boolean;
}): {
  quota: number;
  isProRated: boolean;
} {
  const baseMonthly =
    params.accrualPerMonth > 0
      ? Math.round(Number(params.accrualPerMonth))
      : params.yearlyQuota > 0
      ? Math.max(1, Math.round(params.yearlyQuota / 12))
      : 0;
  if (baseMonthly <= 0) return { quota: 0, isProRated: false };

  const { start, end } = getLeaveMonthBounds(params.monthKey);
  const join = toUtcDateOnly(params.joiningDate);
  if (join.getTime() > end.getTime()) return { quota: 0, isProRated: true };
  if (!params.proRataEnabled || join.getTime() <= start.getTime()) {
    return { quota: baseMonthly, isProRated: false };
  }

  const dayOfMonth = join.getUTCDate();
  if (dayOfMonth <= 15) {
    return { quota: baseMonthly, isProRated: false };
  }
  if (dayOfMonth <= 25) {
    return { quota: Math.floor(baseMonthly * 0.5), isProRated: true };
  }
  return { quota: 0, isProRated: true };
}

/**
 * Month-end rollover math for closing a YYYY-MM cycle into next YYYY-MM.
 */
export function computeMonthEndRollover(params: {
  availableClosing: number;
  carryForwardMax: number;
  encashmentAllowed: boolean;
  encashmentMax: number;
  processEncashment: boolean;
  nextMonthQuota: number;
}) {
  const closingAvailable = roundTwo(Math.max(0, params.availableClosing));
  const cfCap = Math.max(0, params.carryForwardMax);
  const carriedForward = roundTwo(Math.min(closingAvailable, cfCap));
  const excess = roundTwo(Math.max(0, closingAvailable - carriedForward));

  let encashed = 0;
  if (params.processEncashment && params.encashmentAllowed && excess > 0) {
    const cap = params.encashmentMax > 0 ? params.encashmentMax : excess;
    encashed = roundTwo(Math.min(excess, cap));
  }
  const lapsed = roundTwo(Math.max(0, excess - encashed));
  const nextOpening = carriedForward;
  const nextAllocated = roundTwo(Math.max(0, params.nextMonthQuota));
  const nextAvailable = roundTwo(nextOpening + nextAllocated);

  return {
    closingAvailable,
    carriedForward,
    encashed,
    lapsed,
    nextOpening,
    nextAllocated,
    nextAvailable,
  };
}

/**
 * Compute pro-rata quota for mid-FY joiners (1 April - 31 March), rounded to nearest 0.5 day.
 */
export function calculateProRataQuota(params: {
  yearlyQuota: number;
  joiningDate: Date | string;
  fyYear: string;
  proRataEnabled: boolean;
}): {
  quota: number;
  isProRated: boolean;
  eligibleMonths: number;
} {
  const { yearlyQuota, proRataEnabled, fyYear } = params;
  if (yearlyQuota <= 0) {
    return { quota: 0, isProRated: false, eligibleMonths: 12 };
  }
  const join = toUtcDateOnly(params.joiningDate);
  const { start, end } = getFyBounds(fyYear);

  if (join.getTime() > end.getTime()) {
    return { quota: 0, isProRated: true, eligibleMonths: 0 };
  }
  if (!proRataEnabled || join.getTime() <= start.getTime()) {
    return { quota: roundHalf(yearlyQuota), isProRated: false, eligibleMonths: 12 };
  }

  // Month index relative to April (Apr=0 ... Mar=11)
  const fyMonthIdx = (join.getUTCMonth() - 3 + 12) % 12;
  const fullRemainingMonths = 12 - fyMonthIdx;
  const joinDay = join.getUTCDate();
  // Joining after 15th counts 0.5 month for joining month
  const eligibleMonths = joinDay <= 15 ? fullRemainingMonths : Math.max(0.5, fullRemainingMonths - 0.5);
  const raw = (yearlyQuota * eligibleMonths) / 12;
  return {
    quota: Math.min(roundHalf(yearlyQuota), roundHalf(raw)),
    isProRated: true,
    eligibleMonths,
  };
}

export interface LeaveBreakdownDay {
  date: string;
  dateObj: Date;
  dayPart: DayPart | "NONE";
  dayValue: number;
  isCounted: boolean;
  nonCountedReason: "WEEKLY_OFF" | "HOLIDAY" | "SANDWICH_COUNTED" | null;
  holidayName: string | null;
}

export interface LeaveBreakdownResult {
  valid: boolean;
  error?: string;
  calendarDays: number;
  workingDays: number;
  sandwichDays: number;
  totalDeductibleDays: number;
  isHalfDay: boolean;
  halfDaySession: "FIRST_HALF" | "SECOND_HALF" | null;
  days: LeaveBreakdownDay[];
}

/**
 * Pure day-by-day leave duration calculation with half-days, holidays, weekly offs, and configurable sandwich rule.
 */
export function calculateLeaveDaysBreakdown(params: {
  fromDate: Date | string;
  toDate: Date | string;
  fromDayPart?: DayPart;
  toDayPart?: DayPart;
  allowHalfDay: boolean;
  countSandwichDays: boolean;
  weeklyOffDays: number[];
  secondFourthSatOff: boolean;
  holidayDates: Map<string, string>; // "YYYY-MM-DD" -> Holiday name
}): LeaveBreakdownResult {
  const from = toUtcDateOnly(params.fromDate);
  const to = toUtcDateOnly(params.toDate);
  const fromPart: DayPart = params.fromDayPart ?? "FULL";
  const toPart: DayPart = params.toDayPart ?? (from.getTime() === to.getTime() ? fromPart : "FULL");

  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
    return {
      valid: false,
      error: "Invalid from or to date.",
      calendarDays: 0,
      workingDays: 0,
      sandwichDays: 0,
      totalDeductibleDays: 0,
      isHalfDay: false,
      halfDaySession: null,
      days: [],
    };
  }

  if (to.getTime() < from.getTime()) {
    return {
      valid: false,
      error: "To date cannot be earlier than From date.",
      calendarDays: 0,
      workingDays: 0,
      sandwichDays: 0,
      totalDeductibleDays: 0,
      isHalfDay: false,
      halfDaySession: null,
      days: [],
    };
  }

  const isSingleDay = from.getTime() === to.getTime();
  if (!params.allowHalfDay && (fromPart !== "FULL" || (!isSingleDay && toPart !== "FULL"))) {
    return {
      valid: false,
      error: "Half-day leave is not allowed for this leave type.",
      calendarDays: 0,
      workingDays: 0,
      sandwichDays: 0,
      totalDeductibleDays: 0,
      isHalfDay: false,
      halfDaySession: null,
      days: [],
    };
  }

  if (isSingleDay && fromPart !== toPart && toPart !== "FULL") {
    return {
      valid: false,
      error: "Single-day leave cannot specify conflicting start and end day halves.",
      calendarDays: 0,
      workingDays: 0,
      sandwichDays: 0,
      totalDeductibleDays: 0,
      isHalfDay: false,
      halfDaySession: null,
      days: [],
    };
  }

  if (!isSingleDay && fromPart === "FIRST_HALF") {
    return {
      valid: false,
      error: "On multi-day leave, the start date can only be Full Day or Second Half.",
      calendarDays: 0,
      workingDays: 0,
      sandwichDays: 0,
      totalDeductibleDays: 0,
      isHalfDay: false,
      halfDaySession: null,
      days: [],
    };
  }

  if (!isSingleDay && toPart === "SECOND_HALF") {
    return {
      valid: false,
      error: "On multi-day leave, the end date can only be Full Day or First Half.",
      calendarDays: 0,
      workingDays: 0,
      sandwichDays: 0,
      totalDeductibleDays: 0,
      isHalfDay: false,
      halfDaySession: null,
      days: [],
    };
  }

  const shiftRule: ShiftRule = {
    ...DEFAULT_WEEKLY_OFF_SHIFT,
    weeklyOffDays: params.weeklyOffDays,
    secondFourthSatOff: params.secondFourthSatOff,
  };

  // Enumerate all calendar dates
  const rawDays: Array<{
    date: string;
    dateObj: Date;
    requestedPart: DayPart;
    isHoliday: boolean;
    holidayName: string | null;
    isWeeklyOffDay: boolean;
    isWorkingDay: boolean;
  }> = [];

  const totalCalendarCount = Math.round((to.getTime() - from.getTime()) / 86_400_000) + 1;
  if (totalCalendarCount > 180) {
    return {
      valid: false,
      error: "Single leave request cannot exceed 180 calendar days.",
      calendarDays: totalCalendarCount,
      workingDays: 0,
      sandwichDays: 0,
      totalDeductibleDays: 0,
      isHalfDay: false,
      halfDaySession: null,
      days: [],
    };
  }

  for (let i = 0; i < totalCalendarCount; i++) {
    const cur = new Date(from.getTime() + i * 86_400_000);
    const iso = formatDateIso(cur);
    const holidayName = params.holidayDates.get(iso) ?? null;
    const isHoliday = Boolean(holidayName);
    // Check weekly off using UTC midnight shifted safely to noon UTC -> IST same calendar date
    const istSample = new Date(Date.UTC(cur.getUTCFullYear(), cur.getUTCMonth(), cur.getUTCDate(), 6, 30));
    const isWeeklyOffDay = !isHoliday && isWeeklyOff(istSample, shiftRule);

    const requestedPart: DayPart =
      isSingleDay
        ? fromPart
        : i === 0
        ? fromPart
        : i === totalCalendarCount - 1
        ? toPart
        : "FULL";

    rawDays.push({
      date: iso,
      dateObj: cur,
      requestedPart,
      isHoliday,
      holidayName,
      isWeeklyOffDay,
      isWorkingDay: !isHoliday && !isWeeklyOffDay,
    });
  }

  const firstWorkingIdx = rawDays.findIndex((d) => d.isWorkingDay);
  const lastWorkingIdx = rawDays.reduce((acc, d, idx) => (d.isWorkingDay ? idx : acc), -1);

  let workingDays = 0;
  let sandwichDays = 0;

  const days: LeaveBreakdownDay[] = rawDays.map((d, idx) => {
    if (d.isWorkingDay) {
      const val = d.requestedPart === "FULL" ? 1 : 0.5;
      workingDays = roundHalf(workingDays + val);
      return {
        date: d.date,
        dateObj: d.dateObj,
        dayPart: d.requestedPart,
        dayValue: val,
        isCounted: true,
        nonCountedReason: null,
        holidayName: null,
      };
    }

    // Weekly off or holiday strictly sandwiched between working leave days
    const isInBetween =
      firstWorkingIdx !== -1 &&
      lastWorkingIdx !== -1 &&
      idx > firstWorkingIdx &&
      idx < lastWorkingIdx;

    if (params.countSandwichDays && isInBetween) {
      sandwichDays += 1;
      return {
        date: d.date,
        dateObj: d.dateObj,
        dayPart: "FULL",
        dayValue: 1,
        isCounted: true,
        nonCountedReason: "SANDWICH_COUNTED",
        holidayName: d.holidayName,
      };
    }

    return {
      date: d.date,
      dateObj: d.dateObj,
      dayPart: "NONE",
      dayValue: 0,
      isCounted: false,
      nonCountedReason: d.isHoliday ? "HOLIDAY" : "WEEKLY_OFF",
      holidayName: d.holidayName,
    };
  });

  const totalDeductibleDays = roundHalf(workingDays + sandwichDays);
  const isHalfDay = isSingleDay && fromPart !== "FULL" && totalDeductibleDays === 0.5;
  const halfDaySession = isHalfDay ? (fromPart as "FIRST_HALF" | "SECOND_HALF") : null;

  return {
    valid: true,
    calendarDays: totalCalendarCount,
    workingDays,
    sandwichDays,
    totalDeductibleDays,
    isHalfDay,
    halfDaySession,
    days,
  };
}

/**
 * Validate employee eligibility against a LeavePolicy.
 */
export function validatePolicyEligibility(params: {
  policy: {
    name: string;
    isActive: boolean;
    effectiveFrom: Date;
    allowProbation: boolean;
    applicableGender: string;
    applicableEmploymentTypes: EmploymentType[] | string[];
  };
  employee: {
    status: EmployeeStatus;
    employmentType: EmploymentType;
    gender: string | null;
    probationEndDate: Date | null;
  };
  fromDate: Date;
}): { eligible: boolean; reason?: string } {
  const { policy, employee, fromDate } = params;
  if (!policy.isActive) {
    return { eligible: false, reason: `${policy.name} is currently inactive.` };
  }
  const effUtc = toUtcDateOnly(policy.effectiveFrom);
  if (fromDate.getTime() < effUtc.getTime()) {
    return {
      eligible: false,
      reason: `${policy.name} is effective from ${formatDateIso(effUtc)}.`,
    };
  }
  if (!policy.allowProbation) {
    const stillOnProbation =
      employee.status === EmployeeStatus.ON_PROBATION ||
      (employee.probationEndDate !== null &&
        toUtcDateOnly(employee.probationEndDate).getTime() > fromDate.getTime());
    if (stillOnProbation) {
      return {
        eligible: false,
        reason: `${policy.name} is not available during probation.`,
      };
    }
  }
  if (policy.applicableGender !== "ALL") {
    const empGender = (employee.gender || "").trim().toUpperCase();
    if (!empGender || empGender !== policy.applicableGender.toUpperCase()) {
      return {
        eligible: false,
        reason: `${policy.name} is only applicable to ${policy.applicableGender.toLowerCase()} employees.`,
      };
    }
  }
  if (
    Array.isArray(policy.applicableEmploymentTypes) &&
    policy.applicableEmploymentTypes.length > 0 &&
    !policy.applicableEmploymentTypes.includes(employee.employmentType)
  ) {
    return {
      eligible: false,
      reason: `${policy.name} is not applicable to ${employee.employmentType} employees.`,
    };
  }
  return { eligible: true };
}

/**
 * Check advance notice period, backdated leave window, max consecutive days, and medical/document requirement.
 */
export function validateLeaveConstraints(params: {
  fromDate: Date;
  now?: Date;
  totalDeductibleDays: number;
  minNoticeDays: number;
  maxConsecutiveDays: number;
  backdatedMaxDays: number;
  requiresDocument: boolean;
  documentRequiredAfterDays: number;
  hasAttachment: boolean;
}): {
  valid: boolean;
  errors: string[];
  warnings: string[];
  daysBack: number;
  isBackdated: boolean;
  requiresHrForBackdate: boolean;
} {
  const now = params.now ?? new Date();
  const todayIst = getIstDateOnlyUtc(now).getTime();
  const fromUtc = toUtcDateOnly(params.fromDate).getTime();
  const diffDays = Math.round((fromUtc - todayIst) / 86_400_000); // >0 future, <0 backdated
  const daysBack = diffDays < 0 ? Math.abs(diffDays) : 0;
  const isBackdated = daysBack > 0;
  const requiresHrForBackdate = daysBack > params.backdatedMaxDays;

  const errors: string[] = [];
  const warnings: string[] = [];

  if (params.totalDeductibleDays <= 0) {
    errors.push("Selected range has 0 deductible working days (holidays/weekly offs only).");
  }

  if (!isBackdated && params.minNoticeDays > 0 && diffDays < params.minNoticeDays) {
    errors.push(
      `Minimum advance notice of ${params.minNoticeDays} day(s) is required for this leave type.`
    );
  }

  if (requiresHrForBackdate) {
    warnings.push(
      `Backdated by ${daysBack} day(s) (exceeds ${params.backdatedMaxDays}-day standard window) — requires HR approval.`
    );
  }

  if (params.maxConsecutiveDays > 0 && params.totalDeductibleDays > params.maxConsecutiveDays) {
    errors.push(
      `Requested ${params.totalDeductibleDays} day(s) exceeds the maximum ${params.maxConsecutiveDays} consecutive days limit.`
    );
  }

  const docNeeded =
    params.requiresDocument ||
    (params.documentRequiredAfterDays > 0 &&
      params.totalDeductibleDays > params.documentRequiredAfterDays);
  if (docNeeded && !params.hasAttachment) {
    errors.push(
      params.documentRequiredAfterDays > 0
        ? `Supporting document is required when applying for more than ${params.documentRequiredAfterDays} day(s).`
        : "Supporting document attachment is required for this leave type."
    );
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    daysBack,
    isBackdated,
    requiresHrForBackdate,
  };
}

export interface SimpleLeaveSpan {
  id: string;
  fromDate: Date | string;
  toDate: Date | string;
  fromDayPart: string;
  toDayPart: string;
  isHalfDay?: boolean;
  halfDaySession?: string | null;
  status: ApprovalStatus;
  policyCode?: string;
  leaveType?: LeaveType;
}

/**
 * Check whether a candidate leave request overlaps any existing non-cancelled/non-rejected leave.
 * Supports non-overlapping same-day half days (FIRST_HALF vs SECOND_HALF).
 */
export function detectLeaveOverlap(
  candidate: {
    fromDate: Date | string;
    toDate: Date | string;
    fromDayPart: DayPart;
    toDayPart?: DayPart;
  },
  existingRequests: SimpleLeaveSpan[]
): SimpleLeaveSpan[] {
  const cFrom = toUtcDateOnly(candidate.fromDate).getTime();
  const cTo = toUtcDateOnly(candidate.toDate).getTime();
  const cFromPart = candidate.fromDayPart;
  const cToPart = candidate.toDayPart ?? (cFrom === cTo ? cFromPart : "FULL");

  return existingRequests.filter((ex) => {
    if (ex.status === ApprovalStatus.REJECTED || ex.status === ApprovalStatus.CANCELLED) {
      return false;
    }
    const eFrom = toUtcDateOnly(ex.fromDate).getTime();
    const eTo = toUtcDateOnly(ex.toDate).getTime();

    if (cTo < eFrom || cFrom > eTo) {
      return false;
    }

    // Exact same single day: allow FIRST_HALF + SECOND_HALF on opposite halves
    if (cFrom === cTo && eFrom === eTo && cFrom === eFrom) {
      const ePart = (ex.halfDaySession || ex.fromDayPart || "FULL") as DayPart;
      if (
        (cFromPart === "FIRST_HALF" && ePart === "SECOND_HALF") ||
        (cFromPart === "SECOND_HALF" && ePart === "FIRST_HALF")
      ) {
        return false;
      }
      return true;
    }

    // Candidate starts on existing end date: check boundary half-days
    if (cFrom === eTo) {
      const eEndPart = (ex.toDayPart || ex.halfDaySession || "FULL") as DayPart;
      if (cFromPart === "SECOND_HALF" && eEndPart === "FIRST_HALF") {
        return false;
      }
    }

    // Candidate ends on existing start date: check boundary half-days
    if (cTo === eFrom) {
      const eStartPart = (ex.fromDayPart || ex.halfDaySession || "FULL") as DayPart;
      if (cToPart === "FIRST_HALF" && eStartPart === "SECOND_HALF") {
        return false;
      }
    }

    return true;
  });
}

/**
 * Validate available balance & compute automatic conversion of excess days to Unpaid / LOP.
 */
export function computeBalanceAllocationAndLop(params: {
  isPaid: boolean;
  availableBalance: number;
  requestedDays: number;
  autoConvertExcessToUnpaid: boolean;
}): {
  allowed: boolean;
  paidDays: number;
  lopDays: number;
  balanceAfter: number;
  autoConverted: boolean;
  warning: string | null;
  error: string | null;
} {
  const req = roundHalf(params.requestedDays);
  const avail = roundHalf(Math.max(0, params.availableBalance));

  if (!params.isPaid) {
    return {
      allowed: true,
      paidDays: 0,
      lopDays: req,
      balanceAfter: avail,
      autoConverted: false,
      warning: `${req} day(s) of Unpaid Leave (unlimited) — salary for ${req} day(s) will be deducted (LOP) in payroll.`,
      error: null,
    };
  }

  if (avail >= req) {
    return {
      allowed: true,
      paidDays: req,
      lopDays: 0,
      balanceAfter: roundHalf(avail - req),
      autoConverted: false,
      warning: null,
      error: null,
    };
  }

  if (!params.autoConvertExcessToUnpaid) {
    return {
      allowed: false,
      paidDays: 0,
      lopDays: 0,
      balanceAfter: avail,
      autoConverted: false,
      warning: null,
      error: `Insufficient balance: requested ${req} day(s) but only ${avail} day(s) available.`,
    };
  }

  const paidDays = avail;
  const lopDays = roundHalf(req - paidDays);
  return {
    allowed: true,
    paidDays,
    lopDays,
    balanceAfter: 0,
    autoConverted: true,
    warning: `Insufficient paid balance (${avail}d available): ${paidDays}d paid + ${lopDays}d auto-converted to Loss of Pay (Unpaid).`,
    error: null,
  };
}

export function isPayrollMonthLocked(
  payrollRun: { status: PayrollRunStatus; lockedAt?: Date | null } | null | undefined
): boolean {
  if (!payrollRun) return false;
  return (
    payrollRun.status === PayrollRunStatus.LOCKED ||
    payrollRun.status === PayrollRunStatus.PAID ||
    Boolean(payrollRun.lockedAt)
  );
}

/**
 * Determine whether a newly submitted request should be escalated to HR immediately.
 */
export function shouldEscalateNewLeaveToHr(params: {
  hasReportingManager: boolean;
  reportingManagerOnLeaveToday: boolean;
  isRequesterHead?: boolean;
  totalDeductibleDays: number;
  managerApprovalMaxDays: number;
  requiresHrForBackdate: boolean;
  daysBack: number;
  backdatedMaxDays: number;
}): { requiresHr: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (params.isRequesterHead) {
    reasons.push("HEAD_REQUEST_REQUIRES_ADMIN");
  } else if (!params.hasReportingManager) {
    reasons.push("NO_REPORTING_MANAGER");
  } else if (params.reportingManagerOnLeaveToday) {
    reasons.push("MANAGER_ON_LEAVE");
  }
  if (params.totalDeductibleDays > params.managerApprovalMaxDays) {
    reasons.push(`DURATION_OVER_${params.managerApprovalMaxDays}D`);
  }
  if (params.requiresHrForBackdate) {
    reasons.push(`BACKDATED_${params.daysBack}D_OVER_${params.backdatedMaxDays}D`);
  }
  return { requiresHr: reasons.length > 0, reasons };
}

/**
 * Auto-escalate pending leave requests older than N days (default 3).
 */
export function shouldAutoEscalateLeavePending(params: {
  createdAt: Date;
  now: Date;
  autoEscalateDays: number;
  approvalStage: string;
}): boolean {
  if (params.approvalStage !== "MANAGER_PENDING") return false;
  const elapsedDays = (params.now.getTime() - params.createdAt.getTime()) / 86_400_000;
  return elapsedDays >= params.autoEscalateDays;
}

/**
 * Server-side permission & self-approval guard for Leave approval/rejection.
 */
export function canActorApproveLeave(params: {
  actorHrmRole: HrmRole;
  actorEmployeeId: string | null;
  actorDepartmentId?: string | null;
  actorActingDepartmentIds?: string[];
  actorActingForHeadIds?: string[];
  actorIsSuperAdmin?: boolean;
  targetEmployeeId: string;
  targetManagerId: string | null;
  targetDepartmentId?: string | null;
  targetHrmRole?: HrmRole | null;
  approvalStage: string;
  requiresHrApproval: boolean;
  status: ApprovalStatus;
}): { allowed: boolean; reason?: string } {
  if (params.status !== ApprovalStatus.PENDING) {
    return { allowed: false, reason: "Request has already been finalized." };
  }

  // Nobody (not even HR Admin) may approve their own leave request
  if (params.actorEmployeeId && params.actorEmployeeId === params.targetEmployeeId) {
    return {
      allowed: false,
      reason: "Employees cannot approve or reject their own leave request.",
    };
  }

  const isHr = params.actorHrmRole === HrmRole.HR_ADMIN || Boolean(params.actorIsSuperAdmin);
  if (isHr) {
    return { allowed: true };
  }

  const isActing =
    (params.actorActingDepartmentIds?.length ?? 0) > 0 ||
    (params.actorActingForHeadIds?.length ?? 0) > 0;

  if ((params.actorHrmRole === HrmRole.MANAGER || isActing) && params.actorEmployeeId) {
    const isTargetActingMatch = Boolean(
      (params.targetManagerId && params.actorActingForHeadIds?.includes(params.targetManagerId)) ||
        (params.targetDepartmentId &&
          params.actorActingDepartmentIds?.includes(params.targetDepartmentId))
    );
    if (
      (params.targetHrmRole === HrmRole.MANAGER || params.targetHrmRole === HrmRole.HR_ADMIN) &&
      !isTargetActingMatch
    ) {
      return {
        allowed: false,
        reason: "Requests raised by a Department Head require Admin approval.",
      };
    }
    const inTeam =
      params.targetManagerId === params.actorEmployeeId ||
      Boolean(
        params.actorDepartmentId &&
          params.targetDepartmentId &&
          params.actorDepartmentId === params.targetDepartmentId
      ) ||
      isTargetActingMatch;
    if (!inTeam) {
      return {
        allowed: false,
        reason: "Managers can only approve leave for their department or reporting team.",
      };
    }
    if (params.approvalStage === "HR_PENDING") {
      return {
        allowed: false,
        reason: "Escalated to HR Admin for final approval.",
      };
    }
    return { allowed: true };
  }

  return {
    allowed: false,
    reason: "Only Reporting Manager or HR Admin can review leave requests.",
  };
}

/**
 * Evaluate minimum staffing threshold for a department on a date.
 */
export function evaluateTeamStaffing(params: {
  totalDepartmentActive: number;
  onLeaveCount: number;
  minStaffingCount: number;
  minStaffingPercent: number;
}): {
  remainingStaff: number;
  staffingPercent: number;
  isUnderstaffed: boolean;
} {
  const total = Math.max(0, params.totalDepartmentActive);
  const remaining = Math.max(0, total - params.onLeaveCount);
  const pct = total > 0 ? Math.round((remaining / total) * 100) : 100;
  const isUnderstaffed =
    total > 0 && (remaining < params.minStaffingCount || pct < params.minStaffingPercent);
  return { remainingStaff: remaining, staffingPercent: pct, isUnderstaffed };
}

/**
 * Find expired comp-off credits as of a date.
 */
export function findExpiredCompOffCredits<
  T extends { id: string; remainingDays: number; expiresAt: Date | string; status: string }
>(credits: T[], asOfDate: Date = new Date()): T[] {
  const asOfUtc = getIstDateOnlyUtc(asOfDate).getTime();
  return credits.filter((c) => {
    if (c.status !== "ACTIVE" || c.remainingDays <= 0) return false;
    return toUtcDateOnly(c.expiresAt).getTime() < asOfUtc;
  });
}

/**
 * Year-end 31 March FY Rollover math for one employee + one policy.
 */
export function computeYearEndRollover(params: {
  availableClosing: number;
  carryForwardMax: number;
  encashmentAllowed: boolean;
  encashmentMax: number;
  processEncashment: boolean;
  nextFyYearlyQuota: number;
  nextFyAccrualMode: string;
}): {
  closingAvailable: number;
  carriedForward: number;
  encashed: number;
  lapsed: number;
  nextOpening: number;
  nextAllocated: number;
  nextAvailable: number;
} {
  const closingAvailable = roundHalf(Math.max(0, params.availableClosing));
  const cfCap = Math.max(0, params.carryForwardMax);
  const carriedForward = roundHalf(Math.min(closingAvailable, cfCap));
  const excess = roundHalf(Math.max(0, closingAvailable - carriedForward));

  let encashed = 0;
  if (params.processEncashment && params.encashmentAllowed && excess > 0) {
    const cap = params.encashmentMax > 0 ? params.encashmentMax : excess;
    encashed = roundHalf(Math.min(excess, cap));
  }
  const lapsed = roundHalf(Math.max(0, excess - encashed));

  const nextAllocated =
    params.nextFyAccrualMode === "UPFRONT" ? roundHalf(params.nextFyYearlyQuota) : 0;
  const nextOpening = carriedForward;
  const nextAvailable = roundHalf(nextOpening + nextAllocated);

  return {
    closingAvailable,
    carriedForward,
    encashed,
    lapsed,
    nextOpening,
    nextAllocated,
    nextAvailable,
  };
}

/**
 * Bradford Factor score: B = S^2 * D (S = separate spells, D = total days absent/on-leave).
 */
export function computeBradfordScore(spells: number, totalDays: number): number {
  const s = Math.max(0, spells);
  const d = Math.max(0, totalDays);
  return Math.round(s * s * d);
}

/**
 * Check if an attendance record is on a holiday or weekly off (eligible for Comp-off).
 */
export function isEligibleCompOffWorkDay(params: {
  date: Date;
  weeklyOffDays: number[];
  secondFourthSatOff: boolean;
  isHoliday: boolean;
  empGroup?: EmployeeGroup;
}): boolean {
  if (params.isHoliday) return true;
  const shiftRule: ShiftRule = {
    ...DEFAULT_WEEKLY_OFF_SHIFT,
    weeklyOffDays: params.weeklyOffDays,
    secondFourthSatOff: params.secondFourthSatOff,
  };
  return isWeeklyOff(params.date, shiftRule);
}
