import { PayrollRunStatus } from "@prisma/client";
import { validateSalaryStructureQuality } from "@/modules/hrm/payroll/calculations";
import type {
  PayrollItemRow,
  PayrollRunDetail,
  PayrollWorkspacePayload,
} from "@/components/hrm/payroll/payroll-types";

export type PayrollTopView = "monthly" | "salary" | "payslips_history" | "standard_rules";
export type PayrollStep = 1 | 2 | 3 | 4;
export type SetupSubtabKey = "structures" | "incentives" | "statutory" | "declarations";
export type ChecklistSeverity = "green" | "amber" | "red";

export interface ChecklistDeepLink {
  type: "hrm" | "salary" | "setup" | "standard_rules";
  tab?: string;
  subtab?: string;
  statusFilter?: string;
  setupTab?: SetupSubtabKey;
  label: string;
}

export interface ChecklistItemView {
  id:
    | "pending_leaves"
    | "pending_overtime"
    | "pending_regularizations"
    | "missing_bank"
    | "missing_uan_esic"
    | "no_salary_structure"
    | "structure_errors"
    | "tds_rebate_check";
  label: string;
  description: string;
  count: number;
  severity: ChecklistSeverity;
  affectedEmployees: Array<{
    employeeId: string;
    empCode: string;
    fullName: string;
    detail: string;
  }>;
  fixTarget: ChecklistDeepLink;
}

export const STEPPER_STEPS: Array<{ step: PayrollStep; label: string; shortDesc: string }> = [
  { step: 1, label: "Check", shortDesc: "Verify readiness & data quality" },
  { step: 2, label: "Calculate", shortDesc: "Generate monthly payroll draft" },
  { step: 3, label: "Review", shortDesc: "Inspect exceptions & adjustments" },
  { step: 4, label: "Approve & Pay", shortDesc: "Approve, lock, download & pay" },
];

export function getRunStatusMeta(status?: PayrollRunStatus | null): {
  label: string;
  badgeClass: string;
} {
  if (!status || status === PayrollRunStatus.DRAFT || status === PayrollRunStatus.REVIEWED) {
    return {
      label: status ? "Draft" : "Not Started",
      badgeClass: "bg-slate-100 text-slate-700 border-slate-200",
    };
  }
  if (status === PayrollRunStatus.APPROVED || status === PayrollRunStatus.LOCKED) {
    return {
      label: "Approved",
      badgeClass: "bg-purple-50 text-purple-800 border-purple-200",
    };
  }
  return {
    label: "Paid",
    badgeClass: "bg-emerald-50 text-emerald-800 border-emerald-200",
  };
}

export function getDefaultStepForRun(run?: PayrollRunDetail | null): PayrollStep {
  if (!run) return 1;
  if (run.status === PayrollRunStatus.DRAFT || run.status === PayrollRunStatus.REVIEWED) {
    return 3;
  }
  return 4;
}

export type PrimaryNextActionType =
  | "GO_CALCULATE"
  | "CALCULATE"
  | "GO_REVIEW"
  | "MARK_REVIEWED"
  | "GO_APPROVE_PAY"
  | "APPROVE"
  | "ACCOUNTANT_CONFIRM"
  | "LOCK"
  | "OPEN_MARK_PAID"
  | "OPEN_PAYSLIPS";

export interface PrimaryNextStepConfig {
  label: string;
  actionType: PrimaryNextActionType;
  disabled: boolean;
  helperText?: string;
}

