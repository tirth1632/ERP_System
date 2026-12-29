import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

const { mockCookieGet, mockAuth, mockPrisma } = vi.hoisted(() => ({
  mockCookieGet: vi.fn(),
  mockAuth: vi.fn(),
  mockPrisma: {
    user: {
      findUnique: vi.fn(),
      count: vi.fn(),
      update: vi.fn(),
      findFirst: vi.fn(),
    },
    employee: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      count: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    orgBranch: {
      count: vi.fn().mockResolvedValue(1),
      updateMany: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn(),
    },
    companyProfile: {
      findUnique: vi.fn().mockResolvedValue({ sessionTimeoutMinutes: 480 }),
    },
    portalRole: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    modulePermission: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    auditLog: {
      create: vi.fn().mockResolvedValue({}),
    },
    $transaction: vi.fn(),
  },
}));

vi.mock("next/headers", () => ({
  headers: vi.fn(async () => new Headers()),
  cookies: vi.fn(async () => ({ get: mockCookieGet })),
}));

vi.mock("next/navigation", () => ({
  redirect: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({
  auth: mockAuth,
}));

vi.mock("@/lib/prisma", () => ({
  prisma: mockPrisma,
}));

vi.mock("@/lib/audit", () => ({
  logAudit: vi.fn().mockResolvedValue(undefined),
}));

import { ApprovalStatus, HrmRole, PermissionLevel, Role } from "@prisma/client";
import { requireAdminOnlyApi, SessionUser } from "../src/lib/rbac";
import { signViewAsToken, verifyViewAsToken } from "../src/lib/view-as";
import { getDefaultMatrixForRole } from "../src/lib/rbac-matrix";
import { employeeScopeWhere, HrmActor, isManagerOrHr } from "../src/modules/hrm/rbac";
import { canActorApproveLeave } from "../src/modules/hrm/leave/rules";
import { canActorApproveRegularization } from "../src/modules/hrm/attendance/regularizations/rules";
import { canActorApproveExpense } from "../src/modules/hrm/expenses/calculations";
import {
  applyDraftOrgChanges,
  createTeamInSameRole,
  assignOrReplaceBranchHead,
  createOrAllocateOrgMember,
  deactivateHeadWithSuccessor,
  deleteOrgRole,
  manageOrgBranch,
  setBranchActingHead,
} from "../src/modules/settings/org-chart.service";

function makeSessionUser(roleCode: string, overrides: Partial<SessionUser> = {}): SessionUser {
  return {
    id: `u_${roleCode.toLowerCase()}`,
    name: `${roleCode} User`,
    email: `${roleCode.toLowerCase()}@joyousindustries.in`,
    phone: "9800000001",
    role: roleCode === "ADMIN" ? Role.SUPER_ADMIN : Role.SALES_EXECUTIVE,
    roleCode,
    roleName: roleCode,
    employeeId: `emp_${roleCode.toLowerCase()}`,
    empCode: `JI-${roleCode}`,
    departmentId: roleCode === "SALES_HEAD" ? "dept_sls" : "dept_plt",
    departmentName: roleCode === "SALES_HEAD" ? "Sales & Marketing" : "Plant & Production",
    mustChangePassword: false,
    twoFactorEnabled: false,
    sessionVersion: 1,
    matrix: getDefaultMatrixForRole(roleCode),
    isViewAsPreview: false,
    ...overrides,
  };
}

describe("Delete org role", () => {
  const admin = makeSessionUser("ADMIN");
  function setup() {
    const tx = {
      portalRole: {
        findUnique: vi.fn().mockResolvedValue({ code: "QA", isActive: true, isSystem: false }),
        update: vi.fn(),
        delete: vi.fn(),
      },
      orgBranch: { findMany: vi.fn().mockResolvedValue([{ id: "team" }]), deleteMany: vi.fn() },
      user: { count: vi.fn().mockResolvedValue(0) },
      employee: { count: vi.fn().mockResolvedValue(0) },
      auditLog: { create: vi.fn() },
    };
    mockPrisma.$transaction.mockImplementationOnce(fn => fn(tx));
    return tx;
  }

  it("prevents deleting the current admin role and rejects previews and non-admins", async () => {
    await expect(deleteOrgRole(admin, "ADMIN", [])).rejects.toThrow("own active role");
    await expect(deleteOrgRole({ ...admin, isViewAsPreview: true }, "QA", [])).rejects.toThrow("FORBIDDEN");
    await expect(deleteOrgRole(makeSessionUser("STORE_HEAD"), "QA", [])).rejects.toThrow("FORBIDDEN");
  });

  it("retires an unused built-in role without letting the role seeder recreate it", async () => {
    const tx = setup();
    tx.portalRole.findUnique.mockResolvedValue({ code: "STORE_HEAD", isSystem: true, isActive: true });
    await deleteOrgRole(admin, "STORE_HEAD", ["team"]);
    expect(tx.portalRole.update).toHaveBeenCalledWith({ where: { code: "STORE_HEAD" }, data: { isActive: false } });
    expect(tx.portalRole.delete).not.toHaveBeenCalled();
  });

  it.each(["user", "employee", "head", "changed teams"])("blocks deletion for %s", async reason => {
    const tx = setup();
    if (reason === "user" || reason === "employee") tx[reason].count.mockResolvedValue(1);
    if (reason === "head") tx.orgBranch.findMany.mockResolvedValue([{ id: "team", actingHeadEmployeeId: "assigned" }]);
    await expect(deleteOrgRole(admin, "QA", reason === "changed teams" ? [] : ["team"])).rejects.toThrow();
    expect(tx.orgBranch.deleteMany).not.toHaveBeenCalled();
    expect(tx.portalRole.delete).not.toHaveBeenCalled();
  });

  it("audits deletion and removes only the confirmed empty teams and role", async () => {
    const tx = setup();
    await deleteOrgRole(admin, "QA", ["team"]);
    expect(tx.auditLog.create).toHaveBeenCalledOnce();
    expect(tx.orgBranch.deleteMany).toHaveBeenCalledWith({ where: { headRoleCode: "QA", id: { in: ["team"] } } });
    expect(tx.portalRole.delete).toHaveBeenCalledWith({ where: { code: "QA" } });
  });
});

describe("Team membership and reporting lines", () => {
  const admin = makeSessionUser("ADMIN");
  const branch = { id: "sales", isActive: true, headEmployeeId: "head", headRoleCode: "SALES_HEAD" };

  it("rejects a stale reporting head before changing a login or employee", async () => {
    const tx = { orgBranch: { findMany: async () => [branch] }, user: { update: vi.fn() } };
    mockPrisma.$transaction.mockImplementationOnce(fn => fn(tx));
    await expect(applyDraftOrgChanges(admin, {
      reason: "Test move", changes: [{ employeeId: "member", branchId: "sales", reportingManagerId: "old" }],
    })).rejects.toThrow("reporting head changed");
    expect(tx.user.update).not.toHaveBeenCalled();
  });

  it("prevents a team head being added as a member of a new team", async () => {
    mockPrisma.orgBranch.findUnique.mockResolvedValueOnce({ ...branch, code: "SALES" }).mockResolvedValueOnce(null);
    mockPrisma.employee.findFirst.mockResolvedValueOnce(null);
    const tx = {
      orgBranch: { findFirst: async () => branch, create: vi.fn() },
      employee: { count: async () => 1 },
    };
    mockPrisma.$transaction.mockImplementationOnce(fn => fn(tx));
    await expect(createTeamInSameRole(admin, {
      sourceBranchId: "sales", memberEmployeeIds: ["head"],
    })).rejects.toThrow("heads or deputies");
    expect(tx.orgBranch.create).not.toHaveBeenCalled();
  });

  it("transfers the role and excludes the successor from their own reports", async () => {
    mockPrisma.user.findUnique.mockResolvedValueOnce({
      id: "old", roleCode: "SALES_HEAD", employee: { id: "head", reportingManagerId: "director" },
    });
    mockPrisma.orgBranch.findMany.mockResolvedValueOnce([branch]);
    const tx = {
      employee: {
        findFirst: async () => ({
          id: "next", reportingManagerId: "head", headOfBranches: [],
          user: { id: "login", isActive: true, roleCode: "EMPLOYEE" },
        }),
        updateMany: vi.fn(), update: vi.fn(),
      },
      orgBranch: { updateMany: vi.fn(), update: vi.fn() }, user: { update: vi.fn() },
    };
    mockPrisma.$transaction.mockImplementationOnce(fn => fn(tx));
    await deactivateHeadWithSuccessor(admin, { userId: "old", successorEmployeeId: "next", reason: "Handover" });
    expect(tx.employee.updateMany.mock.calls[0][0].where.id).toEqual({ not: "next" });
    expect(tx.employee.update.mock.calls[1][0].data).toMatchObject({ orgBranchId: "sales", reportingManagerId: "director" });
    expect(tx.user.update.mock.calls[0][0].data).toMatchObject({ orgBranchId: "sales", roleCode: "SALES_HEAD" });
  });
});

describe("Org Chart Admin-Only Guards", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCookieGet.mockReturnValue(undefined);
    mockPrisma.companyProfile.findUnique.mockResolvedValue({ sessionTimeoutMinutes: 480 });
    mockPrisma.portalRole.findMany.mockResolvedValue([]);
    mockPrisma.modulePermission.findMany.mockResolvedValue([]);
    mockPrisma.orgBranch.findMany.mockResolvedValue([]);
    mockPrisma.$transaction.mockImplementation(async (fn: (tx: typeof mockPrisma) => Promise<unknown>) =>
      fn(mockPrisma)
    );
  });

  it("allows active ADMIN and rejects all non-ADMIN roles with 403", async () => {
    mockAuth.mockResolvedValueOnce(null);
    const unauth = await requireAdminOnlyApi();
    expect(unauth.error).toBeInstanceOf(NextResponse);
    expect(unauth.error?.status).toBe(401);

    for (const nonAdmin of ["SALES_HEAD", "PRODUCTION_HEAD", "STORE_HEAD", "EMPLOYEE"]) {
      mockAuth.mockResolvedValueOnce({ user: { id: `u_${nonAdmin}`, sessionVersion: 1 } });
      mockPrisma.user.findUnique.mockResolvedValueOnce({
        id: `u_${nonAdmin}`,
        name: nonAdmin,
        email: `${nonAdmin.toLowerCase()}@joyousindustries.in`,
        phone: null,
        role: Role.SALES_EXECUTIVE,
        roleCode: nonAdmin,
        isActive: true,
        mustChangePassword: false,
        twoFactorEnabled: false,
        sessionVersion: 1,
        lastActivityAt: new Date(),
        lockedUntil: null,
        employee: { id: `e_${nonAdmin}`, empCode: "EMP", status: "ACTIVE", exitDate: null, departmentId: "dept_1", department: { name: "Sales" } },
      });
      const res = await requireAdminOnlyApi();
      expect(res.user).toBeNull();
      expect(res.error?.status).toBe(403);
    }

    mockAuth.mockResolvedValueOnce({ user: { id: "u_admin", sessionVersion: 1 } });
    mockPrisma.user.findUnique.mockResolvedValueOnce({
      id: "u_admin",
      name: "Admin User",
      email: "admin@joyousindustries.in",
      phone: null,
      role: Role.SUPER_ADMIN,
      roleCode: "ADMIN",
      isActive: true,
      mustChangePassword: false,
      twoFactorEnabled: false,
      sessionVersion: 1,
      lastActivityAt: new Date(),
      lockedUntil: null,
      employee: { id: "e_admin", empCode: "EMP01", status: "ACTIVE", exitDate: null, departmentId: null, department: null },
    });
    const ok = await requireAdminOnlyApi();
    expect(ok.error).toBeNull();
    expect(ok.user?.roleCode).toBe("ADMIN");
  });

  it("blocks Admin API access while Admin is in View-As read-only preview mode", async () => {
    const token = signViewAsToken({
      roleCode: "SALES_HEAD",
      startedById: "u_admin",
      exp: Date.now() + 60_000,
    });
    mockCookieGet.mockReturnValue({ value: token });
    mockAuth.mockResolvedValueOnce({ user: { id: "u_admin", sessionVersion: 1 } });
    mockPrisma.user.findUnique.mockResolvedValueOnce({
      id: "u_admin",
      name: "Admin User",
      email: "admin@joyousindustries.in",
      phone: null,
      role: Role.SUPER_ADMIN,
      roleCode: "ADMIN",
      isActive: true,
      mustChangePassword: false,
      twoFactorEnabled: false,
      sessionVersion: 1,
      lastActivityAt: new Date(),
      lockedUntil: null,
      employee: { id: "e_admin", empCode: "EMP01", status: "ACTIVE", exitDate: null, departmentId: null, department: null },
    });

    const res = await requireAdminOnlyApi();
    expect(res.user).toBeNull();
    expect(res.error?.status).toBe(403);
  });

  it("rejects non-Admin and preview Admin inside all Org Chart service mutations", async () => {
    const salesHead = makeSessionUser("SALES_HEAD");
    const previewAdmin = makeSessionUser("SALES_HEAD", { isViewAsPreview: true });

    for (const actor of [salesHead, previewAdmin]) {
      await expect(
        createOrAllocateOrgMember(actor, { branchId: "b1", roleCode: "EMPLOYEE" })
      ).rejects.toThrow("FORBIDDEN");
      await expect(
        assignOrReplaceBranchHead(actor, { branchId: "b1", headEmployeeId: "e1", reason: "test" })
      ).rejects.toThrow("FORBIDDEN");
      await expect(
        deactivateHeadWithSuccessor(actor, { userId: "u1", reason: "test" })
      ).rejects.toThrow("FORBIDDEN");
      await expect(
        manageOrgBranch(actor, { action: "CREATE", name: "QA" })
      ).rejects.toThrow("FORBIDDEN");
      await expect(
        setBranchActingHead(actor, { branchId: "b1", actingHeadEmployeeId: null, reason: "test" })
      ).rejects.toThrow("FORBIDDEN");
    }
  });

  it("blocks self-demotion and deactivating a Head without selecting a successor, plus protects last Admin", async () => {
    const admin = makeSessionUser("ADMIN", { id: "u_admin_1", employeeId: "emp_admin_1" });

    // Self deactivation blocked
    await expect(
      deactivateHeadWithSuccessor(admin, { userId: "u_admin_1", reason: "Leave" })
    ).rejects.toThrow("cannot deactivate your own");

    // Last active Admin protection
    mockPrisma.user.findUnique.mockResolvedValueOnce({
      id: "u_admin_2",
      roleCode: "ADMIN",
      isActive: true,
      employee: { id: "emp_admin_2" },
    });
    mockPrisma.user.count.mockResolvedValueOnce(1);
    await expect(
      deactivateHeadWithSuccessor(admin, { userId: "u_admin_2", reason: "Leave" })
    ).rejects.toThrow("Last active Admin protection");

    // Head with team blocked without successor
    mockPrisma.user.findUnique.mockResolvedValueOnce({
      id: "u_sales_head",
      roleCode: "SALES_HEAD",
      isActive: true,
      employee: { id: "emp_sales_head" },
    });
    mockPrisma.orgBranch.findMany.mockResolvedValueOnce([
      { id: "br_sales", headRoleCode: "SALES_HEAD", headEmployeeId: "emp_sales_head", employees: [{ id: "emp_1" }] },
    ]);
    mockPrisma.employee.count.mockResolvedValueOnce(3);
    await expect(
      deactivateHeadWithSuccessor(admin, { userId: "u_sales_head", reason: "Exit" })
    ).rejects.toThrow("SUCCESSOR_REQUIRED");

    // With successor chosen, team transfers cleanly and user is deactivated
    mockPrisma.user.findUnique.mockResolvedValueOnce({
      id: "u_sales_head",
      roleCode: "SALES_HEAD",
      isActive: true,
      employee: { id: "emp_sales_head" },
    });
    mockPrisma.orgBranch.findMany.mockResolvedValueOnce([
      { id: "br_sales", headRoleCode: "SALES_HEAD", headEmployeeId: "emp_sales_head", employees: [{ id: "emp_1" }] },
    ]);
    mockPrisma.employee.count.mockResolvedValueOnce(3);
    mockPrisma.employee.findFirst.mockResolvedValueOnce({
      id: "emp_successor", user: { id: "u_succ", roleCode: "EMPLOYEE", isActive: true }, headOfBranches: [],
    });

    const done = await deactivateHeadWithSuccessor(admin, {
      userId: "u_sales_head",
      successorEmployeeId: "emp_successor",
      reason: "Resigned, handover to successor",
    });
    expect(done.ok).toBe(true);
    expect(mockPrisma.employee.updateMany).toHaveBeenCalledWith({
      where: { reportingManagerId: "emp_sales_head", id: { not: "emp_successor" } },
      data: { reportingManagerId: "emp_successor" },
    });
    expect(mockPrisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "u_sales_head" },
        data: expect.objectContaining({ isActive: false }),
      })
    );
  });
});

