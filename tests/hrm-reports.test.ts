import { describe, expect, it } from "vitest";
import { HrmRole } from "@prisma/client";
import {
  applyMinimumGroupSizeSuppression,
  canActorViewReportTab,
  checkReportReconciliation,
  classifyAgeBand,
  classifySalaryBand,
  classifyTenureBand,
  computeAbsenteeismPct,
  computeAttritionRate,
  computeCostPerEmployee,
  computeMomVariance,
  computeOvertimePctOfPayroll,
  computePunctualityPct,
  filterRecordsByActorScope,
  getAllowedCustomReportColumns,
  projectCustomReportRows,
  resolveReportDateRange,
} from "@/modules/hrm/reports/calculations";

describe("HRM Analytics & Reports Pure Calculations", () => {
  it("computes attrition formula: leavers / average headcount accurately", () => {
    const res = computeAttritionRate({
      leaversCount: 3,
      openingHeadcount: 26,
      closingHeadcount: 24,
      annualizeMonths: 3,
    });
    expect(res.averageHeadcount).toBe(25);
    expect(res.attritionRatePct).toBe(12);
    expect(res.annualizedRatePct).toBe(48);

    const zeroRes = computeAttritionRate({
      leaversCount: 0,
      openingHeadcount: 0,
      closingHeadcount: 0,
    });
    expect(zeroRes.attritionRatePct).toBe(0);
  });

  it("computes absenteeism % and punctuality %", () => {
    expect(computeAbsenteeismPct(15, 300)).toBe(5);
    expect(computeAbsenteeismPct(0, 0)).toBe(0);
    expect(computePunctualityPct(270, 300)).toBe(90);
    expect(computePunctualityPct(0, 0)).toBe(100);
  });

  it("classifies tenure, age, and salary bands accurately", () => {
    const ref = new Date("2026-12-06T00:00:00Z");
    expect(classifyTenureBand(new Date("2026-06-01T00:00:00Z"), ref)).toBe("< 1 yr");
    expect(classifyTenureBand(new Date("2025-05-01T00:00:00Z"), ref)).toBe("1-2 yrs");
    expect(classifyTenureBand(new Date("2023-04-01T00:00:00Z"), ref)).toBe("2-5 yrs");
    expect(classifyTenureBand(new Date("2020-01-01T00:00:00Z"), ref)).toBe("5+ yrs");

    expect(classifyAgeBand(new Date("2004-01-01T00:00:00Z"), ref)).toBe("< 25");
    expect(classifyAgeBand(new Date("1995-01-01T00:00:00Z"), ref)).toBe("25-34");
    expect(classifyAgeBand(new Date("1985-01-01T00:00:00Z"), ref)).toBe("35-44");
    expect(classifyAgeBand(new Date("1975-01-01T00:00:00Z"), ref)).toBe("45+");
    expect(classifyAgeBand(null, ref)).toBe("Unspecified");

    expect(classifySalaryBand(18000)).toBe("< 20k");
    expect(classifySalaryBand(25000)).toBe("20k-35k");
    expect(classifySalaryBand(45000)).toBe("35k-60k");
    expect(classifySalaryBand(72000)).toBe("60k+");
  });

  it("computes month-on-month variance, overtime % of payroll, and cost per employee", () => {
    expect(computeMomVariance(550000, 500000)).toEqual({
      absoluteDiff: 50000,
      pctChange: 10,
      direction: "UP",
    });
    expect(computeMomVariance(450000, 500000)).toEqual({
      absoluteDiff: -50000,
      pctChange: -10,
      direction: "DOWN",
    });
    expect(computeOvertimePctOfPayroll(30000, 600000)).toBe(5);
    expect(computeCostPerEmployee(625000, 25)).toBe(25000);
    expect(computeCostPerEmployee(100000, 0)).toBe(0);
  });

  it("enforces minimum group size suppression for anonymised analytics", () => {
    const masked = applyMinimumGroupSizeSuppression(
      [
        { label: "Compensation", count: 8 },
        { label: "Manager", count: 3 },
        { label: "Relocation", count: 0 },
      ],
      5
    );
    expect(masked[0].suppressed).toBe(false);
    expect(masked[0].count).toBe(8);
    expect(masked[1].suppressed).toBe(true);
    expect(masked[1].count).toBe(0);
    expect(masked[1].label).toContain("Suppressed");
    expect(masked[2].suppressed).toBe(false);
  });

  it("enforces role and team scope filtering so managers cannot see other teams", () => {
    expect(canActorViewReportTab(HrmRole.HR_ADMIN, "PAYROLL_COST")).toBe(true);
    expect(canActorViewReportTab(HrmRole.HR_ADMIN, "ATTRITION")).toBe(true);
    expect(canActorViewReportTab(HrmRole.ACCOUNTANT, "PAYROLL_COST")).toBe(true);
    expect(canActorViewReportTab(HrmRole.ACCOUNTANT, "EXPENSES")).toBe(true);
    expect(canActorViewReportTab(HrmRole.MANAGER, "ATTENDANCE")).toBe(true);
    expect(canActorViewReportTab(HrmRole.MANAGER, "PAYROLL_COST")).toBe(false);
    expect(canActorViewReportTab(HrmRole.EMPLOYEE, "OVERVIEW")).toBe(false);

    const rows = [
      { employeeId: "mgr-1", reportingManagerId: null, name: "Self" },
      { employeeId: "emp-1", reportingManagerId: "mgr-1", name: "My Team" },
      { employeeId: "emp-2", reportingManagerId: "mgr-2", name: "Other Team" },
    ];
    const mgrRows = filterRecordsByActorScope(rows, {
      hrmRole: HrmRole.MANAGER,
      actorEmployeeId: "mgr-1",
    });
    expect(mgrRows.map((r) => r.employeeId)).toEqual(["mgr-1", "emp-1"]);
    expect(
      filterRecordsByActorScope(rows, { hrmRole: HrmRole.EMPLOYEE, actorEmployeeId: "emp-1" })
    ).toEqual([]);
  });

  it("enforces Custom Report column whitelist and rejects disallowed salary/SQL fields", () => {
    const mgrCols = getAllowedCustomReportColumns("EMPLOYEES", HrmRole.MANAGER);
    expect(mgrCols.some((c) => c.key === "grossMonthly")).toBe(false);

    const hrCols = getAllowedCustomReportColumns("EMPLOYEES", HrmRole.HR_ADMIN);
    expect(hrCols.some((c) => c.key === "grossMonthly")).toBe(true);

    const projected = projectCustomReportRows({
      dataSource: "EMPLOYEES",
      hrmRole: HrmRole.MANAGER,
      requestedColumns: ["empCode", "grossMonthly", "DROP TABLE users"],
      rows: [
        { empCode: "JI-001", fullName: "Aarav", grossMonthly: 95000, departmentName: "Sales" },
      ],
      groupBy: "departmentName",
    });
    expect(projected.columns.map((c) => c.key)).toEqual(["empCode"]);
    expect(projected.rows[0]).toEqual({ empCode: "JI-001" });
  });

  it("checks payroll reconciliation and resolves Indian Financial Year dates", () => {
    expect(checkReportReconciliation({ reportTotal: 540200.5, sourceTotal: 540200.0 })).toEqual({
      reconciled: true,
      difference: 0.5,
    });
    expect(checkReportReconciliation({ reportTotal: 540250, sourceTotal: 540000 })).toEqual({
      reconciled: false,
      difference: 250,
    });

    const fy = resolveReportDateRange("THIS_FY", new Date("2026-12-06T00:00:00Z"));
    expect(fy.from.toISOString().slice(0, 10)).toBe("2026-04-01");
    expect(fy.to.toISOString().slice(0, 10)).toBe("2027-03-31");
  });
});
