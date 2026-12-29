import { expect, it } from "vitest";
import { payrollCost } from "@/modules/hrm/payroll/report-cost";
import { previewPayments } from "@/modules/hrm/expenses/payment-preview";

it("uses each paid advance once across selected claims and keeps employee balances separate", () => {
  const result = previewPayments([
    { id: "b", employeeId: "one", approvedAmount: 15.99 },
    { id: "a", employeeId: "one", approvedAmount: 20.01 },
    { id: "c", employeeId: "two", approvedAmount: 10 },
  ], [
    { employeeId: "one", status: "PAID", remainingAmount: 25.02 },
    { employeeId: "two", status: "APPROVED", remainingAmount: 50 },
  ], [{ amount: 50 }]);
  expect(result.rows.get("a")).toEqual({ deduction: 20.01, net: 0 });
  expect(result.rows.get("b")).toEqual({ deduction: 5.01, net: 10.98 });
  expect(result.rows.get("c")).toEqual({ deduction: 0, net: 10 });
  expect(result.total).toBe(70.98);
});

it("supports advances without claims and zero cash settlements", () => {
  expect(previewPayments([], [], [{ amount: 40 }]).total).toBe(40);
  expect(previewPayments([{ id: "1", employeeId: "e", approvedAmount: 50 }],
    [{ employeeId: "e", status: "PAID", remainingAmount: 90 }], []).total).toBe(0);
});

it("does not count gross pay twice in CTC, including legacy months", () => {
  expect(payrollCost(50000, 53000)).toBe(53000);
  expect(payrollCost(50000, 3000)).toBe(53000);
  expect(payrollCost(50000, 50000)).toBe(50000);
});
