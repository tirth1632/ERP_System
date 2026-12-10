import { roundTwo } from "@/modules/hrm/payroll/calculations";

export const EXPENSE_CATEGORIES = [
  "TRAVEL",
  "FUEL",
  "FOOD",
  "LODGING",
  "CLIENT_MEETING",
  "COMMUNICATION",
  "COURIER_POSTAGE",
  "SAMPLE_MATERIAL",
  "PARKING_TOLL",
  "OTHER",
] as const;

export type ExpenseCategoryKey = (typeof EXPENSE_CATEGORIES)[number];

export interface CategoryPolicyRule {
  label: string;
  enabled: boolean;
  taxableTreatment: "NON_TAXABLE_REIMBURSEMENT" | "TAXABLE_CHECK_WITH_CA";
  perDayLimit: number;
  perClaimLimit: number;
  perMonthLimit: number;
  gradeMultipliers: Record<string, number>; // e.g., L1: 0.8, L3: 1, L5: 1.5
  overLimitSeverity: "BLOCK" | "WARN";
  missingReceiptSeverity: "BLOCK" | "WARN";
}

export const DEFAULT_VEHICLE_RATES: Record<string, number> = {
  TWO_WHEELER: 4.5,
  CAR: 10.0,
  COMMERCIAL: 14.0,
};

export const DEFAULT_CITY_TIER_RATES: Record<string, { label: string; lodgingMax: number; daMax: number }> = {
  TIER_1: { label: "Tier 1 (Metro: Mumbai/Delhi/BLR)", lodgingMax: 4500, daMax: 900 },
  TIER_2: { label: "Tier 2 (Ahmedabad/Surat/Pune)", lodgingMax: 2800, daMax: 600 },
  TIER_3: { label: "Tier 3 (Towns / Plant Outstation)", lodgingMax: 1800, daMax: 450 },
};

