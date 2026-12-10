import { getIstDateParts } from "@/modules/hrm/services/shift-attendance.service";
import { FlagRuleDefinition } from "@/modules/hrm/attendance/flags/types";

function parseHHMM(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

/**
 * Computes arrival delta in minutes relative to shift start (IST), handling overnight shifts.
 */
function getArrivalDelayMinutes(
  punchMins: number,
  shiftStartMins: number,
  shiftEndMins: number
): number {
  const isOvernight = shiftEndMins < shiftStartMins;
  if (!isOvernight) {
    return punchMins - shiftStartMins;
  }
  // Overnight shift (e.g. 22:00 -> 06:00): punches after midnight before noon belong to night window
  if (punchMins < 12 * 60) {
    return punchMins + 1440 - shiftStartMins;
  }
  return punchMins - shiftStartMins;
}

/**
 * Computes how many minutes early a checkout happened before shift end (IST), handling overnight shifts.
 */
function getEarlyLeaveMinutes(
  punchMins: number,
  shiftStartMins: number,
  shiftEndMins: number
): number {
  const isOvernight = shiftEndMins < shiftStartMins;
  if (!isOvernight) {
    return shiftEndMins - punchMins;
  }
  // Overnight shift ending after midnight (e.g. 06:00)
  if (punchMins >= shiftStartMins) {
    return shiftEndMins + 1440 - punchMins;
  }
  return shiftEndMins - punchMins;
}

/**
 * Distance in minutes outside the [shiftStart, shiftEnd] interval on a 24h cycle (night-shift aware).
 */
export function getMinutesOutsideShiftWindow(
  punchMins: number,
  shiftStartMins: number,
  shiftEndMins: number
): number {
  const isOvernight = shiftEndMins < shiftStartMins;
  if (!isOvernight) {
    if (punchMins >= shiftStartMins && punchMins <= shiftEndMins) return 0;
    if (punchMins < shiftStartMins) {
      return Math.min(shiftStartMins - punchMins, punchMins + 1440 - shiftEndMins);
    }
    return Math.min(punchMins - shiftEndMins, shiftStartMins + 1440 - punchMins);
  }
  // Overnight shift wraps across midnight
  if (punchMins >= shiftStartMins || punchMins <= shiftEndMins) return 0;
  return Math.min(punchMins - shiftEndMins, shiftStartMins - punchMins);
}

export const TIME_SHIFT_FLAG_RULES: FlagRuleDefinition[] = [
  {
    code: "LATE_ARRIVAL",
    group: "TIME_SHIFT",
    name: "Late Arrival",
    description: "First check-in is after shift start plus grace period.",
    defaultSeverity: "LOW",
    enabled: true,
    thresholds: { useShiftGrace: true, fallbackGraceMinutes: 15 },
    phases: ["PUNCH"],
    detect: (ctx, th) => {
      const shift = ctx.timeShift?.shift;
      if (!shift || ctx.punch?.punchType !== "CHECK_IN" || ctx.timeShift?.firstCheckInAt) {
        return {
          triggered: false,
          evidence: {
            summary: "Not first check-in or shift missing",
            measured: {},
            thresholds: {},
          },
        };
      }
      const grace =
        th.useShiftGrace === false
          ? Number(th.fallbackGraceMinutes ?? 15)
          : shift.graceMinutes;
      const { minutesSinceMidnight } = getIstDateParts(ctx.serverNow);
      const startMins = parseHHMM(shift.startTime);
      const endMins = parseHHMM(shift.endTime);
      const delayMins = getArrivalDelayMinutes(minutesSinceMidnight, startMins, endMins);
      const triggered = delayMins > grace;

      return {
        triggered,
        initialStatus: "INFO",
        evidence: {
          summary: `Checked in ${delayMins} min after ${shift.startTime} (grace ${grace} min)`,
          measured: { delayMinutes: delayMins, shiftStart: shift.startTime },
          thresholds: { graceMinutes: grace },
        },
      };
    },
  },
  {
    code: "EARLY_LEAVE",
    group: "TIME_SHIFT",
    name: "Early Leave",
    description: "Last check-out is before shift end minus grace period.",
    defaultSeverity: "LOW",
    enabled: true,
    thresholds: { useShiftGrace: true, fallbackGraceMinutes: 15 },
    phases: ["PUNCH"],
    detect: (ctx, th) => {
      const shift = ctx.timeShift?.shift;
      if (!shift || ctx.punch?.punchType !== "CHECK_OUT") {
        return {
          triggered: false,
          evidence: {
            summary: "Not a check-out punch",
            measured: {},
            thresholds: {},
          },
        };
      }
      const grace =
        th.useShiftGrace === false
          ? Number(th.fallbackGraceMinutes ?? 15)
          : shift.graceMinutes;
      const { minutesSinceMidnight } = getIstDateParts(ctx.serverNow);
      const startMins = parseHHMM(shift.startTime);
      const endMins = parseHHMM(shift.endTime);
      const earlyMins = getEarlyLeaveMinutes(minutesSinceMidnight, startMins, endMins);
      const triggered = earlyMins > grace;

      return {
        triggered,
        initialStatus: "INFO",
        evidence: {
          summary: `Checked out ${earlyMins} min before shift end ${shift.endTime} (grace ${grace} min)`,
          measured: { earlyMinutes: earlyMins, shiftEnd: shift.endTime },
          thresholds: { graceMinutes: grace },
        },
      };
    },
  },
  {
    code: "MISSING_CHECKOUT",
    group: "TIME_SHIFT",
    name: "Missing Check-Out",
    description:
      "End-of-shift job runs 4 hours after shift end and finds a check-in with no check-out.",
    defaultSeverity: "MEDIUM",
    enabled: true,
    thresholds: { hoursAfterShiftEnd: 4 },
    phases: ["SHIFT_END"],
    detect: (ctx, th) => {
      const waitHours = Number(th.hoursAfterShiftEnd ?? 4);
      const ts = ctx.timeShift;
      const triggered = Boolean(
        ts?.isEndOfShiftCheck && ts.firstCheckInAt && !ts.lastCheckOutAt
      );
      return {
        triggered,
        evidence: {
          summary: `Check-in recorded without check-out after ${waitHours}h post-shift window (needs regularization)`,
          measured: {
            checkedInAt: ts?.firstCheckInAt?.toISOString() ?? null,
            checkedOutAt: ts?.lastCheckOutAt?.toISOString() ?? null,
          },
          thresholds: { hoursAfterShiftEnd: waitHours },
        },
      };
    },
  },
  {
    code: "MISSING_CHECKIN",
    group: "TIME_SHIFT",
    name: "Missing Check-In",
    description: "Check-out punch submitted with no earlier check-in in the same shift window.",
    defaultSeverity: "MEDIUM",
    enabled: true,
    thresholds: {},
    phases: ["PUNCH"],
    detect: (ctx) => {
      const triggered =
        ctx.punch?.punchType === "CHECK_OUT" &&
        ctx.timeShift?.hasPriorCheckInInWindow === false;
      return {
        triggered,
        evidence: {
          summary: "Check-out attempted with no prior check-in in the active shift window",
          measured: { hasPriorCheckIn: Boolean(ctx.timeShift?.hasPriorCheckInInWindow) },
          thresholds: { requirePriorCheckIn: true },
        },
      };
    },
  },
  {
    code: "DUPLICATE_PUNCH",
    group: "TIME_SHIFT",
    name: "Duplicate Punch",
    description:
      "Same punch type by the same employee within 2 minutes of the previous punch (auto-resolved).",
    defaultSeverity: "LOW",
    enabled: true,
    thresholds: { windowMinutes: 2 },
    phases: ["PUNCH"],
    detect: (ctx, th) => {
      const windowMinutes = Number(th.windowMinutes ?? 2);
      const prevAt = ctx.timeShift?.previousSameTypePunchAt;
      if (!prevAt) {
        return {
          triggered: false,
          evidence: {
            summary: "No previous punch of same type",
            measured: {},
            thresholds: { windowMinutes },
          },
        };
      }
      const gapSeconds = Math.round(
        Math.abs(ctx.serverNow.getTime() - prevAt.getTime()) / 1000
      );
      const triggered = gapSeconds <= windowMinutes * 60;
      return {
        triggered,
        initialStatus: "AUTO_RESOLVED",
        evidence: {
          summary: `Repeated ${ctx.punch?.punchType} within ${gapSeconds}s (auto-ignored; limit ${windowMinutes} min)`,
          measured: { gapSeconds },
          thresholds: { windowSeconds: windowMinutes * 60 },
        },
      };
    },
  },
  {
    code: "ODD_HOURS_PUNCH",
    group: "TIME_SHIFT",
    name: "Odd Hours Punch",
    description:
      "Punch occurs more than 3 hours outside the employee's shift window (night-shift aware).",
    defaultSeverity: "MEDIUM",
    enabled: true,
    thresholds: { maxOutsideHours: 3 },
    phases: ["PUNCH"],
    detect: (ctx, th) => {
      const shift = ctx.timeShift?.shift;
      const maxHours = Number(th.maxOutsideHours ?? 3);
      if (!shift) {
        return {
          triggered: false,
          evidence: {
            summary: "No shift configured",
            measured: {},
            thresholds: { maxOutsideHours: maxHours },
          },
        };
      }
      const { minutesSinceMidnight } = getIstDateParts(ctx.serverNow);
      const outsideMins = getMinutesOutsideShiftWindow(
        minutesSinceMidnight,
        parseHHMM(shift.startTime),
        parseHHMM(shift.endTime)
      );
      const triggered = outsideMins > maxHours * 60;
      return {
        triggered,
        evidence: {
          summary: `Punch is ${(outsideMins / 60).toFixed(1)}h outside shift ${shift.startTime}-${shift.endTime} (limit ${maxHours}h)`,
          measured: {
            outsideMinutes: outsideMins,
            shiftWindow: `${shift.startTime}-${shift.endTime}`,
          },
          thresholds: { maxOutsideMinutes: maxHours * 60 },
        },
      };
    },
  },
  {
    code: "EXCESSIVE_HOURS",
    group: "TIME_SHIFT",
    name: "Excessive Work Hours",
    description: "Total worked time in a day exceeds 12 hours.",
    defaultSeverity: "MEDIUM",
    enabled: true,
    thresholds: { maxWorkHours: 12 },
    phases: ["PUNCH", "SHIFT_END"],
    detect: (ctx, th) => {
      const maxHours = Number(th.maxWorkHours ?? 12);
      const mins = ctx.timeShift?.workMinutesToday ?? 0;
      const triggered = mins > maxHours * 60;
      return {
        triggered,
        evidence: {
          summary: `Worked ${(mins / 60).toFixed(1)}h today, exceeds ${maxHours}h limit`,
          measured: { workHours: Number((mins / 60).toFixed(2)), workMinutes: mins },
          thresholds: { maxWorkHours: maxHours },
        },
      };
    },
  },
  {
    code: "SHORT_HOURS",
    group: "TIME_SHIFT",
    name: "Short Work Hours",
    description: "Worked time on a completed shift is below the shift half-day minimum.",
    defaultSeverity: "LOW",
    enabled: true,
    thresholds: { fallbackHalfDayHours: 4.5 },
    phases: ["PUNCH", "SHIFT_END"],
    detect: (ctx, th) => {
      const isCheckoutOrEnd =
        ctx.punch?.punchType === "CHECK_OUT" || ctx.phase === "SHIFT_END";
      const mins = ctx.timeShift?.workMinutesToday ?? 0;
      const halfHours =
        ctx.timeShift?.shift?.halfDayHours ??
        Number(th.fallbackHalfDayHours ?? 4.5);
      const minMins = Math.round(halfHours * 60);
      const triggered = Boolean(isCheckoutOrEnd && mins > 0 && mins < minMins);
      return {
        triggered,
        initialStatus: "INFO",
        evidence: {
          summary: `Worked ${(mins / 60).toFixed(1)}h, below ${halfHours}h half-day minimum`,
          measured: { workMinutes: mins },
          thresholds: { halfDayMinutes: minMins },
        },
      };
    },
  },
  {
    code: "OVERTIME_PENDING_APPROVAL",
    group: "TIME_SHIFT",
    name: "Overtime Pending Approval",
    description: "Overtime minutes recorded above 0 and not yet approved by a manager.",
    defaultSeverity: "LOW",
    enabled: true,
    thresholds: { minOvertimeMinutes: 1 },
    phases: ["PUNCH", "SHIFT_END"],
    detect: (ctx, th) => {
      const minOt = Number(th.minOvertimeMinutes ?? 1);
      const ot = ctx.timeShift?.overtimeMinutesToday ?? 0;
      const approved = ctx.timeShift?.overtimeApproved === true;
      const triggered = ot >= minOt && !approved;
      return {
        triggered,
        initialStatus: "INFO",
        evidence: {
          summary: `${ot} min overtime recorded (awaiting manager approval for payroll)`,
          measured: { overtimeMinutes: ot, overtimeApproved: approved },
          thresholds: { minOvertimeMinutes: minOt },
        },
      };
    },
  },
];
