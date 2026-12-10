import { describe, expect, it } from "vitest";
import {
  calculateAdvanceSettlement,
  calculateHaversineKm,
  calculateMileageAmount,
  canActorApproveExpense,
  canPayExpenseClaim,
  checkClaimDateWindow,
  checkDistanceMismatch,
  computeApprovedClaimTotals,
  detectDuplicatesInLines,
  evaluateGradeAdjustedCategoryLimits,
  resolveEligiblePayrollMonthForClaim,
  shouldEscalateExpenseClaim,
} from "@/modules/hrm/expenses/calculations";

describe("Phase 6 Expenses & Reimbursements Pure Calculations & Policy Checks", () => {
  it("computes per-km vehicle mileage amount and Haversine GPS distance", () => {
    const odo = calculateMileageAmount({
      odometerStart: 12450,
      odometerEnd: 12535,
      vehicleType: "CAR",
    });
    expect(odo.distanceKm).toBe(85);
    expect(odo.ratePerKm).toBe(10);
    expect(odo.amount).toBe(850);

    // Ahmedabad Nikol to Sanand (~24km straight line)
    const gpsKm = calculateHaversineKm(23.0468, 72.6427, 22.992, 72.381);
    expect(gpsKm).toBeGreaterThan(20);
    expect(gpsKm).toBeLessThan(35);

    // Distance mismatch (>30% above GPS ref)
    expect(checkDistanceMismatch({ claimedKm: 50, gpsRefKm: 25, thresholdPercent: 30 }).flagged).toBe(true);
    expect(checkDistanceMismatch({ claimedKm: 30, gpsRefKm: 25, thresholdPercent: 30 }).flagged).toBe(false);
  });

  it("enforces grade-adjusted category limits (day, claim, month)", () => {
    const l1 = evaluateGradeAdjustedCategoryLimits({
      category: "FOOD",
      grade: "L1",
      amount: 600,
      monthExistingSpent: 1000,
    });
    expect(l1.perDayLimit).toBe(560); // 700 * 0.8
    expect(l1.overPerDay).toBe(true);

    const l5 = evaluateGradeAdjustedCategoryLimits({
      category: "FOOD",
      grade: "L5",
      amount: 900,
      monthExistingSpent: 1000,
    });
    expect(l5.perDayLimit).toBe(1260); // 700 * 1.8
    expect(l5.overPerDay).toBe(false);
  });

  it("detects duplicate claims by date+amount+vendor AND receipt file SHA-256 hash", () => {
    const flags = detectDuplicatesInLines({
      newLines: [
        { lineDate: "2026-12-01", amount: 1450, vendorName: "HPCL Pump Naroda", receiptHashes: ["hash-abc"] },
        { lineDate: "2026-12-02", amount: 900, vendorName: "Tea Post", receiptHashes: ["hash-dup-999"] },
      ],
      existingLines: [
        { lineDate: "2026-12-01", amount: 1450, vendorName: "hpcl pump naroda", receiptHashes: ["hash-other"], claimNumber: "EXP-1001" },
        { lineDate: "2026-11-29", amount: 2200, vendorName: "Hotel Prime", receiptHashes: ["hash-dup-999"], claimNumber: "EXP-1002" },
      ],
    });
    expect(flags.some((f) => f.code === "DUPLICATE_CLAIM_TUPLE")).toBe(true);
    expect(flags.some((f) => f.code === "DUPLICATE_RECEIPT_HASH")).toBe(true);
  });

  it("enforces claim date window (30 days back and blocks future dates)", () => {
    const now = new Date(Date.UTC(2026, 11, 6));
    expect(checkClaimDateWindow({ expenseDate: new Date(Date.UTC(2026, 11, 1)), referenceNow: now }).valid).toBe(true);
    expect(checkClaimDateWindow({ expenseDate: new Date(Date.UTC(2026, 11, 10)), referenceNow: now }).reason).toBe("FUTURE_DATE");
    expect(checkClaimDateWindow({ expenseDate: new Date(Date.UTC(2026, 9, 15)), referenceNow: now, windowDays: 30 }).reason).toBe("OUTSIDE_WINDOW");
  });

  it("computes reduced-amount line approval totals and both-way advance settlement balances", () => {
    const totals = computeApprovedClaimTotals([
      { claimedAmount: 2000, approvedAmount: 1500, status: "REDUCED" },
      { claimedAmount: 800, status: "APPROVED" },
      { claimedAmount: 500, status: "REJECTED" },
    ]);
    expect(totals.claimedTotal).toBe(3300);
    expect(totals.approvedTotal).toBe(2300);
    expect(totals.reducedCount).toBe(1);
    expect(totals.rejectedCount).toBe(1);

    // Company owes employee when claim > advance
    const coOwes = calculateAdvanceSettlement({ outstandingAdvance: 1500, approvedClaimTotal: 2300 });
    expect(coOwes.balanceDirection).toBe("COMPANY_OWES_EMPLOYEE");
    expect(coOwes.adjustedAgainstAdvance).toBe(1500);
    expect(coOwes.netPayableToEmployee).toBe(800);
    expect(coOwes.remainingAdvanceOwedByEmployee).toBe(0);

    // Employee owes company when advance > claim
    const empOwes = calculateAdvanceSettlement({ outstandingAdvance: 5000, approvedClaimTotal: 2300 });
    expect(empOwes.balanceDirection).toBe("EMPLOYEE_OWES_COMPANY");
    expect(empOwes.adjustedAgainstAdvance).toBe(2300);
    expect(empOwes.netPayableToEmployee).toBe(0);
    expect(empOwes.remainingAdvanceOwedByEmployee).toBe(2700);
  });

  it("prevents self-approval, tracks escalation timing, handles locked payroll months, and guards idempotent payout", () => {
    const selfTry = canActorApproveExpense({
      actorEmployeeId: "emp1",
      claimEmployeeId: "emp1",
      actorHrmRole: "HR_ADMIN",
      claimStatus: "PENDING_MANAGER",
      requiresStage3Hr: false,
    });
    expect(selfTry.allowed).toBe(false);

    expect(
      shouldEscalateExpenseClaim({
        status: "PENDING_MANAGER",
        submittedAt: new Date("2026-12-01T10:00:00Z"),
        escalatedAt: null,
        autoEscalateDays: 3,
        now: new Date("2026-12-05T10:00:00Z"),
      })
    ).toBe(true);

    // Locked Nov 2026 routes approval on Nov 28 to Dec 2026
    const routed = resolveEligiblePayrollMonthForClaim({
      approvedAt: new Date("2026-11-28T00:00:00Z"),
      lockedPayrollMonths: [{ month: 11, year: 2026 }],
    });
    expect(routed.deferredDueToLock).toBe(true);
    expect(routed.month).toBe(12);

    // Idempotent payout: already paid via payroll -> blocked
    expect(
      canPayExpenseClaim({ status: "APPROVED", paidAt: null, payrollItemId: "pi-1" }).allowed
    ).toBe(false);
    expect(canPayExpenseClaim({ status: "PAID", paidAt: new Date(), payrollItemId: null }).allowed).toBe(false);
    expect(canPayExpenseClaim({ status: "APPROVED", paidAt: null, payrollItemId: null }).allowed).toBe(true);
  });
});
