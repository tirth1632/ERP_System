import { beforeEach, expect, it, vi } from "vitest";
import { GET } from "@/app/api/hrm/final-report/route";
import { POST } from "@/app/api/hrm/attendance/plans/route";

const state = vi.hoisted(() => ({
  manager: true, reports: true, employees: vi.fn(), review: vi.fn(), notify: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ prisma: {
  employee: { findMany: state.employees },
  leaveRequestDay: { groupBy: async () => [{ employeeId: "e1", date: new Date("2026-01-05"), _sum: { dayValue: 0.5 } }] },
  $transaction(work: (db: unknown) => unknown) { return work(this); },
  notification: { create: state.notify },
  overtimePlan: { updateMany: state.review, findUniqueOrThrow: async () => ({
    date: new Date("2026-01-01"), minutes: 60, employee: { userId: "owner" },
  }) },
} }));
vi.mock("@/modules/hrm/services/payroll-exports.service", () => ({ assertExportRateLimit: vi.fn() }));
vi.mock("@/lib/rbac", () => ({ hasModuleAccess: () => state.reports }));
vi.mock("@/modules/hrm/rbac", () => ({
  isManagerOrHr: () => state.manager, isHrAdmin: () => false,
  employeeScopeWhere: () => ({ departmentId: "mine" }),
  requireHrmActor: () => ({ actor: { employeeId: "me", user: { id: "u" } } }),
}));
const report = (extra = "") => GET(new Request("http://localhost/?from=2026-01-01&to=2026-01-31" + extra));
const review = (status: string) => POST(new Request("http://localhost/", {
  method: "POST", body: JSON.stringify({ status, id: "plan" }),
}));
beforeEach(() => {
  vi.clearAllMocks();
  state.manager = state.reports = true;
  state.review.mockResolvedValue({ count: 1 });
  state.employees.mockResolvedValue([{
    id: "e1", empCode: "EMP1", fullName: "Example", department: { name: "Team" }, orgBranch: { name: "Branch" },
    attendanceRecords: [
      { status: "LATE", workMinutes: 480, overtimeMinutes: 60, overtimeApproved: true },
      { status: "HALF_DAY", workMinutes: 240, overtimeMinutes: 120, overtimeApproved: false },
      { status: "WEEKLY_OFF", workMinutes: 0, overtimeMinutes: 0 },
    ],
  }]);
});
it("denies team reports and exports without both permissions", async () => {
  state.manager = false;
  expect((await report()).status).toBe(403);
  state.manager = true;
  state.reports = false;
  expect((await report("&format=pdf")).status).toBe(403);
  expect(state.employees).not.toHaveBeenCalled();
});
it("keeps the team scope alongside filters and includes only approved OT", async () => {
  const response = await report("&departmentId=other");
  expect(state.employees.mock.calls[0][0].where.AND).toMatchObject([{ departmentId: "mine" }, { departmentId: "other" }, {}]);
  expect((await response.json()).rows[0]).toEqual(["EMP1","Example","Branch","Team",2,1.5,0,0.5,1,12,1]);
});
it("renders both PDF and Excel-compatible XML", async () => {
  expect((await (await report("&format=pdf")).text()).startsWith("%PDF")).toBe(true);
  expect(await (await report("&format=excel")).text()).toContain("EMP1");
});
it("restricts managers to pending team requests except their own", async () => {
  expect((await review("APPROVED")).ok).toBe(true);
  expect(state.notify.mock.calls[0][0].data).toMatchObject({ userId: "owner", title: "Overtime approved" });
  expect(state.review.mock.calls[0][0].where).toMatchObject({
    employeeId: { not: "me" }, status: "PENDING", employee: { AND: [{ departmentId: "mine" }, { hrmRole: "EMPLOYEE" }] },
  });
});
it("allows an employee to cancel only their own pending plan", async () => {
  state.manager = false;
  expect((await review("REJECTED")).status).toBe(403);
  expect((await review("CANCELLED")).ok).toBe(true);
  expect(state.notify).not.toHaveBeenCalled();
  expect(state.review.mock.calls[0][0].where).toMatchObject({ employeeId: "me", status: "PENDING" });
});

it("includes recorded leave on additional days without counting an approved half day twice", async () => {
  const record = (date: string) => ({date: new Date(date), status:"ON_LEAVE", workMinutes:0, overtimeMinutes:0});
  state.employees.mockResolvedValueOnce([{id:"e1",empCode:"EMP1",fullName:"Example",
    attendanceRecords:[record("2026-01-05"), record("2026-01-06")]}]);
  const result = await (await report()).json();
  expect(result.rows[0][result.headers.indexOf("Leave")]).toBe(1.5);
});
