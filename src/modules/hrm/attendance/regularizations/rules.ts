import {
  ApprovalStatus,
  AttendanceStatus,
  EmployeeGroup,
  EmploymentType,
  HrmRole,
  PayrollRunStatus,
  Prisma,
  PunchType,
  Role,
} from "@prisma/client";
import {
  evaluateDailyAttendance,
  getIstDateOnlyUtc,
  ShiftRule,
  SimplePunch,
} from "@/modules/hrm/services/shift-attendance.service";

export type RegularizationRequestTypeKey =
  | "MISSED_CHECK_IN"
  | "MISSED_CHECK_OUT"
  | "FACE_RECOGNITION_FAILED"
  | "GPS_NETWORK_ISSUE"
  | "WRONG_STATUS"
  | "FIELD_CLIENT_VISIT"
  | "ON_DUTY_OUTDOOR"
  | "WORK_ON_HOLIDAY_OFF"
  | "LATE_EARLY_CORRECTION";

export const REGULARIZATION_REQUEST_TYPES: Array<{
  value: RegularizationRequestTypeKey;
  label: string;
  defaultStatus: AttendanceStatus;
}> = [
  { value: "MISSED_CHECK_IN", label: "Missed Check-in", defaultStatus: AttendanceStatus.PRESENT },
  { value: "MISSED_CHECK_OUT", label: "Missed Check-out", defaultStatus: AttendanceStatus.PRESENT },
  { value: "FACE_RECOGNITION_FAILED", label: "Face Recognition Failed", defaultStatus: AttendanceStatus.PRESENT },
  { value: "GPS_NETWORK_ISSUE", label: "GPS / Network Issue", defaultStatus: AttendanceStatus.PRESENT },
  { value: "WRONG_STATUS", label: "Wrong Status", defaultStatus: AttendanceStatus.PRESENT },
  { value: "FIELD_CLIENT_VISIT", label: "Field / Client Visit", defaultStatus: AttendanceStatus.FIELD_VISIT },
  { value: "ON_DUTY_OUTDOOR", label: "On-Duty / Outdoor", defaultStatus: AttendanceStatus.PRESENT },
  { value: "WORK_ON_HOLIDAY_OFF", label: "Work on Holiday or Weekly Off", defaultStatus: AttendanceStatus.PRESENT },
  { value: "LATE_EARLY_CORRECTION", label: "Late / Early Correction", defaultStatus: AttendanceStatus.PRESENT },
];

export const REGULARIZATION_REJECTION_REASONS = [
  { code: "NO_SUPPORTING_PROOF", label: "No supporting proof or attachment provided" },
  { code: "POLICY_VIOLATION", label: "Does not meet company attendance policy" },
  { code: "PUNCH_LOG_CONTRADICTS", label: "Biometric / GPS log contradicts requested timing" },
  { code: "OUTSIDE_APPROVED_SHIFT", label: "Hours or shift not pre-approved by manager" },
  { code: "DUPLICATE_OR_INVALID_DATE", label: "Duplicate request or invalid date" },
  { code: "LATE_SUBMISSION_UNVERIFIED", label: "Late submission beyond window without HR verification" },
  { code: "OTHER", label: "Other (explained in comment)" },
] as const;

export function checkRegularizationWindow(params: {
  requestDate: Date;
  now: Date;
  windowDays: number;
}): {
  daysBack: number;
  isFutureDate: boolean;
  isOverWindow: boolean;
} {
  const reqUtcDay = Date.UTC(
    params.requestDate.getUTCFullYear(),
    params.requestDate.getUTCMonth(),
    params.requestDate.getUTCDate()
  );
  const todayIst = getIstDateOnlyUtc(params.now).getTime();
  const daysBack = Math.round((todayIst - reqUtcDay) / 86_400_000);
  return {
    daysBack,
    isFutureDate: daysBack < 0,
    isOverWindow: daysBack > params.windowDays,
  };
}

