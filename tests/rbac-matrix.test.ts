import { describe, expect, it, vi } from "vitest";

vi.mock("next/server", () => ({
  NextResponse: { json: (body: unknown, init?: { status?: number }) => ({ body, status: init?.status ?? 200 }) },
}));
vi.mock("next/navigation", () => ({
  redirect: vi.fn(),
}));
vi.mock("next/headers", () => ({
  cookies: vi.fn().mockResolvedValue({ get: () => undefined }),
}));
vi.mock("@/lib/auth", () => ({
  auth: vi.fn().mockResolvedValue(null),
}));

import { ApprovalStatus, HrmRole, PermissionLevel, Role } from "@prisma/client";
import {
  evaluateLegacyPermission,
  getDefaultMatrixForRole,
  mapRoleCodeToHrmRole,
  ModuleKey,
  normalizeLoginMobile,
  normalizeRoleCode,
  satisfiesAccessLevel,
  SYSTEM_ROLE_CODES,
  validatePasswordStrength,
} from "../src/lib/rbac-matrix";
import {
  canViewEmployeeCompensation,
  canViewUnmaskedAadhaar,
  canViewUnmaskedBank,
  employeeScopeWhere,
  HrmActor,
  isAccountantOrHr,
  isHrAdmin,
  isManagerOrHr,
  maskAadhaar,
  maskBankAccount,
  maskPan,
} from "../src/modules/hrm/rbac";
import { canAccessAssignedRecord, hasModuleAccess, isAdminRole, SessionUser } from "../src/lib/rbac";
import {
  canActorApproveLeave,
  shouldEscalateNewLeaveToHr,
} from "../src/modules/hrm/leave/rules";
import { canActorApproveRegularization } from "../src/modules/hrm/attendance/regularizations/rules";
import { canActorApproveExpense } from "../src/modules/hrm/expenses/calculations";
import {
  decryptSecret,
  encryptSecret,
  generateTotpAt,
  generateTotpSecret,
  verifyTotpCode,
} from "../src/lib/security";

function makeSessionUser(
  roleCode: string,
  overrides?: Partial<SessionUser>
): SessionUser {
  const matrix = getDefaultMatrixForRole(roleCode);
  return {
    id: `user-${roleCode.toLowerCase()}`,
    name: `Demo ${roleCode}`,
    email: `${roleCode.toLowerCase()}@joyousindustries.in`,
    role: Role.EMPLOYEE,
    roleCode,
    roleName: roleCode,
    employeeId: `emp-${roleCode.toLowerCase()}`,
    empCode: "JI-EMP-999",
    departmentId: roleCode === "SALES_HEAD" ? "dept-sls" : roleCode === "PRODUCTION_HEAD" ? "dept-plt" : roleCode === "STORE_HEAD" ? "dept-fld" : "dept-acc",
    departmentName: "Demo Dept",
    sessionVersion: 1,
    mustChangePassword: false,
    twoFactorEnabled: false,
    matrix,
    ...overrides,
  };
}

function makeHrmActor(roleCode: string, departmentId: string, employeeId: string): HrmActor {
  const user = makeSessionUser(roleCode, { departmentId, employeeId });
  return {
    user,
    employeeId,
    hrmRole: mapRoleCodeToHrmRole(roleCode),
    departmentId,
  };
}

