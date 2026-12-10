import { describe, expect, it } from "vitest";
import {
  ApprovalStatus,
  EmployeeStatus,
  EmploymentType,
  HrmRole,
  PayrollRunStatus,
} from "@prisma/client";
import {
  calculateLeaveDaysBreakdown,
  calculateMonthlyQuotaAllocation,
  calculateProRataQuota,
  canActorApproveLeave,
  computeBalanceAllocationAndLop,
  computeBradfordScore,
  computeMonthEndRollover,
  computeYearEndRollover,
  detectLeaveOverlap,
  evaluateTeamStaffing,
  findExpiredCompOffCredits,
  getFinancialYearForDate,
  getLeaveMonthBounds,
  getLeaveMonthKeyForDate,
  getNextLeaveMonthKey,
  getPrevLeaveMonthKey,
  isPayrollMonthLocked,
  shouldAutoEscalateLeavePending,
  shouldEscalateNewLeaveToHr,
  validateLeaveConstraints,
  validatePolicyEligibility,
} from "@/modules/hrm/leave/rules";

describe("FY Helpers & Pro-rata Quota (Apr–Mar)", () => {
  it("resolves Indian Financial Year boundaries correctly", () => {
    expect(getFinancialYearForDate("2026-04-01")).toBe("2026-27");
    expect(getFinancialYearForDate("2026-12-05")).toBe("2026-27");
    expect(getFinancialYearForDate("2027-03-31")).toBe("2026-27");
    expect(getFinancialYearForDate("2026-03-31")).toBe("2025-26");
  });

  it("computes pro-rata quota accurately for mid-FY joiners", () => {
    const full = calculateProRataQuota({
      yearlyQuota: 12,
      joiningDate: "2024-01-10",
      fyYear: "2026-27",
      proRataEnabled: true,
    });
    expect(full.quota).toBe(12);
    expect(full.isProRated).toBe(false);

    // Joined Oct 1 2026 -> 6 months remaining (Oct..Mar) => 6/12 * 12 = 6
    const octFirst = calculateProRataQuota({
      yearlyQuota: 12,
      joiningDate: "2026-10-01",
      fyYear: "2026-27",
      proRataEnabled: true,
    });
    expect(octFirst.quota).toBe(6);
    expect(octFirst.eligibleMonths).toBe(6);
    expect(octFirst.isProRated).toBe(true);

    // Joined Oct 20 2026 -> 5.5 months remaining => 5.5 days for 12 quota
    const octLate = calculateProRataQuota({
      yearlyQuota: 12,
      joiningDate: "2026-10-20",
      fyYear: "2026-27",
      proRataEnabled: true,
    });
    expect(octLate.quota).toBe(5.5);

    // Future FY joiner gets 0
    const nextFy = calculateProRataQuota({
      yearlyQuota: 12,
      joiningDate: "2027-04-05",
      fyYear: "2026-27",
      proRataEnabled: true,
    });
    expect(nextFy.quota).toBe(0);
  });
});

