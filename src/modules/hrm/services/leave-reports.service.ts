import { ApprovalStatus, EmployeeStatus, EmploymentType, LeaveType } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import {
  canAccessEmployeeById,
  employeeScopeWhere,
  HrmActor,
  isAccountantOrHr,
  isHrAdmin,
  isManagerOrHr,
} from "@/modules/hrm/rbac";
import {
  computeBradfordScore,
  formatDateIso,
  getFinancialYearForDate,
  getLeaveMonthBounds,
  getLeaveMonthKeyForDate,
  isPayrollMonthLocked,
  roundHalf,
  roundTwo,
  toUtcDateOnly,
} from "@/modules/hrm/leave/rules";
import { getIstDateParts } from "@/modules/hrm/services/shift-attendance.service";

export interface PayrollLopEmployeeSummary {
  employeeId: string;
  empCode: string;
  fullName: string;
  departmentName: string;
  paidLeaveDays: number;
  unpaidLeaveDays: number;
  autoLopDays: number;
  lopDays: number;
  encashableEarnedDays: number;
  dailyBasicRate: number;
  estimatedEncashmentLiability: number;
  payrollLocked: boolean;
}

/**
 * Clean service interface for Phase 4 Payroll to read Unpaid leave & Loss of Pay (LOP) days per month,
 * plus encashable Earned Leave liability.
 */
