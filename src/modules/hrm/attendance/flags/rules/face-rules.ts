import { FlagRuleDefinition } from "@/modules/hrm/attendance/flags/types";

export const FACE_FLAG_RULES: FlagRuleDefinition[] = [
  {
    code: "FACE_MISMATCH",
    group: "FACE",
    name: "Face Mismatch",
    description: "1:1 server-side face match score is below the configured threshold.",
    defaultSeverity: "HIGH",
    enabled: true,
    thresholds: { threshold: 0.45 },
    phases: ["PUNCH", "ASYNC_1N"],
    detect: (ctx, th) => {
      const threshold = Number(ctx.face?.matchThreshold ?? th.threshold ?? 0.45);
      const score = ctx.face?.faceMatchScore;
      const faceCount = ctx.face?.faceCount;
      if (score === null || score === undefined || faceCount === 0) {
        return {
          triggered: false,
          evidence: {
            summary: "No face match score to evaluate",
            measured: { score: score ?? null, faceCount: faceCount ?? null },
            thresholds: { threshold },
          },
        };
      }
      const triggered = score < threshold;
      return {
        triggered,
        evidence: {
          summary: `Face score ${score.toFixed(2)}, threshold ${threshold.toFixed(2)}`,
          measured: { score: Number(score.toFixed(4)) },
          thresholds: { threshold },
        },
      };
    },
  },
  {
    code: "BORDERLINE_FACE_MATCH",
    group: "FACE",
    name: "Borderline Face Match",
    description:
      "Face match passes but is within 0.05 of the threshold. Escalates to Medium if it happens 3+ times in 7 days.",
    defaultSeverity: "LOW",
    enabled: true,
    thresholds: { margin: 0.05, escalateCount7d: 3 },
    phases: ["PUNCH"],
    detect: (ctx, th) => {
      const margin = Number(th.margin ?? 0.05);
      const escalateCount = Number(th.escalateCount7d ?? 3);
      const threshold = Number(ctx.face?.matchThreshold ?? 0.45);
      const score = ctx.face?.faceMatchScore;
      const count7d = ctx.face?.borderlineMatchesLast7Days ?? 1;

      if (score === null || score === undefined || score < threshold) {
        return {
          triggered: false,
          evidence: {
            summary: "Score not in passing borderline band",
            measured: { score: score ?? null },
            thresholds: { min: threshold, max: Number((threshold + margin).toFixed(4)) },
          },
        };
      }

      const upper = Number((threshold + margin).toFixed(6));
      const triggered = score >= threshold && score <= upper;
      const escalated = triggered && count7d >= escalateCount;

      return {
        triggered,
        severityOverride: escalated ? "MEDIUM" : "LOW",
        initialStatus: escalated ? "OPEN" : "INFO",
        evidence: {
          summary: escalated
            ? `Borderline score ${score.toFixed(2)} (threshold ${threshold.toFixed(2)}); ${count7d} times in 7 days (escalated to Medium)`
            : `Borderline score ${score.toFixed(2)} within ${margin.toFixed(2)} of ${threshold.toFixed(2)}`,
          measured: {
            score: Number(score.toFixed(4)),
            borderlineCount7d: count7d,
          },
          thresholds: {
            threshold,
            upperBound: Number(upper.toFixed(4)),
            escalateCount7d: escalateCount,
          },
        },
      };
    },
  },
  {
    code: "LIVENESS_FAILED",
    group: "FACE",
    name: "Liveness Check Failed",
    description:
      "Liveness challenge (blink/head-turn) failed or its result was missing or invalid.",
    defaultSeverity: "HIGH",
    enabled: true,
    thresholds: { requireLiveness: true },
    phases: ["PUNCH", "ENROLL"],
    detect: (ctx, th) => {
      const requireLiveness = Boolean(th.requireLiveness ?? true);
      if (!requireLiveness || !ctx.face) {
        return {
          triggered: false,
          evidence: {
            summary: "Liveness not evaluated",
            measured: { livenessPassed: ctx.face?.livenessPassed ?? null },
            thresholds: { requireLiveness },
          },
        };
      }
      const passed = ctx.face.livenessPassed === true;
      return {
        triggered: !passed,
        evidence: {
          summary: !passed
            ? `Liveness failed: ${ctx.face.livenessReason || "missing/invalid challenge result"}`
            : "Liveness challenge passed",
          measured: {
            livenessPassed: ctx.face.livenessPassed ?? null,
            reason: ctx.face.livenessReason ?? null,
          },
          thresholds: { requireLiveness },
        },
      };
    },
  },
  {
    code: "MULTIPLE_FACES",
    group: "FACE",
    name: "Multiple Faces Detected",
    description: "Face detector found more than 1 face above 0.7 confidence in frame.",
    defaultSeverity: "MEDIUM",
    enabled: true,
    thresholds: { maxFaces: 1, minConfidence: 0.7 },
    phases: ["PUNCH", "ENROLL"],
    detect: (ctx, th) => {
      const maxFaces = Number(th.maxFaces ?? 1);
      const minConfidence = Number(th.minConfidence ?? 0.7);
      const highConfCount = ctx.face?.highConfFaceCount ?? 0;
      const triggered = highConfCount > maxFaces;
      return {
        triggered,
        evidence: {
          summary: `${highConfCount} face(s) detected with confidence > ${minConfidence}`,
          measured: { highConfFaceCount: highConfCount, totalFaces: ctx.face?.faceCount ?? highConfCount },
          thresholds: { maxFaces, minConfidence },
        },
      };
    },
  },
  {
    code: "NO_FACE_DETECTED",
    group: "FACE",
    name: "No Face Detected",
    description: "Zero faces detected in frame after retry limit.",
    defaultSeverity: "LOW",
    enabled: true,
    thresholds: { flagAfterRetryLimit: true },
    phases: ["PUNCH"],
    detect: (ctx, th) => {
      const faceCount = ctx.face?.faceCount;
      const attempt = ctx.punch?.attemptNumber ?? 1;
      const maxRetries = ctx.punch?.maxRetries ?? 3;
      const waitRetry = Boolean(th.flagAfterRetryLimit ?? true);
      const triggered =
        faceCount === 0 && (!waitRetry || attempt >= maxRetries);
      return {
        triggered,
        initialStatus: "INFO",
        evidence: {
          summary: `0 faces detected (attempt ${attempt} of ${maxRetries})`,
          measured: { faceCount: faceCount ?? null, attemptNumber: attempt },
          thresholds: { maxRetries, minFaces: 1 },
        },
      };
    },
  },
  {
    code: "LOW_FACE_QUALITY",
    group: "FACE",
    name: "Low Face Quality",
    description:
      "Blur score low, brightness outside range, face area under 20%, or low landmark confidence.",
    defaultSeverity: "LOW",
    enabled: true,
    thresholds: {
      minBlurScore: 22,
      minBrightness: 45,
      maxBrightness: 230,
      minFaceAreaRatio: 0.2,
      minLandmarkConfidence: 0.6,
    },
    phases: ["PUNCH", "ENROLL"],
    detect: (ctx, th) => {
      const face = ctx.face;
      if (!face || (face.faceCount ?? 1) === 0) {
        return {
          triggered: false,
          evidence: {
            summary: "Quality metrics unavailable",
            measured: {},
            thresholds: { ...th },
          },
        };
      }

      const minBlur = Number(th.minBlurScore ?? 22);
      const minBright = Number(th.minBrightness ?? 45);
      const maxBright = Number(th.maxBrightness ?? 230);
      const minArea = Number(th.minFaceAreaRatio ?? 0.2);
      const minDet = Number(th.minLandmarkConfidence ?? 0.6);

      const issues: string[] = [];
      if (face.blurScore != null && face.blurScore < minBlur) {
        issues.push(`blur ${face.blurScore.toFixed(1)} < ${minBlur}`);
      }
      if (
        face.brightness != null &&
        (face.brightness < minBright || face.brightness > maxBright)
      ) {
        issues.push(
          `brightness ${face.brightness.toFixed(0)} outside ${minBright}-${maxBright}`
        );
      }
      if (face.faceAreaRatio != null && face.faceAreaRatio < minArea) {
        issues.push(
          `face area ${(face.faceAreaRatio * 100).toFixed(1)}% < ${(minArea * 100).toFixed(0)}%`
        );
      }
      if (face.detScore != null && face.detScore < minDet) {
        issues.push(`landmark conf ${face.detScore.toFixed(2)} < ${minDet}`);
      }

      return {
        triggered: issues.length > 0,
        initialStatus: "INFO",
        evidence: {
          summary:
            issues.length > 0
              ? `Low face quality: ${issues.join(", ")}`
              : "Face image quality within thresholds",
          measured: {
            blurScore: face.blurScore ?? null,
            brightness: face.brightness ?? null,
            faceAreaRatio: face.faceAreaRatio ?? null,
            detScore: face.detScore ?? null,
          },
          thresholds: {
            minBlurScore: minBlur,
            minBrightness: minBright,
            maxBrightness: maxBright,
            minFaceAreaRatio: minArea,
            minLandmarkConfidence: minDet,
          },
        },
      };
    },
  },
  {
    code: "FACE_MATCHES_OTHER_EMPLOYEE",
    group: "FACE",
    name: "Face Matches Different Employee",
    description:
      "1:N comparison matched another enrolled employee above threshold and higher than the logged-in employee's score.",
    defaultSeverity: "HIGH",
    enabled: true,
    thresholds: { threshold: 0.45 },
    phases: ["ASYNC_1N", "ENROLL", "PUNCH"],
    detect: (ctx, th) => {
      const m = ctx.face?.otherEmployeeMatch;
      const threshold = Number(ctx.face?.matchThreshold ?? th.threshold ?? 0.45);
      if (!m) {
        return {
          triggered: false,
          evidence: {
            summary: "No cross-employee match found",
            measured: {},
            thresholds: { threshold },
          },
        };
      }
      const triggered = m.otherScore >= threshold && m.otherScore > m.ownScore;
      return {
        triggered,
        evidence: {
          summary: `Matched ${m.matchedEmployeeName || m.matchedEmployeeId} at ${m.otherScore.toFixed(2)} vs own score ${m.ownScore.toFixed(2)}`,
          measured: {
            matchedEmployeeId: m.matchedEmployeeId,
            otherScore: Number(m.otherScore.toFixed(4)),
            ownScore: Number(m.ownScore.toFixed(4)),
          },
          thresholds: { threshold },
        },
      };
    },
  },
  {
    code: "REPEATED_FACE_FAILURES",
    group: "FACE",
    name: "Repeated Face Failures",
    description: "3 or more failed face verification attempts for an employee in one day.",
    defaultSeverity: "HIGH",
    enabled: true,
    thresholds: { maxFailuresPerDay: 3 },
    phases: ["PUNCH"],
    detect: (ctx, th) => {
      const maxFailures = Number(th.maxFailuresPerDay ?? 3);
      const count = ctx.face?.failedAttemptsToday ?? 0;
      const triggered = count >= maxFailures;
      return {
        triggered,
        evidence: {
          summary: `${count} failed face attempt(s) today (limit ${maxFailures})`,
          measured: { failedAttemptsToday: count },
          thresholds: { maxFailuresPerDay: maxFailures },
        },
      };
    },
  },
  {
    code: "NOT_ENROLLED",
    group: "FACE",
    name: "Face Not Enrolled",
    description: "Punch or attendance attempt by an employee with no active face enrollment.",
    defaultSeverity: "MEDIUM",
    enabled: true,
    thresholds: {},
    phases: ["PUNCH", "ADMIN_EDIT"],
    detect: (ctx) => {
      const triggered = ctx.employee.faceStatus !== "ENROLLED";
      return {
        triggered,
        evidence: {
          summary: `Employee biometric status is ${ctx.employee.faceStatus}`,
          measured: { faceStatus: ctx.employee.faceStatus },
          thresholds: { requiredStatus: "ENROLLED" },
        },
      };
    },
  },
  {
    code: "STALE_ENROLLMENT",
    group: "FACE",
    name: "Stale Face Enrollment",
    description:
      "Enrollment older than 12 months, or average match score over last 10 punches dropped below threshold + 0.10.",
    defaultSeverity: "LOW",
    enabled: true,
    thresholds: { maxAgeMonths: 12, scoreDropBuffer: 0.1, minHistoryPunches: 5 },
    phases: ["PUNCH"],
    detect: (ctx, th) => {
      const maxMonths = Number(th.maxAgeMonths ?? 12);
      const buffer = Number(th.scoreDropBuffer ?? 0.1);
      const minPunches = Number(th.minHistoryPunches ?? 5);
      const threshold = Number(ctx.face?.matchThreshold ?? 0.45);
      const enrolledAt = ctx.employee.faceEnrolledAt;

      let ageMonths = 0;
      let ageStale = false;
      if (enrolledAt) {
        ageMonths = Number(
          (
            (ctx.serverNow.getTime() - enrolledAt.getTime()) /
            (30.4375 * 24 * 3600 * 1000)
          ).toFixed(1)
        );
        ageStale = ageMonths > maxMonths;
      }

      const avg10 = ctx.face?.last10PunchAvgScore;
      const count10 = ctx.face?.last10PunchCount ?? 0;
      const minAvgRequired = Number((threshold + buffer).toFixed(4));
      const driftStale =
        avg10 !== null &&
        avg10 !== undefined &&
        count10 >= minPunches &&
        avg10 < minAvgRequired;

      const triggered = ageStale || driftStale;
      return {
        triggered,
        initialStatus: "INFO",
        evidence: {
          summary: ageStale
            ? `Enrollment age ${ageMonths} months exceeds ${maxMonths} months (recommend re-enrollment)`
            : driftStale
            ? `Last ${count10}-punch average score ${avg10?.toFixed(2)} below ${minAvgRequired.toFixed(2)} (recommend re-enrollment)`
            : "Enrollment is fresh",
          measured: {
            enrollmentAgeMonths: ageMonths,
            last10AvgScore: avg10 ?? null,
            last10Count: count10,
          },
          thresholds: {
            maxAgeMonths: maxMonths,
            minAvgScore: minAvgRequired,
            minHistoryPunches: minPunches,
          },
        },
      };
    },
  },
];
