import { describe, expect, it } from "vitest";
import {
  AttendanceStatus,
  EmployeeGroup,
  EmploymentType,
  HrmRole,
  PayrollRunStatus,
  PunchType,
  Role,
} from "@prisma/client";
import {
  canActorApproveRegularization,
  checkMonthlyRegularizationCap,
  checkRegularizationWindow,
  isPayrollMonthLocked,
  recalculateAttendanceAfterRegularization,
  shouldAutoEscalatePendingRequest,
  buildRegularizationExclusionWhere,
} from "@/modules/hrm/attendance/regularizations/rules";
import { ShiftRule } from "@/modules/hrm/services/shift-attendance.service";

const GEN_SHIFT: ShiftRule = {
  startTime: "09:30",
  endTime: "18:30",
  graceMinutes: 15,
  halfDayHours: 4.5,
  fullDayHours: 8,
  weeklyOffDays: [0],
  secondFourthSatOff: true,
  overtimeEligible: true,
  overtimeMultiplier: 1.5,
};

function istUtc(dateStr: string, hhmm: string): Date {
  const [y, m, d] = dateStr.split("-").map(Number);
  const [hh, mm] = hhmm.split(":").map(Number);
  return new Date(Date.UTC(y, m - 1, d, hh, mm) - 330 * 60_000);
}