export function getPrimaryNextStepConfig(params: {
  step: PayrollStep;
  run: PayrollRunDetail | null;
  canProceedFromCheck: boolean;
  hasRedChecklist: boolean;
  isHrAdmin: boolean;
  canMarkPaid: boolean;
  busy?: boolean;
}): PrimaryNextStepConfig {
  const { step, run, canProceedFromCheck, hasRedChecklist, isHrAdmin, canMarkPaid, busy } = params;

  if (step === 1) {
    return {
      label: hasRedChecklist ? "Override & Continue" : "Next step: Calculate",
      actionType: "GO_CALCULATE",
      disabled: Boolean(busy) || !canProceedFromCheck,
      helperText: !canProceedFromCheck
        ? "Enter an override reason for red blockers to proceed."
        : undefined,
    };
  }

  if (step === 2) {
    if (!run) {
      return {
        label: "Next step: Calculate",
        actionType: "CALCULATE",
        disabled: Boolean(busy) || !isHrAdmin || !canProceedFromCheck,
        helperText: !isHrAdmin ? "Only HR Admin can calculate a payroll run." : undefined,
      };
    }
    if (run.status === PayrollRunStatus.DRAFT || run.status === PayrollRunStatus.REVIEWED) {
      return {
        label: "Next step: Review",
        actionType: "GO_REVIEW",
        disabled: Boolean(busy),
      };
    }
    return {
      label: "Next step: Approve & Pay",
      actionType: "GO_APPROVE_PAY",
      disabled: Boolean(busy),
    };
  }

  if (step === 3) {
    if (!run) {
      return {
        label: "Next step: Calculate",
        actionType: "GO_CALCULATE",
        disabled: Boolean(busy),
      };
    }
    return {
      label: "Next step: Approve & Pay",
      actionType: "GO_APPROVE_PAY",
      disabled: Boolean(busy),
    };
  }

  // Step 4: Approve & Pay — contextual by 3 statuses (Draft -> Approved -> Paid)
  if (!run) {
    return {
      label: "Next step: Calculate",
      actionType: "GO_CALCULATE",
      disabled: Boolean(busy),
    };
  }
  if (run.status === PayrollRunStatus.DRAFT || run.status === PayrollRunStatus.REVIEWED) {
    return {
      label: "Approve Payroll",
      actionType: "APPROVE",
      disabled: Boolean(busy) || !canMarkPaid,
    };
  }
  if (run.status === PayrollRunStatus.APPROVED || run.status === PayrollRunStatus.LOCKED) {
    return {
      label: "Mark Paid",
      actionType: "OPEN_MARK_PAID",
      disabled: Boolean(busy) || !canMarkPaid,
    };
  }
  return {
    label: "Payslips & History",
    actionType: "OPEN_PAYSLIPS",
    disabled: Boolean(busy),
  };
}