describe("Working-day calculation with Sandwich Rule & Half-Day Handling", () => {
  // Dec 2026 calendar: Dec 4 Fri, Dec 5 Sat (1st Sat = working), Dec 6 Sun (Weekly Off), Dec 7 Mon
  // Dec 12 Sat = 2nd Sat (2nd/4th Sat Off when enabled)
  const holidays = new Map<string, string>([["2026-12-08", "Festival Holiday"]]);

  it("excludes Sunday & holidays when sandwich rule is OFF", () => {
    // Fri Dec 4 to Tue Dec 8 (Fri work, Sat work, Sun off, Mon work, Tue holiday) => 3 days
    const res = calculateLeaveDaysBreakdown({
      fromDate: "2026-12-04",
      toDate: "2026-12-09", // Dec 4 Fri, Dec 5 Sat, Dec 6 Sun, Dec 7 Mon, Dec 8 Hol, Dec 9 Wed
      allowHalfDay: true,
      countSandwichDays: false,
      weeklyOffDays: [0],
      secondFourthSatOff: false,
      holidayDates: holidays,
    });
    expect(res.valid).toBe(true);
    expect(res.calendarDays).toBe(6);
    expect(res.workingDays).toBe(4); // Fri, Sat, Mon, Wed
    expect(res.sandwichDays).toBe(0);
    expect(res.totalDeductibleDays).toBe(4);
    expect(res.days.find((d) => d.date === "2026-12-06")?.nonCountedReason).toBe("WEEKLY_OFF");
    expect(res.days.find((d) => d.date === "2026-12-08")?.nonCountedReason).toBe("HOLIDAY");
  });

  it("counts in-between Sunday & holidays when sandwich rule is ON", () => {
    const res = calculateLeaveDaysBreakdown({
      fromDate: "2026-12-04",
      toDate: "2026-12-09",
      allowHalfDay: true,
      countSandwichDays: true,
      weeklyOffDays: [0],
      secondFourthSatOff: false,
      holidayDates: holidays,
    });
    expect(res.valid).toBe(true);
    expect(res.workingDays).toBe(4);
    expect(res.sandwichDays).toBe(2); // Sun Dec 6 + Tue Dec 8 sandwiched
    expect(res.totalDeductibleDays).toBe(6);
    expect(res.days.find((d) => d.date === "2026-12-06")?.nonCountedReason).toBe(
      "SANDWICH_COUNTED"
    );
  });

  it("handles 2nd/4th Saturday weekly off correctly", () => {
    // Dec 11 Fri .. Dec 14 Mon -> Dec 12 is 2nd Saturday, Dec 13 is Sunday
    const res = calculateLeaveDaysBreakdown({
      fromDate: "2026-12-11",
      toDate: "2026-12-14",
      allowHalfDay: true,
      countSandwichDays: false,
      weeklyOffDays: [0],
      secondFourthSatOff: true,
      holidayDates: new Map(),
    });
    expect(res.workingDays).toBe(2); // Fri + Mon
    expect(res.totalDeductibleDays).toBe(2);
  });

  it("handles single-day and multi-day half-day combinations accurately", () => {
    const singleHalf = calculateLeaveDaysBreakdown({
      fromDate: "2026-12-07",
      toDate: "2026-12-07",
      fromDayPart: "FIRST_HALF",
      toDayPart: "FIRST_HALF",
      allowHalfDay: true,
      countSandwichDays: false,
      weeklyOffDays: [0],
      secondFourthSatOff: true,
      holidayDates: new Map(),
    });
    expect(singleHalf.valid).toBe(true);
    expect(singleHalf.isHalfDay).toBe(true);
    expect(singleHalf.halfDaySession).toBe("FIRST_HALF");
    expect(singleHalf.totalDeductibleDays).toBe(0.5);

    // Multi-day: Dec 7 Second Half + Dec 8 Full + Dec 9 First Half = 2.0 days
    const multiHalf = calculateLeaveDaysBreakdown({
      fromDate: "2026-12-07",
      toDate: "2026-12-09",
      fromDayPart: "SECOND_HALF",
      toDayPart: "FIRST_HALF",
      allowHalfDay: true,
      countSandwichDays: false,
      weeklyOffDays: [0],
      secondFourthSatOff: true,
      holidayDates: new Map(),
    });
    expect(multiHalf.valid).toBe(true);
    expect(multiHalf.totalDeductibleDays).toBe(2);

    // Reject half-day when disallowed
    const disallowed = calculateLeaveDaysBreakdown({
      fromDate: "2026-12-07",
      toDate: "2026-12-07",
      fromDayPart: "FIRST_HALF",
      allowHalfDay: false,
      countSandwichDays: false,
      weeklyOffDays: [0],
      secondFourthSatOff: true,
      holidayDates: new Map(),
    });
    expect(disallowed.valid).toBe(false);
  });
});

