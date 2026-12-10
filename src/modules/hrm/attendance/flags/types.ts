export type FlagGroup = "FACE" | "LOCATION" | "TIME_SHIFT" | "POLICY" | "DEVICE";
export type FlagSeverity = "HIGH" | "MEDIUM" | "LOW";
export type FlagDecisionStatus =
  | "OPEN"
  | "APPROVED"
  | "REJECTED"
  | "AUTO_RESOLVED"
  | "INFO";

export type FlagEvaluationPhase =
  | "PUNCH"
  | "ASYNC_1N"
  | "SHIFT_END"
  | "ADMIN_EDIT"
  | "ENROLL";

export type FlagCode =
  // Face & identity
  | "FACE_MISMATCH"
  | "BORDERLINE_FACE_MATCH"
  | "LIVENESS_FAILED"
  | "MULTIPLE_FACES"
  | "NO_FACE_DETECTED"
  | "LOW_FACE_QUALITY"
  | "FACE_MATCHES_OTHER_EMPLOYEE"
  | "REPEATED_FACE_FAILURES"
  | "NOT_ENROLLED"
  | "STALE_ENROLLMENT"
  // Location
  | "LOCATION_UNAVAILABLE"
  | "LOW_GPS_ACCURACY"
  | "OUTSIDE_GEOFENCE"
  | "BORDERLINE_GEOFENCE"
  | "MOCK_LOCATION_SUSPECTED"
  | "IMPOSSIBLE_TRAVEL"
  | "IDENTICAL_COORDINATES"
  | "SAME_LOCATION_AS_OTHERS"
  | "VPN_OR_IP_MISMATCH"
  // Time & shift
  | "LATE_ARRIVAL"
  | "EARLY_LEAVE"
  | "MISSING_CHECKOUT"
  | "MISSING_CHECKIN"
  | "DUPLICATE_PUNCH"
  | "ODD_HOURS_PUNCH"
  | "EXCESSIVE_HOURS"
  | "SHORT_HOURS"
  | "OVERTIME_PENDING_APPROVAL"
  // Policy & conflicts
  | "PUNCH_ON_LEAVE"
  | "PUNCH_ON_HOLIDAY_OR_WEEKLY_OFF"
  | "WRONG_LOCATION_FOR_ROLE"
  | "MANUAL_EDIT_BY_ADMIN"
  | "REGULARIZATION_PENDING"
  // Device & security
  | "NEW_DEVICE"
  | "MULTIPLE_DEVICES_SAME_DAY"
  | "SAME_DEVICE_MULTIPLE_EMPLOYEES"
  | "CLOCK_TAMPERING"
  | "ROOTED_OR_EMULATOR"
  | "OFFLINE_PUNCH_SYNCED";

export interface GpsReadingSample {
  latitude: number;
  longitude: number;
  accuracy: number;
  altitude: number | null;
  speed: number | null;
  heading: number | null;
  timestampMs: number;
}

export interface DeviceEnvironmentHints {
  webdriver: boolean;
  webglRenderer?: string | null;
  maxTouchPoints: number;
  userAgent: string;
}

export interface FlagShiftContext {
  id?: string | null;
  name?: string;
  startTime: string; // "HH:MM"
  endTime: string;   // "HH:MM"
  graceMinutes: number;
  halfDayHours: number;
  fullDayHours: number;
  weeklyOffDays: number[];
  secondFourthSatOff: boolean;
}

export interface FlagEvidence {
  summary: string;
  measured: Record<string, string | number | boolean | null | undefined>;
  thresholds: Record<string, string | number | boolean | null | undefined>;
  advisoryLabel?: string;
}

export interface FlagDetectionResult {
  triggered: boolean;
  evidence: FlagEvidence;
  severityOverride?: FlagSeverity;
  initialStatus?: FlagDecisionStatus;
}

