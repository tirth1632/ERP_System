import { EmployeeGroup, EmploymentType, PayrollRunStatus } from "@prisma/client";

export type RoundingRule =
  | "NEAREST_RUPEE"
  | "CEIL_RUPEE"
  | "FLOOR_RUPEE"
  | "EXACT_PAISE";

export type HourlyRateFormula =
  | "GROSS_26_8"
  | "GROSS_CALENDAR_8"
  | "BASIC_26_8";

export interface CustomPayComponent {
  code: string;
  name: string;
  kind: "EARNING" | "DEDUCTION";
  mode: "FIXED" | "PERCENT_BASIC" | "PERCENT_GROSS";
  value: number;
}

export interface PtSlabInput {
  minGross: number;
  maxGross: number | null;
  monthlyTax: number;
}

export const DEFAULT_GUJARAT_PT_SLABS: PtSlabInput[] = [
  { minGross: 0, maxGross: 12000, monthlyTax: 0 },
  { minGross: 12001, maxGross: null, monthlyTax: 200 },
];

export interface StandardPayrollRuleSet {
  pfEmployeePercent: number;
  pfEmployerPercent: number;
  pfEpsPercent: number;
  pfEpfPercent: number;
  pfCeilingBeforeSep17: number;
  pfCeilingFromSep17: number;
  pfCeilingChangeDate: string; // "2026-09-17"
  pfEdliPercent: number;
  pfAdminPercent: number;
  esiEmployeePercent: number;
  esiEmployerPercent: number;
  esiWageCeiling: number;
  ptSlabs: PtSlabInput[];
  overtimeDivisorDays: number;
  overtimeDivisorHours: number;
  overtimeMultiplier: number;
  tdsStandardDeductionNew: number;
  tdsRebateLimitNew: number;
  tdsCessPercent: number;
  roundingRule: RoundingRule;
  defaultBasicPercent: number;
  defaultHraPercentOfBasic: number;
  minBasicPercent: number;
}

export const DEFAULT_STANDARD_PAYROLL_RULES: StandardPayrollRuleSet = {
  pfEmployeePercent: 12,
  pfEmployerPercent: 12,
  pfEpsPercent: 8.33,
  pfEpfPercent: 3.67,
  pfCeilingBeforeSep17: 15000,
  pfCeilingFromSep17: 25000,
  pfCeilingChangeDate: "2026-09-17",
  pfEdliPercent: 0.5,
  pfAdminPercent: 0.5,
  esiEmployeePercent: 0.75,
  esiEmployerPercent: 3.25,
  esiWageCeiling: 21000,
  ptSlabs: DEFAULT_GUJARAT_PT_SLABS,
  overtimeDivisorDays: 26,
  overtimeDivisorHours: 8,
  overtimeMultiplier: 2,
  tdsStandardDeductionNew: 75000,
  tdsRebateLimitNew: 1200000,
  tdsCessPercent: 4,
  roundingRule: "NEAREST_RUPEE",
  defaultBasicPercent: 50,
  defaultHraPercentOfBasic: 40,
  minBasicPercent: 50,
};

export interface StandardPayrollRuleVersion {
  id: string;
  effectiveFrom: string; // YYYY-MM-DD
  reason: string;
  actorName: string;
  changedAt: string;
  rules: StandardPayrollRuleSet;
}

/**
 * Resolve the immutable Standard Rule snapshot effective for a payroll month/year.
 */
export function resolveStandardRulesForMonth(
  month: number,
  year: number,
  versions: StandardPayrollRuleVersion[]
): StandardPayrollRuleSet {
  const monthEndIso = `${year}-${String(month).padStart(2, "0")}-${String(
    getCalendarDaysInMonth(month, year)
  ).padStart(2, "0")}`;
  const eligible = [...versions]
    .filter((v) => v.effectiveFrom <= monthEndIso)
    .sort((a, b) => {
      if (a.effectiveFrom !== b.effectiveFrom) {
        return b.effectiveFrom.localeCompare(a.effectiveFrom);
      }
      return b.changedAt.localeCompare(a.changedAt);
    });
  return eligible[0]?.rules ?? DEFAULT_STANDARD_PAYROLL_RULES;
}

/**
 * Default salary split from monthly Gross: Basic 50% of Gross, HRA 40% of Basic, Special Allowance = rest.
 */
export function calculateSalarySplitFromGross(params: {
  grossMonthly: number;
  basicPercent?: number;
  hraPercentOfBasic?: number;
  roundingRule?: RoundingRule;
}): {
  grossMonthly: number;
  basic: number;
  hra: number;
  conveyanceAllowance: number;
  medicalAllowance: number;
  specialAllowance: number;
  otherAllowances: number;
} {
  const rule = params.roundingRule ?? "NEAREST_RUPEE";
  const grossMonthly = roundAmount(Math.max(0, params.grossMonthly), rule);
  const basicPct = params.basicPercent ?? 50;
  const hraPct = params.hraPercentOfBasic ?? 40;
  const basic = roundAmount((grossMonthly * basicPct) / 100, rule);
  const hra = Math.min(Math.max(0, grossMonthly - basic), roundAmount((basic * hraPct) / 100, rule));
  const specialAllowance = Math.max(0, roundAmount(grossMonthly - basic - hra, rule));
  return {
    grossMonthly,
    basic,
    hra,
    conveyanceAllowance: 0,
    medicalAllowance: 0,
    specialAllowance,
    otherAllowances: 0,
  };
}

export const DEFAULT_GUJARAT_MINIMUM_WAGES = [
  { zone: "Zone I", skillLevel: "UNSKILLED", basicPerDay: 452, daPerDay: 72.5, monthlyRate: 13637, verifiedNote: "Gujarat Notification (Zone I Ahmedabad w.e.f. 01 Oct 2026 — 26 days)" },
  { zone: "Zone I", skillLevel: "SEMI_SKILLED", basicPerDay: 462, daPerDay: 72.5, monthlyRate: 13897, verifiedNote: "Gujarat Notification (Zone I Ahmedabad w.e.f. 01 Oct 2026 — 26 days)" },
  { zone: "Zone I", skillLevel: "SKILLED", basicPerDay: 474, daPerDay: 72.5, monthlyRate: 14209, verifiedNote: "Gujarat Notification (Zone I Ahmedabad w.e.f. 01 Oct 2026 — 26 days)" },
  { zone: "Zone I", skillLevel: "HIGHLY_SKILLED", basicPerDay: 500, daPerDay: 72.5, monthlyRate: 14885, verifiedNote: "Configured Zone I base" },
  { zone: "Zone II", skillLevel: "UNSKILLED", basicPerDay: 440, daPerDay: 72.5, monthlyRate: 13325, verifiedNote: "Configured Zone II" },
  { zone: "Zone II", skillLevel: "SEMI_SKILLED", basicPerDay: 450, daPerDay: 72.5, monthlyRate: 13585, verifiedNote: "Configured Zone II" },
  { zone: "Zone II", skillLevel: "SKILLED", basicPerDay: 462, daPerDay: 72.5, monthlyRate: 13897, verifiedNote: "Configured Zone II" },
  { zone: "Zone II", skillLevel: "HIGHLY_SKILLED", basicPerDay: 488, daPerDay: 72.5, monthlyRate: 14573, verifiedNote: "Configured Zone II" },
] as const;