describe("Balance Validation & Auto-LOP Conversion", () => {
  it("deducts paid days when sufficient balance exists", () => {
    const res = computeBalanceAllocationAndLop({
      isPaid: true,
      availableBalance: 5,
      requestedDays: 3.5,
      autoConvertExcessToUnpaid: true,
    });
    expect(res.allowed).toBe(true);
    expect(res.paidDays).toBe(3.5);
    expect(res.lopDays).toBe(0);
    expect(res.balanceAfter).toBe(1.5);
    expect(res.autoConverted).toBe(false);
  });

  it("auto-converts excess days to LOP when enabled, or rejects when disabled", () => {
    const converted = computeBalanceAllocationAndLop({
      isPaid: true,
      availableBalance: 2,
      requestedDays: 5,
      autoConvertExcessToUnpaid: true,
    });
    expect(converted.allowed).toBe(true);
    expect(converted.paidDays).toBe(2);
    expect(converted.lopDays).toBe(3);
    expect(converted.balanceAfter).toBe(0);
    expect(converted.autoConverted).toBe(true);

    const blocked = computeBalanceAllocationAndLop({
      isPaid: true,
      availableBalance: 2,
      requestedDays: 5,
      autoConvertExcessToUnpaid: false,
    });
    expect(blocked.allowed).toBe(false);
    expect(blocked.error).toContain("Insufficient balance");
  });

  it("allows unlimited unpaid leave applications with zero balance and records full days as LOP", () => {
    const unpaid1 = computeBalanceAllocationAndLop({
      isPaid: false,
      availableBalance: 0,
      requestedDays: 3,
      autoConvertExcessToUnpaid: false,
    });
    expect(unpaid1.allowed).toBe(true);
    expect(unpaid1.paidDays).toBe(0);
    expect(unpaid1.lopDays).toBe(3);
    expect(unpaid1.error).toBeNull();
    expect(unpaid1.warning).toContain("deducted (LOP)");

    const unpaidMany = computeBalanceAllocationAndLop({
      isPaid: false,
      availableBalance: 0,
      requestedDays: 25,
      autoConvertExcessToUnpaid: false,
    });
    expect(unpaidMany.allowed).toBe(true);
    expect(unpaidMany.paidDays).toBe(0);
    expect(unpaidMany.lopDays).toBe(25);
    expect(unpaidMany.error).toBeNull();
  });
});

describe("Overlap Detection", () => {
  const existing = [
    {
      id: "lr-1",
      fromDate: "2026-12-10",
      toDate: "2026-12-12",
      fromDayPart: "FULL",
      toDayPart: "FULL",
      status: ApprovalStatus.APPROVED,
    },
    {
      id: "lr-2",
      fromDate: "2026-12-15",
      toDate: "2026-12-15",
      fromDayPart: "FIRST_HALF",
      toDayPart: "FIRST_HALF",
      isHalfDay: true,
      halfDaySession: "FIRST_HALF",
      status: ApprovalStatus.PENDING,
    },
    {
      id: "lr-3",
      fromDate: "2026-12-18",
      toDate: "2026-12-19",
      fromDayPart: "FULL",
      toDayPart: "FULL",
      status: ApprovalStatus.REJECTED,
    },
  ];

  it("flags overlapping approved/pending leaves and ignores rejected ones", () => {
    expect(
      detectLeaveOverlap(
        { fromDate: "2026-12-11", toDate: "2026-12-13", fromDayPart: "FULL" },
        existing
      ).map((r) => r.id)
    ).toEqual(["lr-1"]);

    expect(
      detectLeaveOverlap(
        { fromDate: "2026-12-18", toDate: "2026-12-18", fromDayPart: "FULL" },
        existing
      )
    ).toHaveLength(0);
  });

  it("allows non-overlapping SECOND_HALF when existing is FIRST_HALF on same day", () => {
    expect(
      detectLeaveOverlap(
        {
          fromDate: "2026-12-15",
          toDate: "2026-12-15",
          fromDayPart: "SECOND_HALF",
          toDayPart: "SECOND_HALF",
        },
        existing
      )
    ).toHaveLength(0);

    expect(
      detectLeaveOverlap(
        {
          fromDate: "2026-12-15",
          toDate: "2026-12-15",
          fromDayPart: "FIRST_HALF",
          toDayPart: "FIRST_HALF",
        },
        existing
      ).map((r) => r.id)
    ).toEqual(["lr-2"]);
  });
});

