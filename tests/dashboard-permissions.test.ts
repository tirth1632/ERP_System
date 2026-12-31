import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { getDefaultMatrixForRole } from "@/lib/rbac-matrix";
import { accountSnapshot, workforceSnapshot } from "@/lib/dashboard-charts";
import DashboardHomePage from "@/app/(dashboard)/page";

const mocks = vi.hoisted(() => ({
  current: vi.fn(),
  manufacturing: vi.fn().mockResolvedValue({rows:[],days:["1 Jan","2 Jan","3 Jan","4 Jan","5 Jan","6 Jan","7 Jan"]}),
  actor: vi.fn().mockResolvedValue(null),
  approvals: vi.fn().mockResolvedValue(0),
  attendance: vi.fn().mockResolvedValue([]),
  runs: vi.fn().mockResolvedValue([]),
  slips: vi.fn().mockResolvedValue([]),
  claims: vi.fn().mockResolvedValue([]),
  advances: vi.fn().mockResolvedValue([]),
  people: vi.fn().mockResolvedValue([]),
  count: vi.fn().mockResolvedValue(0),
  list: vi.fn().mockResolvedValue([]),
  leads: vi.fn().mockResolvedValue([]),
  followUps: vi.fn().mockResolvedValue(0),
}));

vi.mock("@/modules/production/dashboard",()=>({manufacturingSnapshot:mocks.manufacturing}));
vi.mock("next/navigation", async original => ({
  ...await original<typeof import("next/navigation")>(),
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    $queryRaw: async () => [{ name: "User", writes: BigInt(1) }],
    employee: { findMany: mocks.people, count: async () => 1 },
    attendanceRecord: {
      groupBy: mocks.attendance, count: async () => 0,
      aggregate: async () => ({ _sum: { overtimeMinutes: null } }),
    },
    attendanceRegularization: { count: async () => 0 },
    leaveRequest: { groupBy: async () => [], count: async () => 0 },
    payrollRun: { findMany: mocks.runs },
    payrollItem: { findMany: mocks.slips },
    expenseClaim: { groupBy: mocks.claims, count: mocks.approvals },
    travelAdvance: { findMany: mocks.advances },
    salesOrder: { count: mocks.count, findMany: mocks.list },
    lead: { groupBy: mocks.leads },
    followUp: { count: mocks.followUps },
  },
}));
vi.mock("@/lib/rbac", async (original) => ({
  ...await original<typeof import("@/lib/rbac")>(),
  getCurrentUser: mocks.current,
}));
vi.mock("@/modules/hrm/rbac", () => ({ getHrmActor: mocks.actor }));
vi.mock("@/modules/hrm/services/employee.service", () => ({
  getTodayUtcDate: () => new Date(),
}));

function asRole(roleCode: string) {
  const matrix = getDefaultMatrixForRole(roleCode);
  mocks.current.mockResolvedValue({ id: "viewer", name: "Viewer", roleCode, matrix });
  return matrix;
}