export const DEFAULT_CATEGORY_RULES: Record<ExpenseCategoryKey, CategoryPolicyRule> = {
  TRAVEL: {
    label: "Travel (Rail / Bus / Air / Cab)",
    enabled: true,
    taxableTreatment: "NON_TAXABLE_REIMBURSEMENT",
    perDayLimit: 5000,
    perClaimLimit: 15000,
    perMonthLimit: 40000,
    gradeMultipliers: { L1: 0.75, L2: 0.9, L3: 1.0, L4: 1.3, L5: 2.0 },
    overLimitSeverity: "WARN",
    missingReceiptSeverity: "WARN",
  },
  FUEL: {
    label: "Fuel & Mileage",
    enabled: true,
    taxableTreatment: "NON_TAXABLE_REIMBURSEMENT",
    perDayLimit: 1800,
    perClaimLimit: 6000,
    perMonthLimit: 18000,
    gradeMultipliers: { L1: 0.8, L2: 1.0, L3: 1.0, L4: 1.25, L5: 1.5 },
    overLimitSeverity: "WARN",
    missingReceiptSeverity: "WARN",
  },
  FOOD: {
    label: "Food & Daily Meals",
    enabled: true,
    taxableTreatment: "NON_TAXABLE_REIMBURSEMENT",
    perDayLimit: 700,
    perClaimLimit: 2500,
    perMonthLimit: 10000,
    gradeMultipliers: { L1: 0.8, L2: 1.0, L3: 1.0, L4: 1.3, L5: 1.8 },
    overLimitSeverity: "WARN",
    missingReceiptSeverity: "WARN",
  },
  LODGING: {
    label: "Lodging & Hotel Stay",
    enabled: true,
    taxableTreatment: "NON_TAXABLE_REIMBURSEMENT",
    perDayLimit: 2800,
    perClaimLimit: 12000,
    perMonthLimit: 35000,
    gradeMultipliers: { L1: 0.75, L2: 0.9, L3: 1.0, L4: 1.4, L5: 2.0 },
    overLimitSeverity: "WARN",
    missingReceiptSeverity: "BLOCK",
  },
  CLIENT_MEETING: {
    label: "Client / Dealer Hospitality",
    enabled: true,
    taxableTreatment: "NON_TAXABLE_REIMBURSEMENT",
    perDayLimit: 3000,
    perClaimLimit: 8000,
    perMonthLimit: 20000,
    gradeMultipliers: { L1: 0.5, L2: 0.8, L3: 1.0, L4: 1.4, L5: 2.0 },
    overLimitSeverity: "WARN",
    missingReceiptSeverity: "WARN",
  },
  COMMUNICATION: {
    label: "Communication / Mobile / Internet",
    enabled: true,
    taxableTreatment: "NON_TAXABLE_REIMBURSEMENT",
    perDayLimit: 1000,
    perClaimLimit: 2000,
    perMonthLimit: 3000,
    gradeMultipliers: { L1: 0.75, L2: 1.0, L3: 1.0, L4: 1.25, L5: 1.5 },
    overLimitSeverity: "WARN",
    missingReceiptSeverity: "WARN",
  },
  COURIER_POSTAGE: {
    label: "Courier & Sample Postage",
    enabled: true,
    taxableTreatment: "NON_TAXABLE_REIMBURSEMENT",
    perDayLimit: 1500,
    perClaimLimit: 4000,
    perMonthLimit: 10000,
    gradeMultipliers: { L1: 1.0, L2: 1.0, L3: 1.0, L4: 1.0, L5: 1.2 },
    overLimitSeverity: "WARN",
    missingReceiptSeverity: "WARN",
  },
  SAMPLE_MATERIAL: {
    label: "Sample / Demo Material",
    enabled: true,
    taxableTreatment: "NON_TAXABLE_REIMBURSEMENT",
    perDayLimit: 5000,
    perClaimLimit: 15000,
    perMonthLimit: 30000,
    gradeMultipliers: { L1: 1.0, L2: 1.0, L3: 1.0, L4: 1.2, L5: 1.5 },
    overLimitSeverity: "WARN",
    missingReceiptSeverity: "WARN",
  },
  PARKING_TOLL: {
    label: "Parking & Highway Toll (FASTag)",
    enabled: true,
    taxableTreatment: "NON_TAXABLE_REIMBURSEMENT",
    perDayLimit: 600,
    perClaimLimit: 2000,
    perMonthLimit: 6000,
    gradeMultipliers: { L1: 1.0, L2: 1.0, L3: 1.0, L4: 1.0, L5: 1.2 },
    overLimitSeverity: "WARN",
    missingReceiptSeverity: "WARN",
  },
  OTHER: {
    label: "Miscellaneous Business Expense",
    enabled: true,
    taxableTreatment: "TAXABLE_CHECK_WITH_CA",
    perDayLimit: 1500,
    perClaimLimit: 4000,
    perMonthLimit: 8000,
    gradeMultipliers: { L1: 0.8, L2: 1.0, L3: 1.0, L4: 1.2, L5: 1.5 },
    overLimitSeverity: "WARN",
    missingReceiptSeverity: "WARN",
  },
};

export interface PolicyFlagItem {
  code: string;
  severity: "BLOCK" | "WARN" | "INFO";
  message: string;
  lineIndex?: number;
}

/**
 * Pure straight-line Haversine distance in km between two WGS-84 GPS coordinates.
 */
export function calculateHaversineKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return roundTwo(R * c);
}

/**
 * Compute Fuel / Travel mileage claim amount from odometer readings or direct km.
 */
