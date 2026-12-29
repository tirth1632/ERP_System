import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { hasModuleAccess, hasPermission, type SessionUser } from "@/lib/rbac";

export type Point = { name: string; value: number; missing?: boolean };
export type ChartTab = {
  name: string;
  totalLabel: string;
  distribution: string;
  slices: Point[];
  comparison: string;
  bars: Point[];
  currency?: boolean;
};

const point = (name: string, value: number): Point => ({ name, value });
const title = (key: string) => key[0] + key.slice(1).toLowerCase().replaceAll("_", " ");

export async function crmCharts(user: SessionUser, endOfToday: Date) {
  if (!hasModuleAccess(user, "crm", "OWN")) return;
  const employee = user.roleCode === "EMPLOYEE";
  const all = !employee && user.matrix.crm.scope === "ALL" && hasModuleAccess(user, "crm");
  const assigned = { OR: [{ assignedToId: user.id }, { assignedToId: null, createdById: user.id }] };
  const scope = all ? {} : assigned;
  const followScope = all ? {} : { assignedToId: user.id };
  const canQuote = hasPermission(user, "quotations:read");
  const allQuotes = all && canQuote && user.matrix.quotations_orders.scope === "ALL" && hasModuleAccess(user, "quotations_orders");
  const morning = new Date(endOfToday.getTime() - 86_400_000 + 1);
  const week = new Date(endOfToday.getTime() + 7 * 86_400_000);
  const pending = (dueAt: Prisma.DateTimeFilter) =>
    prisma.followUp.count({ where: { ...followScope, status: "PENDING", dueAt } });

  const [leads, customers, cities, follow, overdue, today, next, quotes, reminders] = await Promise.all([
    prisma.lead.groupBy({ by: ["stage"], where: { ...scope, deletedAt: null }, _count: true, _sum: { estimatedValue: true } }),
    prisma.customer.groupBy({ by: ["customerType"], where: { ...scope, deletedAt: null }, _count: true }),
    prisma.customer.groupBy({
      by: ["billingCity"], where: { ...scope, deletedAt: null }, _count: { id: true },
      orderBy: [{ _count: { id: "desc" } }, { billingCity: "asc" }], take: 5,
    }),
    prisma.followUp.groupBy({ by: ["status"], where: followScope, _count: true }),
    pending({ lt: morning }), pending({ gte: morning, lte: endOfToday }), pending({ gt: endOfToday, lte: week }),
    canQuote ? prisma.quotation.groupBy({
      by: ["status"], where: { ...(allQuotes ? {} : assigned), isLatestVersion: true },
      _count: true, _sum: { grandTotal: true },
    }) : undefined,
    prisma.followUp.findMany({
      where: { ...followScope, status: "PENDING" }, orderBy: { dueAt: "asc" }, take: 3,
      select: { title: true, dueAt: true },
    }),
  ]);
  const stage = (key: string) => leads.find(row => row.stage === key);
  const active = leads.filter(row => row.stage !== "WON" && row.stage !== "LOST");
  const activeLeads = active.reduce((n, row) => n + row._count, 0);
  const won = stage("WON")?._count ?? 0;
  const lost = stage("LOST")?._count ?? 0;
  const count = (key: string) => follow.find(row => row.status === key)?._count ?? 0;
  const tabs: ChartTab[] = [
    {
      name: "Leads", totalLabel: "leads", distribution: "Lead outcomes",
      slices: [point("Active", activeLeads), point("Won", won), point("Lost", lost)],
      comparison: "Active leads by stage",
      bars: ["NEW", "CONTACTED", "SAMPLE_SITE_VISIT", "QUOTATION_SENT", "NEGOTIATION"].map(key =>
        point(key === "SAMPLE_SITE_VISIT" ? "Sample / visit" : title(key), stage(key)?._count ?? 0)),
    },
    {
      name: "Customers", totalLabel: "customers", distribution: "Customer types",
      slices: customers.map(row => point(title(row.customerType), row._count)).sort((a,b) => b.value - a.value),
      comparison: "Top billing cities",
      bars: cities.map(row => point(row.billingCity?.trim() || "Unspecified", row._count.id)),
    },
    {
      name: "Follow-ups", totalLabel: "follow-ups", distribution: "Follow-up status",
      slices: ["PENDING", "COMPLETED", "CANCELLED"].map(key => point(title(key), count(key))),
      comparison: "Pending follow-ups by due date",
      bars: [point("Past dates", overdue), point("Today", today), point("Next 7 days", next),
        point("Later", Math.max(0, count("PENDING") - overdue - today - next))],
    },
  ];
  if (quotes) {
    const statuses = ["DRAFT", "SENT", "ACCEPTED", "REJECTED", "EXPIRED"];
    const quote = (key: string) => quotes.find(row => row.status === key);
    tabs.push({
      name: "Quotations", totalLabel: "quotes", distribution: "Latest quotations",
      slices: statuses.map(key => point(title(key), quote(key)?._count ?? 0)),
      comparison: "Quoted value by status", currency: true,
      bars: statuses.map(key => point(title(key), Number(quote(key)?._sum.grandTotal ?? 0))),
    });
  }
  return {
    reminders: reminders.map(r => ({ title: r.title, due: r.dueAt.toISOString() })),
    tabs, assignedLeadsCount: activeLeads + won + lost,
    stats: {
      activeLeads, pipelineValue: active.reduce((n, row) => n + Number(row._sum.estimatedValue ?? 0), 0),
      wonValue: Number(stage("WON")?._sum.estimatedValue ?? 0), dueFollowUpsToday: overdue + today,
      openQuotations: quotes?.reduce((n, row) => n + (["DRAFT", "SENT"].includes(row.status) ? row._count : 0), 0),
    },
  };
}

