import { DEVICE_FLAG_RULES } from "@/modules/hrm/attendance/flags/rules/device-rules";
import { FACE_FLAG_RULES } from "@/modules/hrm/attendance/flags/rules/face-rules";
import { LOCATION_FLAG_RULES } from "@/modules/hrm/attendance/flags/rules/location-rules";
import { POLICY_FLAG_RULES } from "@/modules/hrm/attendance/flags/rules/policy-rules";
import { TIME_SHIFT_FLAG_RULES } from "@/modules/hrm/attendance/flags/rules/time-shift-rules";
import {
  EvaluatedFlag,
  FlagCode,
  FlagDecisionStatus,
  FlagEvaluationContext,
  FlagRuleConfig,
  FlagRuleDefinition,
  FlagRuleOverride,
  FlagSeverity,
  FlagThresholds,
} from "@/modules/hrm/attendance/flags/types";

export const ALL_FLAG_RULES: FlagRuleDefinition[] = [
  ...FACE_FLAG_RULES,
  ...LOCATION_FLAG_RULES,
  ...TIME_SHIFT_FLAG_RULES,
  ...POLICY_FLAG_RULES,
  ...DEVICE_FLAG_RULES,
];

export const FLAG_RULE_MAP = new Map<FlagCode, FlagRuleDefinition>(
  ALL_FLAG_RULES.map((rule) => [rule.code, rule])
);

export interface RuntimeRuleOverrideMap {
  [code: string]: {
    enabled?: boolean;
    severity?: FlagSeverity;
    thresholds?: FlagThresholds;
    locationOverrides?: Record<string, FlagRuleOverride>;
    shiftOverrides?: Record<string, FlagRuleOverride>;
  };
}

export function resolveEffectiveRuleConfig(
  rule: FlagRuleDefinition,
  overrides?: RuntimeRuleOverrideMap,
  scopeIds?: { locationId?: string | null; shiftId?: string | null }
): {
  enabled: boolean;
  severity: FlagSeverity;
  thresholds: FlagThresholds;
} {
  const globalCfg = overrides?.[rule.code];
  let enabled = globalCfg?.enabled ?? rule.enabled;
  let severity: FlagSeverity = globalCfg?.severity ?? rule.defaultSeverity;
  let thresholds: FlagThresholds = {
    ...rule.thresholds,
    ...(globalCfg?.thresholds ?? {}),
  };

  const shiftId = scopeIds?.shiftId;
  if (shiftId) {
    const shOv =
      globalCfg?.shiftOverrides?.[shiftId] ?? rule.shiftOverrides?.[shiftId];
    if (shOv) {
      if (shOv.enabled !== undefined) enabled = shOv.enabled;
      if (shOv.severity !== undefined) severity = shOv.severity;
      if (shOv.thresholds) thresholds = { ...thresholds, ...shOv.thresholds };
    }
  }

  const locationId = scopeIds?.locationId;
  if (locationId) {
    const locOv =
      globalCfg?.locationOverrides?.[locationId] ??
      rule.locationOverrides?.[locationId];
    if (locOv) {
      if (locOv.enabled !== undefined) enabled = locOv.enabled;
      if (locOv.severity !== undefined) severity = locOv.severity;
      if (locOv.thresholds) thresholds = { ...thresholds, ...locOv.thresholds };
    }
  }

  return { enabled, severity, thresholds };
}

const SEVERITY_ORDER: Record<FlagSeverity, number> = {
  HIGH: 0,
  MEDIUM: 1,
  LOW: 2,
};

export function evaluateFlagRules(
  context: FlagEvaluationContext,
  options?: {
    overrides?: RuntimeRuleOverrideMap;
    locationId?: string | null;
    shiftId?: string | null;
    onlyCodes?: FlagCode[];
  }
): EvaluatedFlag[] {
  const triggeredFlags: EvaluatedFlag[] = [];
  const shiftId = options?.shiftId ?? context.timeShift?.shift?.id ?? null;
  const locationId =
    options?.locationId ?? context.location?.nearestSite?.id ?? null;

  for (const rule of ALL_FLAG_RULES) {
    if (!rule.phases.includes(context.phase)) continue;
    if (options?.onlyCodes && !options.onlyCodes.includes(rule.code)) continue;

    const eff = resolveEffectiveRuleConfig(rule, options?.overrides, {
      locationId,
      shiftId,
    });
    if (!eff.enabled) continue;

    const res = rule.detect(context, eff.thresholds);
    if (!res.triggered) continue;

    const finalSeverity: FlagSeverity = res.severityOverride ?? eff.severity;
    const finalStatus: FlagDecisionStatus =
      res.initialStatus ?? (finalSeverity === "LOW" ? "INFO" : "OPEN");

    triggeredFlags.push({
      code: rule.code,
      group: rule.group,
      severity: finalSeverity,
      status: finalStatus,
      evidence: res.evidence,
    });
  }

  return triggeredFlags.sort(
    (a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]
  );
}

export function getDefaultRuleConfigs(): FlagRuleConfig[] {
  return ALL_FLAG_RULES.map(
    ({
      code,
      group,
      name,
      description,
      defaultSeverity,
      enabled,
      thresholds,
      phases,
    }) => ({
      code,
      group,
      name,
      description,
      defaultSeverity,
      enabled,
      thresholds,
      phases,
    })
  );
}
