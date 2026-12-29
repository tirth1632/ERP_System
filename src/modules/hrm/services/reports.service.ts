import { payrollCost } from "@/modules/hrm/payroll/report-cost";
import { EmployeeStatus, HrmRole } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { HrmActor, isAccountantOrHr, isHrAdmin } from "@/modules/hrm/rbac";
import { getEmployeeHeadcountFeed } from "@/modules/hrm/services/employee.service";
import { getAttendanceAnalyticsFeed } from "@/modules/hrm/services/attendance.service";
import { getLeaveReportsAnalyticsFeed } from "@/modules/hrm/services/leave-reports.service";
import { getPayrollCostAnalyticsFeed } from "@/modules/hrm/services/payroll.service";
import { getExpensesAnalyticsFeed } from "@/modules/hrm/services/expenses.service";
import {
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
  CUSTOM_REPORT_WHITELIST,
  CustomReportDataSource,
  getAllowedCustomReportColumns,
  getAllowedReportTabsForRole,
  METRIC_DEFINITIONS,
  projectCustomReportRows,
  ReportPreset,
  resolveReportDateRange,
  round2,
} from "@/modules/hrm/reports/calculations";

export interface ReportFilterInput {
  preset?: ReportPreset;
  from?: string;
  to?: string;
  departmentId?: string;
  locationId?: string;
  employmentType?: string;
  grade?: string;
  managerId?: string;
  status?: string;
}

export async function ensureReportSettings() {
  return prisma.hrReportSettings.upsert({
    where: { id: "default" },
    update: {},
    create: { id: "default" },
  });
}

/**
 * Refreshes cached HrReportDailySummary rows for the past 12 months so overview & historical trends read quickly.
 */
export async function refreshDailyReportCache(now = new Date()) {
  const settings = await ensureReportSettings();
  const curY = now.getUTCFullYear();
  const curM = now.getUTCMonth(); // 0-11

  const [allEmployees, payrollRuns, expenseClaims] = await Promise.all([
    prisma.employee.findMany({
      where: { deletedAt: null },
      select: { id: true, status: true, joiningDate: true, exitDate: true },
    }),
    prisma.payrollRun.findMany({
      where: { runType: "REGULAR" },
      select: { month: true, year: true, totalGross: true, totalNetPay: true, totalEmployerCost: true },
    }),
    prisma.expenseClaim.findMany({
      where: { status: { in: ["APPROVED", "PAID"] } },
      select: { expenseDate: true, approvedAmount: true },
    }),
  ]);

  let upserted = 0;
  for (let i = 11; i >= 0; i--) {
    const d = new Date(Date.UTC(curY, curM - i, 1));
    const month = d.getUTCMonth() + 1;
    const year = d.getUTCFullYear();
    const monthEnd = new Date(Date.UTC(year, month, 0, 23, 59, 59, 999));

    const activeAtEnd = allEmployees.filter(
      (e) => e.joiningDate <= monthEnd && (!e.exitDate || e.exitDate > monthEnd)
    );
    const joiners = allEmployees.filter(
      (e) => e.joiningDate.getUTCFullYear() === year && e.joiningDate.getUTCMonth() + 1 === month
    ).length;
    const leavers = allEmployees.filter(
      (e) => e.status === EmployeeStatus.EXITED && e.exitDate && e.exitDate.getUTCFullYear() === year && e.exitDate.getUTCMonth() + 1 === month
    ).length;
    const opening = Math.max(1, activeAtEnd.length - joiners + leavers);
    const attr = computeAttritionRate({ leaversCount: leavers, openingHeadcount: opening, closingHeadcount: activeAtEnd.length });

    const run = payrollRuns.find((r) => r.month === month && r.year === year);
    const monthAtt = await prisma.attendanceRecord.findMany({
      where: { date: { gte: d, lte: monthEnd } },
      select: { status: true, overtimeMinutes: true, overtimeApproved: true },
    });
    const presentDays = monthAtt.filter((a) => a.status === "PRESENT" || a.status === "HALF_DAY" || a.status === "LATE").length;
    const absentDays = monthAtt.filter((a) => a.status === "ABSENT").length;
    const lateDays = monthAtt.filter((a) => a.status === "LATE").length;
    const otHrs = round2(
      monthAtt.filter((a) => a.overtimeApproved).reduce((s, a) => s + a.overtimeMinutes, 0) / 60
    );

    const expSpend = round2(
      expenseClaims
        .filter((e) => e.expenseDate >= d && e.expenseDate <= monthEnd)
        .reduce((s, e) => s + Number(e.approvedAmount ?? 0), 0)
    );

    await prisma.hrReportDailySummary.upsert({
      where: { summaryMonth_summaryYear_departmentKey: { summaryMonth: month, summaryYear: year, departmentKey: "ALL" } },
      update: {
        headcountTotal: activeAtEnd.length,
        activeCount: activeAtEnd.length,
        joinersCount: joiners,
        leaversCount: leavers,
        attritionRate: attr.attritionRatePct,
        presentDays,
        absentDays,
        lateDays,
        overtimeHours: otHrs,
        overtimeCost: round2(otHrs * 240),
        payrollGross: Number(run?.totalGross ?? 0),
        payrollNet: Number(run?.totalNetPay ?? 0),
        payrollEmployerCost: Number(run?.totalEmployerCost ?? 0),
        expenseSpend: expSpend,
        generatedAt: now,
      },
      create: {
        summaryMonth: month,
        summaryYear: year,
        departmentKey: "ALL",
        headcountTotal: activeAtEnd.length,
        activeCount: activeAtEnd.length,
        joinersCount: joiners,
        leaversCount: leavers,
        attritionRate: attr.attritionRatePct,
        presentDays,
        absentDays,
        lateDays,
        overtimeHours: otHrs,
        overtimeCost: round2(otHrs * 240),
        payrollGross: Number(run?.totalGross ?? 0),
        payrollNet: Number(run?.totalNetPay ?? 0),
        payrollEmployerCost: Number(run?.totalEmployerCost ?? 0),
        expenseSpend: expSpend,
        generatedAt: now,
      },
    });
    upserted += 1;
  }

  return { upsertedMonths: upserted, minGroupSize: settings.minGroupSizeForAnonymity, generatedAt: now.toISOString() };
}