export async function hrmCharts(scope: Prisma.EmployeeWhereInput, today: Date, personal: boolean) {
  const days = Array.from({ length: 7 }, (_, i) => new Date(today.getTime() - (6-i)*86400000));
  const [records, leaves, headcount, overtime, pendingHours] = await Promise.all([
    prisma.attendanceRecord.groupBy({
      by: ["date", "status"], where: { employee: scope, date: { gte: days[0], lte: today } }, _count: true,
    }),
    prisma.leaveRequest.groupBy({
      by: ["leaveType", "status"], where: { employee: scope, deletedAt: null }, _count: true,
    }),
    personal ? 1 : prisma.employee.count({ where: scope }),
    prisma.attendanceRecord.groupBy({
      by: ["date", "overtimeApproved", "overtimeRejectedAt"],
      where: { employee: scope, date: { gte: days[0], lte: today }, overtimeMinutes: { gt: 0 } },
      _sum: { overtimeMinutes: true },
    }),
    prisma.attendanceRecord.aggregate({
      where: { employee: scope, overtimeMinutes: { gt: 0 }, overtimeApproved:false, overtimeRejectedAt:null },
      _sum: { overtimeMinutes: true },
    }),
  ]);
  const present = ["PRESENT", "FIELD_VISIT", "LATE"];
  const selected = personal ? records : records.filter(r => +r.date === +today);
  const statuses = ["PRESENT", "LATE", "ON_LEAVE", "ABSENT", "HALF_DAY", "FIELD_VISIT", "HOLIDAY", "WEEKLY_OFF"];
  const slices = statuses.map(key => point(title(key), selected.reduce((sum,r) =>
    sum + (r.status === key ? r._count : 0), 0))).filter(p => p.value);
  if (!personal) {
    const missing = headcount - slices.reduce((n,p) => n + p.value, 0);
    if (missing > 0) slices.push(point("Unmarked", missing));
  }
  const tabs: ChartTab[] = [
    {
      name: "Attendance", totalLabel: personal ? "records" : "employees",
      distribution: personal ? "My last 7 days" : "Attendance today", slices,
      comparison: personal ? "My attendance · last 7 days" : "Present including late and field visits · last 7 days",
      bars: days.map(day => {
        const daily = records.filter(row => +row.date === +day);
        return {
          name: day.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" }),
          value: daily.reduce((sum, row) => sum + (present.includes(row.status) ? row._count : 0), 0),
          missing: daily.length === 0,
        };
      }),
    },
    {
      name: "Leave", totalLabel: "requests", distribution: "Leave request status",
      slices: ["PENDING", "APPROVED", "REJECTED", "CANCELLED"].map(key => point(title(key),
        leaves.reduce((n,r) => n + (r.status === key ? r._count : 0), 0))),
      comparison: "Requests by leave type",
      bars: [...new Set(leaves.map(row => row.leaveType))].map(key => point(title(key),
        leaves.reduce((n,r) => n + (r.leaveType === key ? r._count : 0), 0))),
    },
  ];
  const hours = (items: typeof overtime) =>
    Math.round(items.reduce((n, r) => n + (r._sum.overtimeMinutes ?? 0), 0) / 6) / 10;
  tabs.push({
    name: "Overtime", totalLabel: "hours",
    distribution: "Last 7 days · " + (Math.round((pendingHours._sum.overtimeMinutes ?? 0) / 6) / 10) + " hours pending across all dates",
    slices: [
      point("Approved", hours(overtime.filter(r => r.overtimeApproved))),
      point("Pending", hours(overtime.filter(r => !r.overtimeApproved && !r.overtimeRejectedAt))),
      point("Rejected", hours(overtime.filter(r => !r.overtimeApproved && r.overtimeRejectedAt))),
    ],
    comparison: "Overtime hours by day",
    bars: days.map((day, i) => point(tabs[0].bars[i].name, hours(overtime.filter(r => +r.date === +day)))),
  });
  const todayCount = (status: string) =>
    records.find(row => +row.date === +today && row.status === status)?._count ?? 0;
  return {
    tabs,
    attendance: {
      totalEmployees: headcount,
      presentToday: present.reduce((sum, status) => sum + todayCount(status), 0),
      lateToday: todayCount("LATE"),
      halfDayToday: todayCount("HALF_DAY"),
      onLeaveToday: todayCount("ON_LEAVE"),
      absentToday: todayCount("ABSENT"),
    },
  };
}