export function buildChecklistItems(params: {
  checklist?: PayrollWorkspacePayload["checklist"] | null;
  employeeStructures?: PayrollWorkspacePayload["employeeStructures"] | null;
  minBasicPercent?: number;
}): ChecklistItemView[] {
  const c = params.checklist;
  const structures = params.employeeStructures ?? [];
  const minBasicPercent = params.minBasicPercent ?? 50;

  // Compute live structure data quality issues from current employee structures (or fall back to server counts)
  const missingStructs: ChecklistItemView["affectedEmployees"] = [];
  const structureErrors: Array<{
    employeeId: string;
    empCode: string;
    fullName: string;
    detail: string;
    severity: "red" | "amber";
  }> = [];

  if (structures.length > 0) {
    for (const emp of structures) {
      if (!emp.current) {
        missingStructs.push({
          employeeId: emp.employeeId,
          empCode: emp.empCode,
          fullName: emp.fullName,
          detail: "No active salary structure",
        });
        continue;
      }
      const q = validateSalaryStructureQuality({
        basic: emp.current.basic,
        hra: emp.current.hra,
        conveyanceAllowance: emp.current.conveyanceAllowance,
        medicalAllowance: emp.current.medicalAllowance,
        specialAllowance: emp.current.specialAllowance,
        otherAllowances: emp.current.otherAllowances,
        customComponents: emp.current.customComponentsJson ?? [],
        grossMonthly: emp.current.grossMonthly,
        minBasicPercent,
      });
      if (!q.valid) {
        structureErrors.push({
          employeeId: emp.employeeId,
          empCode: emp.empCode,
          fullName: emp.fullName,
          detail: q.issues.map((i) => i.message).join(" "),
          severity: q.issues.some((i) => i.severity === "red") ? "red" : "amber",
        });
      }
    }
  } else if (c) {
    for (const e of c.noSalaryStructureEmployees ?? []) missingStructs.push(e);
    for (const e of c.structureErrorEmployees ?? []) structureErrors.push(e);
  }

  const noStructCount =
    structures.length > 0 ? missingStructs.length : (c?.noSalaryStructureCount ?? 0);
  const structErrorCount =
    structures.length > 0 ? structureErrors.length : (c?.structureErrorsCount ?? 0);
  const hasRedStructErr = structureErrors.some((e) => e.severity === "red");

  const pendingLeaves = c?.pendingLeaves ?? 0;
  const pendingOvertime = c?.pendingOvertime ?? 0;
  const pendingRegs = c?.pendingRegularizations ?? 0;
  const missingBankCount = c?.missingBankCount ?? 0;
  const missingUanEsicCount = c?.missingUanEsicCount ?? 0;
  const tdsRebateCount = c?.tdsRebateAnomaliesCount ?? 0;

  return [
    {
      id: "pending_leaves",
      label: "Pending leave requests",
      description:
        pendingLeaves > 0
          ? `${pendingLeaves} leave request(s) awaiting approval for this month.`
          : "All leave requests for this month are resolved.",
      count: pendingLeaves,
      severity: pendingLeaves > 0 ? "red" : "green",
      affectedEmployees: [],
      fixTarget: {
        type: "hrm",
        tab: "leave",
        statusFilter: "PENDING",
        label: "Fix in Leave",
      },
    },
    {
      id: "pending_overtime",
      label: "Pending overtime",
      description:
        pendingOvertime > 0
          ? `${pendingOvertime} attendance overtime record(s) need approval.`
          : "No pending overtime approvals.",
      count: pendingOvertime,
      severity: pendingOvertime > 0 ? "red" : "green",
      affectedEmployees: [],
      fixTarget: {
        type: "hrm",
        tab: "overtime",
        label: "Fix in Overtime",
      },
    },
    {
      id: "pending_regularizations",
      label: "Pending regularizations",
      description:
        pendingRegs > 0
          ? `${pendingRegs} attendance regularization request(s) open.`
          : "No pending regularizations.",
      count: pendingRegs,
      severity: pendingRegs > 0 ? "red" : "green",
      affectedEmployees: [],
      fixTarget: {
        type: "hrm",
        tab: "attendance",
        subtab: "regularizations",
        label: "Fix in Attendance",
      },
    },
    {
      id: "no_salary_structure",
      label: "Employees with no salary structure",
      description:
        noStructCount > 0
          ? `${noStructCount} active employee(s) have no active salary structure.`
          : "Every active employee has a salary structure.",
      count: noStructCount,
      severity: noStructCount > 0 ? "red" : "green",
      affectedEmployees: missingStructs.slice(0, 15),
      fixTarget: {
        type: "salary",
        label: "Fix in Salary",
      },
    },
    {
      id: "structure_errors",
      label: "Salary split & min Basic check",
      description:
        structErrorCount > 0
          ? `${structErrorCount} structure(s) have component mismatch or Basic under ${minBasicPercent}% of Gross.`
          : `All structures sum to Gross with Basic >= ${minBasicPercent}%.`,
      count: structErrorCount,
      severity: structErrorCount === 0 ? "green" : hasRedStructErr ? "red" : "amber",
      affectedEmployees: structureErrors.slice(0, 15),
      fixTarget: {
        type: "salary",
        label: "Fix in Salary",
      },
    },
    {
      id: "tds_rebate_check",
      label: "New Regime TDS vs rebate check",
      description:
        tdsRebateCount > 0
          ? `${tdsRebateCount} New Regime employee(s) have TDS conflicting with Sec 87A rebate.`
          : "All New Regime employees match Section 87A rebate rules.",
      count: tdsRebateCount,
      severity: tdsRebateCount > 0 ? "amber" : "green",
      affectedEmployees: c?.tdsRebateAnomalyEmployees ?? [],
      fixTarget: {
        type: "salary",
        label: "Inspect Salary",
      },
    },
    {
      id: "missing_bank",
      label: "Missing bank details",
      description:
        missingBankCount > 0
          ? `${missingBankCount} employee(s) missing bank account or IFSC (excluded from bank transfer CSV).`
          : "All employees have bank account & IFSC.",
      count: missingBankCount,
      severity: missingBankCount > 0 ? "amber" : "green",
      affectedEmployees: c?.missingBankEmployees ?? [],
      fixTarget: {
        type: "salary",
        label: "Add Bank Details",
      },
    },
    {
      id: "missing_uan_esic",
      label: "Missing UAN or ESIC",
      description:
        missingUanEsicCount > 0
          ? `${missingUanEsicCount} statutory-applicable employee(s) missing UAN or ESIC number.`
          : "All PF/ESI employees have UAN/ESIC recorded.",
      count: missingUanEsicCount,
      severity: missingUanEsicCount > 0 ? "amber" : "green",
      affectedEmployees: c?.missingUanEsicEmployees ?? [],
      fixTarget: {
        type: "salary",
        label: "Add UAN / ESIC",
      },
    },
  ];
}