export function checkMonthlyRegularizationCap(params: {
  requestsInSameMonthCount: number;
  monthlyCap: number;
}): {
  isOverCap: boolean;
  remainingInCap: number;
} {
  const isOverCap = params.requestsInSameMonthCount >= params.monthlyCap;
  return {
    isOverCap,
    remainingInCap: Math.max(0, params.monthlyCap - params.requestsInSameMonthCount),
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

export function shouldAutoEscalatePendingRequest(params: {
  createdAt: Date;
  now: Date;
  escalateAfterDays: number;
  currentStage: string;
}): boolean {
  if (params.currentStage === "HR_PENDING" || params.currentStage === "COMPLETED") {
    return false;
  }
  const ageMs = params.now.getTime() - params.createdAt.getTime();
  return ageMs >= params.escalateAfterDays * 86_400_000;
}

export function canActorApproveRegularization(params: {
  actorUserId: string;
  actorEmployeeId: string | null;
  actorRole: Role | string;
  actorHrmRole: HrmRole | null;
  actorDepartmentId?: string | null;
  actorActingDepartmentIds?: string[];
  actorActingForHeadIds?: string[];
  requesterEmployeeId: string;
  requesterUserId?: string | null;
  reportingManagerId?: string | null;
  requesterDepartmentId?: string | null;
  requesterHrmRole?: HrmRole | null;
  approvalStage: string;
  requiresHrApproval: boolean;
}): {
  allowed: boolean;
  reason?: string;
} {
  // Strict self-approval guard
  if (
    (params.actorEmployeeId &&
      params.actorEmployeeId === params.requesterEmployeeId) ||
    (params.requesterUserId && params.actorUserId === params.requesterUserId)
  ) {
    return {
      allowed: false,
      reason: "Employees cannot approve or reject their own regularization requests.",
    };
  }

  const isHrOrSuperAdmin =
    params.actorRole === "ADMIN" ||
    params.actorRole === Role.SUPER_ADMIN ||
    params.actorRole === Role.ADMIN ||
    params.actorHrmRole === HrmRole.HR_ADMIN;

  if (!isHrOrSuperAdmin && (params.requesterHrmRole === HrmRole.MANAGER || params.requesterHrmRole === HrmRole.HR_ADMIN)) {
    return {
      allowed: false,
      reason: "Requests raised by a Department Head require Admin approval.",
    };
  }

  const isActing =
    (params.reportingManagerId && params.actorActingForHeadIds?.includes(params.reportingManagerId)) ||
    (params.requesterDepartmentId &&
      params.actorActingDepartmentIds?.includes(params.requesterDepartmentId));

  const isReportingManager =
    (Boolean(params.actorEmployeeId) &&
      Boolean(params.reportingManagerId) &&
      params.actorEmployeeId === params.reportingManagerId) ||
    (params.actorHrmRole === HrmRole.MANAGER &&
      Boolean(params.actorDepartmentId) &&
      Boolean(params.requesterDepartmentId) &&
      params.actorDepartmentId === params.requesterDepartmentId) ||
    Boolean(isActing);

  if (!isHrOrSuperAdmin && !isReportingManager) {
    return {
      allowed: false,
      reason:
        "Only the employee's reporting Head or Admin can review this request.",
    };
  }

  // Level-2 HR approval gate when over window, over cap, or escalated
  if (params.approvalStage === "HR_PENDING" && !isHrOrSuperAdmin) {
    return {
      allowed: false,
      reason:
        "Manager already approved Level 1. Final HR Admin or Super Admin approval is required.",
    };
  }

  return { allowed: true };
}

export function recalculateAttendanceAfterRegularization(params: {
  requestType: RegularizationRequestTypeKey;
  requestedStatus: AttendanceStatus;
  requestedCheckIn: Date | null;
  requestedCheckOut: Date | null;
  existingPunches: SimplePunch[];
  shift: ShiftRule;
  empGroup: EmployeeGroup;
  employmentType: EmploymentType;
}): {
  status: AttendanceStatus;
  firstCheckInAt: Date | null;
  lastCheckOutAt: Date | null;
  workMinutes: number;
  overtimeMinutes: number;
} {
  const sortedIn = params.existingPunches
    .filter((p) => p.punchType === PunchType.CHECK_IN)
    .sort((a, b) => a.serverTimestamp.getTime() - b.serverTimestamp.getTime());
  const sortedOut = params.existingPunches
    .filter((p) => p.punchType === PunchType.CHECK_OUT)
    .sort((a, b) => a.serverTimestamp.getTime() - b.serverTimestamp.getTime());

  const effectiveIn = params.requestedCheckIn ?? sortedIn[0]?.serverTimestamp ?? null;
  const effectiveOut =
    params.requestedCheckOut ??
    sortedOut[sortedOut.length - 1]?.serverTimestamp ??
    null;

  const syntheticPunches: SimplePunch[] = [];
  if (effectiveIn) {
    syntheticPunches.push({
      punchType: PunchType.CHECK_IN,
      serverTimestamp: effectiveIn,
    });
  }
  if (effectiveOut) {
    syntheticPunches.push({
      punchType: PunchType.CHECK_OUT,
      serverTimestamp: effectiveOut,
    });
  }

  const isFieldRequest =
    params.requestType === "FIELD_CLIENT_VISIT" ||
    params.requestedStatus === AttendanceStatus.FIELD_VISIT;

  if (syntheticPunches.length === 0) {
    const fullDayMins = Math.round(params.shift.fullDayHours * 60);
    const halfDayMins = Math.round(params.shift.halfDayHours * 60);
    return {
      status: params.requestedStatus,
      firstCheckInAt: null,
      lastCheckOutAt: null,
      workMinutes:
        params.requestedStatus === AttendanceStatus.HALF_DAY
          ? halfDayMins
          : params.requestedStatus === AttendanceStatus.ABSENT
          ? 0
          : fullDayMins,
      overtimeMinutes: 0,
    };
  }

  const evalRes = evaluateDailyAttendance({
    punches: syntheticPunches,
    shift: params.shift,
    empGroup: params.empGroup,
    employmentType: params.employmentType,
    isFieldVisitDay: isFieldRequest,
  });

  // Preserve requested status when explicitly correcting to PRESENT / HALF_DAY / FIELD_VISIT,
  // while keeping recalculated half-day/late if raw punches show half-day or late unless corrected
  let finalStatus = evalRes.status;
  if (params.requestedStatus === AttendanceStatus.HALF_DAY) {
    finalStatus = AttendanceStatus.HALF_DAY;
  } else if (isFieldRequest) {
    finalStatus = AttendanceStatus.FIELD_VISIT;
  } else if (
    params.requestType === "WRONG_STATUS" &&
    params.requestedStatus === AttendanceStatus.PRESENT &&
    evalRes.workMinutes >= Math.round(params.shift.halfDayHours * 60)
  ) {
    finalStatus = AttendanceStatus.PRESENT;
  }

  return {
    status: finalStatus,
    firstCheckInAt: evalRes.firstCheckInAt,
    lastCheckOutAt: evalRes.lastCheckOutAt,
    workMinutes: evalRes.workMinutes,
    overtimeMinutes: evalRes.overtimeMinutes,
  };
}

/**
 * Prisma filter excluding any attendance flag that is already linked to or
 * covered by a non-cancelled Attendance Regularization request so it never
 * reappears in the Flagged Queue section.
 */
export function buildRegularizationExclusionWhere(
  coveredPunchIds: string[] = []
): Prisma.AttendanceFlagWhereInput {
  const exclusions: Prisma.AttendanceFlagWhereInput[] = [
    {
      regularizations: {
        none: {
          status: { not: ApprovalStatus.CANCELLED },
        },
      },
    },
    {
      NOT: {
        AND: [
          { code: { in: ["MISSING_CHECKOUT", "MISSING_CHECKIN"] } },
          {
            attendanceRecord: {
              regularizations: {
                some: { status: { not: ApprovalStatus.CANCELLED } },
              },
            },
          },
        ],
      },
    },
  ];
  if (coveredPunchIds.length > 0) {
    exclusions.push({
      OR: [{ punchId: null }, { punchId: { notIn: coveredPunchIds } }],
    });
  }
  return { AND: exclusions };
}