export function calculateMileageAmount(params: {
  odometerStart?: number | null;
  odometerEnd?: number | null;
  claimedKm?: number | null;
  vehicleType: string;
  vehicleRates?: Record<string, number>;
}): { distanceKm: number; ratePerKm: number; amount: number } {
  const rates = params.vehicleRates ?? DEFAULT_VEHICLE_RATES;
  const ratePerKm = Number(rates[params.vehicleType] ?? DEFAULT_VEHICLE_RATES.CAR);
  let distanceKm = 0;

  if (
    params.odometerStart !== null &&
    params.odometerStart !== undefined &&
    params.odometerEnd !== null &&
    params.odometerEnd !== undefined &&
    params.odometerEnd > params.odometerStart
  ) {
    distanceKm = roundTwo(params.odometerEnd - params.odometerStart);
  } else if (params.claimedKm && params.claimedKm > 0) {
    distanceKm = roundTwo(params.claimedKm);
  }

  return {
    distanceKm,
    ratePerKm,
    amount: Math.round(distanceKm * ratePerKm),
  };
}

export function checkDistanceMismatch(params: {
  claimedKm: number | null;
  gpsRefKm: number | null;
  thresholdPercent?: number;
}): { flagged: boolean; excessPercent: number } {
  if (!params.claimedKm || !params.gpsRefKm || params.gpsRefKm <= 0) {
    return { flagged: false, excessPercent: 0 };
  }
  const threshold = params.thresholdPercent ?? 30;
  const excessPercent = roundTwo(((params.claimedKm - params.gpsRefKm) / params.gpsRefKm) * 100);
  return {
    flagged: excessPercent > threshold,
    excessPercent,
  };
}

export function evaluateGradeAdjustedCategoryLimits(params: {
  category: string;
  grade: string | null;
  amount: number;
  monthExistingSpent: number;
  dayExistingSpent?: number;
  categoryRules?: Record<string, CategoryPolicyRule>;
}): {
  perDayLimit: number;
  perClaimLimit: number;
  perMonthLimit: number;
  overPerClaim: boolean;
  overPerDay: boolean;
  overPerMonth: boolean;
  severity: "BLOCK" | "WARN";
} {
  const rules = params.categoryRules ?? DEFAULT_CATEGORY_RULES;
  const rule = rules[params.category as ExpenseCategoryKey] ?? DEFAULT_CATEGORY_RULES.OTHER;
  const gKey = (params.grade || "L3").toUpperCase();
  const mult = Number(rule.gradeMultipliers[gKey] ?? 1.0);

  const perDayLimit = Math.round(rule.perDayLimit * mult);
  const perClaimLimit = Math.round(rule.perClaimLimit * mult);
  const perMonthLimit = Math.round(rule.perMonthLimit * mult);

  return {
    perDayLimit,
    perClaimLimit,
    perMonthLimit,
    overPerClaim: params.amount > perClaimLimit,
    overPerDay: params.amount + (params.dayExistingSpent ?? 0) > perDayLimit,
    overPerMonth: params.amount + params.monthExistingSpent > perMonthLimit,
    severity: rule.overLimitSeverity,
  };
}

export function checkClaimDateWindow(params: {
  expenseDate: Date;
  referenceNow?: Date;
  windowDays?: number;
}): { valid: boolean; reason: "FUTURE_DATE" | "OUTSIDE_WINDOW" | null; daysAgo: number } {
  const now = params.referenceNow ?? new Date();
  const windowDays = params.windowDays ?? 30;
  const expUtc = Date.UTC(
    params.expenseDate.getUTCFullYear(),
    params.expenseDate.getUTCMonth(),
    params.expenseDate.getUTCDate()
  );
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const daysAgo = Math.round((todayUtc - expUtc) / 86_400_000);

  if (daysAgo < 0) return { valid: false, reason: "FUTURE_DATE", daysAgo };
  if (daysAgo > windowDays) return { valid: false, reason: "OUTSIDE_WINDOW", daysAgo };
  return { valid: true, reason: null, daysAgo };
}

