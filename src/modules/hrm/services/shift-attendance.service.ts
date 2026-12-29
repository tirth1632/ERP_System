import { AttendanceStatus, EmployeeGroup, EmploymentType, PunchType } from "@prisma/client";

export interface ShiftRule {
  startTime: string; // "09:30"
  endTime: string;   // "18:30"
  graceMinutes: number;
  halfDayHours: number;
  fullDayHours: number;
  weeklyOffDays: number[]; // 0=Sun..6=Sat
  secondFourthSatOff: boolean;
  overtimeEligible: boolean;
  overtimeMultiplier: number;
}

export interface SimplePunch {
  punchType: PunchType;
  serverTimestamp: Date;
}

export function getIstDateParts(date: Date): {
  year: number;
  month: number;
  day: number;
  dayOfWeek: number;
  minutesSinceMidnight: number;
} {
  // IST is UTC+05:30 (330 minutes)
  const istMs = date.getTime() + 330 * 60 * 1000;
  const ist = new Date(istMs);
  return {
    year: ist.getUTCFullYear(),
    month: ist.getUTCMonth(),
    day: ist.getUTCDate(),
    dayOfWeek: ist.getUTCDay(),
    minutesSinceMidnight: ist.getUTCHours() * 60 + ist.getUTCMinutes(),
  };
}

export function getIstDateOnlyUtc(date: Date): Date {
  const { year, month, day } = getIstDateParts(date);
  return new Date(Date.UTC(year, month, day));
}

export function isWeeklyOff(date: Date, shift: ShiftRule): boolean {
  const { day, dayOfWeek } = getIstDateParts(date);
  if (shift.weeklyOffDays.includes(dayOfWeek)) return true;
  if (shift.secondFourthSatOff && dayOfWeek === 6) {
    const occurrence = Math.ceil(day / 7);
    if (occurrence === 2 || occurrence === 4) return true;
  }
  return false;
}

export function validatePunchSequence(
  existingPunchesToday: SimplePunch[],
  incomingType: PunchType
): { valid: boolean; reason?: string } {
  if (incomingType === PunchType.FIELD_VISIT_START) {
    return { valid: true };
  }

  const ordered = [...existingPunchesToday]
    .filter((p) => p.punchType === PunchType.CHECK_IN || p.punchType === PunchType.CHECK_OUT)
    .sort((a, b) => a.serverTimestamp.getTime() - b.serverTimestamp.getTime());

  const last = ordered[ordered.length - 1];

  if (incomingType === PunchType.CHECK_IN) {
    if (last?.punchType === PunchType.CHECK_IN) {
      return {
        valid: false,
        reason: "Already checked in. Please check out before starting a new check-in.",
      };
    }
    return { valid: true };
  }

  if (incomingType === PunchType.CHECK_OUT) {
    if (!last || last.punchType !== PunchType.CHECK_IN) {
      return {
        valid: false,
        reason: "No active check-in found for today. Check in first.",
      };
    }
    return { valid: true };
  }

  return { valid: true };
}

function parseHHMM(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

/**
 * Compute daily work hours between startTime and endTime (supports overnight shifts).
 */
export function calculateShiftDurationHours(startTime: string, endTime: string): number {
  const startM = parseHHMM(startTime);
  let endM = parseHHMM(endTime);
  if (endM <= startM) {
    endM += 24 * 60;
  }
  const diffHours = (endM - startM) / 60;
  return Math.max(0.5, Math.round(diffHours * 4) / 4);
}

export function evaluateDailyAttendance(params: {
  punches: SimplePunch[];
  shift: ShiftRule;
  empGroup: EmployeeGroup;
  employmentType: EmploymentType;
  isFieldVisitDay?: boolean;
}): {
  status: AttendanceStatus;
  firstCheckInAt: Date | null;
  lastCheckOutAt: Date | null;
  workMinutes: number;
  overtimeMinutes: number;
  isLate: boolean;
} {
  const sorted = [...params.punches]
    .filter((p) => p.punchType === PunchType.CHECK_IN || p.punchType === PunchType.CHECK_OUT)
    .sort((a, b) => a.serverTimestamp.getTime() - b.serverTimestamp.getTime());

  const fieldStart = params.punches.find((p) => p.punchType === PunchType.FIELD_VISIT_START);

  if (sorted.length === 0) {
    if (fieldStart || params.isFieldVisitDay) {
      return {
        status: AttendanceStatus.FIELD_VISIT,
        firstCheckInAt: fieldStart?.serverTimestamp ?? null,
        lastCheckOutAt: null,
        workMinutes: 0,
        overtimeMinutes: 0,
        isLate: false,
      };
    }
    return {
      status: AttendanceStatus.ABSENT,
      firstCheckInAt: null,
      lastCheckOutAt: null,
      workMinutes: 0,
      overtimeMinutes: 0,
      isLate: false,
    };
  }

  let firstCheckInAt: Date | null = null;
  let lastCheckOutAt: Date | null = null;
  let openIn: Date | null = null;
  let workMinutes = 0;

  for (const p of sorted) {
    if (p.punchType === PunchType.CHECK_IN) {
      if (!firstCheckInAt) firstCheckInAt = p.serverTimestamp;
      if (!openIn) openIn = p.serverTimestamp;
    } else if (p.punchType === PunchType.CHECK_OUT) {
      lastCheckOutAt = p.serverTimestamp;
      if (openIn) {
        const mins = Math.max(
          0,
          Math.round((p.serverTimestamp.getTime() - openIn.getTime()) / 60000)
        );
        workMinutes += mins;
        openIn = null;
      }
    }
  }

  let isLate = false;
  if (firstCheckInAt) {
    const { minutesSinceMidnight } = getIstDateParts(firstCheckInAt);
    const shiftStart = parseHHMM(params.shift.startTime);
    // Night shift wrap check: only compare late mark if shift is daytime or within 6h of start
    if (minutesSinceMidnight > shiftStart + params.shift.graceMinutes && shiftStart < 18 * 60) {
      isLate = true;
    }
  }

  const fullDayMins = Math.round(params.shift.fullDayHours * 60);
  const halfDayMins = Math.round(params.shift.halfDayHours * 60);

  let status: AttendanceStatus = AttendanceStatus.PRESENT;
  if (params.isFieldVisitDay || fieldStart) {
    status = AttendanceStatus.FIELD_VISIT;
  } else if (lastCheckOutAt && !openIn && workMinutes < halfDayMins) {
    status = AttendanceStatus.HALF_DAY;
  } else if (isLate) {
    status = AttendanceStatus.LATE;
  }

  const otAllowed =
    params.shift.overtimeEligible &&
    (params.empGroup === EmployeeGroup.PLANT || params.employmentType === EmploymentType.CONTRACT);

  const overtimeMinutes =
    otAllowed && workMinutes > fullDayMins ? workMinutes - fullDayMins : 0;

  return {
    status,
    firstCheckInAt,
    lastCheckOutAt: openIn ? null : lastCheckOutAt,
    workMinutes,
    overtimeMinutes,
    isLate,
  };
}