export function canProceedFromCheckStep(
  items: ChecklistItemView[],
  overrideReason: string
): {
  allowed: boolean;
  hasRed: boolean;
  hasAmber: boolean;
  needsOverride: boolean;
} {
  const hasRed = items.some((i) => i.severity === "red");
  const hasAmber = items.some((i) => i.severity === "amber");
  const needsOverride = hasRed;
  const allowed = !hasRed || overrideReason.trim().length >= 3;
  return { allowed, hasRed, hasAmber, needsOverride };
}

export interface AttentionEntry {
  item: PayrollItemRow;
  reasons: string[];
  severity: "red" | "amber";
}

export function evaluateNeedsAttention(params: {
  items: PayrollItemRow[];
  employeeStructures?: PayrollWorkspacePayload["employeeStructures"] | null;
  varianceAlertPercent: number;
  minBasicPercent: number;
  runMonth: number;
  runYear: number;
}): {
  attentionEntries: AttentionEntry[];
  attentionIds: Set<string>;
  normalCount: number;
} {
  const { items, employeeStructures, varianceAlertPercent, minBasicPercent } = params;
  const structByEmpId = new Map((employeeStructures ?? []).map((s) => [s.employeeId, s]));

  const attentionEntries: AttentionEntry[] = [];
  const attentionIds = new Set<string>();

  for (const it of items) {
    const reasons: string[] = [];
    let isRed = false;

    if (it.netPay <= 0) {
      reasons.push(it.netPay < 0 ? "Negative Take-home" : "Zero Take-home");
      isRed = true;
    }

    if (it.variancePercent !== null && Math.abs(it.variancePercent) > varianceAlertPercent) {
      reasons.push(
        `Take-home changed ${it.variancePercent > 0 ? "+" : ""}${it.variancePercent}% (> ${varianceAlertPercent}%)`
      );
    }

    if (!it.bankMasked || !it.bankIfsc || it.warnings.includes("MISSING_BANK_DETAILS")) {
      reasons.push("Missing bank details");
      isRed = true;
    }

    if (it.isHeld) {
      reasons.push(it.holdReason ? `On Hold: ${it.holdReason}` : "On Hold");
    }

    if (it.overtimePay > 0 || it.overtimeHours > 0) {
      reasons.push(`Overtime ${it.overtimeHours}h`);
    }

    if (it.loanEmiDeducted > 0 || it.advanceRecovery > 0) {
      reasons.push("Loan / Advance EMI");
    }

    if (it.incentiveBonus > 0) {
      reasons.push("Incentive / Bonus");
    }

    const ymPrefix = `${params.runYear}-${String(params.runMonth).padStart(2, "0")}`;
    if (it.joiningDate && it.joiningDate.startsWith(ymPrefix)) {
      reasons.push("Joiner this month");
    }
    if (it.exitDate && it.exitDate.startsWith(ymPrefix)) {
      reasons.push("Leaver this month");
    }

    const empStruct = structByEmpId.get(it.employeeId)?.current;
    if (empStruct) {
      const q = validateSalaryStructureQuality({
        basic: empStruct.basic,
        hra: empStruct.hra,
        conveyanceAllowance: empStruct.conveyanceAllowance,
        medicalAllowance: empStruct.medicalAllowance,
        specialAllowance: empStruct.specialAllowance,
        otherAllowances: empStruct.otherAllowances,
        customComponents: empStruct.customComponentsJson ?? [],
        grossMonthly: empStruct.grossMonthly,
        minBasicPercent,
      });
      for (const iss of q.issues) {
        if (iss.severity === "red") isRed = true;
        reasons.push(
          iss.code === "COMPONENTS_MISMATCH"
            ? "Components != Gross"
            : `Basic < ${minBasicPercent}%`
        );
      }
    }

    if (it.warnings.includes("MISSING_UAN")) reasons.push("Missing UAN");
    if (it.warnings.includes("MISSING_ESIC")) reasons.push("Missing ESIC");
    if (it.warnings.includes("BELOW_MINIMUM_WAGE")) {
      reasons.push("Below minimum wage");
      isRed = true;
    }

    if (reasons.length > 0) {
      attentionEntries.push({
        item: it,
        reasons,
        severity: isRed ? "red" : "amber",
      });
      attentionIds.add(it.employeeId);
    }
  }

  return {
    attentionEntries,
    attentionIds,
    normalCount: Math.max(0, items.length - attentionEntries.length),
  };
}