describe("FY Rollover, Carry-Forward, Comp-off Expiry, Constraints & Approvals", () => {
  it("rolls over FY balances cleanly respecting carry-forward max and encashment", () => {
    const earned = computeYearEndRollover({
      availableClosing: 22,
      carryForwardMax: 15,
      encashmentAllowed: true,
      encashmentMax: 5,
      processEncashment: true,
      nextFyYearlyQuota: 15,
      nextFyAccrualMode: "UPFRONT",
    });
    expect(earned.carriedForward).toBe(15);
    expect(earned.encashed).toBe(5);
    expect(earned.lapsed).toBe(2);
    expect(earned.nextOpening).toBe(15);
    expect(earned.nextAllocated).toBe(15);
    expect(earned.nextAvailable).toBe(30);

    const casual = computeYearEndRollover({
      availableClosing: 4,
      carryForwardMax: 0,
      encashmentAllowed: false,
      encashmentMax: 0,
      processEncashment: true,
      nextFyYearlyQuota: 12,
      nextFyAccrualMode: "MONTHLY",
    });
    expect(casual.carriedForward).toBe(0);
    expect(casual.encashed).toBe(0);
    expect(casual.lapsed).toBe(4);
    expect(casual.nextAllocated).toBe(0);
  });

  it("detects expired comp-off credits while preserving valid credits", () => {
    const asOf = new Date("2026-12-05T10:00:00Z");
    const credits = [
      { id: "c1", remainingDays: 1, expiresAt: "2026-12-01", status: "ACTIVE" },
      { id: "c2", remainingDays: 1, expiresAt: "2026-12-10", status: "ACTIVE" },
      { id: "c3", remainingDays: 0, expiresAt: "2026-11-15", status: "USED" },
    ];
    expect(findExpiredCompOffCredits(credits, asOf).map((c) => c.id)).toEqual(["c1"]);
  });

  it("validates backdate window (7d), notice period, and medical document requirement", () => {
    const now = new Date("2026-12-05T06:00:00Z");

    const withinBackdate = validateLeaveConstraints({
      fromDate: new Date("2026-12-01"),
      now,
      totalDeductibleDays: 1,
      minNoticeDays: 0,
      maxConsecutiveDays: 15,
      backdatedMaxDays: 7,
      requiresDocument: false,
      documentRequiredAfterDays: 2,
      hasAttachment: false,
    });
    expect(withinBackdate.valid).toBe(true);
    expect(withinBackdate.requiresHrForBackdate).toBe(false);

    const overBackdate = validateLeaveConstraints({
      fromDate: new Date("2026-11-20"),
      now,
      totalDeductibleDays: 1,
      minNoticeDays: 0,
      maxConsecutiveDays: 15,
      backdatedMaxDays: 7,
      requiresDocument: false,
      documentRequiredAfterDays: 2,
      hasAttachment: false,
    });
    expect(overBackdate.valid).toBe(true);
    expect(overBackdate.requiresHrForBackdate).toBe(true);

    const missingSickDoc = validateLeaveConstraints({
      fromDate: new Date("2026-12-08"),
      now,
      totalDeductibleDays: 3,
      minNoticeDays: 0,
      maxConsecutiveDays: 10,
      backdatedMaxDays: 7,
      requiresDocument: false,
      documentRequiredAfterDays: 2,
      hasAttachment: false,
    });
    expect(missingSickDoc.valid).toBe(false);
    expect(missingSickDoc.errors[0]).toContain("Supporting document");
  });

  it("prevents self-approval, checks payroll lock, and escalates >5d or stale pending leaves", () => {
    const selfBlocked = canActorApproveLeave({
      actorHrmRole: HrmRole.HR_ADMIN,
      actorEmployeeId: "emp-1",
      targetEmployeeId: "emp-1",
      targetManagerId: null,
      approvalStage: "HR_PENDING",
      requiresHrApproval: true,
      status: ApprovalStatus.PENDING,
    });
    expect(selfBlocked.allowed).toBe(false);
    expect(selfBlocked.reason).toContain("own leave");

    const mgrTeam = canActorApproveLeave({
      actorHrmRole: HrmRole.MANAGER,
      actorEmployeeId: "mgr-1",
      targetEmployeeId: "emp-2",
      targetManagerId: "mgr-1",
      approvalStage: "MANAGER_PENDING",
      requiresHrApproval: false,
      status: ApprovalStatus.PENDING,
    });
    expect(mgrTeam.allowed).toBe(true);

    expect(
      shouldEscalateNewLeaveToHr({
        hasReportingManager: true,
        reportingManagerOnLeaveToday: false,
        totalDeductibleDays: 6,
        managerApprovalMaxDays: 5,
        requiresHrForBackdate: false,
        daysBack: 0,
        backdatedMaxDays: 7,
      }).requiresHr
    ).toBe(true);

    expect(
      shouldAutoEscalateLeavePending({
        createdAt: new Date("2026-12-01T00:00:00Z"),
        now: new Date("2026-12-05T00:00:00Z"),
        autoEscalateDays: 3,
        approvalStage: "MANAGER_PENDING",
      })
    ).toBe(true);

    expect(isPayrollMonthLocked({ status: PayrollRunStatus.LOCKED, lockedAt: new Date() })).toBe(
      true
    );
  });

  it("checks eligibility, department minimum staffing, and Bradford factor", () => {
    const elig = validatePolicyEligibility({
      policy: {
        name: "Earned Leave",
        isActive: true,
        effectiveFrom: new Date("2026-04-01"),
        allowProbation: false,
        applicableGender: "ALL",
        applicableEmploymentTypes: [EmploymentType.PERMANENT],
      },
      employee: {
        status: EmployeeStatus.ON_PROBATION,
        employmentType: EmploymentType.PERMANENT,
        gender: "MALE",
        probationEndDate: new Date("2027-01-01"),
      },
      fromDate: new Date("2026-12-10"),
    });
    expect(elig.eligible).toBe(false);

    const staffing = evaluateTeamStaffing({
      totalDepartmentActive: 4,
      onLeaveCount: 2,
      minStaffingCount: 3,
      minStaffingPercent: 60,
    });
    expect(staffing.isUnderstaffed).toBe(true);
    expect(staffing.staffingPercent).toBe(50);

    // 4 spells * 4 * 5 total days = 80
    expect(computeBradfordScore(4, 5)).toBe(80);
  });
});