export interface FlagEvaluationContext {
  phase: FlagEvaluationPhase;
  serverNow: Date;
  employee: {
    id: string;
    empGroup: "OFFICE" | "PLANT" | "FIELD" | "ACCOUNTS";
    faceStatus: "NOT_ENROLLED" | "ENROLLED" | "REENROLL_PENDING";
    faceEnrolledAt?: Date | null;
  };
  punch?: {
    punchType: "CHECK_IN" | "CHECK_OUT" | "FIELD_VISIT_START";
    attemptNumber: number;
    maxRetries: number;
    isFieldVisit: boolean;
    isOfflineSynced?: boolean;
    clientTimestamp?: Date | null;
  };
  face?: {
    faceMatchScore?: number | null;
    matchThreshold?: number;
    livenessPassed?: boolean | null;
    livenessReason?: string | null;
    faceCount?: number | null;
    highConfFaceCount?: number | null;
    blurScore?: number | null;
    brightness?: number | null;
    faceAreaRatio?: number | null;
    detScore?: number | null;
    borderlineMatchesLast7Days?: number;
    failedAttemptsToday?: number;
    last10PunchAvgScore?: number | null;
    last10PunchCount?: number;
    otherEmployeeMatch?: {
      matchedEmployeeId: string;
      matchedEmployeeName?: string;
      otherScore: number;
      ownScore: number;
    } | null;
  };
  location?: {
    available: boolean;
    unavailableReason?: string | null;
    latitude?: number | null;
    longitude?: number | null;
    accuracyMeters?: number | null;
    readings?: GpsReadingSample[];
    insideGeofence: boolean;
    nearestSite?: {
      id: string;
      name: string;
      radiusMeters: number;
      distanceMeters: number;
    } | null;
    isMatchedLocationAllowedForEmployee?: boolean;
    nearestAnySiteName?: string | null;
    previousPunch?: {
      latitude: number | null;
      longitude: number | null;
      serverTimestamp: Date;
    } | null;
    identicalOutsideGeofenceCount7d?: number;
    distinctDayRepeatOutsideGeofence?: boolean;
    nearbyOtherEmployeesCount10m?: number;
    nearbyRadiusMeters?: number;
    ipAddress?: string | null;
  };
  timeShift?: {
    shift?: FlagShiftContext | null;
    firstCheckInAt?: Date | null;
    lastCheckOutAt?: Date | null;
    previousSameTypePunchAt?: Date | null;
    hasPriorCheckInInWindow?: boolean;
    workMinutesToday?: number;
    overtimeMinutesToday?: number;
    overtimeApproved?: boolean;
    isEndOfShiftCheck?: boolean;
  };
  policy?: {
    hasApprovedLeaveToday?: boolean;
    isCompanyHoliday?: boolean;
    holidayName?: string | null;
    isWeeklyOff?: boolean;
    hasApprovedWorkOrderOrCompOff?: boolean;
    hasOpenRegularizationToday?: boolean;
    adminEdit?: {
      before: Record<string, unknown>;
      after: Record<string, unknown>;
      reason: string;
    } | null;
  };
  device?: {
    deviceId?: string | null;
    isTrustedDevice?: boolean;
    hasTrustedBaseline?: boolean;
    distinctDevicesTodayCount?: number;
    distinctEmployeesOnDevice7d?: number;
    isSharedKioskAllowed?: boolean;
    hints?: DeviceEnvironmentHints | null;
  };
}

export type FlagThresholds = Record<string, number | boolean | string>;

export interface FlagRuleOverride {
  enabled?: boolean;
  severity?: FlagSeverity;
  thresholds?: FlagThresholds;
}

export interface FlagRuleConfig {
  code: FlagCode;
  group: FlagGroup;
  name: string;
  description: string;
  defaultSeverity: FlagSeverity;
  enabled: boolean;
  thresholds: FlagThresholds;
  phases: FlagEvaluationPhase[];
  locationOverrides?: Record<string, FlagRuleOverride>;
  shiftOverrides?: Record<string, FlagRuleOverride>;
}

export interface FlagRuleDefinition extends FlagRuleConfig {
  detect: (
    ctx: FlagEvaluationContext,
    effectiveThresholds: FlagThresholds
  ) => FlagDetectionResult;
}

export interface EvaluatedFlag {
  code: FlagCode;
  group: FlagGroup;
  severity: FlagSeverity;
  status: FlagDecisionStatus;
  evidence: FlagEvidence;
}