export async function getMonthlyLopForPayroll(
  month: number,
  year: number,
  employeeIds?: string[]
): Promise<{
  month: number;
  year: number;
  fyYear: string;
  payrollLocked: boolean;
  employees: PayrollLopEmployeeSummary[];
  totals: {
    totalPaidLeaveDays: number;
    totalUnpaidLeaveDays: number;
    totalAutoLopDays: number;
    totalLopDays: number;
    totalEncashmentLiability: number;
  };
}> {
  const monthStart = new Date(Date.UTC(year, month - 1, 1));
  const monthEnd = new Date(Date.UTC(year, month, 0));
  const monthKey = `${year}-${String(month).padStart(2, "0")}`;
  const legacyFyYear = getFinancialYearForDate(monthStart);

  const [payrollRun, employees, leaveDays, earnedPolicy, earnedBalancesMonthly, earnedBalancesLegacy, salaries] =
    await Promise.all([
      prisma.payrollRun.findUnique({
        where: { month_year_cycleKey: { month, year, cycleKey: "REGULAR" } },
        select: { status: true, lockedAt: true },
      }),
      prisma.employee.findMany({
        where: {
          deletedAt: null,
          OR: [{ status: { not: EmployeeStatus.EXITED } }, { exitDate: { gte: monthStart } }],
          ...(employeeIds && employeeIds.length > 0 ? { id: { in: employeeIds } } : {}),
        },
        select: {
          id: true,
          empCode: true,
          fullName: true,
          department: { select: { name: true } },
        },
        orderBy: { empCode: "asc" },
      }),
      prisma.leaveRequestDay.findMany({
        where: {
          isCounted: true,
          date: { gte: monthStart, lte: monthEnd },
          leaveRequest: {
            status: ApprovalStatus.APPROVED,
            deletedAt: null,
          },
          ...(employeeIds && employeeIds.length > 0 ? { employeeId: { in: employeeIds } } : {}),
        },
        include: {
          leaveRequest: { select: { leaveType: true, policyCode: true } },
        },
      }),
      prisma.leavePolicy.findUnique({
        where: { code: "EARNED" },
        select: { encashmentAllowed: true, encashmentMax: true },
      }),
      prisma.leaveBalance.findMany({
        where: {
          fyYear: monthKey,
          policyCode: "EARNED",
          ...(employeeIds && employeeIds.length > 0 ? { employeeId: { in: employeeIds } } : {}),
        },
        select: { employeeId: true, available: true },
      }),
      prisma.leaveBalance.findMany({
        where: {
          fyYear: legacyFyYear,
          policyCode: "EARNED",
          ...(employeeIds && employeeIds.length > 0 ? { employeeId: { in: employeeIds } } : {}),
        },
        select: { employeeId: true, available: true },
      }),
      prisma.salaryStructure.findMany({
        where: { isCurrent: true },
        select: { employeeId: true, basic: true },
      }),
    ]);

  const earnedBalances =
    earnedBalancesMonthly.length > 0 ? earnedBalancesMonthly : earnedBalancesLegacy;
  const fyYear = monthKey;

  const payrollLocked = isPayrollMonthLocked(payrollRun);
  const earnedByEmp = new Map(earnedBalances.map((b) => [b.employeeId, Number(b.available)]));
  const basicByEmp = new Map(salaries.map((s) => [s.employeeId, Number(s.basic)]));

  const daysByEmp = new Map<
    string,
    { paid: number; unpaidExplicit: number; autoLop: number }
  >();
  for (const d of leaveDays) {
    const val = Number(d.dayValue);
    if (!daysByEmp.has(d.employeeId)) {
      daysByEmp.set(d.employeeId, { paid: 0, unpaidExplicit: 0, autoLop: 0 });
    }
    const bucket = daysByEmp.get(d.employeeId)!;
    if (d.isPaid) {
      bucket.paid = roundHalf(bucket.paid + val);
    } else if (d.isLop) {
      if (d.leaveRequest.leaveType === LeaveType.UNPAID) {
        bucket.unpaidExplicit = roundHalf(bucket.unpaidExplicit + val);
      } else {
        bucket.autoLop = roundHalf(bucket.autoLop + val);
      }
    }
  }

  const rows: PayrollLopEmployeeSummary[] = employees.map((emp) => {
    const b = daysByEmp.get(emp.id) ?? { paid: 0, unpaidExplicit: 0, autoLop: 0 };
    const lopDays = roundHalf(b.unpaidExplicit + b.autoLop);
    const availEarned = earnedByEmp.get(emp.id) ?? 0;
    const cap = Number(earnedPolicy?.encashmentMax ?? 0);
    const encashable = earnedPolicy?.encashmentAllowed
      ? roundHalf(cap > 0 ? Math.min(availEarned, cap) : availEarned)
      : 0;
    const dailyBasicRate = roundTwo((basicByEmp.get(emp.id) ?? 0) / 26);
    const estimatedEncashmentLiability = roundTwo(encashable * dailyBasicRate);

    return {
      employeeId: emp.id,
      empCode: emp.empCode,
      fullName: emp.fullName,
      departmentName: emp.department?.name ?? "Unassigned",
      paidLeaveDays: b.paid,
      unpaidLeaveDays: b.unpaidExplicit,
      autoLopDays: b.autoLop,
      lopDays,
      encashableEarnedDays: encashable,
      dailyBasicRate,
      estimatedEncashmentLiability,
      payrollLocked,
    };
  });

  return {
    month,
    year,
    fyYear,
    payrollLocked,
    employees: rows,
    totals: {
      totalPaidLeaveDays: roundHalf(rows.reduce((s, r) => s + r.paidLeaveDays, 0)),
      totalUnpaidLeaveDays: roundHalf(rows.reduce((s, r) => s + r.unpaidLeaveDays, 0)),
      totalAutoLopDays: roundHalf(rows.reduce((s, r) => s + r.autoLopDays, 0)),
      totalLopDays: roundHalf(rows.reduce((s, r) => s + r.lopDays, 0)),
      totalEncashmentLiability: roundTwo(
        rows.reduce((s, r) => s + r.estimatedEncashmentLiability, 0)
      ),
    },
  };
}

const FY_MONTH_LABELS = [
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
  "Jan",
  "Feb",
  "Mar",
];