describe("Attendance Regularization Policy Rules", () => {
  it("enforces configurable lookback window (default 7 days)", () => {
    const now = istUtc("2026-12-10", "11:00");

    const sameDay = checkRegularizationWindow({
      requestDate: new Date("2026-12-10T00:00:00.000Z"),
      now,
      windowDays: 7,
    });
    expect(sameDay.daysBack).toBe(0);
    expect(sameDay.isFutureDate).toBe(false);
    expect(sameDay.isOverWindow).toBe(false);

    const exactBoundary = checkRegularizationWindow({
      requestDate: new Date("2026-12-03T00:00:00.000Z"),
      now,
      windowDays: 7,
    });
    expect(exactBoundary.daysBack).toBe(7);
    expect(exactBoundary.isOverWindow).toBe(false);

    const overWindow = checkRegularizationWindow({
      requestDate: new Date("2026-12-02T00:00:00.000Z"),
      now,
      windowDays: 7,
    });
    expect(overWindow.daysBack).toBe(8);
    expect(overWindow.isOverWindow).toBe(true);

    const futureDate = checkRegularizationWindow({
      requestDate: new Date("2026-12-12T00:00:00.000Z"),
      now,
      windowDays: 7,
    });
    expect(futureDate.isFutureDate).toBe(true);
  });

  it("enforces monthly cap per employee (default 3) and flags 4th+ requests", () => {
    const underCap = checkMonthlyRegularizationCap({
      requestsInSameMonthCount: 2,
      monthlyCap: 3,
    });
    expect(underCap.isOverCap).toBe(false);
    expect(underCap.remainingInCap).toBe(1);

    const atCapSubmitting4th = checkMonthlyRegularizationCap({
      requestsInSameMonthCount: 3,
      monthlyCap: 3,
    });
    expect(atCapSubmitting4th.isOverCap).toBe(true);
    expect(atCapSubmitting4th.remainingInCap).toBe(0);

    const customCap = checkMonthlyRegularizationCap({
      requestsInSameMonthCount: 4,
      monthlyCap: 5,
    });
    expect(customCap.isOverCap).toBe(false);
    expect(customCap.remainingInCap).toBe(1);
  });

  it("blocks approval when payroll for that month is locked", () => {
    expect(isPayrollMonthLocked(null)).toBe(false);
    expect(isPayrollMonthLocked({ status: PayrollRunStatus.DRAFT })).toBe(false);
    expect(isPayrollMonthLocked({ status: PayrollRunStatus.APPROVED })).toBe(false);
    expect(isPayrollMonthLocked({ status: PayrollRunStatus.LOCKED })).toBe(true);
    expect(
      isPayrollMonthLocked({
        status: PayrollRunStatus.REVIEWED,
        lockedAt: new Date("2026-12-05T10:00:00.000Z"),
      })
    ).toBe(true);
  });

  it("auto-escalates pending requests to HR after 3 days without action", () => {
    const now = new Date("2026-12-10T10:00:00.000Z");

    expect(
      shouldAutoEscalatePendingRequest({
        createdAt: new Date("2026-12-08T10:00:00.000Z"),
        now,
        escalateAfterDays: 3,
        currentStage: "MANAGER_PENDING",
      })
    ).toBe(false);

    expect(
      shouldAutoEscalatePendingRequest({
        createdAt: new Date("2026-12-07T09:00:00.000Z"),
        now,
        escalateAfterDays: 3,
        currentStage: "MANAGER_PENDING",
      })
    ).toBe(true);

    expect(
      shouldAutoEscalatePendingRequest({
        createdAt: new Date("2026-12-01T09:00:00.000Z"),
        now,
        escalateAfterDays: 3,
        currentStage: "HR_PENDING",
      })
    ).toBe(false);
  });

  it("prevents self-approval and enforces manager/HR/Super Admin RBAC + 2-level escalation", () => {
    // 1. Self-approval blocked even for HR_ADMIN or SUPER_ADMIN
    const selfHr = canActorApproveRegularization({
      actorUserId: "u-hr",
      actorEmployeeId: "emp-hr",
      actorRole: Role.SUPER_ADMIN,
      actorHrmRole: HrmRole.HR_ADMIN,
      requesterEmployeeId: "emp-hr",
      requesterUserId: "u-hr",
      reportingManagerId: null,
      approvalStage: "MANAGER_PENDING",
      requiresHrApproval: false,
    });
    expect(selfHr.allowed).toBe(false);
    expect(selfHr.reason).toContain("own regularization");

    // 2. Peer employee cannot approve
    const peerEmp = canActorApproveRegularization({
      actorUserId: "u-peer",
      actorEmployeeId: "emp-peer",
      actorRole: Role.SALES_EXECUTIVE,
      actorHrmRole: HrmRole.EMPLOYEE,
      requesterEmployeeId: "emp-req",
      reportingManagerId: "emp-mgr",
      approvalStage: "MANAGER_PENDING",
      requiresHrApproval: false,
    });
    expect(peerEmp.allowed).toBe(false);

    // 3. Unrelated manager (not reportingManagerId) cannot approve
    const otherMgr = canActorApproveRegularization({
      actorUserId: "u-mgr2",
      actorEmployeeId: "emp-mgr2",
      actorRole: Role.SALES_MANAGER,
      actorHrmRole: HrmRole.MANAGER,
      requesterEmployeeId: "emp-req",
      reportingManagerId: "emp-mgr1",
      approvalStage: "MANAGER_PENDING",
      requiresHrApproval: false,
    });
    expect(otherMgr.allowed).toBe(false);

    // 4. Direct reporting manager can approve Stage 1 (MANAGER_PENDING)
    const directMgrStage1 = canActorApproveRegularization({
      actorUserId: "u-mgr1",
      actorEmployeeId: "emp-mgr1",
      actorRole: Role.SALES_MANAGER,
      actorHrmRole: HrmRole.MANAGER,
      requesterEmployeeId: "emp-req",
      reportingManagerId: "emp-mgr1",
      approvalStage: "MANAGER_PENDING",
      requiresHrApproval: true,
    });
    expect(directMgrStage1.allowed).toBe(true);

    // 5. Direct reporting manager CANNOT approve Stage 2 (HR_PENDING)
    const directMgrStage2 = canActorApproveRegularization({
      actorUserId: "u-mgr1",
      actorEmployeeId: "emp-mgr1",
      actorRole: Role.SALES_MANAGER,
      actorHrmRole: HrmRole.MANAGER,
      requesterEmployeeId: "emp-req",
      reportingManagerId: "emp-mgr1",
      approvalStage: "HR_PENDING",
      requiresHrApproval: true,
    });
    expect(directMgrStage2.allowed).toBe(false);
    expect(directMgrStage2.reason).toContain("HR Admin or Super Admin");

    // 6. HR Admin & Super Admin CAN approve HR_PENDING
    const hrStage2 = canActorApproveRegularization({
      actorUserId: "u-hr",
      actorEmployeeId: "emp-hr",
      actorRole: Role.SALES_MANAGER,
      actorHrmRole: HrmRole.HR_ADMIN,
      requesterEmployeeId: "emp-req",
      reportingManagerId: "emp-mgr1",
      approvalStage: "HR_PENDING",
      requiresHrApproval: true,
    });
    expect(hrStage2.allowed).toBe(true);
  });

  it("recalculates status, working hours, late, half-day, and overtime on approval without dropping original punch", () => {
    // 1. Missed checkout corrected -> 10h worked => PRESENT + 120m OT
    const missedOutRes = recalculateAttendanceAfterRegularization({
      requestType: "MISSED_CHECK_OUT",
      requestedStatus: AttendanceStatus.PRESENT,
      requestedCheckIn: null, // Falls back to existing CHECK_IN punch at 09:30
      requestedCheckOut: istUtc("2026-12-03", "19:30"),
      existingPunches: [
        { punchType: PunchType.CHECK_IN, serverTimestamp: istUtc("2026-12-03", "09:30") },
      ],
      shift: GEN_SHIFT,
      empGroup: EmployeeGroup.PLANT,
      employmentType: EmploymentType.PERMANENT,
    });
    expect(missedOutRes.status).toBe(AttendanceStatus.PRESENT);
    expect(missedOutRes.firstCheckInAt?.toISOString()).toBe(
      istUtc("2026-12-03", "09:30").toISOString()
    );
    expect(missedOutRes.workMinutes).toBe(600);
    expect(missedOutRes.overtimeMinutes).toBe(120);

    // 2. Late arrival (10:15 in, 18:30 out) -> recalculates as LATE
    const lateRes = recalculateAttendanceAfterRegularization({
      requestType: "LATE_EARLY_CORRECTION",
      requestedStatus: AttendanceStatus.PRESENT,
      requestedCheckIn: istUtc("2026-12-03", "10:15"),
      requestedCheckOut: istUtc("2026-12-03", "18:30"),
      existingPunches: [],
      shift: GEN_SHIFT,
      empGroup: EmployeeGroup.OFFICE,
      employmentType: EmploymentType.PERMANENT,
    });
    expect(lateRes.status).toBe(AttendanceStatus.LATE);
    expect(lateRes.workMinutes).toBe(495);

    // 3. Short hours (09:30 to 14:15 = 4h45m) -> recalculates as HALF_DAY
    const halfDayRes = recalculateAttendanceAfterRegularization({
      requestType: "MISSED_CHECK_OUT",
      requestedStatus: AttendanceStatus.HALF_DAY,
      requestedCheckIn: istUtc("2026-12-03", "09:30"),
      requestedCheckOut: istUtc("2026-12-03", "14:15"),
      existingPunches: [],
      shift: GEN_SHIFT,
      empGroup: EmployeeGroup.OFFICE,
      employmentType: EmploymentType.PERMANENT,
    });
    expect(halfDayRes.status).toBe(AttendanceStatus.HALF_DAY);
    expect(halfDayRes.workMinutes).toBe(285);
    expect(halfDayRes.overtimeMinutes).toBe(0);

    // 4. Field/Client Visit -> recalculates as FIELD_VISIT
    const fieldRes = recalculateAttendanceAfterRegularization({
      requestType: "FIELD_CLIENT_VISIT",
      requestedStatus: AttendanceStatus.FIELD_VISIT,
      requestedCheckIn: istUtc("2026-12-03", "10:00"),
      requestedCheckOut: istUtc("2026-12-03", "18:00"),
      existingPunches: [],
      shift: GEN_SHIFT,
      empGroup: EmployeeGroup.FIELD,
      employmentType: EmploymentType.PERMANENT,
    });
    expect(fieldRes.status).toBe(AttendanceStatus.FIELD_VISIT);
    expect(fieldRes.workMinutes).toBe(480);
  });

  it("builds Flagged Queue exclusion filter that keeps regularization-covered flags out", () => {
    const withoutPunches = buildRegularizationExclusionWhere();
    expect(Array.isArray(withoutPunches.AND)).toBe(true);
    expect(withoutPunches.AND).toHaveLength(2);

    const withPunches = buildRegularizationExclusionWhere(["punch-1", "punch-2"]);
    expect(Array.isArray(withPunches.AND)).toBe(true);
    expect(withPunches.AND).toHaveLength(3);
  });
});