export function roundAmount(value: number, rule: RoundingRule = "NEAREST_RUPEE"): number {
  if (!Number.isFinite(value)) return 0;
  switch (rule) {
    case "CEIL_RUPEE":
      return Math.ceil(value);
    case "FLOOR_RUPEE":
      return Math.floor(value);
    case "EXACT_PAISE":
      return Math.round(value * 100) / 100;
    case "NEAREST_RUPEE":
    default:
      return Math.round(value);
  }
}

export function roundTwo(value: number): number {
  return Math.round(value * 100) / 100;
}

export function getCalendarDaysInMonth(month: number, year: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function getEsiContributionPeriodKey(month: number, year: number): string {
  // ESIC contribution periods: Apr-Sep and Oct-Mar
  if (month >= 4 && month <= 9) {
    return `${year}-H1-APR-SEP`;
  }
  const fyStart = month >= 10 ? year : year - 1;
  return `${fyStart}-H2-OCT-MAR`;
}

export function getFyRemainingMonthsIncludingCurrent(month: number): number {
  // Apr=12, May=11, ..., Dec=4, Jan=3, Feb=2, Mar=1
  return month >= 4 ? 16 - month : 4 - month;
}

/**
 * Evaluate custom earning and deduction components (fixed, % of Basic, or % of Gross).
 */
export function evaluateCustomComponents(params: {
  components: CustomPayComponent[];
  basic: number;
  grossBeforeCustom: number;
  payFactor: number;
  roundingRule?: RoundingRule;
}): {
  extraEarnings: number;
  extraDeductions: number;
  items: Array<{ code: string; name: string; kind: "EARNING" | "DEDUCTION"; amount: number }>;
} {
  const rule = params.roundingRule ?? "NEAREST_RUPEE";
  let extraEarnings = 0;
  let extraDeductions = 0;
  const items: Array<{
    code: string;
    name: string;
    kind: "EARNING" | "DEDUCTION";
    amount: number;
  }> = [];

  for (const c of params.components) {
    let baseAmount = c.value;
    if (c.mode === "PERCENT_BASIC") {
      baseAmount = (params.basic * c.value) / 100;
    } else if (c.mode === "PERCENT_GROSS") {
      baseAmount = (params.grossBeforeCustom * c.value) / 100;
    }
    const amt = roundAmount(baseAmount * params.payFactor, rule);
    if (c.kind === "EARNING") extraEarnings += amt;
    else extraDeductions += amt;
    items.push({ code: c.code, name: c.name, kind: c.kind, amount: amt });
  }

  return {
    extraEarnings: roundTwo(extraEarnings),
    extraDeductions: roundTwo(extraDeductions),
    items,
  };
}

/**
 * Compute monthly Salary Structure breakdown from target Monthly CTC or Gross using grade percentages.
 */
export function calculateStructureFromCtc(params: {
  targetMonthlyCtc: number;
  basicPercent: number;
  hraPercentOfBasic: number;
  conveyanceFixed: number;
  medicalFixed: number;
  otherAllowancesFixed?: number;
  pfApplicable: boolean;
  pfOnFullBasic: boolean;
  pfEmployerPercent?: number;
  pfCeiling?: number;
  esiApplicable: boolean;
  esiEmployerPercent?: number;
  esiCeiling?: number;
  roundingRule?: RoundingRule;
}): {
  basic: number;
  hra: number;
  conveyanceAllowance: number;
  medicalAllowance: number;
  specialAllowance: number;
  otherAllowances: number;
  grossMonthly: number;
  pfEmployer: number;
  esiEmployer: number;
  ctcMonthly: number;
} {
  const rule = params.roundingRule ?? "NEAREST_RUPEE";
  const ctc = Math.max(0, params.targetMonthlyCtc);
  const pfRate = (params.pfEmployerPercent ?? 12) / 100;
  const pfCap = params.pfCeiling ?? 15000;
  const esiRate = (params.esiEmployerPercent ?? 3.25) / 100;
  const esiCap = params.esiCeiling ?? 21000;

  // Iterate 3 passes so employer PF + ESI + Gross sum accurately to target CTC
  let estGross = ctc * 0.92;
  for (let i = 0; i < 6; i++) {
    const basic = roundAmount((estGross * params.basicPercent) / 100, rule);
    const pfEmp = params.pfApplicable
      ? roundAmount((params.pfOnFullBasic ? basic : Math.min(basic, pfCap)) * pfRate, rule)
      : 0;
    const esiEmp =
      params.esiApplicable && estGross <= esiCap ? roundAmount(estGross * esiRate, rule) : 0;
    estGross = Math.max(0, ctc - pfEmp - esiEmp);
  }

  const grossMonthly = roundAmount(estGross, rule);
  const basic = roundAmount((grossMonthly * params.basicPercent) / 100, rule);
  const hra = roundAmount((basic * params.hraPercentOfBasic) / 100, rule);
  const conveyanceAllowance = Math.min(
    params.conveyanceFixed,
    Math.max(0, grossMonthly - basic - hra)
  );
  const medicalAllowance = Math.min(
    params.medicalFixed,
    Math.max(0, grossMonthly - basic - hra - conveyanceAllowance)
  );
  const otherAllowances = Math.min(
    params.otherAllowancesFixed ?? 0,
    Math.max(0, grossMonthly - basic - hra - conveyanceAllowance - medicalAllowance)
  );
  const specialAllowance = Math.max(
    0,
    grossMonthly - basic - hra - conveyanceAllowance - medicalAllowance - otherAllowances
  );

  const pfEmployer = params.pfApplicable
    ? roundAmount((params.pfOnFullBasic ? basic : Math.min(basic, pfCap)) * pfRate, rule)
    : 0;
  const esiEmployer =
    params.esiApplicable && grossMonthly <= esiCap
      ? roundAmount(grossMonthly * esiRate, rule)
      : 0;

  return {
    basic,
    hra,
    conveyanceAllowance,
    medicalAllowance,
    specialAllowance,
    otherAllowances,
    grossMonthly,
    pfEmployer,
    esiEmployer,
    ctcMonthly: roundAmount(grossMonthly + pfEmployer + esiEmployer, rule),
  };
}

/**
 * Compute paid days and pay factor for a month handling mid-month joiners, mid-month leavers, and LOP.
 */
export function calculateMonthlyPayableDays(params: {
  month: number;
  year: number;
  joiningDate: Date | string;
  exitDate?: Date | string | null;
  lopDays: number;
}): {
  calendarDays: number;
  activeDays: number;
  lopDays: number;
  paidDays: number;
  payFactor: number;
  isMidMonthJoiner: boolean;
  isMidMonthLeaver: boolean;
} {
  const calendarDays = getCalendarDaysInMonth(params.month, params.year);
  const join =
    typeof params.joiningDate === "string"
      ? new Date(`${params.joiningDate.slice(0, 10)}T00:00:00Z`)
      : params.joiningDate;
  const exit = params.exitDate
    ? typeof params.exitDate === "string"
      ? new Date(`${params.exitDate.slice(0, 10)}T00:00:00Z`)
      : params.exitDate
    : null;

  const monthStart = new Date(Date.UTC(params.year, params.month - 1, 1));
  const monthEnd = new Date(Date.UTC(params.year, params.month - 1, calendarDays));

  if (join.getTime() > monthEnd.getTime()) {
    return {
      calendarDays,
      activeDays: 0,
      lopDays: 0,
      paidDays: 0,
      payFactor: 0,
      isMidMonthJoiner: true,
      isMidMonthLeaver: false,
    };
  }
  if (exit && exit.getTime() < monthStart.getTime()) {
    return {
      calendarDays,
      activeDays: 0,
      lopDays: 0,
      paidDays: 0,
      payFactor: 0,
      isMidMonthJoiner: false,
      isMidMonthLeaver: true,
    };
  }

  const isMidMonthJoiner =
    join.getUTCFullYear() === params.year &&
    join.getUTCMonth() + 1 === params.month &&
    join.getUTCDate() > 1;
  const isMidMonthLeaver = Boolean(
    exit &&
      exit.getUTCFullYear() === params.year &&
      exit.getUTCMonth() + 1 === params.month &&
      exit.getUTCDate() < calendarDays
  );

  const startDay = isMidMonthJoiner ? join.getUTCDate() : 1;
  const endDay = isMidMonthLeaver && exit ? exit.getUTCDate() : calendarDays;
  const activeDays = Math.max(0, endDay - startDay + 1);
  const lopClamped = Math.max(0, Math.min(activeDays, params.lopDays));
  const paidDays = Math.max(0, activeDays - lopClamped);
  const payFactor = calendarDays > 0 ? paidDays / calendarDays : 0;

  return {
    calendarDays,
    activeDays,
    lopDays: lopClamped,
    paidDays,
    payFactor,
    isMidMonthJoiner,
    isMidMonthLeaver,
  };
}

/**
 * Compute hourly rate and approved overtime pay.
 */
export interface SalaryOvertimeConfig {
  overtimeEligible?: boolean | null;
  hourlyRateOverride?: number;
  multiplierOverride?: number;
  extraOtAllowance?: number;
}

export function parseSalaryOvertimeConfig(notes?: string | null): SalaryOvertimeConfig {
  if (!notes) return {};
  try {
    const parsed = JSON.parse(notes) as Partial<SalaryOvertimeConfig>;
    return {
      overtimeEligible:
        typeof parsed.overtimeEligible === "boolean" ? parsed.overtimeEligible : null,
      hourlyRateOverride:
        typeof parsed.hourlyRateOverride === "number" && parsed.hourlyRateOverride > 0
          ? parsed.hourlyRateOverride
          : 0,
      multiplierOverride:
        typeof parsed.multiplierOverride === "number" && parsed.multiplierOverride > 0
          ? parsed.multiplierOverride
          : 0,
      extraOtAllowance:
        typeof parsed.extraOtAllowance === "number" && parsed.extraOtAllowance > 0
          ? parsed.extraOtAllowance
          : 0,
    };
  } catch {
    return {};
  }
}

export function serializeSalaryOvertimeConfig(config?: SalaryOvertimeConfig | null): string | null {
  if (!config) return null;
  const hasExplicitEligibility = typeof config.overtimeEligible === "boolean";
  const hourlyRateOverride = Number(config.hourlyRateOverride || 0);
  const multiplierOverride = Number(config.multiplierOverride || 0);
  const extraOtAllowance = Number(config.extraOtAllowance || 0);
  if (!hasExplicitEligibility && hourlyRateOverride <= 0 && multiplierOverride <= 0 && extraOtAllowance <= 0) {
    return null;
  }
  return JSON.stringify({
    ...(hasExplicitEligibility ? { overtimeEligible: config.overtimeEligible } : {}),
    hourlyRateOverride,
    multiplierOverride,
    extraOtAllowance,
  });
}

export function calculateOvertimePay(params: {
  approvedOvertimeMinutes: number;
  grossMonthly: number;
  basicMonthly: number;
  calendarDaysInMonth: number;
  empGroup: EmployeeGroup;
  employmentType: EmploymentType;
  overtimeEligible?: boolean | null;
  shiftMultiplier?: number | null;
  shiftDivisorDays?: number;
  shiftDivisorHours?: number;
  formula?: HourlyRateFormula;
  roundingRule?: RoundingRule;
  customHourlyRate?: number | null;
  customMultiplier?: number | null;
  extraOtPay?: number | null;
}): {
  overtimeHours: number;
  hourlyRate: number;
  multiplier: number;
  overtimePay: number;
} {
  if (params.overtimeEligible === false) {
    return { overtimeHours: 0, hourlyRate: 0, multiplier: 2, overtimePay: 0 };
  }
  const hours = roundTwo(Math.max(0, params.approvedOvertimeMinutes) / 60);
  if (hours <= 0) {
    return { overtimeHours: 0, hourlyRate: 0, multiplier: 1, overtimePay: 0 };
  }

  const divDays = params.shiftDivisorDays ?? 26;
  const divHours = params.shiftDivisorHours ?? 8;
  const formula = params.formula ?? "GROSS_26_8";

  let baseHourly = 0;
  if (params.customHourlyRate && params.customHourlyRate > 0) {
    baseHourly = params.customHourlyRate;
  } else if (formula === "GROSS_CALENDAR_8") {
    baseHourly = params.grossMonthly / Math.max(1, params.calendarDaysInMonth) / divHours;
  } else if (formula === "BASIC_26_8") {
    baseHourly = params.basicMonthly / Math.max(1, divDays) / divHours;
  } else {
    baseHourly = params.grossMonthly / Math.max(1, divDays) / divHours;
  }

  const defaultMult =
    params.overtimeEligible === true ||
    params.empGroup === EmployeeGroup.PLANT ||
    params.employmentType === EmploymentType.CONTRACT
      ? 2.0
      : 1.0;
  const multiplier =
    params.customMultiplier && params.customMultiplier > 0
      ? params.customMultiplier
      : params.shiftMultiplier && params.shiftMultiplier > 0
      ? params.shiftMultiplier
      : defaultMult;

  const extraPay = params.extraOtPay && params.extraOtPay > 0 ? params.extraOtPay : 0;
  const overtimePay = roundAmount(
    hours * baseHourly * multiplier + extraPay,
    params.roundingRule ?? "NEAREST_RUPEE"
  );

  return {
    overtimeHours: hours,
    hourlyRate: roundTwo(baseHourly),
    multiplier,
    overtimePay,
  };
}

/**
 * Resolve PF wage ceiling for a payroll month, handling the 17 Sep 2026 change
 * (Rs 15,000 before 17 Sep 2026, Rs 25,000 from 17 Sep 2026, with Sep 2026 split 16/30 + 14/30).
 */
export function resolvePfWageForPeriod(params: {
  earnedBasic: number;
  pfOnFullBasic: boolean;
  month?: number;
  year?: number;
  explicitCeiling?: number;
  ceilingBeforeSep17?: number;
  ceilingFromSep17?: number;
}): {
  pfWage: number;
  epsWage: number;
  effectiveCeiling: number;
  isSplitMonth: boolean;
} {
  const preCap = params.ceilingBeforeSep17 ?? 15000;
  const postCap = params.ceilingFromSep17 ?? 25000;

  if (params.explicitCeiling !== undefined) {
    const cap = params.explicitCeiling;
    return {
      pfWage: roundTwo(params.pfOnFullBasic ? params.earnedBasic : Math.min(params.earnedBasic, cap)),
      epsWage: roundTwo(Math.min(params.earnedBasic, cap)),
      effectiveCeiling: cap,
      isSplitMonth: false,
    };
  }

  if (params.month !== undefined && params.year !== undefined) {
    const ym = params.year * 12 + params.month;
    const sep2026Ym = 2026 * 12 + 9;
    if (ym === sep2026Ym) {
      // Days 1..16 (16 days) at Rs 15,000 cap; Days 17..30 (14 days) at Rs 25,000 cap
      const seg1Weight = 16 / 30;
      const seg2Weight = 14 / 30;
      const pfWage = params.pfOnFullBasic
        ? params.earnedBasic
        : seg1Weight * Math.min(params.earnedBasic, preCap) +
          seg2Weight * Math.min(params.earnedBasic, postCap);
      const epsWage =
        seg1Weight * Math.min(params.earnedBasic, preCap) +
        seg2Weight * Math.min(params.earnedBasic, postCap);
      return {
        pfWage: roundTwo(pfWage),
        epsWage: roundTwo(epsWage),
        effectiveCeiling: roundTwo(seg1Weight * preCap + seg2Weight * postCap),
        isSplitMonth: true,
      };
    }
    const cap = ym > sep2026Ym ? postCap : preCap;
    return {
      pfWage: roundTwo(params.pfOnFullBasic ? params.earnedBasic : Math.min(params.earnedBasic, cap)),
      epsWage: roundTwo(Math.min(params.earnedBasic, cap)),
      effectiveCeiling: cap,
      isSplitMonth: false,
    };
  }

  // Backward-compatible default when month/year omitted
  return {
    pfWage: roundTwo(params.pfOnFullBasic ? params.earnedBasic : Math.min(params.earnedBasic, preCap)),
    epsWage: roundTwo(Math.min(params.earnedBasic, preCap)),
    effectiveCeiling: preCap,
    isSplitMonth: false,
  };
}

/**
 * EPF + EPS + EDLI + Admin charges calculation with split-month wage ceiling or full-basic mode.
 */
export function calculatePfContribution(params: {
  pfApplicable: boolean;
  pfOnFullBasic: boolean;
  earnedBasic: number;
  wageCeiling?: number;
  month?: number;
  year?: number;
  ceilingBeforeSep17?: number;
  ceilingFromSep17?: number;
  employeePercent?: number;
  employerPercent?: number;
  edliPercent?: number;
  adminPercent?: number;
  roundingRule?: RoundingRule;
}): {
  pfWage: number;
  effectiveCeiling: number;
  isSplitMonth: boolean;
  pfEmployee: number;
  pfEmployerTotal: number;
  pfEmployerEps: number;
  pfEmployerEpf: number;
  pfEmployerEdli: number;
  pfEmployerAdmin: number;
} {
  if (!params.pfApplicable || params.earnedBasic <= 0) {
    return {
      pfWage: 0,
      effectiveCeiling: 0,
      isSplitMonth: false,
      pfEmployee: 0,
      pfEmployerTotal: 0,
      pfEmployerEps: 0,
      pfEmployerEpf: 0,
      pfEmployerEdli: 0,
      pfEmployerAdmin: 0,
    };
  }

  const resolved = resolvePfWageForPeriod({
    earnedBasic: params.earnedBasic,
    pfOnFullBasic: params.pfOnFullBasic,
    month: params.month,
    year: params.year,
    explicitCeiling: params.wageCeiling,
    ceilingBeforeSep17: params.ceilingBeforeSep17,
    ceilingFromSep17: params.ceilingFromSep17,
  });

  const empPct = (params.employeePercent ?? 12) / 100;
  const erPct = (params.employerPercent ?? 12) / 100;
  const edliPct = (params.edliPercent ?? 0.5) / 100;
  const adminPct = (params.adminPercent ?? 0.5) / 100;
  const rule = params.roundingRule ?? "NEAREST_RUPEE";

  const pfEmployee = roundAmount(resolved.pfWage * empPct, rule);
  const pfEmployerTotal = roundAmount(resolved.pfWage * erPct, rule);
  const pfEmployerEps = Math.min(pfEmployerTotal, roundAmount(resolved.epsWage * 0.0833, rule));
  const pfEmployerEpf = Math.max(0, roundAmount(pfEmployerTotal - pfEmployerEps, rule));
  const pfEmployerEdli = roundAmount(resolved.epsWage * edliPct, rule);
  const pfEmployerAdmin = roundAmount(resolved.pfWage * adminPct, rule);

  return {
    pfWage: resolved.pfWage,
    effectiveCeiling: resolved.effectiveCeiling,
    isSplitMonth: resolved.isSplitMonth,
    pfEmployee,
    pfEmployerTotal,
    pfEmployerEps,
    pfEmployerEpf,
    pfEmployerEdli,
    pfEmployerAdmin,
  };
}

/**
 * ESIC calculation (0.75% employee + 3.25% employer) with <=21,000 threshold and contribution period continuation.
 */
export function calculateEsiContribution(params: {
  esiApplicable: boolean;
  structureGrossMonthly: number;
  earnedGrossForEsi: number;
  wasEligibleEarlierInPeriod: boolean;
  wageCeiling?: number;
  employeePercent?: number;
  employerPercent?: number;
  roundingRule?: RoundingRule;
}): {
  eligible: boolean;
  continuationApplied: boolean;
  esiEmployee: number;
  esiEmployer: number;
} {
  if (!params.esiApplicable || params.earnedGrossForEsi <= 0) {
    return {
      eligible: false,
      continuationApplied: false,
      esiEmployee: 0,
      esiEmployer: 0,
    };
  }

  const ceiling = params.wageCeiling ?? 21000;
  const withinThreshold = params.structureGrossMonthly <= ceiling;
  const continuationApplied = !withinThreshold && params.wasEligibleEarlierInPeriod;

  if (!withinThreshold && !continuationApplied) {
    return {
      eligible: false,
      continuationApplied: false,
      esiEmployee: 0,
      esiEmployer: 0,
    };
  }

  const empRate = (params.employeePercent ?? 0.75) / 100;
  const erRate = (params.employerPercent ?? 3.25) / 100;
  // ESIC statutory rule rounds employee & employer contribution up to next rupee or nearest per config
  const rule = params.roundingRule ?? "CEIL_RUPEE";

  return {
    eligible: true,
    continuationApplied,
    esiEmployee: roundAmount(params.earnedGrossForEsi * empRate, rule),
    esiEmployer: roundAmount(params.earnedGrossForEsi * erRate, rule),
  };
}

/**
 * Gujarat Professional Tax slab lookup (default: <= 12,000 Nil, > 12,000 Rs 200/month).
 */
export function calculateProfessionalTax(params: {
  ptApplicable: boolean;
  earnedGross: number;
  slabs?: PtSlabInput[];
}): number {
  if (!params.ptApplicable || params.earnedGross <= 0) return 0;
  const slabs =
    params.slabs && params.slabs.length > 0 ? params.slabs : DEFAULT_GUJARAT_PT_SLABS;
  const sorted = [...slabs].sort((a, b) => a.minGross - b.minGross);

  for (const s of sorted) {
    const maxBound = s.maxGross ?? Infinity;
    // Handle both integer thresholds (12000 / 12001) and fractional paise cleanly
    if (params.earnedGross >= s.minGross && params.earnedGross <= maxBound) {
      return s.monthlyTax;
    }
  }
  // Fallback if fractional gross lands between consecutive slab boundaries (e.g. 12000.50)
  for (let i = sorted.length - 1; i >= 0; i--) {
    if (params.earnedGross > (sorted[i - 1]?.maxGross ?? -1)) {
      return sorted[i].monthlyTax;
    }
  }
  return 0;
}

/**
 * Section 192 Income Tax (TDS) monthly projection under New or Old Tax Regime.
 */
export function calculateMonthlyTdsProjection(params: {
  month: number;
  taxRegime: "NEW" | "OLD";
  ytdEarnedGross: number;
  currentMonthGross: number;
  recurringMonthlyGross: number;
  ytdTdsDeducted: number;
  annualPtEstimate: number;
  declaration?: {
    section80C?: number;
    section80D?: number;
    hraRentPaid?: number;
    homeLoanInterest?: number;
    otherDeductions?: number;
    previousEmployerIncome?: number;
    previousEmployerTds?: number;
  } | null;
  roundingRule?: RoundingRule;
}): {
  monthlyTds: number;
  projectedAnnualGross: number;
  standardDeduction: number;
  chapter6ADeductions: number;
  taxableIncome: number;
  annualBaseTax: number;
  rebate87A: number;
  cess4Percent: number;
  annualTotalTax: number;
  remainingTaxPayable: number;
  remainingMonths: number;
} {
  const remainingMonths = getFyRemainingMonthsIncludingCurrent(params.month);
  const futureMonths = Math.max(0, remainingMonths - 1);
  const decl = params.declaration ?? {};

  const projectedAnnualGross = roundTwo(
    params.ytdEarnedGross +
      params.currentMonthGross +
      futureMonths * params.recurringMonthlyGross +
      (decl.previousEmployerIncome ?? 0)
  );

  const isNew = params.taxRegime !== "OLD";
  const standardDeduction = Math.min(projectedAnnualGross, isNew ? 75000 : 50000);

  let chapter6ADeductions = 0;
  if (!isNew) {
    const d80C = Math.min(150000, Math.max(0, decl.section80C ?? 0));
    const d80D = Math.min(75000, Math.max(0, decl.section80D ?? 0));
    const dHra = Math.max(0, decl.hraRentPaid ?? 0);
    const dHomeLoan = Math.min(200000, Math.max(0, decl.homeLoanInterest ?? 0));
    const dOther = Math.max(0, decl.otherDeductions ?? 0);
    const ptDed = Math.min(2500, Math.max(0, params.annualPtEstimate));
    chapter6ADeductions = roundTwo(d80C + d80D + dHra + dHomeLoan + dOther + ptDed);
  }

  const taxableIncome = Math.max(
    0,
    roundTwo(projectedAnnualGross - standardDeduction - chapter6ADeductions)
  );

  let annualBaseTax = 0;
  if (isNew) {
    // New Regime slabs (FY 2025-26 / 2026-27): 0-4L 0%, 4-8L 5%, 8-12L 10%, 12-16L 15%, 16-20L 20%, 20-24L 25%, >24L 30%
    const slabs: Array<[number, number, number]> = [
      [400000, 800000, 0.05],
      [800000, 1200000, 0.1],
      [1200000, 1600000, 0.15],
      [1600000, 2000000, 0.2],
      [2000000, 2400000, 0.25],
      [2400000, Infinity, 0.3],
    ];
    for (const [low, high, rate] of slabs) {
      if (taxableIncome > low) {
        annualBaseTax += (Math.min(taxableIncome, high) - low) * rate;
      }
    }
  } else {
    // Old Regime slabs: 0-2.5L 0%, 2.5-5L 5%, 5-10L 20%, >10L 30%
    const slabs: Array<[number, number, number]> = [
      [250000, 500000, 0.05],
      [500000, 1000000, 0.2],
      [1000000, Infinity, 0.3],
    ];
    for (const [low, high, rate] of slabs) {
      if (taxableIncome > low) {
        annualBaseTax += (Math.min(taxableIncome, high) - low) * rate;
      }
    }
  }

  // Section 87A Rebate: New Regime <= 12L full tax rebate; Old Regime <= 5L up to Rs 12,500
  let rebate87A = 0;
  if (isNew && taxableIncome <= 1200000) {
    rebate87A = annualBaseTax;
  } else if (!isNew && taxableIncome <= 500000) {
    rebate87A = Math.min(12500, annualBaseTax);
  }

  const taxAfterRebate = Math.max(0, annualBaseTax - rebate87A);
  const cess4Percent = roundTwo(taxAfterRebate * 0.04);
  const annualTotalTax = roundAmount(taxAfterRebate + cess4Percent, "NEAREST_RUPEE");
  const remainingTaxPayable = Math.max(
    0,
    annualTotalTax - params.ytdTdsDeducted - (decl.previousEmployerTds ?? 0)
  );
  const monthlyTds =
    remainingTaxPayable > 0
      ? roundAmount(
          remainingTaxPayable / Math.max(1, remainingMonths),
          params.roundingRule ?? "NEAREST_RUPEE"
        )
      : 0;

  return {
    monthlyTds,
    projectedAnnualGross,
    standardDeduction,
    chapter6ADeductions,
    taxableIncome,
    annualBaseTax: roundTwo(annualBaseTax),
    rebate87A: roundTwo(rebate87A),
    cess4Percent,
    annualTotalTax,
    remainingTaxPayable: roundTwo(remainingTaxPayable),
    remainingMonths,
  };
}

/**
 * Calculate backdated revision arrears across completed paid prior months before current run month.
 */
export function calculateRevisionArrears(params: {
  effectiveFrom: Date | string;
  currentRunMonth: number;
  currentRunYear: number;
  oldGrossMonthly: number;
  newGrossMonthly: number;
  paidPriorMonths: Array<{ month: number; year: number; paidDays: number; calendarDays: number }>;
  roundingRule?: RoundingRule;
}): {
  arrearsAmount: number;
  monthsCovered: number;
  breakdown: Array<{ month: number; year: number; delta: number }>;
} {
  const deltaMonthly = params.newGrossMonthly - params.oldGrossMonthly;
  if (deltaMonthly <= 0) {
    return { arrearsAmount: 0, monthsCovered: 0, breakdown: [] };
  }

  const eff =
    typeof params.effectiveFrom === "string"
      ? new Date(`${params.effectiveFrom.slice(0, 10)}T00:00:00Z`)
      : params.effectiveFrom;
  const effYm = eff.getUTCFullYear() * 12 + (eff.getUTCMonth() + 1);
  const runYm = params.currentRunYear * 12 + params.currentRunMonth;
  if (effYm >= runYm) {
    return { arrearsAmount: 0, monthsCovered: 0, breakdown: [] };
  }

  const rule = params.roundingRule ?? "NEAREST_RUPEE";
  const breakdown: Array<{ month: number; year: number; delta: number }> = [];
  let total = 0;

  for (const pm of params.paidPriorMonths) {
    const pmYm = pm.year * 12 + pm.month;
    if (pmYm >= effYm && pmYm < runYm) {
      const monthCalDays = pm.calendarDays || getCalendarDaysInMonth(pm.month, pm.year);
      const effStartDay =
        pmYm === effYm && eff.getUTCDate() > 1 ? eff.getUTCDate() : 1;
      const eligibleDaysRatio = Math.max(
        0,
        Math.min(1, (monthCalDays - effStartDay + 1) / monthCalDays)
      );
      const paidFactor = Math.max(0, Math.min(1, pm.paidDays / monthCalDays));
      const monthDelta = roundAmount(deltaMonthly * eligibleDaysRatio * paidFactor, rule);
      if (monthDelta > 0) {
        total += monthDelta;
        breakdown.push({ month: pm.month, year: pm.year, delta: monthDelta });
      }
    }
  }

  return {
    arrearsAmount: roundAmount(total, rule),
    monthsCovered: breakdown.length,
    breakdown,
  };
}

/**
 * Compute EMI deduction or full recovery for active Loans & Advances.
 */
export function calculateLoanDeductionForRun(params: {
  loans: Array<{
    id: string;
    type: string;
    monthlyEmi: number;
    remainingAmount: number;
    startMonth: number;
    startYear: number;
    status: string;
    approvalStatus: string;
    skippedThisMonth?: boolean;
  }>;
  month: number;
  year: number;
  isFnf?: boolean;
}): {
  totalDeduction: number;
  deductions: Array<{ loanId: string; type: string; amount: number }>;
} {
  const targetYm = params.year * 12 + params.month;
  const deductions: Array<{ loanId: string; type: string; amount: number }> = [];
  let totalDeduction = 0;

  for (const l of params.loans) {
    if (l.status !== "ACTIVE" || l.approvalStatus !== "APPROVED" || l.remainingAmount <= 0) {
      continue;
    }
    const startYm = l.startYear * 12 + l.startMonth;
    if (!params.isFnf && targetYm < startYm) continue;
    if (!params.isFnf && l.skippedThisMonth) continue;

    const amt = params.isFnf
      ? roundTwo(l.remainingAmount)
      : roundTwo(Math.min(l.monthlyEmi, l.remainingAmount));
    if (amt > 0) {
      deductions.push({ loanId: l.id, type: l.type, amount: amt });
      totalDeduction = roundTwo(totalDeduction + amt);
    }
  }

  return { totalDeduction, deductions };
}

/**
 * Validate payroll run state machine transitions: DRAFT -> REVIEWED -> APPROVED -> LOCKED -> PAID (+ Super Admin UNLOCK).
 */
export function canTransitionPayrollRunStatus(params: {
  from: PayrollRunStatus;
  to: PayrollRunStatus;
  isSuperAdmin?: boolean;
  unlockReason?: string;
}): { allowed: boolean; reason?: string } {
  const { from, to } = params;
  if (from === to) {
    return { allowed: false, reason: `Payroll run is already in ${from} status.` };
  }

  const forward: Record<PayrollRunStatus, PayrollRunStatus[]> = {
    [PayrollRunStatus.DRAFT]: [PayrollRunStatus.REVIEWED, PayrollRunStatus.APPROVED],
    [PayrollRunStatus.REVIEWED]: [PayrollRunStatus.APPROVED, PayrollRunStatus.DRAFT],
    [PayrollRunStatus.APPROVED]: [PayrollRunStatus.LOCKED, PayrollRunStatus.PAID, PayrollRunStatus.DRAFT],
    [PayrollRunStatus.LOCKED]: [PayrollRunStatus.PAID, PayrollRunStatus.DRAFT],
    [PayrollRunStatus.PAID]: [],
  };

  if (!forward[from]?.includes(to)) {
    return {
      allowed: false,
      reason: `Invalid payroll state transition from ${from} to ${to}.`,
    };
  }

  if ((from === PayrollRunStatus.LOCKED || from === PayrollRunStatus.APPROVED) && to === PayrollRunStatus.DRAFT) {
    if (!params.isSuperAdmin) {
      return {
        allowed: false,
        reason: "Only Super Admin can unlock an approved/locked payroll run.",
      };
    }
    if (!params.unlockReason || params.unlockReason.trim().length < 3) {
      return {
        allowed: false,
        reason: "Unlock reason is required to unlock an approved/locked payroll run.",
      };
    }
  }

  return { allowed: true };
}

/**
 * Calculate Full and Final (FnF) settlement components for an exiting employee.
 */
export function calculateFullAndFinalSettlement(params: {
  joiningDate: Date | string;
  lastWorkingDate: Date | string;
  basicMonthly: number;
  grossMonthly: number;
  pendingSalaryDays: number;
  monthCalendarDays: number;
  encashableEarnedDays: number;
  noticePeriodDays: number;
  noticeServedDays: number;
  employerWaivedNoticeRecovery?: boolean;
  companyInitiatedTermination?: boolean;
  gratuityMinYears?: number;
  bonusDue: number;
  reimbursementsApproved: number;
  outstandingLoanBalance: number;
  roundingRule?: RoundingRule;
}): {
  pendingSalary: number;
  leaveEncashment: number;
  noticePayAdjustment: number; // + payout or - recovery
  gratuityEligible: boolean;
  serviceYearsCompleted: number;
  gratuityAmount: number;
  bonusDue: number;
  reimbursementsApproved: number;
  loanRecovery: number;
  fnfGross: number;
  fnfDeductions: number;
  fnfNetPay: number;
} {
  const rule = params.roundingRule ?? "NEAREST_RUPEE";
  const join =
    typeof params.joiningDate === "string"
      ? new Date(`${params.joiningDate.slice(0, 10)}T00:00:00Z`)
      : params.joiningDate;
  const lwd =
    typeof params.lastWorkingDate === "string"
      ? new Date(`${params.lastWorkingDate.slice(0, 10)}T00:00:00Z`)
      : params.lastWorkingDate;

  const pendingSalary = roundAmount(
    (params.grossMonthly * Math.max(0, params.pendingSalaryDays)) /
      Math.max(1, params.monthCalendarDays),
    rule
  );
  const dailyBasic = params.basicMonthly / 26;
  const leaveEncashment = roundAmount(
    Math.max(0, params.encashableEarnedDays) * dailyBasic,
    rule
  );

  // Notice period shortfall recovery or payout
  const shortfallDays = Math.max(0, params.noticePeriodDays - params.noticeServedDays);
  let noticePayAdjustment = 0;
  if (shortfallDays > 0) {
    const dailyGross = params.grossMonthly / 30;
    if (params.companyInitiatedTermination) {
      noticePayAdjustment = roundAmount(shortfallDays * dailyGross, rule);
    } else if (!params.employerWaivedNoticeRecovery) {
      noticePayAdjustment = -roundAmount(shortfallDays * dailyGross, rule);
    }
  }

  // Gratuity under Payment of Gratuity Act: (15/26) * lastBasic * completedYears (min 5 years, >6mo rounds up)
  const totalDays = Math.max(0, (lwd.getTime() - join.getTime()) / 86_400_000);
  const exactYears = totalDays / 365.25;
  const minYears = params.gratuityMinYears ?? 5;
  const completedYears =
    exactYears >= minYears ? Math.floor(exactYears + 0.5) : Math.floor(exactYears);
  const gratuityEligible = exactYears >= 4.75 && completedYears >= minYears;
  const gratuityAmount = gratuityEligible
    ? roundAmount((15 / 26) * params.basicMonthly * completedYears, rule)
    : 0;

  const fnfGross = roundAmount(
    pendingSalary +
      leaveEncashment +
      Math.max(0, noticePayAdjustment) +
      gratuityAmount +
      Math.max(0, params.bonusDue) +
      Math.max(0, params.reimbursementsApproved),
    rule
  );
  const noticeRecovery = noticePayAdjustment < 0 ? Math.abs(noticePayAdjustment) : 0;
  const loanRecovery = roundAmount(Math.max(0, params.outstandingLoanBalance), rule);
  const fnfDeductions = roundAmount(noticeRecovery + loanRecovery, rule);
  const fnfNetPay = roundAmount(fnfGross - fnfDeductions, rule);

  return {
    pendingSalary,
    leaveEncashment,
    noticePayAdjustment,
    gratuityEligible,
    serviceYearsCompleted: roundTwo(exactYears),
    gratuityAmount,
    bonusDue: roundAmount(Math.max(0, params.bonusDue), rule),
    reimbursementsApproved: roundAmount(Math.max(0, params.reimbursementsApproved), rule),
    loanRecovery,
    fnfGross,
    fnfDeductions,
    fnfNetPay,
  };
}

/**
 * Convert Indian Rupee amount to words for branded payslips.
 */
export function amountInIndianWords(amount: number): string {
  const n = Math.round(Math.max(0, amount));
  if (n === 0) return "Rupees Zero Only";

  const ones = [
    "",
    "One",
    "Two",
    "Three",
    "Four",
    "Five",
    "Six",
    "Seven",
    "Eight",
    "Nine",
    "Ten",
    "Eleven",
    "Twelve",
    "Thirteen",
    "Fourteen",
    "Fifteen",
    "Sixteen",
    "Seventeen",
    "Eighteen",
    "Nineteen",
  ];
  const tens = [
    "",
    "",
    "Twenty",
    "Thirty",
    "Forty",
    "Fifty",
    "Sixty",
    "Seventy",
    "Eighty",
    "Ninety",
  ];

  const twoDigits = (x: number): string => {
    if (x < 20) return ones[x];
    return `${tens[Math.floor(x / 10)]}${x % 10 ? ` ${ones[x % 10]}` : ""}`;
  };

  const parts: string[] = [];
  const crore = Math.floor(n / 10000000);
  const lakh = Math.floor((n % 10000000) / 100000);
  const thousand = Math.floor((n % 100000) / 1000);
  const hundred = Math.floor((n % 1000) / 100);
  const rem = n % 100;

  if (crore > 0) parts.push(`${twoDigits(crore)} Crore`);
  if (lakh > 0) parts.push(`${twoDigits(lakh)} Lakh`);
  if (thousand > 0) parts.push(`${twoDigits(thousand)} Thousand`);
  if (hundred > 0) parts.push(`${ones[hundred]} Hundred`);
  if (rem > 0) parts.push(`${parts.length > 0 ? "and " : ""}${twoDigits(rem)}`);

  return `Rupees ${parts.join(" ")} Only`;
}

export interface StructureQualityIssue {
  code: "COMPONENTS_MISMATCH" | "BASIC_BELOW_MIN_PERCENT";
  severity: "red" | "amber";
  message: string;
}

/**
 * Validates that salary structure components sum to Gross Monthly (within ₹1 rounding tolerance)
 * and Basic pay meets the configurable minimum percentage of Gross.
 */
export function validateSalaryStructureQuality(params: {
  basic: number;
  hra: number;
  conveyanceAllowance: number;
  medicalAllowance: number;
  specialAllowance: number;
  otherAllowances: number;
  customComponents?: CustomPayComponent[] | null;
  grossMonthly: number;
  minBasicPercent?: number;
}): {
  valid: boolean;
  componentsSum: number;
  basicPercentOfGross: number;
  issues: StructureQualityIssue[];
} {
  const minBasicPct = params.minBasicPercent ?? 40;
  const fixedBaseSum =
    params.basic +
    params.hra +
    params.conveyanceAllowance +
    params.medicalAllowance +
    params.specialAllowance +
    params.otherAllowances;
  const customExtra = (params.customComponents ?? [])
    .filter((c) => c.kind === "EARNING")
    .reduce((s, c) => {
      if (c.mode === "PERCENT_BASIC") return s + (params.basic * c.value) / 100;
      if (c.mode === "PERCENT_GROSS") return s + (params.grossMonthly * c.value) / 100;
      return s + c.value;
    }, 0);
  const componentsSum = roundTwo(fixedBaseSum + customExtra);
  const gross = roundTwo(params.grossMonthly);
  const basicPercentOfGross =
    gross > 0 ? roundTwo((params.basic / gross) * 100) : 0;

  const issues: StructureQualityIssue[] = [];
  if (Math.abs(componentsSum - gross) > 1) {
    issues.push({
      code: "COMPONENTS_MISMATCH",
      severity: "red",
      message: `Components sum (₹${componentsSum.toLocaleString("en-IN")}) does not equal Gross (₹${gross.toLocaleString("en-IN")}).`,
    });
  }
  if (gross > 0 && basicPercentOfGross < minBasicPct) {
    issues.push({
      code: "BASIC_BELOW_MIN_PERCENT",
      severity: "amber",
      message: `Basic (${basicPercentOfGross}%) is under ${minBasicPct}% of Gross.`,
    });
  }

  return {
    valid: issues.length === 0,
    componentsSum,
    basicPercentOfGross,
    issues,
  };
}

export interface NewRegimeTdsAnomaly {
  hasAnomaly: boolean;
  reason: string;
  workingSummary: string;
  expectedMonthlyTds: number;
  actualTds: number;
}

/**
 * Flag an employee on New Tax Regime whose TDS differs from Section 87A rebate / Sec 192 rules.
 */
export function checkNewRegimeTdsRebateAnomaly(params: {
  taxRegime: "NEW" | "OLD";
  month: number;
  grossMonthly: number;
  overrideTdsMonthly?: number;
  ytdEarnedGross?: number;
  ytdTdsDeducted?: number;
  rebateLimit?: number;
}): NewRegimeTdsAnomaly {
  if (params.taxRegime !== "NEW") {
    return {
      hasAnomaly: false,
      reason: "",
      workingSummary: "",
      expectedMonthlyTds: 0,
      actualTds: 0,
    };
  }
  const proj = calculateMonthlyTdsProjection({
    month: params.month,
    taxRegime: "NEW",
    ytdEarnedGross: params.ytdEarnedGross ?? Math.max(0, params.grossMonthly * (params.month >= 4 ? params.month - 4 : params.month + 8)),
    currentMonthGross: params.grossMonthly,
    recurringMonthlyGross: params.grossMonthly,
    ytdTdsDeducted: params.ytdTdsDeducted ?? 0,
    annualPtEstimate: params.grossMonthly > 12000 ? 2400 : 0,
  });

  const limit = params.rebateLimit ?? 1200000;
  const overrideTds = Math.max(0, params.overrideTdsMonthly ?? 0);
  const workingSummary = `Projected Annual Gross ₹${proj.projectedAnnualGross.toLocaleString("en-IN")} − Std Ded ₹${proj.standardDeduction.toLocaleString("en-IN")} = Taxable ₹${proj.taxableIncome.toLocaleString("en-IN")} | Rebate 87A (≤ ₹${limit.toLocaleString("en-IN")}): ₹${proj.rebate87A.toLocaleString("en-IN")} | Expected Monthly TDS: ₹${proj.monthlyTds.toLocaleString("en-IN")}`;

  if (proj.taxableIncome <= limit && overrideTds > 0) {
    return {
      hasAnomaly: true,
      reason: `New Regime taxable income ₹${proj.taxableIncome.toLocaleString("en-IN")} is within ₹12L Sec 87A rebate (TDS should be ₹0), but TDS override is ₹${overrideTds.toLocaleString("en-IN")}.`,
      workingSummary,
      expectedMonthlyTds: 0,
      actualTds: overrideTds,
    };
  }

  if (proj.taxableIncome > limit && overrideTds > 0 && Math.abs(overrideTds - proj.monthlyTds) > 50) {
    return {
      hasAnomaly: true,
      reason: `Manual TDS ₹${overrideTds.toLocaleString("en-IN")} differs from Sec 192 projection ₹${proj.monthlyTds.toLocaleString("en-IN")}.`,
      workingSummary,
      expectedMonthlyTds: proj.monthlyTds,
      actualTds: overrideTds,
    };
  }

  return {
    hasAnomaly: false,
    reason: "",
    workingSummary,
    expectedMonthlyTds: proj.monthlyTds,
    actualTds: overrideTds || proj.monthlyTds,
  };
}

/**
 * Plain-English step-by-step calculation breakdown for the Payroll Review Side Panel.
 */
export function buildPayrollCalculationSteps(item: {
  workingDays: number;
  presentDays: number;
  paidLeaveDays: number;
  lopDays: number;
  basicEarned: number;
  hraEarned: number;
  allowancesEarned: number;
  overtimeHours: number;
  overtimePay: number;
  incentiveBonus: number;
  arrearsEarned: number;
  expenseReimbursement: number;
  manualAdjustment: number;
  grossEarnings: number;
  pfEmployee: number;
  pfEmployer: number;
  esiEmployee: number;
  esiEmployer: number;
  professionalTax: number;
  tds: number;
  advanceRecovery: number;
  loanEmiDeducted: number;
  otherDeductions: number;
  totalDeductions: number;
  netPay: number;
  employerCost: number;
}): Array<{ label: string; detail: string }> {
  const paidDays = Math.max(0, Math.round((item.workingDays - item.lopDays) * 100) / 100);
  const steps: Array<{ label: string; detail: string }> = [
    {
      label: "1. Paid Days",
      detail: `${item.workingDays} days in month − ${item.lopDays} LOP days = ${paidDays} paid days (${item.presentDays} present + ${item.paidLeaveDays} paid leave)`,
    },
    {
      label: "2. Earned Salary",
      detail: `Basic ₹${item.basicEarned.toLocaleString("en-IN")} + HRA ₹${item.hraEarned.toLocaleString("en-IN")} + Allowances ₹${item.allowancesEarned.toLocaleString("en-IN")}`,
    },
  ];
  const extras: string[] = [];
  if (item.overtimePay > 0) extras.push(`OT (${item.overtimeHours}h) ₹${item.overtimePay.toLocaleString("en-IN")}`);
  if (item.incentiveBonus > 0) extras.push(`Incentives ₹${item.incentiveBonus.toLocaleString("en-IN")}`);
  if (item.arrearsEarned > 0) extras.push(`Arrears ₹${item.arrearsEarned.toLocaleString("en-IN")}`);
  if (item.expenseReimbursement > 0) extras.push(`Expenses ₹${item.expenseReimbursement.toLocaleString("en-IN")}`);
  if (item.manualAdjustment > 0) extras.push(`One-time addition ₹${item.manualAdjustment.toLocaleString("en-IN")}`);
  if (extras.length > 0) {
    steps.push({ label: "3. Additions", detail: extras.join(" + ") });
  }
  steps.push({
    label: `${extras.length > 0 ? "4" : "3"}. Total Gross`,
    detail: `Sum of all earnings = ₹${item.grossEarnings.toLocaleString("en-IN")}`,
  });
  const deds: string[] = [];
  if (item.pfEmployee > 0) deds.push(`PF 12% = ₹${item.pfEmployee.toLocaleString("en-IN")}`);
  if (item.esiEmployee > 0) deds.push(`ESI 0.75% = ₹${item.esiEmployee.toLocaleString("en-IN")}`);
  if (item.professionalTax > 0) deds.push(`PT = ₹${item.professionalTax.toLocaleString("en-IN")}`);
  if (item.tds > 0) deds.push(`TDS = ₹${item.tds.toLocaleString("en-IN")}`);
  if (item.loanEmiDeducted + item.advanceRecovery > 0) {
    deds.push(`Loan/Adv EMI = ₹${(item.loanEmiDeducted + item.advanceRecovery).toLocaleString("en-IN")}`);
  }
  if (item.otherDeductions > 0) deds.push(`Other/Fines = ₹${item.otherDeductions.toLocaleString("en-IN")}`);
  if (item.manualAdjustment < 0) {
    deds.push(`One-time deduction = ₹${Math.abs(item.manualAdjustment).toLocaleString("en-IN")}`);
  }
  steps.push({
    label: `${extras.length > 0 ? "5" : "4"}. Deductions`,
    detail: deds.length > 0 ? `${deds.join(" + ")} = ₹${item.totalDeductions.toLocaleString("en-IN")}` : "₹0",
  });
  steps.push({
    label: `${extras.length > 0 ? "6" : "5"}. Take-home Pay`,
    detail: `₹${item.grossEarnings.toLocaleString("en-IN")} Gross − ₹${item.totalDeductions.toLocaleString("en-IN")} Deductions = ₹${item.netPay.toLocaleString("en-IN")}`,
  });
  steps.push({
    label: `${extras.length > 0 ? "7" : "6"}. Cost to Company`,
    detail: `₹${item.grossEarnings.toLocaleString("en-IN")} Gross + Employer PF ₹${item.pfEmployer.toLocaleString("en-IN")} + Employer ESI ₹${item.esiEmployer.toLocaleString("en-IN")} (+ EDLI & Admin) = ₹${item.employerCost.toLocaleString("en-IN")}`,
  });
  return steps;
}
