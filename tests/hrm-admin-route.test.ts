import { beforeEach, expect, it, vi } from "vitest";
import { GET, PATCH } from "@/app/api/hrm/attendance/route";

const mocks = vi.hoisted(() => ({
  admin: true, update: vi.fn(), payroll: vi.fn(), audit: vi.fn(), list: vi.fn(),
  existing: {
    id: "row", employeeId: "e", employee: { id: "e" }, date: new Date("2026-12-26"),
    status: "LATE", checkInAt: new Date("2026-12-26T04:00:00Z"), checkOutAt: new Date("2026-12-26T12:30:00Z"),
    workMinutes: 480, overtimeMinutes: 0, updatedAt: new Date("2026-12-26T15:00:00Z"),
  },
}));
vi.mock("@/lib/prisma", () => ({ prisma: {
  attendanceRecord: { findUnique: async () => mocks.existing, update: mocks.update },
  payrollRun: { findFirst: mocks.payroll },
} }));
vi.mock("@/lib/audit", () => ({ logAudit: mocks.audit }));
vi.mock("@/modules/hrm/rbac", () => ({
  requireHrmActor: () => ({ actor: { user: { id: "hr" } } }),
  isHrAdmin: () => mocks.admin,
}));
vi.mock("@/modules/hrm/attendance/flags", () => ({ evaluateFlagRules: () => [] }));
vi.mock("@/modules/hrm/services/attendance.service", () => ({ listAttendanceOverview: mocks.list }));
vi.mock("@/modules/hrm/services/flag-engine.service", () => ({ loadRuntimeRuleOverrides: () => ({}) }));

const edit = (fields = {}) => PATCH(new Request("http://localhost/", {
  method: "PATCH",
  body: JSON.stringify({ attendanceRecordId: "row", status: "PRESENT", editReason: "Verified timesheet", ...fields }),
}));
beforeEach(() => {
  vi.clearAllMocks();
  mocks.admin = true;
  mocks.payroll.mockResolvedValue(null);
  mocks.update.mockImplementation(async ({data}) => ({...mocks.existing,...data}));
});
it("checks admin rights and locked payroll before making changes", async () => {
  mocks.admin = false;
  expect((await edit()).status).toBe(403);
  mocks.admin = true;
  mocks.payroll.mockResolvedValue({ id: "locked" });
  expect((await edit()).status).toBe(409);
  expect(mocks.update).not.toHaveBeenCalled();
});
it("rejects malformed filters and reversed punches before writing", async () => {
  expect((await GET(new Request("http://localhost/?date=2026-02-30"))).status).toBe(400);
  expect(mocks.list).not.toHaveBeenCalled();
  expect((await edit({checkOutAt:"2026-12-26T03:00:00Z"})).status).toBe(400);
  expect(mocks.update).not.toHaveBeenCalled();
});
it("clears explicit nulls, records the audit and resets changed OT for review", async () => {
  expect((await edit({checkOutAt:null, overtimeMinutes:15})).ok).toBe(true);
  expect(mocks.update.mock.calls[0][0].data).toMatchObject({
    checkOutAt:null, overtimeMinutes:15, overtimeApproved:false, overtimeRejectedAt:null, editedById:"hr",
  });
  expect(mocks.audit.mock.calls[0][0]).toMatchObject({before:{overtimeMinutes:0},after:{overtimeMinutes:15}});
});
it("does not audit a stale update as successful", async () => {
  mocks.update.mockRejectedValueOnce({code:"P2025"});
  expect((await edit()).status).toBe(409);
  expect(mocks.audit).not.toHaveBeenCalled();
});