describe("dashboard permissions", () => {
  beforeEach(() => vi.clearAllMocks());

  it.each(["PRODUCTION_HEAD","STORE_HEAD","SALES_HEAD"])("links all inventory stages for %s",async role=>{
    asRole(role).crm.accessLevel="NONE";
    const html=renderToStaticMarkup(await DashboardHomePage());
    expect(mocks.manufacturing).toHaveBeenCalledOnce();
    for(const stage of ["RAW","SEMI","FINISHED"]) expect(html).toContain("/production?stage="+stage);
    expect(html).toContain("Daily production");
  });

  it("does not fetch or expose manufacturing for assigned or revoked access",async ()=>{
    asRole("EMPLOYEE").crm.accessLevel="NONE";
    expect(renderToStaticMarkup(await DashboardHomePage())).not.toContain("/production?");
    asRole("STORE_HEAD").production.accessLevel="NONE";
    expect(renderToStaticMarkup(await DashboardHomePage())).not.toContain("Daily production");
    expect(mocks.manufacturing).not.toHaveBeenCalled();
  });

  it("limits every production order count and row to its creator", async () => {
    asRole("PRODUCTION_HEAD");
    await DashboardHomePage();
    expect(mocks.count).toHaveBeenCalledTimes(3);
    expect(mocks.list).toHaveBeenCalledOnce();
    for (const [query] of [...mocks.count.mock.calls, ...mocks.list.mock.calls]) {
      expect(query.where.createdById).toBe("viewer");
    }
    expect(mocks.list.mock.calls[0][0].select).not.toHaveProperty("grandTotal");
  });

  it("keeps the store's ALL order scope independent of CRM access", async () => {
    asRole("STORE_HEAD");
    await DashboardHomePage();
    expect(mocks.list.mock.calls[0][0].where).not.toHaveProperty("createdById");
    expect(mocks.leads).not.toHaveBeenCalled();
  });

  it("skips order queries and the queue when order access is revoked", async () => {
    asRole("STORE_HEAD").quotations_orders.accessLevel = "NONE";
    const html = renderToStaticMarkup(await DashboardHomePage());
    expect(mocks.count).not.toHaveBeenCalled();
    expect(mocks.list).not.toHaveBeenCalled();
    expect(html).not.toContain("Orders to dispatch");
  });

  it.each(["EMPLOYEE", "SALES_HEAD"])("omits CRM data and links for a denied %s", async role => {
    asRole(role).crm.accessLevel = "NONE";
    const html = renderToStaticMarkup(await DashboardHomePage());
    expect(mocks.leads).not.toHaveBeenCalled();
    expect(mocks.followUps).not.toHaveBeenCalled();
    expect(html).not.toContain('href="/crm');
    expect(html).not.toMatch(/My CRM|CRM overview|Open pipeline|Follow-ups due/);
  });

  it("excludes team claims and limits HRM to self for a head with OWN approval access", async () => {
    const matrix = asRole("PRODUCTION_HEAD");
    matrix.hrm_team_approvals.accessLevel = "OWN";
    mocks.actor.mockResolvedValueOnce({ employeeId: "mine" });
    const html = renderToStaticMarkup(await DashboardHomePage());
    expect(mocks.attendance.mock.calls[0][0].where.employee.id).toBe("mine");
    expect(mocks.approvals).not.toHaveBeenCalled();
    expect(html).not.toContain("Expense approvals");
  });

  it("does not grant company dashboards from HRM self-service alone", async () => {
    const matrix = asRole("ADMIN");
    matrix.crm.accessLevel = "NONE";
    matrix.hrm_admin_payroll.accessLevel = "NONE";
    matrix.hrm_team_reports.accessLevel = "NONE";
    matrix.hrm_team_approvals.accessLevel = "NONE";
    const html = renderToStaticMarkup(await DashboardHomePage());
    expect(mocks.people).not.toHaveBeenCalled();
    expect(mocks.runs).not.toHaveBeenCalled();
    expect(html).not.toMatch(/Live tracking|Regular payroll|Expense approvals/);
  });
});

describe("dashboard financial and tracking charts", () => {
  beforeEach(() => vi.clearAllMocks());

  it("limits personal financial charts to the signed-in employee and released payroll", async () => {
    mocks.slips.mockResolvedValueOnce([{ payrollRun: { year: 2026, month: 12, status: "PAID" },
      netPay: 800, grossEarnings: 900, totalDeductions: 100 }]);
    const result = await accountSnapshot(false, "mine");
    for (const fn of [mocks.claims, mocks.advances, mocks.slips]) {
      expect(fn.mock.calls[0][0].where.employeeId).toBe("mine");
    }
    expect(mocks.runs).not.toHaveBeenCalled();
    expect(mocks.slips.mock.calls[0][0].where.payrollRun.status.in).toEqual(["APPROVED","LOCKED","PAID"]);
    expect(result.history[0].net).toBe(800);
  });

  it("combines approval stages and subtracts settled and recovered advances", async () => {
    mocks.claims.mockResolvedValueOnce([
      { status:"PENDING_MANAGER", _count:1, _sum:{amount:100} },
      { status:"PENDING_ACCOUNTS", _count:2, _sum:{amount:90} },
    ]);
    mocks.advances.mockResolvedValueOnce([{ amount:1000, settledAmount:400, recoveredAmount:25 }]);
    const result = await accountSnapshot(true, null);
    expect(result.claims).toEqual([{name:"Pending", value:3, amount:190}]);
    expect(result.outstanding).toBe(575);
    expect(mocks.runs.mock.calls[0][0].where.cycleKey).toBe("REGULAR");
    expect(mocks.slips).not.toHaveBeenCalled();
  });

  it("counts only consented open sessions with recent location updates", async () => {
    const now = new Date("2026-12-27T08:00:00Z");
    const day = {checkInAt:new Date(+now-3600000),checkOutAt:null};
    const person = { trackingEnabled:true, dpdpConsentGiven:true, attendanceRecords:[day],
      locationTracks:[{capturedAt:now,batteryLevel:10}] };
    mocks.people.mockResolvedValueOnce([person,{...person,dpdpConsentGiven:false},
      {...person,attendanceRecords:[{...day,checkOutAt:now}]},
      {...person,locationTracks:[{capturedAt:new Date(+now-600000),batteryLevel:65}]}]);
    const result = await workforceSnapshot(new Date("2026-12-27"),now);
    expect(result).toMatchObject({ total:4, working:3, live:1, recent:1, low:1 });
    expect(result.nextChange).toBe(+now + 180001);
    expect(JSON.stringify(result)).not.toContain("capturedAt");
  });
});
