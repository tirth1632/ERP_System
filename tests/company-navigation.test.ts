import {it, expect} from "vitest";
import {companyDestination} from "@/lib/company-navigation";

it.each([
  ["/hrm?tab=payroll&section=commissions&employeeId=123", "/hrm?tab=payroll&section=commissions"],
  ["/hrm?tab=payroll&payView=salary", "/hrm?tab=payroll&payView=salary"],
  ["/hrm/employees/123", "/hrm?tab=employees"],
  ["/account/employees/123", "/hrm?tab=payroll"],
  ["/production?stage=RAW&sku=123", "/production?stage=RAW"],
  ["/crm?tab=customers&search=name", "/crm?tab=customers"],
  ["/settings?tab=users&role=custom", "/settings?tab=users"],
  ["/account?tab=banking", "/account?tab=banking"],
  ["/crm?tab=invalid", "/crm"],
  ["/unknown", "/dashboard"],
])("keeps navigation without company data for %s", (path,expected) => {
  expect(companyDestination(new URL(path, "https://example.test"))).toBe(expected);
});
