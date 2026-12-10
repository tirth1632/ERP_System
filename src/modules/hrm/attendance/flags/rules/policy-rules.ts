import { FlagRuleDefinition } from "@/modules/hrm/attendance/flags/types";

export const POLICY_FLAG_RULES: FlagRuleDefinition[] = [
  {
    code: "PUNCH_ON_LEAVE",
    group: "POLICY",
    name: "Punch on Approved Leave",
    description: "Attendance punch recorded on a day marked with approved leave.",
    defaultSeverity: "MEDIUM",
    enabled: true,
    thresholds: {},
    phases: ["PUNCH"],
    detect: (ctx) => {
      const triggered = ctx.policy?.hasApprovedLeaveToday === true;
      return {
        triggered,
        evidence: {
          summary: "Employee has an approved leave request covering today",
          measured: { hasApprovedLeaveToday: Boolean(ctx.policy?.hasApprovedLeaveToday) },
          thresholds: { allowPunchOnLeave: false },
        },
      };
    },
  },
  {
    code: "PUNCH_ON_HOLIDAY_OR_WEEKLY_OFF",
    group: "POLICY",
    name: "Punch on Holiday or Weekly Off",
    description:
      "Punch recorded on a company holiday or employee weekly off without an approved work order or comp-off.",
    defaultSeverity: "MEDIUM",
    enabled: true,
    thresholds: { requireCompOffOrWorkOrder: true },
    phases: ["PUNCH"],
    detect: (ctx, th) => {
      const p = ctx.policy;
      const offOrHoliday = Boolean(p?.isCompanyHoliday || p?.isWeeklyOff);
      const hasAuth = Boolean(p?.hasApprovedWorkOrderOrCompOff);
      const reqAuth = Boolean(th.requireCompOffOrWorkOrder ?? true);
      const triggered = offOrHoliday && (!reqAuth || !hasAuth);

      const dayType = p?.isCompanyHoliday
        ? `company holiday (${p.holidayName || "Holiday"})`
        : "weekly off";

      return {
        triggered,
        evidence: {
          summary: offOrHoliday
            ? `Punched on ${dayType} with no approved work order / comp-off`
            : "Regular working day",
          measured: {
            isCompanyHoliday: Boolean(p?.isCompanyHoliday),
            isWeeklyOff: Boolean(p?.isWeeklyOff),
            hasApprovedWorkOrderOrCompOff: hasAuth,
          },
          thresholds: { requireCompOffOrWorkOrder: reqAuth },
        },
      };
    },
  },
  {
    code: "WRONG_LOCATION_FOR_ROLE",
    group: "POLICY",
    name: "Wrong Location for Employee Assignment",
    description:
      "Matched geofence site is not in the employee's assigned allowed-locations list.",
    defaultSeverity: "MEDIUM",
    enabled: true,
    thresholds: {},
    phases: ["PUNCH"],
    detect: (ctx) => {
      const loc = ctx.location;
      const triggered = Boolean(
        loc?.available &&
          loc.isMatchedLocationAllowedForEmployee === false
      );
      return {
        triggered,
        evidence: {
          summary: triggered
            ? `Punched at ${loc?.nearestAnySiteName || "unassigned site"}, which is not in employee's allowed locations`
            : "Matched location permitted for employee",
          measured: {
            matchedOtherSite: loc?.nearestAnySiteName ?? null,
            allowedForEmployee: loc?.isMatchedLocationAllowedForEmployee ?? true,
          },
          thresholds: { enforceRoleLocations: true },
        },
      };
    },
  },
  {
    code: "MANUAL_EDIT_BY_ADMIN",
    group: "POLICY",
    name: "Manual Admin Edit",
    description:
      "Informational audit flag created whenever an admin manually edits an attendance record.",
    defaultSeverity: "LOW",
    enabled: true,
    thresholds: {},
    phases: ["ADMIN_EDIT"],
    detect: (ctx) => {
      const edit = ctx.policy?.adminEdit;
      const triggered = Boolean(edit);
      return {
        triggered,
        initialStatus: "INFO",
        evidence: {
          summary: edit
            ? `Manual edit by admin (${edit.reason}): ${JSON.stringify(edit.before)} -> ${JSON.stringify(edit.after)}`
            : "No manual edit",
          measured: {
            reason: edit?.reason ?? null,
            before: edit ? JSON.stringify(edit.before) : null,
            after: edit ? JSON.stringify(edit.after) : null,
          },
          thresholds: { auditAdminEdits: true },
        },
      };
    },
  },
  {
    code: "REGULARIZATION_PENDING",
    group: "POLICY",
    name: "Regularization Request Open",
    description: "Employee has a pending attendance correction request for the same day.",
    defaultSeverity: "LOW",
    enabled: true,
    thresholds: {},
    phases: ["PUNCH", "SHIFT_END"],
    detect: (ctx) => {
      const triggered = ctx.policy?.hasOpenRegularizationToday === true;
      return {
        triggered,
        initialStatus: "INFO",
        evidence: {
          summary: "Open regularization request exists for this date",
          measured: { hasOpenRegularizationToday: Boolean(ctx.policy?.hasOpenRegularizationToday) },
          thresholds: {},
        },
      };
    },
  },
];