describe("Monthly Leave Cycle Helpers, Pro-Rata & Month-End Rollover", () => {
  it("resolves YYYY-MM keys, month bounds, and adjacent months", () => {
    expect(getLeaveMonthKeyForDate("2026-12-06")).toBe("2026-12");
    expect(getLeaveMonthKeyForDate("2027-01-15")).toBe("2027-01");
    expect(getPrevLeaveMonthKey("2026-01")).toBe("2025-12");
    expect(getNextLeaveMonthKey("2026-12")).toBe("2027-01");

    const dec = getLeaveMonthBounds("2026-12");
    expect(dec.year).toBe(2026);
    expect(dec.month).toBe(12);
    expect(dec.label).toBe("December 2026");
    expect(dec.start.toISOString().slice(0, 10)).toBe("2026-12-01");
    expect(dec.end.toISOString().slice(0, 10)).toBe("2026-12-31");
  });

  it("applies mid-month joining pro-rata rules cleanly using integer days", () => {
    // Full month eligibility when joined before month or on <= 15th
    expect(
      calculateMonthlyQuotaAllocation({
        yearlyQuota: 12,
        accrualPerMonth: 1,
        joiningDate: "2026-12-10",
        monthKey: "2026-12",
        proRataEnabled: true,
      })
    ).toEqual({ quota: 1, isProRated: false });

    // Integer half allocation when joining on 16th..25th (Earned 2d/mo -> 1d; Casual 1d/mo -> 0d)
    expect(
      calculateMonthlyQuotaAllocation({
        yearlyQuota: 24,
        accrualPerMonth: 2,
        joiningDate: "2026-12-18",
        monthKey: "2026-12",
        proRataEnabled: true,
      })
    ).toEqual({ quota: 1, isProRated: true });

    // Zero allocation after 25th or next month joiner
    expect(
      calculateMonthlyQuotaAllocation({
        yearlyQuota: 24,
        accrualPerMonth: 2,
        joiningDate: "2026-12-27",
        monthKey: "2026-12",
        proRataEnabled: true,
      })
    ).toEqual({ quota: 0, isProRated: true });
  });

  it("carries forward Earned Leave up to cap and lapses non-carry-forward Casual Leave", () => {
    // Casual (carryForwardMax = 0): closing 1 lapses completely, next month opens with 0 + 1
    expect(
      computeMonthEndRollover({
        availableClosing: 1,
        carryForwardMax: 0,
        encashmentAllowed: false,
        encashmentMax: 0,
        processEncashment: false,
        nextMonthQuota: 1,
      })
    ).toEqual({
      closingAvailable: 1,
      carriedForward: 0,
      encashed: 0,
      lapsed: 1,
      nextOpening: 0,
      nextAllocated: 1,
      nextAvailable: 1,
    });

    // Earned (carryForwardMax = 30, nextMonthQuota = 2): closing 4 carries over + 2 = 6
    expect(
      computeMonthEndRollover({
        availableClosing: 4,
        carryForwardMax: 30,
        encashmentAllowed: true,
        encashmentMax: 15,
        processEncashment: false,
        nextMonthQuota: 2,
      })
    ).toEqual({
      closingAvailable: 4,
      carriedForward: 4,
      encashed: 0,
      lapsed: 0,
      nextOpening: 4,
      nextAllocated: 2,
      nextAvailable: 6,
    });
  });
});