export async function getLeaveAnalyticsReport(
  actor: HrmActor,
  params: {
    fyYear?: string;
    month?: number;
    year?: number;
    departmentId?: string;
  }
) {
  if (!isManagerOrHr(actor) && !isAccountantOrHr(actor)) {
    throw new Error("FORBIDDEN");
  }

  const istNow = getIstDateParts(new Date());
  const defaultMonthKey = `${istNow.year}-${String(istNow.month + 1).padStart(2, "0")}`;
  const fyYear = params.fyYear || (params.year && params.month
    ? `${params.year}-${String(params.month).padStart(2, "0")}`
    : defaultMonthKey);
  const bounds = getLeaveMonthBounds(fyYear);
  const payrollMonth = params.month || bounds.month;
  const payrollYear = params.year || bounds.year;

  const scope = employeeScopeWhere(actor);
  const empFilter = {
    ...scope,
    status: { not: EmployeeStatus.EXITED },
    ...(params.departmentId ? { departmentId: params.departmentId } : {}),
  };

  const [employees, balances, approvedRequests, payrollLop] = await Promise.all([
    prisma.employee.findMany({
      where: empFilter,
      select: {
        id: true,
        empCode: true,
        fullName: true,
        department: { select: { id: true, name: true } },
      },
      orderBy: { empCode: "asc" },
    }),
    prisma.leaveBalance.findMany({
      where: { fyYear, employee: empFilter },
      include: {
        employee: {
          select: {
            id: true,
            empCode: true,
            fullName: true,
            department: { select: { name: true } },
          },
        },
        policy: { select: { code: true, name: true, encashmentAllowed: true, encashmentMax: true } },
      },
      orderBy: [{ employee: { empCode: "asc" } }],
    }),
    prisma.leaveRequest.findMany({
      where: {
        deletedAt: null,
        status: ApprovalStatus.APPROVED,
        fromDate: { lte: bounds.end },
        toDate: { gte: bounds.start },
        employee: empFilter,
      },
      include: {
        employee: {
          select: {
            id: true,
            empCode: true,
            fullName: true,
            department: { select: { name: true } },
          },
        },
        policy: { select: { code: true, name: true, isPaid: true } },
        daysBreakdown: { where: { isCounted: true }, orderBy: { date: "asc" } },
      },
      orderBy: { fromDate: "asc" },
    }),
    getMonthlyLopForPayroll(payrollMonth, payrollYear),
  ]);

  const scopedEmpIds = new Set(employees.map((e) => e.id));
  const scopedPayrollLopRows = payrollLop.employees.filter((r) =>
    scopedEmpIds.has(r.employeeId)
  );

  // Usage by Type
  const byTypeMap = new Map<
    string,
    { policyCode: string; policyName: string; requests: number; totalDays: number; lopDays: number }
  >();
  // Usage by Department
  const byDeptMap = new Map<
    string,
    { department: string; requests: number; totalDays: number; paidDays: number; lopDays: number }
  >();
  // Usage by Month (Apr..Mar)
  const byMonthArr = FY_MONTH_LABELS.map((label, idx) => ({
    fyMonthIndex: idx,
    monthLabel: label,
    days: 0,
    lopDays: 0,
  }));
  // Bradford Factor + Mon/Fri Trend per employee
  const empStatsMap = new Map<
    string,
    {
      employeeId: string;
      empCode: string;
      fullName: string;
      department: string;
      spells: number;
      shortSpells: number; // <= 2 days spells
      totalDays: number;
      mondayDays: number;
      fridayDays: number;
    }
  >();

  for (const r of approvedRequests) {
    const days = Number(r.days);
    const paid = Number(r.paidDays);
    const lop = Number(r.lopDays);
    const deptName = r.employee.department?.name ?? "Unassigned";

    if (!byTypeMap.has(r.policyCode)) {
      byTypeMap.set(r.policyCode, {
        policyCode: r.policyCode,
        policyName: r.policy.name,
        requests: 0,
        totalDays: 0,
        lopDays: 0,
      });
    }
    const tEntry = byTypeMap.get(r.policyCode)!;
    tEntry.requests += 1;
    tEntry.totalDays = roundHalf(tEntry.totalDays + days);
    tEntry.lopDays = roundHalf(tEntry.lopDays + lop);

    if (!byDeptMap.has(deptName)) {
      byDeptMap.set(deptName, {
        department: deptName,
        requests: 0,
        totalDays: 0,
        paidDays: 0,
        lopDays: 0,
      });
    }
    const dEntry = byDeptMap.get(deptName)!;
    dEntry.requests += 1;
    dEntry.totalDays = roundHalf(dEntry.totalDays + days);
    dEntry.paidDays = roundHalf(dEntry.paidDays + paid);
    dEntry.lopDays = roundHalf(dEntry.lopDays + lop);

    if (!empStatsMap.has(r.employeeId)) {
      empStatsMap.set(r.employeeId, {
        employeeId: r.employeeId,
        empCode: r.employee.empCode,
        fullName: r.employee.fullName,
        department: deptName,
        spells: 0,
        shortSpells: 0,
        totalDays: 0,
        mondayDays: 0,
        fridayDays: 0,
      });
    }
    const st = empStatsMap.get(r.employeeId)!;
    st.spells += 1;
    if (days <= 2) st.shortSpells += 1;
    st.totalDays = roundHalf(st.totalDays + days);

    const countedList =
      r.daysBreakdown.length > 0
        ? r.daysBreakdown.map((d) => ({
            date: d.date,
            val: Number(d.dayValue),
            isLop: d.isLop,
          }))
        : [{ date: r.fromDate, val: days, isLop: lop > 0 }];

    for (const cd of countedList) {
      const mIdx = (cd.date.getUTCMonth() - 3 + 12) % 12;
      byMonthArr[mIdx].days = roundHalf(byMonthArr[mIdx].days + cd.val);
      if (cd.isLop) byMonthArr[mIdx].lopDays = roundHalf(byMonthArr[mIdx].lopDays + cd.val);

      const dow = cd.date.getUTCDay();
      if (dow === 1) st.mondayDays = roundHalf(st.mondayDays + cd.val);
      if (dow === 5) st.fridayDays = roundHalf(st.fridayDays + cd.val);
    }
  }

  const bradfordReport = Array.from(empStatsMap.values())
    .map((e) => {
      const score = computeBradfordScore(e.spells, e.totalDays);
      return {
        ...e,
        bradfordScore: score,
        riskLevel:
          score >= 200 ? "HIGH" : score >= 75 || e.shortSpells >= 3 ? "MEDIUM" : "LOW",
      };
    })
    .sort((a, b) => b.bradfordScore - a.bradfordScore);

  const mondayFridayTrend = Array.from(empStatsMap.values())
    .filter((e) => e.mondayDays > 0 || e.fridayDays > 0)
    .map((e) => ({
      employeeId: e.employeeId,
      empCode: e.empCode,
      fullName: e.fullName,
      department: e.department,
      mondayDays: e.mondayDays,
      fridayDays: e.fridayDays,
      monFriTotal: roundHalf(e.mondayDays + e.fridayDays),
      totalLeaveDays: e.totalDays,
      monFriSharePercent:
        e.totalDays > 0
          ? Math.round(((e.mondayDays + e.fridayDays) / e.totalDays) * 100)
          : 0,
    }))
    .sort((a, b) => b.monFriTotal - a.monFriTotal);

  return {
    fyYear,
    payrollMonth,
    payrollYear,
    payrollLocked: payrollLop.payrollLocked,
    balanceRows: balances.map((b) => ({
      empCode: b.employee.empCode,
      fullName: b.employee.fullName,
      department: b.employee.department?.name ?? "Unassigned",
      policyCode: b.policyCode,
      policyName: b.policy.name,
      opening: Number(b.opening),
      allocated: Number(b.allocated),
      accrued: Number(b.accrued),
      used: Number(b.used),
      pending: Number(b.pending),
      available: Number(b.available),
    })),
    usageByType: Array.from(byTypeMap.values()),
    usageByDepartment: Array.from(byDeptMap.values()),
    usageByMonth: byMonthArr,
    bradfordReport,
    mondayFridayTrend,
    encashmentLiability: scopedPayrollLopRows.map((r) => ({
      employeeId: r.employeeId,
      empCode: r.empCode,
      fullName: r.fullName,
      departmentName: r.departmentName,
      encashableEarnedDays: r.encashableEarnedDays,
      dailyBasicRate: r.dailyBasicRate,
      estimatedEncashmentLiability: r.estimatedEncashmentLiability,
    })),
    payrollLopRows: scopedPayrollLopRows,
    totals: {
      totalApprovedLeaves: approvedRequests.length,
      totalApprovedDays: roundHalf(
        approvedRequests.reduce((s, r) => s + Number(r.days), 0)
      ),
      totalMondayDays: roundHalf(
        mondayFridayTrend.reduce((s, r) => s + r.mondayDays, 0)
      ),
      totalFridayDays: roundHalf(
        mondayFridayTrend.reduce((s, r) => s + r.fridayDays, 0)
      ),
      totalEncashmentLiability: roundTwo(
        scopedPayrollLopRows.reduce((s, r) => s + r.estimatedEncashmentLiability, 0)
      ),
      totalMonthLopDays: roundHalf(
        scopedPayrollLopRows.reduce((s, r) => s + r.lopDays, 0)
      ),
    },
  };
}