export function validateAdjustmentInput(params: {
  amount: number;
  reason: string;
}): { valid: boolean; error?: string } {
  if (!Number.isFinite(params.amount)) {
    return { valid: false, error: "Adjustment amount must be a valid number." };
  }
  if (params.reason.trim().length < 3) {
    return { valid: false, error: "Adjustment reason is required (min 3 characters)." };
  }
  return { valid: true };
}

export function validateHoldInput(params: {
  hold: boolean;
  reason: string;
}): { valid: boolean; error?: string } {
  if (params.hold && params.reason.trim().length < 3) {
    return { valid: false, error: "Hold reason is required (min 3 characters)." };
  }
  return { valid: true };
}

export function computeStatutorySummary(items: PayrollItemRow[]): {
  pfEmployee: number;
  pfEmployer: number;
  pfTotal: number;
  esiEmployee: number;
  esiEmployer: number;
  esiTotal: number;
  ptTotal: number;
  tdsTotal: number;
} {
  let pfEmployee = 0;
  let pfEmployer = 0;
  let esiEmployee = 0;
  let esiEmployer = 0;
  let ptTotal = 0;
  let tdsTotal = 0;

  for (const it of items) {
    pfEmployee += it.pfEmployee;
    pfEmployer += it.pfEmployer;
    esiEmployee += it.esiEmployee;
    esiEmployer += it.esiEmployer;
    ptTotal += it.professionalTax;
    tdsTotal += it.tds;
  }

  return {
    pfEmployee,
    pfEmployer,
    pfTotal: pfEmployee + pfEmployer,
    esiEmployee,
    esiEmployer,
    esiTotal: esiEmployee + esiEmployer,
    ptTotal,
    tdsTotal,
  };
}

export function filterPayslipItems(items: PayrollItemRow[], query: string): PayrollItemRow[] {
  const q = query.trim().toLowerCase();
  if (!q) return items;
  return items.filter(
    (it) =>
      it.fullName.toLowerCase().includes(q) ||
      it.empCode.toLowerCase().includes(q) ||
      it.departmentName.toLowerCase().includes(q)
  );
}
