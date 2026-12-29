import { beforeEach, expect, it, vi } from "vitest";
import type { HrmActor } from "@/modules/hrm/rbac";
import { getDefaultMatrixForRole } from "@/lib/rbac-matrix";
import { expenseCustomerScope, expenseEmployeeScope } from "@/modules/hrm/services/expenses.service";
import { createExpensePayoutBatch, requestOrProcessTravelAdvance, reviewExpenseClaim } from "@/modules/hrm/services/expense-actions.service";

const db = vi.hoisted(() => ({
  expensePolicySettings: { upsert: vi.fn().mockResolvedValue({ stage3ApprovalLimit: 5000 }) },
  expenseClaim: { findFirst: vi.fn(), update: vi.fn(), findMany: vi.fn() },
  expenseClaimLine: { update: vi.fn() },
  travelAdvance: { findMany: vi.fn() },
  $transaction: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
function actor(roleCode: string, hrmRole: HrmActor["hrmRole"]) {
  return { user: { id: "user", roleCode, matrix: getDefaultMatrixForRole(roleCode) },
    employeeId: "employee", hrmRole, departmentId: null } as HrmActor;
}
const self = actor("EMPLOYEE", "EMPLOYEE");
const manager = actor("SALES_HEAD", "MANAGER");
const admin = actor("ADMIN", "HR_ADMIN");
const claim = { id: "claim", employee: { userId: null }, status: "PENDING_MANAGER", employeeId: "employee",
  lines: [{ id: "line", amount: 100, status: "PENDING" }] };
const line = { lineId: "line", status: "REDUCED" as const, approvedAmount: 50, reason: "Limit" };
beforeEach(() => vi.clearAllMocks());

it("limits employee expense records and customer choices", () => {
  expect(expenseEmployeeScope(self)).toEqual({ id: "employee" });
  expect(expenseCustomerScope(self)).toMatchObject({ OR: [{ assignedToId: "user" }, { assignedToId: null, createdById: "user" }] });
  expect(expenseCustomerScope(actor("STORE_HEAD", "MANAGER"))).toEqual({ id: { in: [] } });
  expect(expenseCustomerScope(admin)).toEqual({ deletedAt: null });
});

it("leaves all lines untouched after a self-approval attempt", async () => {
  db.expenseClaim.findFirst.mockResolvedValueOnce(claim);
  await expect(reviewExpenseClaim(self, { claimId: "claim", decision: "APPROVE", lineDecisions: [line] }))
    .rejects.toThrow(/own expense/);
  expect(db.expenseClaimLine.update).not.toHaveBeenCalled();
  expect(db.$transaction).not.toHaveBeenCalled();
});

it("limits managers to their team and prevents second-stage approval", async () => {
  db.expenseClaim.findFirst.mockResolvedValueOnce({ ...claim, employeeId: "other", status: "PENDING_ACCOUNTS" });
  await expect(reviewExpenseClaim(manager, { claimId: "claim", decision: "APPROVE" })).rejects.toThrow(/Stage 2/);
  expect(db.expenseClaim.findFirst.mock.calls[0][0].where.employee.OR).toContainEqual({ reportingManagerId: { in: ["employee"] } });
  expect(db.$transaction).not.toHaveBeenCalled();
});

it("validates the entire review before making changes", async () => {
  db.expenseClaim.findFirst.mockResolvedValueOnce({ ...claim, employeeId: "other" });
  await expect(reviewExpenseClaim(admin, { claimId: "claim", decision: "REJECT", lineDecisions: [line] }))
    .rejects.toThrow(/comment/);
  expect(db.$transaction).not.toHaveBeenCalled();
});

it("saves a valid review with its lines in one transaction", async () => {
  db.expenseClaim.findFirst.mockResolvedValueOnce({ ...claim, employeeId: "other" });
  db.$transaction.mockImplementationOnce(cb => cb(db));
  db.expenseClaim.update.mockResolvedValueOnce({ ...claim, status: "REJECTED" });
  await reviewExpenseClaim(admin, { claimId: "claim", decision: "REJECT", comment: "Invalid receipt", lineDecisions: [line] });
  expect(db.$transaction).toHaveBeenCalledOnce();
  expect(db.expenseClaim.update.mock.calls[0][0].where).toEqual({ id: "claim", status: "PENDING_MANAGER", paidAt: null });
  expect(db.expenseClaimLine.update.mock.calls[0][0].where).toEqual({ id: "line", claimId: "claim" });
});

it("rejects reversed travel dates", async () => {
  await expect(requestOrProcessTravelAdvance(self, { action: "REQUEST", amount: 100, purpose: "Visit",
    expectedFromDate: "2027-01-02", expectedToDate: "2027-01-01" })).rejects.toThrow(/date range/);
});

it("prevents a partial payout when an advance has left the queue", async () => {
  db.travelAdvance.findMany.mockResolvedValueOnce([{ id: "open" }]);
  await expect(createExpensePayoutBatch(admin, { advanceIds: ["open", "paid"], claimIds: [],
    paymentMode: "UPI", paymentRef: "test", payoutDate: "2026-12-27" })).rejects.toThrow(/selection changed/);
  expect(db.$transaction).not.toHaveBeenCalled();
});

it("rejects payment writes in preview and payroll view-only sessions", async () => {
  const viewer = actor("EMPLOYEE", "EMPLOYEE");
  viewer.user.matrix.hrm_admin_payroll.accessLevel = "VIEW";
  for (const who of [viewer, { ...admin, user: { ...admin.user, isViewAsPreview: true } }]) {
    await expect(createExpensePayoutBatch(who, { advanceIds: [], claimIds: ["one"],
      paymentMode: "UPI", payoutDate: "2026-01-01", paymentRef: "test" })).rejects.toThrow("FORBIDDEN");
  }
  expect(db.expenseClaim.findMany).not.toHaveBeenCalled();
});

it("refuses a reversal in a bank payout", async () => {
  db.expenseClaim.findMany.mockResolvedValueOnce([{ ...claim, status: "APPROVED", reversalOfClaimId: "old", amount: -50 }]);
  await expect(createExpensePayoutBatch(admin, { advanceIds: [], claimIds: ["claim"],
    paymentMode: "NEFT", payoutDate: "2026-01-01", paymentRef: "test" })).rejects.toThrow(/reversals/i);
  expect(db.$transaction).not.toHaveBeenCalled();
});