describe("View-As Preview Signing & Verification", () => {
  it("verifies signed tokens and rejects tampered or expired payloads", () => {
    const valid = signViewAsToken({
      roleCode: "PRODUCTION_HEAD",
      targetName: "Mahesh Prajapati",
      startedById: "u_admin",
      exp: Date.now() + 60_000,
    });
    const decoded = verifyViewAsToken(valid);
    expect(decoded?.roleCode).toBe("PRODUCTION_HEAD");
    expect(decoded?.startedById).toBe("u_admin");

    // Tamper signature
    const [b64, sig] = valid.split(".");
    const tampered = `${b64}.${sig.slice(0, -2)}xx`;
    expect(verifyViewAsToken(tampered)).toBeNull();

    // Expired
    const expired = signViewAsToken({
      roleCode: "STORE_HEAD",
      startedById: "u_admin",
      exp: Date.now() - 1000,
    });
    expect(verifyViewAsToken(expired)).toBeNull();
  });
});

describe("Acting Head Delegation & Role Permission Matching", () => {
  it("routes Leave, Regularization & Stage 1 Expense approvals to Acting Head and reverts when ended", () => {
    // Active Acting Head (normally an EMPLOYEE in Sales acting for Sales Head emp_sh)
    const activeLeave = canActorApproveLeave({
      actorHrmRole: HrmRole.EMPLOYEE,
      actorEmployeeId: "emp_deputy",
      actorDepartmentId: "dept_sls",
      actorActingDepartmentIds: ["dept_sls"],
      actorActingForHeadIds: ["emp_sh"],
      targetEmployeeId: "emp_exec_1",
      targetManagerId: "emp_sh",
      targetDepartmentId: "dept_sls",
      targetHrmRole: HrmRole.EMPLOYEE,
      approvalStage: "MANAGER_PENDING",
      requiresHrApproval: false,
      status: ApprovalStatus.PENDING,
    });
    expect(activeLeave.allowed).toBe(true);

    // Same actor CANNOT approve own request even while Acting Head
    const selfLeave = canActorApproveLeave({
      actorHrmRole: HrmRole.EMPLOYEE,
      actorEmployeeId: "emp_deputy",
      actorDepartmentId: "dept_sls",
      actorActingDepartmentIds: ["dept_sls"],
      actorActingForHeadIds: ["emp_sh"],
      targetEmployeeId: "emp_deputy",
      targetManagerId: "emp_sh",
      targetDepartmentId: "dept_sls",
      targetHrmRole: HrmRole.EMPLOYEE,
      approvalStage: "MANAGER_PENDING",
      requiresHrApproval: false,
      status: ApprovalStatus.PENDING,
    });
    expect(selfLeave.allowed).toBe(false);

    // Once end date passes (no active acting arrays), normal Employee loses approval access
    const revertedLeave = canActorApproveLeave({
      actorHrmRole: HrmRole.EMPLOYEE,
      actorEmployeeId: "emp_deputy",
      actorDepartmentId: "dept_sls",
      actorActingDepartmentIds: [],
      actorActingForHeadIds: [],
      targetEmployeeId: "emp_exec_1",
      targetManagerId: "emp_sh",
      targetDepartmentId: "dept_sls",
      targetHrmRole: HrmRole.EMPLOYEE,
      approvalStage: "MANAGER_PENDING",
      requiresHrApproval: false,
      status: ApprovalStatus.PENDING,
    });
    expect(revertedLeave.allowed).toBe(false);

    // Regularization approval via Acting Head
    const activeReg = canActorApproveRegularization({
      actorUserId: "u_dep",
      actorEmployeeId: "emp_deputy",
      actorRole: "EMPLOYEE",
      actorHrmRole: HrmRole.EMPLOYEE,
      actorDepartmentId: "dept_sls",
      actorActingDepartmentIds: ["dept_sls"],
      actorActingForHeadIds: ["emp_sh"],
      requesterEmployeeId: "emp_exec_1",
      reportingManagerId: "emp_sh",
      requesterDepartmentId: "dept_sls",
      requesterHrmRole: HrmRole.EMPLOYEE,
      approvalStage: "MANAGER_PENDING",
      requiresHrApproval: false,
    });
    expect(activeReg.allowed).toBe(true);

    // Expense Stage 1 via Acting Head
    const activeExp = canActorApproveExpense({
      actorEmployeeId: "emp_deputy",
      claimEmployeeId: "emp_exec_1",
      actorHrmRole: HrmRole.EMPLOYEE,
      isActingHead: true,
      claimStatus: "PENDING_MANAGER",
      requiresStage3Hr: false,
    });
    expect(activeExp.allowed).toBe(true);
    expect(activeExp.nextStatus).toBe("PENDING_ACCOUNTS");

    const revertedExp = canActorApproveExpense({
      actorEmployeeId: "emp_deputy",
      claimEmployeeId: "emp_exec_1",
      actorHrmRole: HrmRole.EMPLOYEE,
      isActingHead: false,
      claimStatus: "PENDING_MANAGER",
      requiresStage3Hr: false,
    });
    expect(revertedExp.allowed).toBe(false);
  });

  it("expands HRM actor scope for Acting Head and preserves matrix role permissions", () => {
    const actingActor: HrmActor = {
      user: makeSessionUser("EMPLOYEE"),
      employeeId: "emp_deputy",
      hrmRole: HrmRole.EMPLOYEE,
      departmentId: "dept_sls",
      actingDepartmentIds: ["dept_sls"],
      actingForHeadEmployeeIds: ["emp_sh"],
    };
    expect(isManagerOrHr(actingActor)).toBe(true);
    const scope = employeeScopeWhere(actingActor);
    expect(JSON.stringify(scope)).toContain("emp_sh");
    expect(JSON.stringify(scope)).toContain("dept_sls");

    // Matrix consistency checks displayed in Node Side Panel
    const salesMatrix = getDefaultMatrixForRole("SALES_HEAD");
    expect(salesMatrix.crm.accessLevel).toBe(PermissionLevel.FULL);
    expect(salesMatrix.hrm_team_approvals.accessLevel).toBe(PermissionLevel.EDIT);
    expect(salesMatrix.hrm_admin_payroll.accessLevel).toBe(PermissionLevel.NONE);

    const storeMatrix = getDefaultMatrixForRole("STORE_HEAD");
    expect(storeMatrix.stock_inventory.accessLevel).toBe(PermissionLevel.FULL);
    expect(storeMatrix.purchase.accessLevel).toBe(PermissionLevel.FULL);
    expect(storeMatrix.production.accessLevel).toBe(PermissionLevel.VIEW);
    expect(storeMatrix.settings_admin.accessLevel).toBe(PermissionLevel.NONE);
  });
});
