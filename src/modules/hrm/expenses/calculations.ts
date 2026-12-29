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
  const seenBatchHashes = new Map<string, number>();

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

    // Receipt file SHA-256 hash match across existing claims (BLOCK) or within same claim (BLOCK)
    for (const h of nl.receiptHashes) {
      const dupHash = params.existingLines.find((el) => el.receiptHashes.includes(h));
      if (dupHash) {
        flags.push({
          code: "DUPLICATE_RECEIPT_HASH",
          severity: "BLOCK",
          message: `Line ${idx + 1}: Receipt file was already used in ${dupHash.claimNumber}. Reusing receipts is blocked.`,
          lineIndex: idx,
        });
        break;
      }
      const prevLineIdx = seenBatchHashes.get(h);
      if (prevLineIdx !== undefined && prevLineIdx !== idx) {
        flags.push({
          code: "DUPLICATE_RECEIPT_HASH",
          severity: "BLOCK",
          message: `Line ${idx + 1}: Same receipt file is already attached on Line ${prevLineIdx + 1}.`,
          lineIndex: idx,
        });
        break;
      }
      seenBatchHashes.set(h, idx);
    }
  });

  return flags;
}

export interface ExpenseLineMeta {
  // Fuel / Vehicle mileage
  startPlace?: string;
  endPlace?: string;
  // Bus / Train / Taxi (TRAVEL)
  travelMode?: string;
  from?: string;
  to?: string;
  bookingRef?: string;
  // Lodging
  hotelName?: string;
  city?: string;
  checkInDate?: string;
  checkOutDate?: string;
  nights?: number;
  perNightAmount?: number;
  // Food
  peopleCount?: number;
  // Client Meeting
  purpose?: string;
  attendees?: string;
  // Courier / Postage
  destination?: string;
  consignmentNumber?: string;
  // Sample / Demo Material
  product?: string;
  // Parking / Toll
  routeOrLocation?: string;
  // Other
  explanation?: string;
}