function escapeXml(val: string | number | null | undefined): string {
  if (val === null || val === undefined) return "";
  return String(val)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildWorksheetXml(
  name: string,
  headers: string[],
  dataRows: Array<Array<string | number | null>>
) {
  const rowXml = (cells: Array<string | number | null>, isHeader = false) =>
    `<Row>${cells
      .map((val) => {
        const isNum = typeof val === "number" && Number.isFinite(val);
        const type = isNum ? "Number" : "String";
        const style = isHeader ? ' ss:StyleID="hdr"' : "";
        return `<Cell${style}><Data ss:Type="${type}">${escapeXml(val)}</Data></Cell>`;
      })
      .join("")}</Row>`;

  return `<Worksheet ss:Name="${escapeXml(name.slice(0, 31))}"><Table>${rowXml(
    headers,
    true
  )}${dataRows.map((r) => rowXml(r)).join("")}</Table></Worksheet>`;
}

export function buildLeaveReportExcelXml(
  report: Awaited<ReturnType<typeof getLeaveAnalyticsReport>>
): string {
  const s1 = buildWorksheetXml(
    "Leave Balances",
    ["Emp Code", "Employee", "Department", "Leave Type", "Opening", "Allocated", "Accrued", "Used", "Pending", "Available"],
    report.balanceRows.map((r) => [
      r.empCode,
      r.fullName,
      r.department,
      r.policyName,
      r.opening,
      r.allocated,
      r.accrued,
      r.used,
      r.pending,
      r.available,
    ])
  );
  const s2 = buildWorksheetXml(
    "Usage By Type",
    ["Code", "Leave Type", "Requests", "Total Days", "LOP Days"],
    report.usageByType.map((r) => [r.policyCode, r.policyName, r.requests, r.totalDays, r.lopDays])
  );
  const s3 = buildWorksheetXml(
    "By Department",
    ["Department", "Requests", "Total Days", "Paid Days", "LOP Days"],
    report.usageByDepartment.map((r) => [
      r.department,
      r.requests,
      r.totalDays,
      r.paidDays,
      r.lopDays,
    ])
  );
  const s4 = buildWorksheetXml(
    "Monthly Usage",
    ["Month", "Total Days", "LOP Days"],
    report.usageByMonth.map((r) => [r.monthLabel, r.days, r.lopDays])
  );
  const s5 = buildWorksheetXml(
    "Bradford Factor",
    ["Emp Code", "Employee", "Department", "Spells (S)", "Short Spells", "Total Days (D)", "Bradford Score (S^2*D)", "Risk"],
    report.bradfordReport.map((r) => [
      r.empCode,
      r.fullName,
      r.department,
      r.spells,
      r.shortSpells,
      r.totalDays,
      r.bradfordScore,
      r.riskLevel,
    ])
  );
  const s6 = buildWorksheetXml(
    "Mon Fri Trend",
    ["Emp Code", "Employee", "Department", "Monday Days", "Friday Days", "Mon+Fri Total", "Mon/Fri %"],
    report.mondayFridayTrend.map((r) => [
      r.empCode,
      r.fullName,
      r.department,
      r.mondayDays,
      r.fridayDays,
      r.monFriTotal,
      r.monFriSharePercent,
    ])
  );
  const s7 = buildWorksheetXml(
    "Encashment & LOP",
    [
      "Emp Code",
      "Employee",
      "Department",
      "Paid Leave (Month)",
      "Unpaid Leave",
      "Auto LOP",
      "Total LOP (Payroll)",
      "Encashable Earned (d)",
      "Daily Basic (INR)",
      "Encashment Liability (INR)",
    ],
    report.payrollLopRows.map((r) => [
      r.empCode,
      r.fullName,
      r.departmentName,
      r.paidLeaveDays,
      r.unpaidLeaveDays,
      r.autoLopDays,
      r.lopDays,
      r.encashableEarnedDays,
      r.dailyBasicRate,
      r.estimatedEncashmentLiability,
    ])
  );

  return `<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Styles>
  <Style ss:ID="hdr">
   <Font ss:Bold="1" ss:Color="#1E293B"/>
   <Interior ss:Color="#DBEAFE" ss:Pattern="Solid"/>
  </Style>
 </Styles>
 ${s1}
 ${s2}
 ${s3}
 ${s4}
 ${s5}
 ${s6}
 ${s7}
</Workbook>`;
}

export async function getEmployeeLedger(
  actor: HrmActor,
  employeeId: string,
  fyYear?: string
) {
  const canAccess = await canAccessEmployeeById(actor, employeeId);
  if (!canAccess) throw new Error("FORBIDDEN");

  const resolvedPeriod = fyYear || getLeaveMonthKeyForDate();
  return prisma.leaveLedger.findMany({
    where: { employeeId, fyYear: resolvedPeriod },
    include: { policy: { select: { name: true, colorHex: true } } },
    orderBy: { createdAt: "desc" },
    take: 120,
  });
}

export async function upsertLeavePolicy(
  actor: HrmActor,
  input: {
    id?: string;
    code: string;
    name: string;
    description?: string;
    colorHex?: string;
    yearlyQuota?: number;
    accrualMode?: "UPFRONT" | "MONTHLY" | "NONE";
    accrualPerMonth: number;
    carryForwardMax?: number;
    encashmentAllowed?: boolean;
    encashmentMax?: number;
    maxConsecutiveDays?: number;
    minNoticeDays?: number;
    allowHalfDay: boolean;
    isPaid: boolean;
    requiresDocument: boolean;
    documentRequiredAfterDays: number;
    countSandwichDays: boolean;
    allowProbation: boolean;
    applicableGender: "ALL" | "FEMALE" | "MALE";
    applicableEmploymentTypes: EmploymentType[];
    proRataEnabled: boolean;
    effectiveFrom: string;
    isActive?: boolean;
  },
  request?: Request
) {
  if (!isHrAdmin(actor)) throw new Error("FORBIDDEN");

  const code = input.code.trim().toUpperCase().replace(/[^A-Z0-9_]+/g, "_").replace(/^_+|_+$/g, "");
  if (code.length < 2) {
    throw new Error("Policy code must contain at least 2 alphanumeric characters.");
  }
  const existing = input.id
    ? await prisma.leavePolicy.findUnique({ where: { id: input.id } })
    : await prisma.leavePolicy.findUnique({ where: { code } });

  if (existing && existing.code !== code) {
    const conflict = await prisma.leavePolicy.findUnique({ where: { code } });
    if (conflict && conflict.id !== existing.id) {
      throw new Error(`Policy code "${code}" is already in use.`);
    }
  }

  const monthlyQuota = Math.round(Math.max(0, input.accrualPerMonth));
  const payload = {
    name: input.name.trim(),
    description: input.description?.trim() || null,
    colorHex: input.colorHex || "#6366f1",
    yearlyQuota: monthlyQuota * 12,
    accrualMode: "MONTHLY",
    accrualPerMonth: monthlyQuota,
    carryForwardMax: 0,
    encashmentAllowed: false,
    encashmentMax: 0,
    maxConsecutiveDays: Math.round(input.maxConsecutiveDays ?? 0),
    minNoticeDays: Math.round(input.minNoticeDays ?? 0),
    allowHalfDay: false,
    isPaid: input.isPaid,
    requiresDocument: input.requiresDocument,
    documentRequiredAfterDays: Math.round(input.documentRequiredAfterDays),
    countSandwichDays: false,
    allowProbation: input.allowProbation,
    applicableGender: input.applicableGender,
    applicableEmploymentTypes: input.applicableEmploymentTypes,
    proRataEnabled: input.proRataEnabled,
    effectiveFrom: toUtcDateOnly(input.effectiveFrom),
    isActive: input.isActive ?? true,
    deletedAt: null,
  };

  if (existing) {
    const updated = await prisma.leavePolicy.update({
      where: { id: existing.id },
      data: {
        code,
        ...payload,
      },
    });
    if (existing.code !== code) {
      await Promise.all([
        prisma.leaveBalance.updateMany({ where: { policyId: existing.id }, data: { policyCode: code } }),
        prisma.leaveRequest.updateMany({ where: { policyId: existing.id }, data: { policyCode: code } }),
        prisma.leaveLedger.updateMany({ where: { policyId: existing.id }, data: { policyCode: code } }),
      ]);
    }
    await logAudit({
      actorId: actor.user.id,
      action: "UPDATE",
      entityType: "LeavePolicy",
      entityId: updated.id,
      before: existing,
      after: updated,
      request,
    });
    return updated;
  }

  const created = await prisma.leavePolicy.create({
    data: {
      code,
      leaveType: LeaveType.CUSTOM,
      isCustom: true,
      ...payload,
    },
  });
  await logAudit({
    actorId: actor.user.id,
    action: "CREATE",
    entityType: "LeavePolicy",
    entityId: created.id,
    after: created,
    request,
  });
  return created;
}

export async function softDeleteLeavePolicy(
  actor: HrmActor,
  id: string,
  request?: Request
) {
  if (!isHrAdmin(actor)) throw new Error("FORBIDDEN");
  const existing = await prisma.leavePolicy.findUnique({ where: { id } });
  if (!existing) throw new Error("Leave policy not found.");
  const updated = await prisma.leavePolicy.update({
    where: { id },
    data: { isActive: false, deletedAt: new Date() },
  });
  await logAudit({
    actorId: actor.user.id,
    action: "DELETE",
    entityType: "LeavePolicy",
    entityId: id,
    before: existing,
    after: updated,
    request,
  });
  return updated;
}

export async function updateLeaveSettings(
  actor: HrmActor,
  input: {
    managerApprovalMaxDays?: number;
    autoEscalateDays?: number;
    backdatedMaxDays?: number;
    autoConvertExcessToUnpaid?: boolean;
    compOffExpiryDays?: number;
    lowBalanceThreshold?: number;
    weeklyOffDays?: number[];
    secondFourthSatOff?: boolean;
  },
  request?: Request
) {
  if (!isHrAdmin(actor)) throw new Error("FORBIDDEN");
  const before = await prisma.leaveSettings.findUnique({ where: { id: "default" } });
  const updated = await prisma.leaveSettings.upsert({
    where: { id: "default" },
    update: input,
    create: { id: "default", ...input },
  });
  await logAudit({
    actorId: actor.user.id,
    action: "UPDATE",
    entityType: "LeaveSettings",
    entityId: "default",
    before,
    after: updated,
    request,
  });
  return updated;
}

export async function updateDepartmentStaffing(
  actor: HrmActor,
  input: { departmentId: string; minStaffingCount: number; minStaffingPercent: number },
  request?: Request
) {
  if (!isHrAdmin(actor)) throw new Error("FORBIDDEN");
  const before = await prisma.department.findUnique({
    where: { id: input.departmentId },
  });
  if (!before) throw new Error("Department not found.");
  const updated = await prisma.department.update({
    where: { id: input.departmentId },
    data: {
      minStaffingCount: input.minStaffingCount,
      minStaffingPercent: input.minStaffingPercent,
    },
  });
  await logAudit({
    actorId: actor.user.id,
    action: "UPDATE",
    entityType: "Department",
    entityId: input.departmentId,
    before: {
      minStaffingCount: before.minStaffingCount,
      minStaffingPercent: before.minStaffingPercent,
    },
    after: {
      minStaffingCount: updated.minStaffingCount,
      minStaffingPercent: updated.minStaffingPercent,
    },
    request,
  });
  return updated;
}

export async function createHoliday(
  actor: HrmActor,
  input: { name: string; date: string; locationId?: string | null; isOptional?: boolean },
  request?: Request
) {
  if (!isHrAdmin(actor)) throw new Error("FORBIDDEN");
  const created = await prisma.holiday.create({
    data: {
      name: input.name.trim(),
      date: toUtcDateOnly(input.date),
      locationId: input.locationId || null,
      isOptional: Boolean(input.isOptional),
    },
  });
  await logAudit({
    actorId: actor.user.id,
    action: "CREATE",
    entityType: "Holiday",
    entityId: created.id,
    after: { name: created.name, date: formatDateIso(created.date) },
    request,
  });
  return created;
}

export async function deleteHoliday(
  actor: HrmActor,
  id: string,
  request?: Request
) {
  if (!isHrAdmin(actor)) throw new Error("FORBIDDEN");
  const before = await prisma.holiday.findUnique({ where: { id } });
  if (!before) throw new Error("Holiday not found.");
  await prisma.holiday.delete({ where: { id } });
  await logAudit({
    actorId: actor.user.id,
    action: "DELETE",
    entityType: "Holiday",
    entityId: id,
    before,
    request,
  });
}

/**
 * Clean read interface for Phase 5 Reports extending getLeaveAnalyticsReport with Comp-off & 30-day availability.
 */
export async function getLeaveReportsAnalyticsFeed(
  actor: HrmActor,
  params: { fyYear?: string; month?: number; year?: number; departmentId?: string; from?: Date; to?: Date }
) {
  const base = await getLeaveAnalyticsReport(actor, {
    fyYear: params.fyYear,
    month: params.month,
    year: params.year,
    departmentId: params.departmentId,
  });
  const scope = employeeScopeWhere(actor);
  const now = new Date();
  const next30 = new Date(now.getTime() + 30 * 86_400_000);

  const [compOffRows, upcomingDays] = await Promise.all([
    prisma.compOffCredit.findMany({
      where: { employee: scope },
      select: { status: true, days: true },
    }),
    prisma.leaveRequestDay.findMany({
      where: {
        isCounted: true,
        date: { gte: now, lte: next30 },
        leaveRequest: { status: ApprovalStatus.APPROVED, deletedAt: null, employee: scope },
      },
      select: {
        date: true,
        dayValue: true,
        leaveRequest: {
          select: {
            employee: { select: { empCode: true, fullName: true, department: { select: { name: true } } } },
          },
        },
      },
      orderBy: { date: "asc" },
      take: 100,
    }),
  ]);

  let compEarned = 0;
  let compUsed = 0;
  let compExpired = 0;
  for (const c of compOffRows) {
    const val = Number(c.days);
    compEarned += val;
    if (c.status === "USED") compUsed += val;
    if (c.status === "EXPIRED") compExpired += val;
  }

  return {
    ...base,
    compOffSummary: {
      earnedDays: roundHalf(compEarned),
      usedDays: roundHalf(compUsed),
      expiredDays: roundHalf(compExpired),
      availableDays: roundHalf(Math.max(0, compEarned - compUsed - compExpired)),
    },
    upcoming30DayAbsences: upcomingDays.map((d) => ({
      date: formatDateIso(d.date),
      empCode: d.leaveRequest.employee.empCode,
      employeeName: d.leaveRequest.employee.fullName,
      departmentName: d.leaveRequest.employee.department?.name ?? "Unassigned",
      dayValue: Number(d.dayValue),
    })),
  };
}