export function detectDuplicatesInLines(params: {
  newLines: Array<{ lineDate: string; amount: number; vendorName: string | null; receiptHashes: string[] }>;
  existingLines: Array<{ lineDate: string; amount: number; vendorName: string | null; receiptHashes: string[]; claimNumber: string }>;
}): PolicyFlagItem[] {
  const flags: PolicyFlagItem[] = [];
  const normVendor = (v: string | null | undefined) => (v || "").trim().toLowerCase();

  params.newLines.forEach((nl, idx) => {
    // Exact amount + date + vendor match against existing submitted/approved/paid lines
    if (nl.vendorName && nl.vendorName.trim().length > 0) {
      const dupMeta = params.existingLines.find(
        (el) =>
          el.lineDate === nl.lineDate &&
          Math.abs(el.amount - nl.amount) < 0.01 &&
          normVendor(el.vendorName) === normVendor(nl.vendorName)
      );
      if (dupMeta) {
        flags.push({
          code: "DUPLICATE_CLAIM_TUPLE",
          severity: "WARN",
          message: `Line ${idx + 1}: Matches ${dupMeta.claimNumber} (same date ${nl.lineDate}, vendor "${nl.vendorName}", amount Rs.${nl.amount}).`,
          lineIndex: idx,
        });
      }
    }

    // Receipt file SHA-256 hash match
    for (const h of nl.receiptHashes) {
      const dupHash = params.existingLines.find((el) => el.receiptHashes.includes(h));
      if (dupHash) {
        flags.push({
          code: "DUPLICATE_RECEIPT_HASH",
          severity: "WARN",
          message: `Line ${idx + 1}: Receipt file matches an already-submitted receipt in ${dupHash.claimNumber}.`,
          lineIndex: idx,
        });
        break;
      }
    }
  });

  return flags;
}

export function computeApprovedClaimTotals(
  lines: Array<{ claimedAmount: number; approvedAmount?: number | null; status: string }>
): {
  claimedTotal: number;
  approvedTotal: number;
  reducedCount: number;
  rejectedCount: number;
} {
  let claimedTotal = 0;
  let approvedTotal = 0;
  let reducedCount = 0;
  let rejectedCount = 0;

  for (const l of lines) {
    claimedTotal = roundTwo(claimedTotal + l.claimedAmount);
    if (l.status === "REJECTED") {
      rejectedCount += 1;
      continue;
    }
    const appAmt =
      l.approvedAmount !== null && l.approvedAmount !== undefined
        ? Math.min(l.claimedAmount, Math.max(0, l.approvedAmount))
        : l.claimedAmount;
    if (appAmt < l.claimedAmount) reducedCount += 1;
    approvedTotal = roundTwo(approvedTotal + appAmt);
  }

  return { claimedTotal, approvedTotal, reducedCount, rejectedCount };
}

/**
 * Computes advance settlement against an approved claim total and returns exact directional balance.
 */
export function calculateAdvanceSettlement(params: {
  outstandingAdvance: number;
  approvedClaimTotal: number;
}): {
  adjustedAgainstAdvance: number;
  netPayableToEmployee: number;
  remainingAdvanceOwedByEmployee: number;
  balanceDirection: "BALANCED" | "COMPANY_OWES_EMPLOYEE" | "EMPLOYEE_OWES_COMPANY";
  balanceLabel: string;
} {
  const adv = Math.max(0, roundTwo(params.outstandingAdvance));
  const claim = Math.max(0, roundTwo(params.approvedClaimTotal));

  const adjusted = Math.min(adv, claim);
  const netPayable = roundTwo(claim - adjusted);
  const remAdv = roundTwo(adv - adjusted);

  if (netPayable > 0) {
    return {
      adjustedAgainstAdvance: adjusted,
      netPayableToEmployee: netPayable,
      remainingAdvanceOwedByEmployee: 0,
      balanceDirection: "COMPANY_OWES_EMPLOYEE",
      balanceLabel: `Company owes employee Rs.${netPayable.toLocaleString("en-IN")}`,
    };
  }
  if (remAdv > 0) {
    return {
      adjustedAgainstAdvance: adjusted,
      netPayableToEmployee: 0,
      remainingAdvanceOwedByEmployee: remAdv,
      balanceDirection: "EMPLOYEE_OWES_COMPANY",
      balanceLabel: `Employee owes company Rs.${remAdv.toLocaleString("en-IN")}`,
    };
  }
  return {
    adjustedAgainstAdvance: adjusted,
    netPayableToEmployee: 0,
    remainingAdvanceOwedByEmployee: 0,
    balanceDirection: "BALANCED",
    balanceLabel: "Settled (Rs.0 balance)",
  };
}