export function calculateLodgingBreakdown(params: {
  checkInDate?: string | null;
  checkOutDate?: string | null;
  totalAmount: number;
}): { validDates: boolean; nights: number; perNightAmount: number } {
  if (!params.checkInDate || !params.checkOutDate) {
    return { validDates: false, nights: 0, perNightAmount: 0 };
  }
  const inTime = Date.parse(`${params.checkInDate.slice(0, 10)}T00:00:00Z`);
  const outTime = Date.parse(`${params.checkOutDate.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(inTime) || Number.isNaN(outTime) || outTime <= inTime) {
    return { validDates: false, nights: 0, perNightAmount: 0 };
  }
  const nights = Math.max(1, Math.round((outTime - inTime) / 86_400_000));
  const amt = Math.max(0, Number(params.totalAmount || 0));
  return {
    validDates: true,
    nights,
    perNightAmount: amt > 0 ? roundTwo(amt / nights) : 0,
  };
}

export interface ValidationIssue {
  lineIndex: number;
  field?: string;
  severity: "ERROR" | "WARN";
  code: string;
  message: string;
}

export function validateExpenseSubmissionDraft(params: {
  title: string;
  periodFrom?: string | null;
  periodTo?: string | null;
  employeeGrade?: string | null;
  lines: Array<{
    lineDate: string;
    category: string;
    amount: number;
    gstAmount?: number;
    vendorName?: string | null;
    description?: string | null;
    paymentMode?: string;
    fieldVisitId?: string | null;
    customerId?: string | null;
    travelAdvanceId?: string | null;
    vehicleType?: string | null;
    odometerStart?: number | null;
    odometerEnd?: number | null;
    claimedKm?: number | null;
    noReceipt?: boolean;
    noReceiptReason?: string | null;
    receipts?: Array<{ fileHash: string; fileName?: string }>;
    meta?: ExpenseLineMeta | null;
  }>;
  policy: {
    noReceiptLimit: number;
    claimWindowDays: number;
    distanceMismatchPercent: number;
    categoryRules?: Record<string, CategoryPolicyRule>;
  };
  existingLines?: Array<{
    lineDate: string;
    amount: number;
    vendorName: string | null;
    category?: string;
    receiptHashes: string[];
    claimNumber: string;
  }>;
  fieldVisitGpsMap?: Record<string, number>;
  referenceNow?: Date;
}): {
  valid: boolean;
  headerErrors: string[];
  lineIssues: ValidationIssue[];
  blockingIssuesCount: number;
  warningCount: number;
} {
  const headerErrors: string[] = [];
  const lineIssues: ValidationIssue[] = [];
  const now = params.referenceNow ?? new Date();
  const categoryRules = params.policy.categoryRules ?? DEFAULT_CATEGORY_RULES;

  if (!params.title || !params.title.trim()) {
    headerErrors.push("Claim title is required.");
  }
  if (params.periodFrom && params.periodTo && params.periodFrom > params.periodTo) {
    headerErrors.push("Claim period 'To' date cannot be earlier than 'From' date.");
  }
  if (!params.lines || params.lines.length === 0) {
    headerErrors.push("At least one expense line item is required.");
  }

  const existingLines = params.existingLines ?? [];

  // Duplicate checks (hash = BLOCK/ERROR, tuple = WARN)
  const dupFlags = detectDuplicatesInLines({
    newLines: (params.lines || []).map((l) => ({
      lineDate: (l.lineDate || "").slice(0, 10),
      amount: Number(l.amount || 0),
      vendorName: l.vendorName ?? null,
      receiptHashes: (l.receipts ?? []).map((r) => r.fileHash).filter(Boolean),
    })),
    existingLines,
  });
  for (const df of dupFlags) {
    lineIssues.push({
      lineIndex: df.lineIndex ?? 0,
      field: df.code === "DUPLICATE_RECEIPT_HASH" ? "receipts" : undefined,
      severity: df.severity === "BLOCK" ? "ERROR" : "WARN",
      code: df.code,
      message: df.message,
    });
  }

  (params.lines || []).forEach((line, idx) => {
    const lineIso = (line.lineDate || "").slice(0, 10);
    const meta = line.meta ?? {};
    const amt = Number(line.amount);

    if (!lineIso || Number.isNaN(Date.parse(`${lineIso}T00:00:00Z`))) {
      lineIssues.push({
        lineIndex: idx,
        field: "lineDate",
        severity: "ERROR",
        code: "REQUIRED_DATE",
        message: `Line ${idx + 1}: Valid expense date is required.`,
      });
    } else {
      const win = checkClaimDateWindow({
        expenseDate: new Date(`${lineIso}T00:00:00Z`),
        referenceNow: now,
        windowDays: params.policy.claimWindowDays,
      });
      if (!win.valid) {
        lineIssues.push({
          lineIndex: idx,
          field: "lineDate",
          severity: win.reason === "FUTURE_DATE" ? "ERROR" : "ERROR",
          code: win.reason || "OUTSIDE_WINDOW",
          message:
            win.reason === "FUTURE_DATE"
              ? `Line ${idx + 1}: Expense date cannot be in the future.`
              : `Line ${idx + 1}: Date is ${win.daysAgo} days old, outside the ${params.policy.claimWindowDays}-day claim window.`,
        });
      }
    }

    if (!line.category) {
      lineIssues.push({
        lineIndex: idx,
        field: "category",
        severity: "ERROR",
        code: "REQUIRED_CATEGORY",
        message: `Line ${idx + 1}: Category is required.`,
      });
    }

    const hasValidDecimals =
      Number.isFinite(amt) && amt > 0 && Math.abs(Math.round(amt * 100) - amt * 100) < 1e-6;
    if (!hasValidDecimals) {
      lineIssues.push({
        lineIndex: idx,
        field: "amount",
        severity: "ERROR",
        code: "INVALID_AMOUNT",
        message: `Line ${idx + 1}: Enter a valid amount greater than 0 (up to 2 decimal places).`,
      });
    }

    if (line.gstAmount !== undefined && Number(line.gstAmount) < 0) {
      lineIssues.push({
        lineIndex: idx,
        field: "gstAmount",
        severity: "ERROR",
        code: "INVALID_GST",
        message: `Line ${idx + 1}: GST amount cannot be negative.`,
      });
    }

    // Receipt check vs no-receipt limit
    const receiptCount = line.receipts?.length ?? 0;
    if (receiptCount === 0 && Number.isFinite(amt) && amt > 0) {
      if (amt > params.policy.noReceiptLimit) {
        lineIssues.push({
          lineIndex: idx,
          field: "receipts",
          severity: "ERROR",
          code: "MISSING_RECEIPT",
          message: `Line ${idx + 1}: Receipt upload is mandatory above Rs.${params.policy.noReceiptLimit}.`,
        });
      } else if (!line.noReceipt || !line.noReceiptReason || line.noReceiptReason.trim().length < 3) {
        lineIssues.push({
          lineIndex: idx,
          field: "noReceiptReason",
          severity: "ERROR",
          code: "NO_RECEIPT_REASON_REQUIRED",
          message: `Line ${idx + 1}: Attach a receipt or mark 'No receipt' with a brief reason (up to Rs.${params.policy.noReceiptLimit}).`,
        });
      }
    }

    // Category-conditional required fields
    switch (line.category) {
      case "FUEL": {
        if (!line.vehicleType) {
          lineIssues.push({
            lineIndex: idx,
            field: "vehicleType",
            severity: "ERROR",
            code: "FUEL_VEHICLE_REQUIRED",
            message: `Line ${idx + 1} (Fuel): Select vehicle type (Bike or Car).`,
          });
        }
        const odoValid =
          line.odometerStart !== null &&
          line.odometerStart !== undefined &&
          line.odometerEnd !== null &&
          line.odometerEnd !== undefined &&
          Number(line.odometerEnd) > Number(line.odometerStart);
        const placesValid = Boolean(meta.startPlace?.trim() && meta.endPlace?.trim());
        const dist = odoValid
          ? Number(line.odometerEnd) - Number(line.odometerStart)
          : Number(line.claimedKm || 0);
        if (!odoValid && !placesValid) {
          lineIssues.push({
            lineIndex: idx,
            field: "startPlace",
            severity: "ERROR",
            code: "FUEL_ROUTE_OR_ODO_REQUIRED",
            message: `Line ${idx + 1} (Fuel): Enter start & end odometer readings or start & end place.`,
          });
        }
        if (!(dist > 0)) {
          lineIssues.push({
            lineIndex: idx,
            field: "claimedKm",
            severity: "ERROR",
            code: "FUEL_DISTANCE_REQUIRED",
            message: `Line ${idx + 1} (Fuel): Distance (km) must be greater than 0.`,
          });
        }
        const gpsKm = line.fieldVisitId ? params.fieldVisitGpsMap?.[line.fieldVisitId] : undefined;
        if (gpsKm && dist > 0) {
          const mm = checkDistanceMismatch({
            claimedKm: dist,
            gpsRefKm: gpsKm,
            thresholdPercent: params.policy.distanceMismatchPercent,
          });
          if (mm.flagged) {
            lineIssues.push({
              lineIndex: idx,
              field: "claimedKm",
              severity: "WARN",
              code: "DISTANCE_MISMATCH",
              message: `Line ${idx + 1}: Claimed ${roundTwo(dist)} km exceeds GPS reference (${gpsKm} km) by ${mm.excessPercent}%.`,
            });
          }
        }
        break;
      }
      case "TRAVEL": {
        if (!meta.from?.trim() || !meta.to?.trim()) {
          lineIssues.push({
            lineIndex: idx,
            field: "from",
            severity: "ERROR",
            code: "TRAVEL_ROUTE_REQUIRED",
            message: `Line ${idx + 1} (Travel): Enter 'From' and 'To' locations.`,
          });
        }
        if (!meta.bookingRef?.trim()) {
          lineIssues.push({
            lineIndex: idx,
            field: "bookingRef",
            severity: "ERROR",
            code: "TRAVEL_BOOKING_REF_REQUIRED",
            message: `Line ${idx + 1} (Travel): Enter ticket or booking reference.`,
          });
        }
        break;
      }
      case "LODGING": {
        if (!meta.hotelName?.trim() || !meta.city?.trim()) {
          lineIssues.push({
            lineIndex: idx,
            field: "hotelName",
            severity: "ERROR",
            code: "LODGING_HOTEL_CITY_REQUIRED",
            message: `Line ${idx + 1} (Lodging): Hotel name and city are required.`,
          });
        }
        const lb = calculateLodgingBreakdown({
          checkInDate: meta.checkInDate,
          checkOutDate: meta.checkOutDate,
          totalAmount: Number.isFinite(amt) ? amt : 0,
        });
        if (!lb.validDates) {
          lineIssues.push({
            lineIndex: idx,
            field: "checkOutDate",
            severity: "ERROR",
            code: "LODGING_DATES_REQUIRED",
            message: `Line ${idx + 1} (Lodging): Valid check-in and check-out dates (at least 1 night) are required.`,
          });
        }
        break;
      }
      case "FOOD": {
        if (!meta.peopleCount || Number(meta.peopleCount) < 1) {
          lineIssues.push({
            lineIndex: idx,
            field: "peopleCount",
            severity: "ERROR",
            code: "FOOD_PEOPLE_REQUIRED",
            message: `Line ${idx + 1} (Food): Number of people (1 or more) is required.`,
          });
        }
        break;
      }
      case "CLIENT_MEETING": {
        if (!line.customerId) {
          lineIssues.push({
            lineIndex: idx,
            field: "customerId",
            severity: "ERROR",
            code: "MEETING_CUSTOMER_REQUIRED",
            message: `Line ${idx + 1} (Client Meeting): Select a CRM customer.`,
          });
        }
        if (!meta.purpose?.trim() || !meta.attendees?.trim()) {
          lineIssues.push({
            lineIndex: idx,
            field: "purpose",
            severity: "ERROR",
            code: "MEETING_DETAILS_REQUIRED",
            message: `Line ${idx + 1} (Client Meeting): Purpose and attendees are required.`,
          });
        }
        break;
      }
      case "COURIER_POSTAGE": {
        if (!meta.destination?.trim() || !meta.consignmentNumber?.trim()) {
          lineIssues.push({
            lineIndex: idx,
            field: "destination",
            severity: "ERROR",
            code: "COURIER_DETAILS_REQUIRED",
            message: `Line ${idx + 1} (Courier/Postage): Destination and consignment number are required.`,
          });
        }
        break;
      }
      case "SAMPLE_MATERIAL": {
        if (!line.customerId || !meta.product?.trim()) {
          lineIssues.push({
            lineIndex: idx,
            field: "product",
            severity: "ERROR",
            code: "SAMPLE_DETAILS_REQUIRED",
            message: `Line ${idx + 1} (Sample/Demo): CRM customer and product are required.`,
          });
        }
        break;
      }
      case "PARKING_TOLL": {
        if (!meta.routeOrLocation?.trim()) {
          lineIssues.push({
            lineIndex: idx,
            field: "routeOrLocation",
            severity: "ERROR",
            code: "TOLL_LOCATION_REQUIRED",
            message: `Line ${idx + 1} (Parking/Toll): Route or location is required.`,
          });
        }
        break;
      }
      case "OTHER": {
        if (!meta.explanation || meta.explanation.trim().length < 10) {
          lineIssues.push({
            lineIndex: idx,
            field: "explanation",
            severity: "ERROR",
            code: "OTHER_EXPLANATION_REQUIRED",
            message: `Line ${idx + 1} (Other): Provide an explanation of at least 10 characters.`,
          });
        }
        break;
      }
    }

    // Policy category limit check by grade (per day, per claim, per month)
    if (line.category && Number.isFinite(amt) && amt > 0) {
      const sameDayPrior = (params.lines || [])
        .slice(0, idx)
        .filter((p) => p.category === line.category && (p.lineDate || "").slice(0, 10) === lineIso)
        .reduce((s, p) => s + Number(p.amount || 0), 0);
      const existingSameDay = existingLines
        .filter((el) => el.lineDate === lineIso && (!el.category || el.category === line.category))
        .reduce((s, el) => s + el.amount, 0);
      const monthExisting = existingLines
        .filter((el) => (!el.category || el.category === line.category) && el.lineDate.slice(0, 7) === lineIso.slice(0, 7))
        .reduce((s, el) => s + el.amount, 0);
      const sameMonthBatchPrior = (params.lines || [])
        .slice(0, idx)
        .filter((p) => p.category === line.category && (p.lineDate || "").slice(0, 7) === lineIso.slice(0, 7))
        .reduce((s, p) => s + Number(p.amount || 0), 0);

      const lim = evaluateGradeAdjustedCategoryLimits({
        category: line.category,
        grade: params.employeeGrade ?? "L3",
        amount: amt,
        dayExistingSpent: sameDayPrior + existingSameDay,
        monthExistingSpent: monthExisting + sameMonthBatchPrior,
        categoryRules,
      });

      if (lim.overPerClaim || lim.overPerDay || lim.overPerMonth) {
        const exceededLabel = lim.overPerClaim
          ? `per-claim limit Rs.${lim.perClaimLimit}`
          : lim.overPerDay
          ? `per-day limit Rs.${lim.perDayLimit}`
          : `monthly limit Rs.${lim.perMonthLimit}`;
        lineIssues.push({
          lineIndex: idx,
          field: "amount",
          severity: lim.severity === "BLOCK" ? "ERROR" : "WARN",
          code: "OVER_CATEGORY_LIMIT",
          message: `Line ${idx + 1} (${line.category}): Exceeds Grade ${params.employeeGrade || "L3"} ${exceededLabel}.`,
        });
      }
    }
  });

  const blockingIssuesCount = headerErrors.length + lineIssues.filter((i) => i.severity === "ERROR").length;
  const warningCount = lineIssues.filter((i) => i.severity === "WARN").length;

  return {
    valid: blockingIssuesCount === 0,
    headerErrors,
    lineIssues,
    blockingIssuesCount,
    warningCount,
  };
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
  isActingHead?: boolean;
  claimStatus: string;
  requiresStage3Hr: boolean;
}): { allowed: boolean; nextStatus: string | null; reason?: string } {
  if (params.actorEmployeeId && params.actorEmployeeId === params.claimEmployeeId) {
    return { allowed: false, nextStatus: null, reason: "Employees cannot approve or reject their own expense claims." };
  }

  if (params.claimStatus === "PENDING_MANAGER") {
    if (
      params.actorHrmRole !== "MANAGER" &&
      params.actorHrmRole !== "HR_ADMIN" &&
      !params.isActingHead
    ) {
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