export async function workforceSnapshot(today: Date, now: Date) {
  const employees = await prisma.employee.findMany({
    where: { deletedAt: null, status: { not: "EXITED" } },
    select: {
      department: { select: { name: true } }, faceEnrolledAt: true,
      trackingEnabled: true, dpdpConsentGiven: true,
      attendanceRecords: { where: { date: today }, select: { checkInAt: true, checkOutAt: true } },
      locationTracks: {
        where: { capturedAt: { gte: new Date(+today - 330 * 60000), lte: now } },
        orderBy: { capturedAt: "desc" }, take: 1, select: { capturedAt: true, batteryLevel: true },
      },
    },
  });
  const departments = new Map<string, number>();
  let live = 0, recent = 0, low = 0, working = 0, enrolled = 0;
  let nextChange: number | undefined;
  for (const e of employees) {
    const key = e.department?.name ?? "Unassigned";
    departments.set(key, (departments.get(key) ?? 0) + 1);
    if (e.faceEnrolledAt) enrolled++;
    const day = e.attendanceRecords[0];
    if (!day?.checkInAt || day.checkOutAt) continue;
    working++;
    const ping = e.locationTracks[0];
    if (!e.trackingEnabled || !e.dpdpConsentGiven || !ping || ping.capturedAt < day.checkInAt) continue;
    const age = (+now - +ping.capturedAt) / 60000;
    if (age <= 90) {
      const cutoff = +ping.capturedAt + (age <= 3 ? 3 : 90) * 60000 + 1;
      nextChange = Math.min(nextChange ?? cutoff, cutoff);
    }
    if (age <= 3) live++;
    else if (age <= 90) recent++;
    if (age <= 90 && ping.batteryLevel !== null && ping.batteryLevel <= 20) low++;
  }
  return {
    live, recent, low, working, enrolled, total: employees.length, nextChange,
    departments: Array.from(departments, ([name, value]) => point(name, value)).sort((a,b) => b.value - a.value),
  };
}

export async function accountSnapshot(company: boolean, employeeId: string | null) {
  const [expenses, runs, slips, advances] = await Promise.all([
    prisma.expenseClaim.groupBy({
      by: ["status"], where: company ? {} : { employeeId: employeeId ?? "__none__" },
      _count: true, _sum: { amount: true },
    }),
    company ? prisma.payrollRun.findMany({
      where: { cycleKey: "REGULAR" }, orderBy: [{ year: "desc" }, { month: "desc" }], take: 6,
      select: { year: true, month: true, status: true, totalGross: true, totalDeductions: true, totalNetPay: true },
    }) : [],
    !company && employeeId ? prisma.payrollItem.findMany({
      where: { employeeId, payrollRun: { cycleKey: "REGULAR", status: { in: ["APPROVED", "LOCKED", "PAID"] } } },
      orderBy: [{ payrollRun: { year: "desc" } }, { payrollRun: { month: "desc" } }], take: 6,
      select: { payrollRun: { select: { year: true, month: true, status: true } }, grossEarnings: true, totalDeductions: true, netPay: true },
    }) : [],
    prisma.travelAdvance.findMany({
      where: { status: "PAID", ...(company ? {} : {employeeId: employeeId ?? "__none__"}) },
      select: { amount: true, settledAmount: true, recoveredAmount: true },
    }),
  ]);
  const outstanding = advances.reduce((sum,a) =>
    sum + Math.max(0,Number(a.amount)-Number(a.settledAmount)-Number(a.recoveredAmount)),0);
  const history = [...runs, ...slips.map(s => ({ ...s.payrollRun, totalGross: s.grossEarnings,
    totalDeductions: s.totalDeductions, totalNetPay: s.netPay }))].map(r => ({
    label: new Date(Date.UTC(r.year, r.month - 1)).toLocaleDateString("en-IN", { month: "short", year: "2-digit", timeZone: "UTC" }),
    status: title(r.status), net: Number(r.totalNetPay), gross: Number(r.totalGross), deductions: Number(r.totalDeductions),
  }));
  const groups = [
    ["Pending", "PENDING_MANAGER", "PENDING_ACCOUNTS", "PENDING_HR"], ["Approved", "APPROVED"],
    ["Paid", "PAID"], ["Rejected", "REJECTED"], ["Sent back", "SENT_BACK"], ["Draft", "DRAFT"], ["Withdrawn", "WITHDRAWN"],
  ];
  const claims = groups.map(([name,...keys]) => {
    const rows = expenses.filter(e => keys.includes(e.status));
    return { name, value: rows.reduce((n,e) => n + e._count, 0), amount: rows.reduce((n,e) => n + Number(e._sum.amount ?? 0), 0) };
  }).filter(r => r.value);
  return { company, history, claims, outstanding };
}