describe("5-Role Access System & Permission Matrix", () => {
  const expectedMatrix: Record<ModuleKey, Record<string, PermissionLevel>> = {
    cms: { ADMIN: "FULL", SALES_HEAD: "NONE", PRODUCTION_HEAD: "NONE", STORE_HEAD: "NONE", EMPLOYEE: "NONE" },
    crm: { ADMIN: "FULL", SALES_HEAD: "FULL", PRODUCTION_HEAD: "NONE", STORE_HEAD: "NONE", EMPLOYEE: "ASSIGNED" },
    quotations_orders: { ADMIN: "FULL", SALES_HEAD: "FULL", PRODUCTION_HEAD: "VIEW", STORE_HEAD: "VIEW", EMPLOYEE: "NONE" },
    catalogue_prices: { ADMIN: "FULL", SALES_HEAD: "VIEW", PRODUCTION_HEAD: "VIEW", STORE_HEAD: "VIEW", EMPLOYEE: "NONE" },
    stock_inventory: { ADMIN: "FULL", SALES_HEAD: "VIEW", PRODUCTION_HEAD: "VIEW", STORE_HEAD: "FULL", EMPLOYEE: "ASSIGNED" },
    purchase: { ADMIN: "FULL", SALES_HEAD: "NONE", PRODUCTION_HEAD: "NONE", STORE_HEAD: "FULL", EMPLOYEE: "NONE" },
    production: { ADMIN: "FULL", SALES_HEAD: "VIEW", PRODUCTION_HEAD: "FULL", STORE_HEAD: "VIEW", EMPLOYEE: "ASSIGNED" },
    onsite_jobs: { ADMIN: "FULL", SALES_HEAD: "EDIT", PRODUCTION_HEAD: "FULL", STORE_HEAD: "VIEW", EMPLOYEE: "ASSIGNED" },
    accounting_billing: { ADMIN: "FULL", SALES_HEAD: "VIEW", PRODUCTION_HEAD: "NONE", STORE_HEAD: "NONE", EMPLOYEE: "NONE" },
    hrm_self: { ADMIN: "FULL", SALES_HEAD: "OWN", PRODUCTION_HEAD: "OWN", STORE_HEAD: "OWN", EMPLOYEE: "OWN" },
    hrm_team_approvals: { ADMIN: "FULL", SALES_HEAD: "EDIT", PRODUCTION_HEAD: "EDIT", STORE_HEAD: "EDIT", EMPLOYEE: "NONE" },
    hrm_performance: { ADMIN: "FULL", SALES_HEAD: "EDIT", PRODUCTION_HEAD: "EDIT", STORE_HEAD: "EDIT", EMPLOYEE: "OWN" },
    hrm_admin_payroll: { ADMIN: "FULL", SALES_HEAD: "NONE", PRODUCTION_HEAD: "NONE", STORE_HEAD: "NONE", EMPLOYEE: "NONE" },
    hrm_team_reports: { ADMIN: "FULL", SALES_HEAD: "VIEW", PRODUCTION_HEAD: "VIEW", STORE_HEAD: "VIEW", EMPLOYEE: "NONE" },
    settings_admin: { ADMIN: "FULL", SALES_HEAD: "NONE", PRODUCTION_HEAD: "NONE", STORE_HEAD: "NONE", EMPLOYEE: "NONE" },
  };

  it("validates all 15 modules x 5 roles against exact permission levels", () => {
    for (const roleCode of SYSTEM_ROLE_CODES) {
      const user = makeSessionUser(roleCode);
      for (const [modKey, roleMap] of Object.entries(expectedMatrix)) {
        const expectedLevel = roleMap[roleCode];
        expect(user.matrix[modKey as ModuleKey].accessLevel).toBe(expectedLevel);

        if (expectedLevel === "NONE") {
          expect(hasModuleAccess(user, modKey as ModuleKey, "OWN")).toBe(false);
          expect(hasModuleAccess(user, modKey as ModuleKey, "VIEW")).toBe(false);
          expect(hasModuleAccess(user, modKey as ModuleKey, "FULL")).toBe(false);
        } else {
          expect(hasModuleAccess(user, modKey as ModuleKey, expectedLevel)).toBe(true);
        }
      }
    }
  });

  it("maps legacy Role enum & keeps Employee.hrmRole synchronized", () => {
    expect(normalizeRoleCode(Role.SUPER_ADMIN)).toBe("ADMIN");
    expect(normalizeRoleCode(Role.SALES_MANAGER)).toBe("SALES_HEAD");
    expect(normalizeRoleCode(Role.SALES_EXECUTIVE)).toBe("EMPLOYEE");
    expect(normalizeRoleCode(Role.VIEWER)).toBe("EMPLOYEE");

    expect(mapRoleCodeToHrmRole("ADMIN")).toBe(HrmRole.HR_ADMIN);
    expect(mapRoleCodeToHrmRole("SALES_HEAD")).toBe(HrmRole.MANAGER);
    expect(mapRoleCodeToHrmRole("PRODUCTION_HEAD")).toBe(HrmRole.MANAGER);
    expect(mapRoleCodeToHrmRole("STORE_HEAD")).toBe(HrmRole.MANAGER);
    expect(mapRoleCodeToHrmRole("EMPLOYEE")).toBe(HrmRole.EMPLOYEE);
  });

  it("enforces module boundaries: Store Head cannot open Payroll; Employee cannot open Users or Quotes", () => {
    const storeHead = makeSessionUser("STORE_HEAD");
    const prodHead = makeSessionUser("PRODUCTION_HEAD");
    const salesHead = makeSessionUser("SALES_HEAD");
    const emp = makeSessionUser("EMPLOYEE");
    const admin = makeSessionUser("ADMIN");

    expect(hasModuleAccess(storeHead, "hrm_admin_payroll", "VIEW")).toBe(false);
    expect(hasModuleAccess(storeHead, "crm", "VIEW")).toBe(false);
    expect(hasModuleAccess(storeHead, "purchase", "FULL")).toBe(true);
    expect(hasModuleAccess(storeHead, "stock_inventory", "FULL")).toBe(true);

    expect(hasModuleAccess(prodHead, "crm", "VIEW")).toBe(false);
    expect(hasModuleAccess(prodHead, "quotations_orders", "EDIT")).toBe(false);
    expect(hasModuleAccess(prodHead, "quotations_orders", "VIEW")).toBe(true);
    expect(hasModuleAccess(prodHead, "production", "FULL")).toBe(true);

    expect(evaluateLegacyPermission(salesHead.matrix, "leads:write")).toBe(true);
    expect(evaluateLegacyPermission(salesHead.matrix, "quotations:write")).toBe(true);
    expect(evaluateLegacyPermission(salesHead.matrix, "settings:read")).toBe(false);

    expect(evaluateLegacyPermission(emp.matrix, "users:manage")).toBe(false);
    expect(evaluateLegacyPermission(emp.matrix, "settings:read")).toBe(false);
    expect(evaluateLegacyPermission(emp.matrix, "quotations:read")).toBe(false);
    expect(evaluateLegacyPermission(emp.matrix, "leads:read")).toBe(true);
    expect(evaluateLegacyPermission(emp.matrix, "leads:delete")).toBe(false);

    expect(isAdminRole(admin)).toBe(true);
    expect(isAdminRole(salesHead)).toBe(false);
    expect(satisfiesAccessLevel("VIEW", "EDIT")).toBe(false);
  });

  it("enforces HRM & CRM data scopes accurately across roles", () => {
    const salesHeadActor = makeHrmActor("SALES_HEAD", "dept-sls", "emp-sales-head");
    const storeHeadActor = makeHrmActor("STORE_HEAD", "dept-fld", "emp-store-head");
    const empActor = makeHrmActor("EMPLOYEE", "dept-sls", "emp-karan");
    const adminActor = makeHrmActor("ADMIN", "dept-acc", "emp-admin");

    expect(isHrAdmin(adminActor)).toBe(true);
    expect(isHrAdmin(storeHeadActor)).toBe(false);
    expect(isAccountantOrHr(storeHeadActor)).toBe(false);
    expect(isManagerOrHr(salesHeadActor)).toBe(true);

    const salesScope = employeeScopeWhere(salesHeadActor) as {
      OR?: Array<Record<string, unknown>>;
    };
    expect(salesScope.OR).toBeDefined();
    expect(JSON.stringify(salesScope)).toContain("dept-sls");
    expect(JSON.stringify(salesScope)).not.toContain("dept-plt");

    const empScope = employeeScopeWhere(empActor);
    expect(empScope).toEqual({ deletedAt: null, id: "emp-karan" });

    // CRM Assigned-only scope for Employee
    const empUser = makeSessionUser("EMPLOYEE", { id: "u-karan" });
    expect(canAccessAssignedRecord(empUser, "u-karan", "u-admin")).toBe(true);
    expect(canAccessAssignedRecord(empUser, "u-priya", "u-karan")).toBe(false);
    expect(canAccessAssignedRecord(empUser, null, "u-karan")).toBe(true);
  });

  it("masks sensitive compensation, bank, Aadhaar, PAN and UAN fields for non-Admin roles", () => {
    const adminActor = makeHrmActor("ADMIN", "dept-acc", "emp-admin");
    const salesHeadActor = makeHrmActor("SALES_HEAD", "dept-sls", "emp-sales-head");
    const empActor = makeHrmActor("EMPLOYEE", "dept-sls", "emp-karan");

    expect(canViewUnmaskedAadhaar(adminActor)).toBe(true);
    expect(canViewUnmaskedAadhaar(salesHeadActor)).toBe(false);
    expect(canViewUnmaskedBank(salesHeadActor)).toBe(false);
    expect(canViewEmployeeCompensation(salesHeadActor, "emp-karan")).toBe(false);
    expect(canViewEmployeeCompensation(empActor, "emp-other")).toBe(false);
    expect(canViewEmployeeCompensation(empActor, "emp-karan")).toBe(true);

    expect(maskAadhaar("452188901122")).toBe("XXXX-XXXX-1122");
    expect(maskBankAccount("50100234890112")).toBe("XXXXXXXXXX0112");
    expect(maskPan("AAKPP1387P")).toBe("XXXXXX387P");
  });

  it("blocks self-approval and enforces Employee -> Head -> Admin approval chains", () => {
    // Leave self-approval denied even for Admin/Manager
    expect(
      canActorApproveLeave({
        actorHrmRole: HrmRole.HR_ADMIN,
        actorEmployeeId: "emp-1",
        actorIsSuperAdmin: true,
        targetEmployeeId: "emp-1",
        targetManagerId: null,
        approvalStage: "HR_PENDING",
        requiresHrApproval: true,
        status: ApprovalStatus.PENDING,
      }).allowed
    ).toBe(false);

    // Employee in Sales department can be approved by Sales Head
    expect(
      canActorApproveLeave({
        actorHrmRole: HrmRole.MANAGER,
        actorEmployeeId: "emp-sales-head",
        actorDepartmentId: "dept-sls",
        targetEmployeeId: "emp-karan",
        targetManagerId: "emp-sales-head",
        targetDepartmentId: "dept-sls",
        targetHrmRole: HrmRole.EMPLOYEE,
        approvalStage: "MANAGER_PENDING",
        requiresHrApproval: false,
        status: ApprovalStatus.PENDING,
      }).allowed
    ).toBe(true);

    // Sales Head CANNOT approve Production employee leave
    expect(
      canActorApproveLeave({
        actorHrmRole: HrmRole.MANAGER,
        actorEmployeeId: "emp-sales-head",
        actorDepartmentId: "dept-sls",
        targetEmployeeId: "emp-suresh",
        targetManagerId: "emp-prod-head",
        targetDepartmentId: "dept-plt",
        targetHrmRole: HrmRole.EMPLOYEE,
        approvalStage: "MANAGER_PENDING",
        requiresHrApproval: false,
        status: ApprovalStatus.PENDING,
      }).allowed
    ).toBe(false);

    // Requests raised by a Head escalate immediately to Admin
    const headEsc = shouldEscalateNewLeaveToHr({
      hasReportingManager: false,
      reportingManagerOnLeaveToday: false,
      isRequesterHead: true,
      totalDeductibleDays: 1,
      managerApprovalMaxDays: 3,
      requiresHrForBackdate: false,
      daysBack: 0,
      backdatedMaxDays: 7,
    });
    expect(headEsc.requiresHr).toBe(true);
    expect(headEsc.reasons).toContain("HEAD_REQUEST_REQUIRES_ADMIN");

    // Regularization self-approval blocked
    expect(
      canActorApproveRegularization({
        actorUserId: "u-1",
        actorEmployeeId: "emp-1",
        actorRole: Role.ADMIN,
        actorHrmRole: HrmRole.HR_ADMIN,
        requesterEmployeeId: "emp-1",
        requesterUserId: "u-1",
        approvalStage: "HR_PENDING",
        requiresHrApproval: true,
      }).allowed
    ).toBe(false);

    // Expense self-approval blocked & stage routing
    expect(
      canActorApproveExpense({
        actorEmployeeId: "emp-1",
        claimEmployeeId: "emp-1",
        actorHrmRole: "MANAGER",
        claimStatus: "PENDING_MANAGER",
        requiresStage3Hr: false,
      }).allowed
    ).toBe(false);

    expect(
      canActorApproveExpense({
        actorEmployeeId: "emp-sales-head",
        claimEmployeeId: "emp-karan",
        actorHrmRole: "MANAGER",
        claimStatus: "PENDING_MANAGER",
        requiresStage3Hr: false,
      })
    ).toEqual({ allowed: true, nextStatus: "PENDING_ACCOUNTS" });
  });

  it("validates password complexity, mobile normalization, and Admin TOTP 2FA", () => {
    expect(validatePasswordStrength("weak")).toContain("at least 8 characters");
    expect(validatePasswordStrength("Joyous123")).toContain("special character");
    expect(validatePasswordStrength("Joyous@123")).toBeNull();

    expect(normalizeLoginMobile("+91-9727590994")).toBe("9727590994");
    expect(normalizeLoginMobile("98250 11223")).toBe("9825011223");

    const secret = generateTotpSecret();
    const enc = encryptSecret(secret);
    expect(decryptSecret(enc)).toBe(secret);

    const counter = Math.floor(Date.now() / 1000 / 30);
    const code = generateTotpAt(secret, counter);
    expect(verifyTotpCode(secret, code)).toBe(true);
    expect(verifyTotpCode(secret, "000000")).toBe(false);
  });
});