export async function getReportsWorkspace(actor: HrmActor, filters: ReportFilterInput) {
  const allowedTabs = getAllowedReportTabsForRole(actor.hrmRole);
  if (allowedTabs.length === 0) {
    throw new Error("FORBIDDEN");
  }

  const now = new Date();
  const settings = await ensureReportSettings();
  const range = resolveReportDateRange(filters.preset ?? "THIS_MONTH", now, filters.from, filters.to);
  const canSeeSalary = isAccountantOrHr(actor);
  const isHr = isHrAdmin(actor);
  const curMonth = range.to.getUTCMonth() + 1;
  const curYear = range.to.getUTCFullYear();

  // Base headcount feed (already server-scoped via employeeScopeWhere)
  const hcFeed = await getEmployeeHeadcountFeed(actor);

  // Apply shared global filters on the scoped employees list
  const matchingEmployees = hcFeed.employees.filter((e) => {
    if (filters.departmentId && filters.departmentId !== "ALL" && e.departmentId !== filters.departmentId) return false;
    if (filters.locationId && filters.locationId !== "ALL" && e.workLocationId !== filters.locationId) return false;
    if (filters.employmentType && filters.employmentType !== "ALL" && e.employmentType !== filters.employmentType) return false;
    if (filters.grade && filters.grade !== "ALL" && e.grade !== filters.grade) return false;
    if (filters.managerId && filters.managerId !== "ALL" && e.reportingManagerId !== filters.managerId) return false;
    if (filters.status && filters.status !== "ALL" && e.status !== filters.status) return false;
    return true;
  });
  const matchedEmpIds = matchingEmployees.map((e) => e.id);
  const matchedIdSet = new Set(matchedEmpIds);
  const filtered = [filters.departmentId, filters.locationId, filters.employmentType,
    filters.grade, filters.managerId, filters.status].some(v => v && v !== "ALL");

  // Pull read feeds in parallel (strictly respecting RBAC)
  const [
    attCur,
    attPrev,
    leaveFeed,
    payrollFeed,
    expenseFeed,
    cached12m,
    savedViews,
    customReports,
    scheduledReports,
    exportJobs,
    locations,
    managers,
  ] = await Promise.all([
    allowedTabs.includes("ATTENDANCE") || allowedTabs.includes("OVERTIME") || allowedTabs.includes("OVERVIEW")
      ? getAttendanceAnalyticsFeed(actor, { from: range.from, to: range.to, employeeIds: matchedEmpIds.length > 0 ? matchedEmpIds : ["__none__"] })
      : null,
    allowedTabs.includes("OVERVIEW")
      ? getAttendanceAnalyticsFeed(actor, { from: range.prevFrom, to: range.prevTo, employeeIds: matchedEmpIds.length > 0 ? matchedEmpIds : ["__none__"] })
      : null,
    allowedTabs.includes("LEAVE") || allowedTabs.includes("OVERVIEW")
      ? getLeaveReportsAnalyticsFeed(actor, { month: curMonth, year: curYear, departmentId: filters.departmentId !== "ALL" ? filters.departmentId : undefined })
      : null,
    canSeeSalary ? getPayrollCostAnalyticsFeed(actor, { from: range.from, to: range.to }) : null,
    allowedTabs.includes("EXPENSES") || allowedTabs.includes("OVERVIEW")
      ? getExpensesAnalyticsFeed(actor, { from: range.from, to: range.to, employees: filtered ? matchedIdSet : undefined })
      : null,
    prisma.hrReportDailySummary.findMany({
      where: { departmentKey: "ALL" },
      orderBy: [{ summaryYear: "asc" }, { summaryMonth: "asc" }],
      take: 12,
    }),
    prisma.hrSavedReportView.findMany({
      where: { OR: [{ ownerId: actor.user.id }, { isShared: true }] },
      orderBy: { createdAt: "desc" },
    }),
    prisma.hrCustomReport.findMany({
      where: { OR: [{ createdById: actor.user.id }, { visibility: "ROLE_SHARED" }] },
      orderBy: { updatedAt: "desc" },
    }),
    prisma.hrScheduledReport.findMany({
      include: { runs: { orderBy: { ranAt: "desc" }, take: 3 } },
      orderBy: { createdAt: "desc" },
    }),
    prisma.hrReportExportJob.findMany({
      where: { requestedById: actor.user.id },
      orderBy: { createdAt: "desc" },
      take: 15,
    }),
    prisma.workLocation.findMany({ where: { isActive: true }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    prisma.employee.findMany({
      where: { deletedAt: null, hrmRole: { in: [HrmRole.MANAGER, HrmRole.HR_ADMIN] } },
      select: { id: true, empCode: true, fullName: true },
      orderBy: { empCode: "asc" },
    }),
  ]);

  // ========== COMPUTE RECONCILED METRICS VIA PURE FUNCTIONS ==========
  const activeEmployees = matchingEmployees.filter((e) => e.status !== EmployeeStatus.EXITED);
  const headcountActive = activeEmployees.length;
  const probationCount = activeEmployees.filter((e) => e.status === EmployeeStatus.ON_PROBATION).length;
  const noticeCount = activeEmployees.filter((e) => e.status === EmployeeStatus.NOTICE_PERIOD).length;
  const exitedCount = matchingEmployees.filter((e) => e.status === EmployeeStatus.EXITED).length;
  const contractCount = activeEmployees.filter((e) => e.employmentType === "CONTRACT").length;
  const contractRatioPct = headcountActive > 0 ? round2((contractCount / headcountActive) * 100) : 0;

  // Attendance & OT
  const attRecs = attCur?.records ?? [];
  const presentDays = attRecs.filter((r) => r.status === "PRESENT" || r.status === "HALF_DAY").length;
  const halfDays = attRecs.filter((r) => r.status === "HALF_DAY").length;
  const absentDays = attRecs.filter((r) => r.status === "ABSENT").length;
  const onLeaveDays = attRecs.filter((r) => r.status === "ON_LEAVE").length;
  const holidayDays = attRecs.filter((r) => r.status === "HOLIDAY" || r.status === "WEEKLY_OFF").length;
  const lateDays = attRecs.filter((r) => r.isLate).length;
  const scheduledDays = presentDays + absentDays + onLeaveDays;

  const absenteeismPct = computeAbsenteeismPct(absentDays, scheduledDays);
  const punctualityPct = computePunctualityPct(Math.max(0, presentDays - lateDays), presentDays);

  const prevAttRecs = attPrev?.records ?? [];
  const prevAbsent = prevAttRecs.filter((r) => r.status === "ABSENT").length;
  const prevPresent = prevAttRecs.filter((r) => r.status === "PRESENT" || r.status === "HALF_DAY").length;
  const prevAbsPct = computeAbsenteeismPct(prevAbsent, prevPresent + prevAbsent);

  const approvedOtRecs = attRecs.filter((r) => r.overtimeApproved && r.overtimeMinutes > 0);
  const pendingOtRecs = attRecs.filter((r) => !r.overtimeApproved && !r.overtimeRejectedAt && r.overtimeMinutes > 0);
  const approvedOtHours = round2(approvedOtRecs.reduce((s, r) => s + r.overtimeMinutes, 0) / 60);
  const approvedOtCost = round2(approvedOtRecs.reduce((s, r) => s + r.estimatedOtCost, 0));
  const prevOtCost = round2(
    prevAttRecs.filter((r) => r.overtimeApproved && r.overtimeMinutes > 0).reduce((s, r) => s + r.estimatedOtCost, 0)
  );

  // Payroll reconciliation (current period run vs previous run)
  const fromMonth = range.from.getUTCFullYear() * 12 + range.from.getUTCMonth() + 1;
  const toMonth = curYear * 12 + curMonth;
  const regularRuns = (payrollFeed?.runs ?? []).filter(r => r.runType === "REGULAR" &&
    r.year * 12 + r.month <= toMonth).map(run => {
    if (!filtered) return run;
    const items = run.items.filter(item => matchedIdSet.has(item.employeeId));
    const totalGross = round2(items.reduce((sum,item) => sum + item.grossEarnings, 0));
    const totalEmployerCost = round2(items.reduce((sum,item) => sum + item.employerCost, 0));
    return {
      ...run, items, employeeCount: items.length, totalGross, totalEmployerCost,
      totalCtcCost: round2(totalGross + totalEmployerCost),
      totalDeductions: round2(items.reduce((sum,item) => sum + item.totalDeductions, 0)),
      totalNetPay: round2(items.reduce((sum,item) => sum + item.netPay, 0)),
    };
  });
  const curRun = regularRuns.find(r => r.month === curMonth && r.year === curYear) ?? null;
  const prevRun = regularRuns.find(r => r.year * 12 + r.month === toMonth - 1) ?? null;
  const payrollCostTotal = curRun ? curRun.totalCtcCost : 0;
  const payrollGrossTotal = curRun ? curRun.totalGross : 0;
  const costPerEmployee = computeCostPerEmployee(payrollCostTotal, curRun?.employeeCount || headcountActive);
  const otPctPayroll = computeOvertimePctOfPayroll(approvedOtCost, payrollGrossTotal);

  const register = payrollFeed?.runs.find(r => r.runType === "REGULAR" && r.year === curRun?.year && r.month === curRun?.month);
  const payrollReconciliation = register
    ? checkReportReconciliation({
        reportTotal: register.items.length ? register.itemsGrossSum : register.totalGross,
        sourceTotal: register.totalGross,
      })
    : { reconciled: true, difference: 0 };

  // Attrition (derived from Exited employee records)
  const exitedEmployees = matchingEmployees.filter((e) => e.status === EmployeeStatus.EXITED);
  const exitedInPeriod = exitedEmployees.filter(
    (e) => e.exitDate && e.exitDate >= range.from && e.exitDate <= range.to
  );
  const leaversPeriod = exitedInPeriod.length;
  const attritionStats = computeAttritionRate({
    leaversCount: leaversPeriod,
    openingHeadcount: Math.max(headcountActive, 1) + leaversPeriod,
    closingHeadcount: headcountActive,
    annualizeMonths: 1,
  });

  // Group counts helper
  const groupCount = <T>(items: T[], keyFn: (x: T) => string) => {
    const map = new Map<string, number>();
    for (const item of items) {
      const k = keyFn(item);
      map.set(k, (map.get(k) ?? 0) + 1);
    }
    return Array.from(map.entries()).map(([label, count]) => ({ label, count }));
  };

  // Probation ending soon & Birthdays/Anniversaries (next 30 days, HR only)
  const in30Days = new Date(now.getTime() + 30 * 86_400_000);
  const upcomingEvents = isHr
    ? activeEmployees
        .flatMap((e) => {
          const evs: Array<{ empCode: string; fullName: string; eventType: string; date: string }> = [];
          if (e.probationEndDate && e.probationEndDate >= now && e.probationEndDate <= in30Days) {
            evs.push({ empCode: e.empCode, fullName: e.fullName, eventType: "Probation Ending", date: e.probationEndDate.toISOString().slice(0, 10) });
          }
          if (e.dateOfBirth && e.dateOfBirth.getUTCMonth() === now.getUTCMonth()) {
            evs.push({ empCode: e.empCode, fullName: e.fullName, eventType: "Birthday Month", date: e.dateOfBirth.toISOString().slice(0, 10) });
          }
          if (e.joiningDate.getUTCMonth() === now.getUTCMonth() && e.joiningDate.getUTCFullYear() < now.getUTCFullYear()) {
            evs.push({ empCode: e.empCode, fullName: e.fullName, eventType: "Work Anniversary", date: e.joiningDate.toISOString().slice(0, 10) });
          }
          return evs;
        })
        .slice(0, 15)
    : [];

  // Data health & provisional flags
  const missingFieldsEmployees = activeEmployees
    .filter((e) => !e.hasAadhaar || !e.hasPan || !e.hasBank || !e.hasUan)
    .map((e) => ({
      empCode: e.empCode,
      fullName: e.fullName,
      missing: [
        !e.hasAadhaar ? "Aadhaar" : null,
        !e.hasPan ? "PAN" : null,
        !e.hasUan ? "UAN" : null,
        !e.hasBank ? "Bank" : null,
      ].filter(Boolean) as string[],
    }));
  const unresolvedFlagsCount = (attCur?.flags ?? []).filter((f) => f.status === "OPEN").length;
  const unlockedPayrollCount = regularRuns.filter((r) => r.isProvisional).length;
  const isProvisional = Boolean(curRun?.isProvisional || unresolvedFlagsCount > 0);

  const cachedRows = cached12m;
  const dataAsOf =
    cachedRows.length > 0
      ? cachedRows[cachedRows.length - 1].generatedAt.toISOString()
      : now.toISOString();

  // Attendance daily + weekday patterns
  const dailyMap = new Map<string, { date: string; present: number; absent: number; late: number }>();
  const weekdayMap = new Map<string, { day: string; absent: number; leave: number; late: number }>();
  const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  for (const r of attRecs) {
    const curD = dailyMap.get(r.date) ?? { date: r.date, present: 0, absent: 0, late: 0 };
    if (r.status === "PRESENT" || r.status === "HALF_DAY") curD.present += 1;
    if (r.status === "ABSENT") curD.absent += 1;
    if (r.isLate) curD.late += 1;
    dailyMap.set(r.date, curD);

    const wd = dayNames[new Date(`${r.date}T00:00:00Z`).getUTCDay()];
    const wdCur = weekdayMap.get(wd) ?? { day: wd, absent: 0, leave: 0, late: 0 };
    if (r.status === "ABSENT") wdCur.absent += 1;
    if (r.status === "ON_LEAVE") wdCur.leave += 1;
    if (r.isLate) wdCur.late += 1;
    weekdayMap.set(wd, wdCur);
  }

  // Flag tuning table
  const flagTuningMap = new Map<string, { code: string; severity: string; total: number; approved: number; rejected: number; open: number }>();
  for (const f of attCur?.flags ?? []) {
    const cur = flagTuningMap.get(f.code) ?? { code: f.code, severity: f.severity, total: 0, approved: 0, rejected: 0, open: 0 };
    cur.total += 1;
    if (f.status === "OPEN") cur.open += 1;
    if (f.status === "APPROVED" || f.status === "AUTO_RESOLVED") cur.approved += 1;
    if (f.status === "REJECTED") cur.rejected += 1;
    flagTuningMap.set(f.code, cur);
  }

  // Payroll breakdown by department & anonymous salary bands
  const deptPayrollMap = new Map<string, { department: string; gross: number; employerCost: number; ctc: number; count: number }>();
  const bandMap = new Map<string, number>();
  for (const it of curRun?.items ?? []) {
    if (!matchedIdSet.has(it.employeeId) && filters.departmentId && filters.departmentId !== "ALL") continue;
    const dCur = deptPayrollMap.get(it.departmentName) ?? { department: it.departmentName, gross: 0, employerCost: 0, ctc: 0, count: 0 };
    dCur.gross = round2(dCur.gross + it.grossEarnings);
    dCur.employerCost = round2(dCur.employerCost + it.employerCost);
    dCur.ctc = round2(dCur.ctc + it.grossEarnings + it.employerCost);
    dCur.count += 1;
    deptPayrollMap.set(it.departmentName, dCur);

    const band = classifySalaryBand(it.grossEarnings);
    bandMap.set(band, (bandMap.get(band) ?? 0) + 1);
  }

  // Overtime above monthly threshold
  const otByEmpMap = new Map<string, { empCode: string; employeeName: string; departmentName: string; hours: number; cost: number; pendingHours: number }>();
  for (const r of attRecs.filter((x) => x.overtimeMinutes > 0 && !x.overtimeRejectedAt)) {
    const cur = otByEmpMap.get(r.employeeId) ?? {
      empCode: r.empCode,
      employeeName: r.employeeName,
      departmentName: r.departmentName,
      hours: 0,
      cost: 0,
      pendingHours: 0,
    };
    if (r.overtimeApproved) {
      cur.hours = round2(cur.hours + r.overtimeHours);
      cur.cost = round2(cur.cost + r.estimatedOtCost);
    } else {
      cur.pendingHours = round2(cur.pendingHours + r.overtimeHours);
    }
    otByEmpMap.set(r.employeeId, cur);
  }

  // Expense spend & ageing filtering
  const scopedClaims = expenseFeed?.claims ?? [];

  // Filter saved custom reports visible to role + populate allowed columns
  const allowedSources = (Object.keys(CUSTOM_REPORT_WHITELIST) as CustomReportDataSource[]).filter(
    (src) => getAllowedCustomReportColumns(src, actor.hrmRole).length > 0
  );

  return {
    role: actor.hrmRole,
    allowedTabs,
    canSeeSalary,
    isHr,
    isProvisional,
    dataAsOf,
    rangeLabel: range.label,
    metricDefinitions: METRIC_DEFINITIONS,
    settings: {
      minGroupSizeForAnonymity: settings.minGroupSizeForAnonymity,
      monthlyOvertimeLimitHours: settings.monthlyOvertimeLimitHours,
      payrollMonthlyBudget: Number(settings.payrollMonthlyBudget),
    },
    masters: {
      departments: hcFeed.departments,
      locations,
      managers,
      grades: ["L1", "L2", "L3", "L4", "L5", "L6"],
      employmentTypes: ["PERMANENT", "PROBATION", "CONTRACT", "INTERN"],
      statuses: ["ACTIVE", "ON_PROBATION", "NOTICE_PERIOD", "ON_LEAVE", "EXITED"],
    },
    savedViews: savedViews.map((v) => ({
      id: v.id,
      name: v.name,
      isShared: v.isShared,
      filters: v.filtersJson as ReportFilterInput,
    })),
    dataHealth: {
      missingFieldsCount: missingFieldsEmployees.length,
      missingFieldsSample: missingFieldsEmployees.slice(0, 8),
      unresolvedAttendanceFlagsCount: unresolvedFlagsCount,
      unlockedPayrollMonthsCount: unlockedPayrollCount,
      isProvisional,
    },
    overview: {
      kpis: {
        headcount: { value: headcountActive, delta: computeMomVariance(headcountActive, headcountActive + leaversPeriod) },
        attritionRate: { value: attritionStats.attritionRatePct, delta: computeMomVariance(attritionStats.attritionRatePct, 0) },
        absenteeismPct: { value: absenteeismPct, delta: computeMomVariance(absenteeismPct, prevAbsPct) },
        payrollCost: { value: canSeeSalary ? payrollCostTotal : null, delta: canSeeSalary ? computeMomVariance(payrollCostTotal, prevRun?.totalCtcCost ?? 0) : null },
        overtimeCost: { value: canSeeSalary ? approvedOtCost : null, delta: canSeeSalary ? computeMomVariance(approvedOtCost, prevOtCost) : null },
        costPerEmployee: { value: canSeeSalary ? costPerEmployee : null, delta: canSeeSalary && prevRun ? computeMomVariance(costPerEmployee, computeCostPerEmployee(prevRun.totalCtcCost, prevRun.employeeCount || headcountActive)) : null },
      },
      trends12m: cachedRows.map((c) => ({
        period: `${String(c.summaryMonth).padStart(2, "0")}/${String(c.summaryYear).slice(-2)}`,
        headcount: c.headcountTotal,
        attritionRate: Number(c.attritionRate),
        absenteeismPct: computeAbsenteeismPct(c.absentDays, c.presentDays + c.absentDays),
        payrollCost: canSeeSalary ? payrollCost(Number(c.payrollGross), Number(c.payrollEmployerCost)) : null,
        overtimeCost: canSeeSalary ? Number(c.overtimeCost) : null,
      })),
      payrollByDepartment: Array.from(deptPayrollMap.values()),
      needsAttention: {
        pendingApprovalsCount: pendingOtRecs.length + (attCur?.regularizations.filter((r) => r.status === "PENDING").length ?? 0),
        highFlagsCount: (attCur?.flags ?? []).filter((f) => f.status === "OPEN" && f.severity === "HIGH").length,
        employeesOnNoticeCount: noticeCount,
        lowLeaveBalanceCount: 0,
      },
    },
    headcount: {
      cards: { total: matchingEmployees.length, active: headcountActive, probation: probationCount, notice: noticeCount, exited: exitedCount, contractRatioPct },
      byDepartment: hcFeed.departments.map((d) => {
        const count = activeEmployees.filter((e) => e.departmentId === d.id).length;
        return { department: d.name, count, sanctioned: d.sanctionedStrength ?? null, vacancy: d.sanctionedStrength !== null ? Math.max(0, d.sanctionedStrength - count) : null };
      }),
      byLocation: groupCount(activeEmployees, (e) => e.workLocationName),
      byEmploymentType: groupCount(activeEmployees, (e) => e.employmentType),
      byGrade: groupCount(activeEmployees, (e) => e.grade),
      byGender: groupCount(activeEmployees, (e) => e.gender),
      byTenureBand: groupCount(activeEmployees, (e) => classifyTenureBand(e.joiningDate, now)),
      byAgeBand: groupCount(activeEmployees, (e) => classifyAgeBand(e.dateOfBirth, now)),
      joinersVsLeavers: cachedRows.map((c) => ({
        period: `${String(c.summaryMonth).padStart(2, "0")}/${String(c.summaryYear).slice(-2)}`,
        joiners: c.joinersCount,
        leavers: c.leaversCount,
        netChange: c.joinersCount - c.leaversCount,
      })),
      upcomingEvents,
    },
    attrition: isHr
      ? {
          formula: "Leavers in Period / ((Opening + Closing) / 2) x 100",
          ...attritionStats,
          leaversPeriod,
          rolling12mRatePct:
            cachedRows.length > 0
              ? round2(cachedRows.reduce((s, c) => s + Number(c.attritionRate), 0))
              : attritionStats.annualizedRatePct,
          earlyAttritionUnder1Yr: exitedEmployees.filter(
            (e) => e.exitDate && e.exitDate.getTime() - e.joiningDate.getTime() < 365 * 86_400_000
          ).length,
          byDepartment: groupCount(exitedEmployees, (e) => e.departmentName),
          byGrade: groupCount(exitedEmployees, (e) => e.grade),
          byLocation: groupCount(exitedEmployees, (e) => e.workLocationName),
          byTenure: groupCount(exitedEmployees, (e) =>
            classifyTenureBand(e.joiningDate, e.exitDate ?? now)
          ),
          minGroupSize: settings.minGroupSizeForAnonymity,
        }
      : null,
    attendance: {
      cards: { presentDays, halfDays, absentDays, onLeaveDays, holidayDays, lateDays, absenteeismPct, punctualityPct, fieldVisitsCount: attCur?.fieldVisits.length ?? 0 },
      dailyTrend: Array.from(dailyMap.values()),
      weekdayPattern: Array.from(weekdayMap.values()),
      flagTuning: Array.from(flagTuningMap.values()),
      regularizationByType: groupCount(attCur?.regularizations ?? [], (r) => r.requestType),
      fieldVisits: attCur?.fieldVisits ?? [],
      fieldVisitsByCity: groupCount(attCur?.fieldVisits ?? [], (fv) => fv.city),
      faceAggregate: attCur?.faceAggregate ?? null,
    },
    leave: leaveFeed
      ? {
          usageByType: leaveFeed.usageByType.map((u) => ({ name: u.policyName, days: u.totalDays })),
          usageByDepartment: leaveFeed.usageByDepartment.map((d) => ({ department: d.department, days: d.totalDays })),
          monthlyTrend: leaveFeed.usageByMonth.map((m) => ({ month: m.monthLabel, paidDays: m.days, lopDays: m.lopDays })),
          encashmentLiabilityTotal: leaveFeed.totals?.totalEncashmentLiability ?? 0,
          totalLopDays: leaveFeed.totals?.totalMonthLopDays ?? 0,
          compOff: leaveFeed.compOffSummary,
          upcoming30DayAbsences: leaveFeed.upcoming30DayAbsences,
        }
      : null,
    overtime: {
      approvedHours: approvedOtHours,
      approvedCost: canSeeSalary ? approvedOtCost : null,
      overtimePctOfPayroll: canSeeSalary ? otPctPayroll : null,
      pendingApprovalsCount: pendingOtRecs.length,
      monthlyLimitHours: settings.monthlyOvertimeLimitHours,
      employeesOverLimit: Array.from(otByEmpMap.values()).filter((x) => x.hours > settings.monthlyOvertimeLimitHours),
      byEmployee: Array.from(otByEmpMap.values()).map((x) => ({
        ...x,
        cost: canSeeSalary ? x.cost : null,
      })),
    },
    payrollCost: canSeeSalary
      ? {
          reconciliation: payrollReconciliation,
          currentRun: curRun
            ? {
                month: curRun.month,
                year: curRun.year,
                status: curRun.status,
                isProvisional: curRun.isProvisional,
                employeeCount: curRun.employeeCount,
                totalGross: curRun.totalGross,
                totalDeductions: curRun.totalDeductions,
                totalNetPay: curRun.totalNetPay,
                totalEmployerCost: curRun.totalEmployerCost,
                totalCtcCost: curRun.totalCtcCost,
                costPerEmployee,
                budgetMonthly: Number(settings.payrollMonthlyBudget),
                budgetVariance: round2(Number(settings.payrollMonthlyBudget) - curRun.totalCtcCost),
                momVariance: computeMomVariance(curRun.totalCtcCost, prevRun?.totalCtcCost ?? 0),
              }
            : null,
          byDepartment: Array.from(deptPayrollMap.values()),
          salaryBands: Array.from(bandMap.entries()).map(([band, count]) => ({ band, count })),
          componentTotals: curRun
            ? {
                basic: round2(curRun.items.reduce((s, i) => s + i.basicEarned, 0)),
                hra: round2(curRun.items.reduce((s, i) => s + i.hraEarned, 0)),
                allowances: round2(curRun.items.reduce((s, i) => s + i.allowancesEarned, 0)),
                overtime: round2(curRun.items.reduce((s, i) => s + i.overtimePay, 0)),
                incentives: round2(curRun.items.reduce((s, i) => s + i.incentiveBonus, 0)),
                reimbursements: round2(curRun.items.reduce((s, i) => s + i.reimbursements, 0)),
                pfEmployee: round2(curRun.items.reduce((s, i) => s + i.pfEmployee, 0)),
                esiEmployee: round2(curRun.items.reduce((s, i) => s + i.esiEmployee, 0)),
                pt: round2(curRun.items.reduce((s, i) => s + i.ptTax, 0)),
                tds: round2(curRun.items.reduce((s, i) => s + i.tdsTax, 0)),
              }
            : null,
          monthlySeries: regularRuns.filter(r => r.year * 12 + r.month >= fromMonth).map((r) => ({
            period: `${String(r.month).padStart(2, "0")}/${String(r.year).slice(-2)}`,
            gross: r.totalGross,
            net: r.totalNetPay,
            ctc: r.totalCtcCost,
          })),
          employeeWise: curRun?.items ?? [],
        }
      : null,
    expenses: expenseFeed
      ? {
          ...expenseFeed,
          claimsCount: scopedClaims.length,
        }
      : null,
    customReports: {
      allowedSources,
      columnsBySource: Object.fromEntries(
        allowedSources.map((src) => [src, getAllowedCustomReportColumns(src, actor.hrmRole)])
      ),
      savedReports: customReports.map((cr) => ({
        id: cr.id,
        name: cr.name,
        description: cr.description,
        dataSource: cr.dataSource,
        columns: cr.columnsJson as string[],
        groupBy: cr.groupBy,
        sortBy: cr.sortBy,
        sortDir: cr.sortDir,
        chartType: cr.chartType,
        visibility: cr.visibility,
      })),
    },
    scheduledReports: {
      schedules: scheduledReports.map((sr) => ({
        id: sr.id,
        name: sr.name,
        reportKey: sr.reportKey,
        frequency: sr.frequency,
        format: sr.format,
        isActive: sr.isActive,
        lastRunAt: sr.lastRunAt?.toISOString() ?? null,
        nextRunAt: sr.nextRunAt?.toISOString() ?? null,
        recentRuns: sr.runs.map((r) => ({
          id: r.id,
          status: r.status,
          rowCount: r.rowCount,
          deliveredCount: r.deliveredCount,
          skippedCount: r.skippedCount,
          ranAt: r.ranAt.toISOString(),
        })),
      })),
      exportJobs: exportJobs.map((j) => ({
        id: j.id,
        reportKey: j.reportKey,
        format: j.format,
        status: j.status,
        rowCount: j.rowCount,
        fileName: j.fileName,
        createdAt: j.createdAt.toISOString(),
      })),
    },
  };
}

/**
 * Queries and projects a Custom Report safely through field whitelists & RBAC team scope (Zero raw SQL).
 */
export async function executeCustomReportQuery(
  actor: HrmActor,
  params: {
    dataSource: CustomReportDataSource;
    columns: string[];
    groupBy?: string;
    sortBy?: string;
    sortDir?: "asc" | "desc";
    filters?: ReportFilterInput;
  }
) {
  const allowedCols = getAllowedCustomReportColumns(params.dataSource, actor.hrmRole);
  if (allowedCols.length === 0) {
    throw new Error("FORBIDDEN");
  }

  const ws = await getReportsWorkspace(actor, params.filters ?? {});
  let rawRows: Array<Record<string, unknown>> = [];

  switch (params.dataSource) {
    case "EMPLOYEES": {
      const hc = await getEmployeeHeadcountFeed(actor);
      rawRows = hc.employees.map((e) => ({
        empCode: e.empCode,
        fullName: e.fullName,
        departmentName: e.departmentName,
        locationName: e.workLocationName,
        employmentType: e.employmentType,
        grade: e.grade,
        status: e.status,
        tenureBand: classifyTenureBand(e.joiningDate),
        joiningDate: e.joiningDate.toISOString().slice(0, 10),
        grossMonthly: 0,
      }));
      break;
    }
    case "ATTENDANCE": {
      const att = await getAttendanceAnalyticsFeed(actor, resolveReportDateRange(params.filters?.preset ?? "THIS_MONTH"));
      rawRows = att.records;
      break;
    }
    case "OVERTIME": {
      const att = await getAttendanceAnalyticsFeed(actor, resolveReportDateRange(params.filters?.preset ?? "THIS_MONTH"));
      rawRows = att.records.filter((r) => r.overtimeMinutes > 0);
      break;
    }
    case "LEAVE": {
      rawRows = (ws.leave?.usageByType ?? []).map((t) => ({
        leaveType: t.name,
        days: t.days,
        status: "APPROVED",
      }));
      break;
    }
    case "PAYROLL_SUMMARY": {
      rawRows = (ws.payrollCost?.employeeWise ?? []).map((it) => ({
        period: ws.payrollCost?.currentRun ? `${ws.payrollCost.currentRun.month}/${ws.payrollCost.currentRun.year}` : "-",
        ...it,
        runStatus: ws.payrollCost?.currentRun?.status ?? "DRAFT",
      }));
      break;
    }
    case "EXPENSES": {
      rawRows = ws.expenses?.claims ?? [];
      break;
    }
  }

  return projectCustomReportRows({
    dataSource: params.dataSource,
    hrmRole: actor.hrmRole,
    requestedColumns: params.columns,
    rows: rawRows,
    groupBy: params.groupBy,
    sortBy: params.sortBy,
    sortDir: params.sortDir,
  });
}