export function canActorApproveExpense(params: {
  actorEmployeeId: string | null;
  claimEmployeeId: string;
  actorHrmRole: string;
  claimStatus: string;
  requiresStage3Hr: boolean;
}): { allowed: boolean; nextStatus: string | null; reason?: string } {
  if (params.actorEmployeeId && params.actorEmployeeId === params.claimEmployeeId) {
    return { allowed: false, nextStatus: null, reason: "Employees cannot approve or reject their own expense claims." };
  }

  if (params.claimStatus === "PENDING_MANAGER") {
    if (params.actorHrmRole !== "MANAGER" && params.actorHrmRole !== "HR_ADMIN") {
      return { allowed: false, nextStatus: null, reason: "Stage 1 requires Reporting Manager or HR Admin." };
    }
    return { allowed: true, nextStatus: "PENDING_ACCOUNTS" };
  }

  if (params.claimStatus === "PENDING_ACCOUNTS") {
    if (params.actorHrmRole !== "ACCOUNTANT" && params.actorHrmRole !== "HR_ADMIN") {
      return { allowed: false, nextStatus: null, reason: "Stage 2 requires Accountant or HR Admin." };
    }
    return {
      allowed: true,
      nextStatus: params.requiresStage3Hr ? "PENDING_HR" : "APPROVED",
    };
  }

  if (params.claimStatus === "PENDING_HR") {
    if (params.actorHrmRole !== "HR_ADMIN") {
      return { allowed: false, nextStatus: null, reason: "Stage 3 high-value approval requires HR Admin / Super Admin." };
    }
    return { allowed: true, nextStatus: "APPROVED" };
  }

  return { allowed: false, nextStatus: null, reason: `Claim in status ${params.claimStatus} cannot be approved.` };
}

export function shouldEscalateExpenseClaim(params: {
  status: string;
  submittedAt: Date | null;
  escalatedAt: Date | null;
  autoEscalateDays: number;
  now?: Date;
}): boolean {
  if (params.status !== "PENDING_MANAGER" && params.status !== "PENDING_ACCOUNTS") return false;
  if (!params.submittedAt || params.escalatedAt) return false;
  const now = params.now ?? new Date();
  const ageDays = (now.getTime() - params.submittedAt.getTime()) / 86_400_000;
  return ageDays >= params.autoEscalateDays;
}

export function canPayExpenseClaim(params: {
  status: string;
  paidAt: Date | null;
  payrollItemId: string | null;
}): { allowed: boolean; reason?: string } {
  if (params.status === "PAID" || params.paidAt !== null || params.payrollItemId !== null) {
    return { allowed: false, reason: "Claim has already been paid or settled in a Payroll Run (idempotent guard)." };
  }
  if (params.status !== "APPROVED") {
    return { allowed: false, reason: "Only fully APPROVED claims can be queued or marked PAID." };
  }
  return { allowed: true };
}

export function resolveEligiblePayrollMonthForClaim(params: {
  approvedAt: Date;
  lockedPayrollMonths: Array<{ month: number; year: number }>;
}): { month: number; year: number; deferredDueToLock: boolean } {
  let month = params.approvedAt.getUTCMonth() + 1;
  let year = params.approvedAt.getUTCFullYear();
  const isLocked = (m: number, y: number) =>
    params.lockedPayrollMonths.some((r) => r.month === m && r.year === y);

  if (!isLocked(month, year)) {
    return { month, year, deferredDueToLock: false };
  }

  const next = new Date(Date.UTC(year, month, 1)); // month is 1-based, so this advances to next month
  month = next.getUTCMonth() + 1;
  year = next.getUTCFullYear();
  return { month, year, deferredDueToLock: true };
}
