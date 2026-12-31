import { ApprovalStatus, EmployeeStatus, HrmRole, Prisma, PrismaClient } from "@prisma/client";

import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import {
  hasPermission,
  invalidatePermissionMatrixCache,
  loadPermissionMatrixFromDb,
  SessionUser,
} from "@/lib/rbac";
import {
  getDefaultMatrixForRole,
  mapRoleCodeToHrmRole,
  mapRoleCodeToLegacyEnum,
  MODULE_DEFINITIONS,
  normalizeLoginMobile,
  normalizeRoleCode,
  SYSTEM_ROLE_CODES,
  SYSTEM_ROLE_LABELS,
} from "@/lib/rbac-matrix";

function formatPortalRoleDisplayName(roleCode: string, rawName?: string | null): string {
  const canonical = normalizeRoleCode(undefined, roleCode);
  if ((SYSTEM_ROLE_CODES as readonly string[]).includes(canonical)) {
    return rawName?.trim() || SYSTEM_ROLE_LABELS[canonical] || canonical;
  }
  const base =
    rawName?.trim() ||
    canonical
      .split("_")
      .map((w) => (w ? w.charAt(0) + w.slice(1).toLowerCase() : ""))
      .filter(Boolean)
      .join(" ");
  if (!base) return canonical;
  return /\bhead\b/i.test(base) ? base : `${base} Head`;
}
import { generateInviteToken, generateTempPassword } from "@/lib/security";
import { buildTableWorkbookXml } from "@/modules/hrm/payroll/pdf-zip";

export const DEFAULT_ORG_BRANCHES = [
  {
    code: "SALES",
    name: "Sales",
    colorHex: "#f59e0b",
    headRoleCode: "SALES_HEAD",
    deptCode: "SLS",
    sortOrder: 1,
    maxTeamSizeWarning: 12,
  },
  {
    code: "PRODUCTION",
    name: "Production",
    colorHex: "#6366f1",
    headRoleCode: "PRODUCTION_HEAD",
    deptCode: "PLT",
    sortOrder: 2,
    maxTeamSizeWarning: 12,
  },
  {
    code: "MANAGER",
    name: "Manager",
    colorHex: "#10b981",
    headRoleCode: "ADMIN",
    deptCode: "ACC",
    sortOrder: 3,
    maxTeamSizeWarning: 8,
  },
  {
    code: "STORE",
    name: "Store",
    colorHex: "#0ea5e9",
    headRoleCode: "STORE_HEAD",
    deptCode: "FLD",
    sortOrder: 4,
    maxTeamSizeWarning: 10,
  },
];

async function upsertDemoUserForEmp(
  client: PrismaClient,
  params: {
    empCode: string;
    email: string;
    roleCode: "ADMIN" | "SALES_HEAD" | "PRODUCTION_HEAD" | "STORE_HEAD" | "EMPLOYEE";
    passwordHash: string;
    orgBranchId: string | null;
  }
) {
  const emp = await client.employee.findUnique({
    where: { empCode: params.empCode },
    select: { id: true, fullName: true, phone: true, userId: true },
  });
  if (!emp) return null;

  const user = await client.user.upsert({
    where: { email: params.email },
    update: {
      roleCode: params.roleCode,
      role: mapRoleCodeToLegacyEnum(params.roleCode),
      orgBranchId: params.orgBranchId,
    },
    create: {
      name: emp.fullName,
      email: params.email,
      passwordHash: params.passwordHash,
      phone: emp.phone,
      mobileNormalized: normalizeLoginMobile(emp.phone),
      role: mapRoleCodeToLegacyEnum(params.roleCode),
      roleCode: params.roleCode,
      orgBranchId: params.orgBranchId,
      isActive: true,
    },
  });

  await client.employee.update({
    where: { id: emp.id },
    data: {
      userId: user.id,
      hrmRole: mapRoleCodeToHrmRole(params.roleCode),
      orgBranchId: params.orgBranchId,
    },
  });

  return { userId: user.id, employeeId: emp.id };
}

/**
 * Idempotent bootstrap: runs once when OrgBranch table is empty (or explicitly from prisma/seed.ts)
 * without overwriting manual rearrangements later.
 */
export async function ensureDefaultOrgBranchesAndDemoSetup(
  client: PrismaClient = prisma,
  options?: { forceResetDemoLayout?: boolean }
) {
  const count = await client.orgBranch.count();
  if (count > 0 && !options?.forceResetDemoLayout) {
    return;
  }

  const depts = await client.department.findMany({
    select: { id: true, code: true },
  });
  const deptByCode = new Map(depts.map((d) => [d.code, d.id]));
  const branchMap = new Map<string, string>();

  for (const spec of DEFAULT_ORG_BRANCHES) {
    const branch = await client.orgBranch.upsert({
      where: { code: spec.code },
      update: {
        name: spec.name,
        colorHex: spec.colorHex,
        headRoleCode: spec.headRoleCode,
        departmentId: spec.deptCode ? deptByCode.get(spec.deptCode) ?? null : null,
        sortOrder: spec.sortOrder,
        maxTeamSizeWarning: spec.maxTeamSizeWarning,
      },
      create: {
        code: spec.code,
        name: spec.name,
        colorHex: spec.colorHex,
        headRoleCode: spec.headRoleCode,
        departmentId: spec.deptCode ? deptByCode.get(spec.deptCode) ?? null : null,
        sortOrder: spec.sortOrder,
        maxTeamSizeWarning: spec.maxTeamSizeWarning,
        isActive: true,
      },
    });
    branchMap.set(spec.code, branch.id);
  }

  const salesBranchId = branchMap.get("SALES")!;
  const prodBranchId = branchMap.get("PRODUCTION")!;
  const mgrBranchId = branchMap.get("MANAGER")!;
  const storeBranchId = branchMap.get("STORE")!;

  const passwordHash = await bcrypt.hash("Joyous@123", 10);

  // 1. Root Admin: Rajesh Patel (JI-EMP-001) - keeps no branch so he sits on top ADMIN node
  const empAdmin = await upsertDemoUserForEmp(client, {
    empCode: "JI-EMP-001",
    email: "admin@joyousindustries.in",
    roleCode: "ADMIN",
    passwordHash,
    orgBranchId: null,
  });
  if (empAdmin) {
    await client.employee.update({
      where: { id: empAdmin.employeeId },
      data: { reportingManagerId: null, orgBranchId: null },
    });
  }

  // 2. Branch Heads
  const salesHead = await upsertDemoUserForEmp(client, {
    empCode: "JI-EMP-002",
    email: "manager@joyousindustries.in",
    roleCode: "SALES_HEAD",
    passwordHash,
    orgBranchId: salesBranchId,
  });
  const prodHead = await upsertDemoUserForEmp(client, {
    empCode: "JI-EMP-006",
    email: "mahesh.p@joyousindustries.in",
    roleCode: "PRODUCTION_HEAD",
    passwordHash,
    orgBranchId: prodBranchId,
  });
  const mgrHead = await upsertDemoUserForEmp(client, {
    empCode: "JI-EMP-018",
    email: "kinjal.b@joyousindustries.in",
    roleCode: "ADMIN",
    passwordHash,
    orgBranchId: mgrBranchId,
  });
  const storeHead = await upsertDemoUserForEmp(client, {
    empCode: "JI-EMP-020",
    email: "chirag.m@joyousindustries.in",
    roleCode: "STORE_HEAD",
    passwordHash,
    orgBranchId: storeBranchId,
  });

  if (salesHead) {
    await client.orgBranch.update({
      where: { id: salesBranchId },
      data: { headEmployeeId: salesHead.employeeId },
    });
    if (empAdmin) {
      await client.employee.update({
        where: { id: salesHead.employeeId },
        data: { reportingManagerId: empAdmin.employeeId },
      });
    }
  }
  if (prodHead) {
    await client.orgBranch.update({
      where: { id: prodBranchId },
      data: { headEmployeeId: prodHead.employeeId },
    });
    if (empAdmin) {
      await client.employee.update({
        where: { id: prodHead.employeeId },
        data: { reportingManagerId: empAdmin.employeeId },
      });
    }
  }
  if (mgrHead) {
    await client.orgBranch.update({
      where: { id: mgrBranchId },
      data: { headEmployeeId: mgrHead.employeeId },
    });
    if (empAdmin) {
      await client.employee.update({
        where: { id: mgrHead.employeeId },
        data: { reportingManagerId: empAdmin.employeeId },
      });
    }
  }
  if (storeHead) {
    await client.orgBranch.update({
      where: { id: storeBranchId },
      data: { headEmployeeId: storeHead.employeeId },
    });
    if (empAdmin) {
      await client.employee.update({
        where: { id: storeHead.employeeId },
        data: { reportingManagerId: empAdmin.employeeId },
      });
    }
  }

  // 3. Sales Executives (3): Karan, Priya, Siddharth
  for (const [empCode, email] of [
    ["JI-EMP-003", "exec@joyousindustries.in"],
    ["JI-EMP-004", "exec2@joyousindustries.in"],
    ["JI-EMP-016", "siddharth.t@joyousindustries.in"],
  ] as const) {
    const res = await upsertDemoUserForEmp(client, {
      empCode,
      email,
      roleCode: "EMPLOYEE",
      passwordHash,
      orgBranchId: salesBranchId,
    });
    if (res && salesHead) {
      await client.employee.update({
        where: { id: res.employeeId },
        data: { reportingManagerId: salesHead.employeeId, orgBranchId: salesBranchId },
      });
    }
  }

  // 4. Production Executives (4): Suresh, Ramesh, Dinesh, Mukesh
  for (const [empCode, email] of [
    ["JI-EMP-007", "suresh.t@joyousindustries.in"],
    ["JI-EMP-008", "ramesh.s@joyousindustries.in"],
    ["JI-EMP-009", "dinesh.v@joyousindustries.in"],
    ["JI-EMP-010", "mukesh.r@joyousindustries.in"],
  ] as const) {
    const res = await upsertDemoUserForEmp(client, {
      empCode,
      email,
      roleCode: "EMPLOYEE",
      passwordHash,
      orgBranchId: prodBranchId,
    });
    if (res && prodHead) {
      await client.employee.update({
        where: { id: res.employeeId },
        data: { reportingManagerId: prodHead.employeeId, orgBranchId: prodBranchId },
      });
    }
  }

  // 5. Store Executives (2): Yash, Manish
  for (const [empCode, email] of [
    ["JI-EMP-021", "yash.k@joyousindustries.in"],
    ["JI-EMP-024", "manish.d@joyousindustries.in"],
  ] as const) {
    const res = await upsertDemoUserForEmp(client, {
      empCode,
      email,
      roleCode: "EMPLOYEE",
      passwordHash,
      orgBranchId: storeBranchId,
    });
    if (res && storeHead) {
      await client.employee.update({
        where: { id: res.employeeId },
        data: { reportingManagerId: storeHead.employeeId, orgBranchId: storeBranchId },
      });
    }
  }

  // 6. Manager branch second person (2 total in Manager branch: Kinjal + Amit)
  const mgrMember = await upsertDemoUserForEmp(client, {
    empCode: "JI-EMP-005",
    email: "viewer@joyousindustries.in",
    roleCode: "EMPLOYEE",
    passwordHash,
    orgBranchId: mgrBranchId,
  });
  if (mgrMember && mgrHead) {
    await client.employee.update({
      where: { id: mgrMember.employeeId },
      data: { reportingManagerId: mgrHead.employeeId, orgBranchId: mgrBranchId },
    });
  }

  // 7. Top Unallocated Strip (5+ people: 3 with login, 2+ with No login yet)
  for (const [empCode, email] of [
    ["JI-EMP-017", "riddhi.p@joyousindustries.in"],
    ["JI-EMP-011", "bhavin.g@joyousindustries.in"],
    ["JI-EMP-014", "pravin.c@joyousindustries.in"],
  ] as const) {
    const res = await upsertDemoUserForEmp(client, {
      empCode,
      email,
      roleCode: "EMPLOYEE",
      passwordHash,
      orgBranchId: null,
    });
    if (res) {
      await client.employee.update({
        where: { id: res.employeeId },
        data: { orgBranchId: null, reportingManagerId: null },
      });
    }
  }

  // Unallocated without portal login ("No login" badge)
  for (const empCode of ["JI-EMP-015", "JI-EMP-019", "JI-EMP-026"]) {
    const e = await client.employee.findUnique({ where: { empCode }, select: { id: true } });
    if (e) {
      await client.employee.update({
        where: { id: e.id },
        data: { orgBranchId: null, reportingManagerId: null },
      });
    }
  }

  // 8. Branch-level "Unallocated in <branch>" examples (in Production & Store without reporting Head yet)
  for (const [empCode, branchId] of [
    ["JI-EMP-012", prodBranchId],
    ["JI-EMP-013", prodBranchId],
    ["JI-EMP-022", storeBranchId],
    ["JI-EMP-023", storeBranchId],
  ] as const) {
    const e = await client.employee.findUnique({ where: { empCode }, select: { id: true } });
    if (e) {
      await client.employee.update({
        where: { id: e.id },
        data: { orgBranchId: branchId, reportingManagerId: null },
      });
    }
  }
}

export interface OrgPersonDTO {
  nodeKey: string; // "user:<id>" or "emp:<id>"
  userId: string | null;
  employeeId: string | null;
  empCode: string | null;
  name: string;
  email: string;
  phone: string | null;
  designation: string;
  roleCode: string | null;
  roleName: string;
  hrmRole: string;
  departmentId: string | null;
  departmentName: string | null;
  orgBranchId: string | null;
  reportingManagerId: string | null;
  reportingManagerName: string | null;
  isDeputyHead: boolean;
  isActiveUser: boolean;
  employeeStatus: string | null;
  portalStatus: "ACTIVE" | "INVITED" | "DEACTIVATED" | "NO_LOGIN";
  lastLoginAt: string | null;
  userCreatedAt: string | null;
  mustChangePassword: boolean;
  twoFactorEnabled: boolean;
  inviteExpiresAt: string | null;
  lastAccessReviewedAt: string | null;
  isAdminRoot: boolean;
  allocationBucket:
    | "ADMIN_ROOT"
    | "BRANCH_HEAD"
    | "BRANCH_TEAM"
    | "BRANCH_UNALLOCATED"
    | "GLOBAL_UNALLOCATED";
}

export async function getOrgChartWorkspace(actor: SessionUser) {
  if (actor.roleCode !== "ADMIN" || actor.isViewAsPreview) {
    throw new Error("FORBIDDEN");
  }

  if(!actor.company||actor.company==="main")await ensureDefaultOrgBranchesAndDemoSetup(prisma);

  const [
    branches,
    users,
    unlinkedEmployees,
    departments,
    matrixData,
    latestReview,
    upcomingLeaves,
    recentLogs,
  ] = await Promise.all([
    prisma.orgBranch.findMany({
      include: {
        department: { select: { id: true, name: true, code: true } },
        headEmployee: { select: { id: true, fullName: true, empCode: true } },
        deputyEmployee: { select: { id: true, fullName: true, empCode: true } },
        actingHeadEmployee: { select: { id: true, fullName: true, empCode: true } },
      },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    }),
    prisma.user.findMany({
      include: {
        employee: {
          select: {
            id: true,
            empCode: true,
            fullName: true,
            designation: true,
            status: true,
            hrmRole: true,
            departmentId: true,
            orgBranchId: true,
            reportingManagerId: true,
            isDeputyHead: true,
            exitDate: true,
            department: { select: { id: true, name: true } },
            reportingManager: { select: { id: true, fullName: true } },
          },
        },
      },
      orderBy: [{ name: "asc" }],
    }),
    prisma.employee.findMany({
      where: { userId: null, deletedAt: null },
      include: {
        department: { select: { id: true, name: true } },
        reportingManager: { select: { id: true, fullName: true } },
      },
      orderBy: [{ empCode: "asc" }],
    }),
    prisma.department.findMany({
      where: { isActive: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true, code: true },
    }),
    loadPermissionMatrixFromDb(),
    prisma.accessReview.findFirst({
      orderBy: { reviewedAt: "desc" },
      include: { reviewedBy: { select: { name: true } } },
    }),
    prisma.leaveRequest.findMany({
      where: {
        deletedAt: null,
        status: { in: [ApprovalStatus.APPROVED, ApprovalStatus.PENDING] },
        toDate: { gte: new Date(Date.now() - 86_400_000) },
      },
      select: {
        employeeId: true,
        fromDate: true,
        toDate: true,
        status: true,
        policy: { select: { name: true } },
      },
    }),
    prisma.auditLog.findMany({
      include: { actor: { select: { name: true, email: true } } },
      orderBy: { createdAt: "desc" },
      take: 200,
    }),
  ]);

  const branchById = new Map(branches.map((b) => [b.id, b]));
  const headEmpIds = new Set(branches.map((b) => b.headEmployeeId).filter(Boolean) as string[]);

  const people: OrgPersonDTO[] = [];

  for (const u of users) {
    const emp = u.employee;
    const effRole = normalizeRoleCode(u.role, u.roleCode);
    const branchId = emp?.orgBranchId ?? u.orgBranchId ?? null;
    const branch = branchId ? branchById.get(branchId) : undefined;
    const isInvited = u.isActive && !u.lastLoginAt && (u.mustChangePassword || Boolean(u.inviteTokenHash));
    const portalStatus: OrgPersonDTO["portalStatus"] = !u.isActive
      ? "DEACTIVATED"
      : isInvited
      ? "INVITED"
      : "ACTIVE";

    const isHead = Boolean(emp?.id && headEmpIds.has(emp.id));
    const isAdminRoot =
      u.isActive &&
      effRole === "ADMIN" &&
      !isHead &&
      (!branchId || branch?.headRoleCode === "ADMIN" || !branch?.headEmployeeId);

    let allocationBucket: OrgPersonDTO["allocationBucket"] = "GLOBAL_UNALLOCATED";
    if (isAdminRoot) {
      allocationBucket = "ADMIN_ROOT";
    } else if (isHead) {
      allocationBucket = "BRANCH_HEAD";
    } else if (branch && branch.isActive) {
      if (!branch.headEmployeeId) {
        // Branch exists but has no Head yet
        allocationBucket = emp?.reportingManagerId ? "BRANCH_UNALLOCATED" : "GLOBAL_UNALLOCATED";
      } else if (emp?.reportingManagerId) {
        allocationBucket = "BRANCH_TEAM";
      } else {
        allocationBucket = "BRANCH_UNALLOCATED";
      }
    } else if (!u.isActive) {
      allocationBucket = branch ? "BRANCH_TEAM" : "GLOBAL_UNALLOCATED";
    } else {
      allocationBucket = "GLOBAL_UNALLOCATED";
    }

    people.push({
      nodeKey: `user:${u.id}`,
      userId: u.id,
      employeeId: emp?.id ?? null,
      empCode: emp?.empCode ?? null,
      name: emp?.fullName ?? u.name,
      email: u.email,
      phone: u.phone ?? null,
      designation: emp?.designation ?? (matrixData.roleNames.get(effRole) ?? effRole),
      roleCode: effRole,
      roleName: formatPortalRoleDisplayName(
        effRole,
        matrixData.roleNames.get(effRole) ?? SYSTEM_ROLE_LABELS[effRole] ?? effRole
      ),
      hrmRole: emp?.hrmRole ?? mapRoleCodeToHrmRole(effRole),
      departmentId: emp?.departmentId ?? null,
      departmentName: emp?.department?.name ?? null,
      orgBranchId: branchId,
      reportingManagerId: emp?.reportingManagerId ?? null,
      reportingManagerName: emp?.reportingManager?.fullName ?? null,
      isDeputyHead: Boolean(emp?.isDeputyHead || (branch?.deputyEmployeeId && branch.deputyEmployeeId === emp?.id)),
      isActiveUser: u.isActive,
      employeeStatus: emp?.status ?? null,
      portalStatus,
      lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
      userCreatedAt: u.createdAt.toISOString(),
      mustChangePassword: u.mustChangePassword,
      twoFactorEnabled: u.twoFactorEnabled,
      inviteExpiresAt: u.inviteExpiresAt?.toISOString() ?? null,
      lastAccessReviewedAt: u.lastAccessReviewedAt?.toISOString() ?? null,
      isAdminRoot,
      allocationBucket,
    });
  }

  for (const emp of unlinkedEmployees) {
    const branch = emp.orgBranchId ? branchById.get(emp.orgBranchId) : undefined;
    let allocationBucket: OrgPersonDTO["allocationBucket"] = "GLOBAL_UNALLOCATED";
    if (emp.status !== EmployeeStatus.EXITED) {
      if (branch && branch.isActive) {
        if (!branch.headEmployeeId) {
          allocationBucket = "GLOBAL_UNALLOCATED";
        } else if (emp.reportingManagerId) {
          allocationBucket = "BRANCH_TEAM";
        } else {
          allocationBucket = "BRANCH_UNALLOCATED";
        }
      } else {
        allocationBucket = "GLOBAL_UNALLOCATED";
      }
    }

    people.push({
      nodeKey: `emp:${emp.id}`,
      userId: null,
      employeeId: emp.id,
      empCode: emp.empCode,
      name: emp.fullName,
      email: emp.email,
      phone: emp.phone,
      designation: emp.designation,
      roleCode: null,
      roleName: "No Portal Login",
      hrmRole: emp.hrmRole,
      departmentId: emp.departmentId,
      departmentName: emp.department?.name ?? null,
      orgBranchId: emp.orgBranchId,
      reportingManagerId: emp.reportingManagerId,
      reportingManagerName: emp.reportingManager?.fullName ?? null,
      isDeputyHead: emp.isDeputyHead,
      isActiveUser: false,
      employeeStatus: emp.status,
      portalStatus: emp.status === EmployeeStatus.EXITED ? "DEACTIVATED" : "NO_LOGIN",
      lastLoginAt: null,
      userCreatedAt: null,
      mustChangePassword: false,
      twoFactorEnabled: false,
      inviteExpiresAt: null,
      lastAccessReviewedAt: null,
      isAdminRoot: false,
      allocationBucket,
    });
  }

  const nowMs = Date.now();
  const thirtyDaysMs = 30 * 86_400_000;
  const sevenDaysMs = 7 * 86_400_000;

  const userRows = people.filter((p) => Boolean(p.userId));
  const activeUsers = userRows.filter((p) => p.isActiveUser);
  const invitedNeverLoggedIn = userRows.filter((p) => p.portalStatus === "INVITED");
  const inactive30Days = activeUsers.filter(
    (p) => p.lastLoginAt && nowMs - new Date(p.lastLoginAt).getTime() > thirtyDaysMs
  );
  const unallocatedTop = people.filter(
    (p) => p.allocationBucket === "GLOBAL_UNALLOCATED" && p.employeeStatus !== "EXITED"
  );
  const vacantBranches = branches.filter((b) => b.isActive && !b.isHidden && !b.headEmployeeId);
  const activeAdmins = activeUsers.filter((p) => p.roleCode === "ADMIN");

  const staleInvites7d = userRows.filter(
    (p) =>
      p.isActiveUser &&
      !p.lastLoginAt &&
      p.userCreatedAt &&
      nowMs - new Date(p.userCreatedAt).getTime() > sevenDaysMs
  );

  const exitedActiveLogins = userRows.filter(
    (p) => p.isActiveUser && p.employeeStatus === "EXITED"
  );

  const oversizedTeams = branches
    .filter((b) => b.isActive && !b.isHidden && b.headEmployeeId)
    .map((b) => {
      const teamCount = people.filter(
        (p) =>
          p.orgBranchId === b.id &&
          p.employeeId !== b.headEmployeeId &&
          p.allocationBucket === "BRANCH_TEAM"
      ).length;
      return { branchId: b.id, branchName: b.name, teamCount, limit: b.maxTeamSizeWarning };
    })
    .filter((x) => x.teamCount > x.limit);

  // Acting head suggestions from approved/pending Head leaves
  const headEmployeeList = branches
    .filter((b) => b.headEmployeeId)
    .map((b) => ({ branchId: b.id, branchName: b.name, headEmployeeId: b.headEmployeeId! }));
  const actingSuggestions = upcomingLeaves
    .filter((lr) => headEmployeeList.some((h) => h.headEmployeeId === lr.employeeId))
    .map((lr) => {
      const br = headEmployeeList.find((h) => h.headEmployeeId === lr.employeeId)!;
      return {
        branchId: br.branchId,
        branchName: br.branchName,
        headEmployeeId: lr.employeeId,
        fromDate: lr.fromDate.toISOString().slice(0, 10),
        toDate: lr.toDate.toISOString().slice(0, 10),
        status: lr.status,
        policyName: lr.policy.name,
      };
    });

  // Live Role Permission Matrix serialization
  const seenRoleCodes = new Set<string>();
  const roles: Array<{ code: string; name: string }> = [];
  for (const [code, name] of matrixData.roleNames.entries()) {
    const canonical = normalizeRoleCode(undefined, code);
    if (seenRoleCodes.has(canonical)) continue;
    seenRoleCodes.add(canonical);
    roles.push({
      code: canonical,
      name: formatPortalRoleDisplayName(canonical, matrixData.roleNames.get(canonical) ?? name),
    });
  }

  const matrixByRole: Record<
    string,
    Array<{
      moduleKey: string;
      moduleLabel: string;
      accessLevel: string;
      scope: string;
      notes: string | null;
      constraintsJson: Record<string, unknown> | null;
    }>
  > = {};
  for (const r of roles) {
    const map = matrixData.byRole.get(r.code) ?? getDefaultMatrixForRole(r.code);
    matrixByRole[r.code] = MODULE_DEFINITIONS.map((m) => ({
      moduleKey: m.key,
      moduleLabel: map[m.key]?.moduleLabel ?? m.label,
      accessLevel: map[m.key]?.accessLevel ?? "NONE",
      scope: map[m.key]?.scope ?? "OWN",
      notes: map[m.key]?.notes ?? null,
      constraintsJson: map[m.key]?.constraintsJson ?? null,
    }));
  }

  // Group audit logs by entityId for quick node timeline lookup
  const auditByEntity: Record<
    string,
    Array<{
      id: string;
      action: string;
      entityType: string;
      before: unknown;
      after: unknown;
      actorName: string;
      createdAt: string;
    }>
  > = {};
  for (const log of recentLogs) {
    const arr = (auditByEntity[log.entityId] ??= []);
    if (arr.length < 12) {
      arr.push({
        id: log.id,
        action: log.action,
        entityType: log.entityType,
        before: log.before,
        after: log.after,
        actorName: log.actor?.name ?? "System",
        createdAt: log.createdAt.toISOString(),
      });
    }
  }

  return {
    branches: branches.map((b) => ({
      ...b,
      actingFrom: b.actingFrom?.toISOString().slice(0, 10) ?? null,
      actingTo: b.actingTo?.toISOString().slice(0, 10) ?? null,
    })),
    people,
    departments,
    roles,
    summary: {
      totalUsers: userRows.length,
      active: activeUsers.length,
      invited: invitedNeverLoggedIn.length,
      unallocated: unallocatedTop.length,
      vacantHeads: vacantBranches.length,
      inactive30Days: inactive30Days.length,
      noLoginEmployees: people.filter((p) => p.portalStatus === "NO_LOGIN").length,
    },
    alerts: {
      vacantBranches: vacantBranches.map((b) => ({ id: b.id, name: b.name })),
      oversizedTeams,
      adminCount: activeAdmins.length,
      onlyOneAdmin: activeAdmins.length <= 1,
      tooManyAdmins: activeAdmins.length > 3,
      staleInvites7d: staleInvites7d.map((u) => ({ id: u.userId!, name: u.name, email: u.email })),
      exitedActiveLogins: exitedActiveLogins.map((u) => ({
        userId: u.userId!,
        employeeId: u.employeeId,
        name: u.name,
        email: u.email,
      })),
    },
    actingSuggestions,
    accessReviewStatus: {
      lastReviewedAt: latestReview?.reviewedAt.toISOString() ?? null,
      lastReviewedBy: latestReview?.reviewedBy?.name ?? null,
      nextDueAt: latestReview?.nextDueAt.toISOString() ?? null,
      isDue: !latestReview || latestReview.nextDueAt.getTime() <= nowMs,
    },
    matrixByRole,
    auditByEntity,
  };
}

export async function createOrAllocateOrgMember(
  actor: SessionUser,
  input: {
    userId?: string | null;
    employeeId?: string | null;
    branchId?: string | null;
    reportingHeadEmployeeId?: string | null;
    roleCode?: string;
    asDeputy?: boolean;
    createLogin?: boolean;
    name?: string;
    email?: string;
    phone?: string | null;
    designation?: string;
    authMode?: "INVITE_LINK" | "TEMP_PASSWORD";
    reason?: string;
    displacedHeadAction?: {
      mode: "MOVE_UNALLOCATED" | "REASSIGN" | "DOWNGRADE_TO_EMPLOYEE";
      branchId?: string | null;
      roleCode?: string;
    };
  },
  request?: Request
) {
  if (actor.roleCode !== "ADMIN" || actor.isViewAsPreview) throw new Error("FORBIDDEN");

  const branch = input.branchId
    ? await prisma.orgBranch.findUnique({ where: { id: input.branchId } })
    : null;

  if (input.branchId && (!branch || !branch.isActive || branch.isHidden)) {
    throw new Error("Choose an active, visible section.");
  }
  if (input.employeeId && input.reportingHeadEmployeeId === input.employeeId) {
    throw new Error("An employee cannot report to themselves.");
  }
  if (input.roleCode && !(await prisma.portalRole.findFirst({
    where: { code: normalizeRoleCode(undefined, input.roleCode), isActive: true },
    select: { code: true },
  }))) throw new Error("This role is no longer available. Refresh the chart.");
  let targetUserId = input.userId ?? null;
  let targetEmpId = input.employeeId ?? null;
  let generatedInvitePath: string | null = null;
  let generatedTempPassword: string | null = null;

  if (targetUserId) {
    const existingUser = await prisma.user.findUnique({
      where: { id: targetUserId },
      select: { id: true, roleCode: true, isActive: true, orgBranchId: true, employee: { select: { id: true } } },
    });
    if (!existingUser) throw new Error("User not found.");
    if (targetEmpId && existingUser.employee?.id !== targetEmpId) throw new Error("The employee and login do not match.");
    targetEmpId = targetEmpId ?? existingUser.employee?.id ?? null;

    if (input.roleCode && existingUser.id === actor.id && normalizeRoleCode(undefined, input.roleCode) !== existingUser.roleCode) {
      throw new Error("You cannot change your own role.");
    }
    if (
      existingUser.roleCode === "ADMIN" &&
      existingUser.isActive &&
      input.roleCode &&
      normalizeRoleCode(undefined, input.roleCode) !== "ADMIN"
    ) {
      const admins = await prisma.user.count({ where: { roleCode: "ADMIN", isActive: true } });
      if (admins <= 1) {
        throw new Error("Last active Admin protection: cannot demote the last active Admin.");
      }
    }
  }

  if (targetEmpId && !targetUserId) {
    const person = await prisma.employee.findFirst({
      where: { id: targetEmpId, deletedAt: null }, select: { userId: true },
    });
    if (!person || person.userId) throw new Error("Employee details changed. Refresh the chart before continuing.");
  }
  // Create new User (and optionally Employee) if requested
  if (!targetUserId && input.createLogin) {
    if (!input.name?.trim() || !input.email?.trim()) {
      throw new Error("Name and work email are required to create a login.");
    }
    const email = input.email.trim().toLowerCase();
    const dup = await prisma.user.findUnique({ where: { email } });
    if (dup) throw new Error(`Email ${email} already has a portal user.`);

    const roleCode = normalizeRoleCode(undefined, input.roleCode || "EMPLOYEE");
    const mode = input.authMode ?? "INVITE_LINK";
    let inviteTokenHash: string | null = null;
    let inviteExpiresAt: Date | null = null;
    let rawPwd: string;

    if (mode === "INVITE_LINK") {
      const inv = generateInviteToken();
      inviteTokenHash = inv.tokenHash;
      inviteExpiresAt = new Date(Date.now() + 72 * 3600_000);
      generatedInvitePath = `/set-password?token=${inv.token}`;
      rawPwd = generateTempPassword();
    } else {
      generatedTempPassword = generateTempPassword();
      rawPwd = generatedTempPassword;
    }

    const passwordHash = await bcrypt.hash(rawPwd, 10);
    const createdUser = await prisma.user.create({
      data: {
        name: input.name.trim(),
        email,
        passwordHash,
        phone: input.phone?.trim() || null,
        mobileNormalized: input.phone ? normalizeLoginMobile(input.phone) : null,
        role: mapRoleCodeToLegacyEnum(roleCode),
        roleCode,
        orgBranchId: branch?.id ?? null,
        isActive: true,
        mustChangePassword: true,
        inviteTokenHash,
        inviteExpiresAt,
      },
    });
    targetUserId = createdUser.id;

    if (!targetEmpId) {
      // Create minimal linked Employee record so Org Chart hierarchy & approvals stay cohesive
      const empCount = await prisma.employee.count();
      let empCode = `JI-EMP-${String(empCount + 1).padStart(3, "0")}`;
      while (await prisma.employee.findUnique({ where: { empCode } })) {
        empCode = `JI-EMP-${Math.floor(100 + Math.random() * 900)}`;
      }
      const [firstName, ...rest] = input.name.trim().split(/\s+/);
      const lastName = rest.join(" ") || "-";
      const createdEmp = await prisma.employee.create({
        data: {
          empCode,
          userId: createdUser.id,
          firstName,
          lastName,
          fullName: input.name.trim(),
          email,
          phone: input.phone?.trim() || "+91-9000000000",
          designation: input.designation?.trim() || "Executive",
          departmentId: branch?.departmentId ?? null,
          orgBranchId: branch?.id ?? null,
          reportingManagerId:
            input.reportingHeadEmployeeId ?? branch?.headEmployeeId ?? null,
          hrmRole: mapRoleCodeToHrmRole(roleCode),
          isDeputyHead: Boolean(input.asDeputy),
          joiningDate: new Date(),
        },
      });
      targetEmpId = createdEmp.id;
    }
  }

  // Apply branch + reporting + role allocation in transaction
  const resolvedRole = input.roleCode ? normalizeRoleCode(undefined, input.roleCode) : undefined;
  const ledBranch = targetEmpId
    ? await prisma.orgBranch.findFirst({
        where: { headEmployeeId: targetEmpId },
        select: { id: true, headRoleCode: true },
      })
    : null;
  // If a branch Head is removed from their Head role (e.g. set to EMPLOYEE with no reporting manager / section)
  // and not allocated to any other role/branch, move them to Unallocated.
  const moveDemotedHeadToUnallocated = Boolean(
    ledBranch &&
      (!branch ||
        (ledBranch.id === branch.id &&
          resolvedRole === "EMPLOYEE" &&
          !input.reportingHeadEmployeeId &&
          !input.asDeputy))
  );
  const effectiveBranch = moveDemotedHeadToUnallocated ? null : branch;
  const currentBranchHead = effectiveBranch?.headEmployeeId
    ? await prisma.employee.findUnique({
        where: { id: effectiveBranch.headEmployeeId },
        select: { id: true, orgBranchId: true, user: { select: { roleCode: true } } },
      })
    : null;
  const canPromoteOverPlaceholderHead = Boolean(
    effectiveBranch &&
      currentBranchHead &&
      currentBranchHead.id !== targetEmpId &&
      (currentBranchHead.orgBranchId !== effectiveBranch.id ||
        (currentBranchHead.user?.roleCode ?? "EMPLOYEE") !== effectiveBranch.headRoleCode)
  );
  const promoteAsBranchHead = Boolean(
    targetEmpId &&
      effectiveBranch &&
      !input.asDeputy &&
      resolvedRole &&
      resolvedRole === effectiveBranch.headRoleCode &&
      resolvedRole !== "EMPLOYEE" &&
      resolvedRole !== "ADMIN" &&
      (!effectiveBranch.headEmployeeId ||
        canPromoteOverPlaceholderHead ||
        (Boolean(input.displacedHeadAction) && effectiveBranch.headEmployeeId !== targetEmpId))
  );
  const rootAdminForHead = promoteAsBranchHead
    ? await prisma.employee.findFirst({
        where: { user: { roleCode: "ADMIN", isActive: true }, deletedAt: null },
        select: { id: true },
        orderBy: { empCode: "asc" },
      })
    : null;
  const resolvedHeadId = moveDemotedHeadToUnallocated
    ? null
    : promoteAsBranchHead
    ? rootAdminForHead && rootAdminForHead.id !== targetEmpId
      ? rootAdminForHead.id
      : null
    : input.reportingHeadEmployeeId ||
      (effectiveBranch?.headEmployeeId && effectiveBranch.headEmployeeId !== targetEmpId
        ? effectiveBranch.headEmployeeId
        : null);

  await prisma.$transaction(async (tx) => {
    if (targetUserId) {
      const beforeUser = await tx.user.findUnique({
        where: { id: targetUserId },
        select: { roleCode: true, orgBranchId: true },
      });
      const roleChanged = Boolean(resolvedRole && beforeUser && beforeUser.roleCode !== resolvedRole);
      await tx.user.update({
        where: { id: targetUserId },
        data: {
          orgBranchId: effectiveBranch ? effectiveBranch.id : null,
          ...(resolvedRole
            ? {
                roleCode: resolvedRole,
                role: mapRoleCodeToLegacyEnum(resolvedRole),
              }
            : {}),
          ...(roleChanged ? { sessionVersion: { increment: 1 } } : {}),
        },
      });
    }

    if (targetEmpId) {
      if (ledBranch && (ledBranch.id !== effectiveBranch?.id || resolvedRole === "EMPLOYEE")) {
        await tx.employee.updateMany({
          where: { orgBranchId: ledBranch.id, reportingManagerId: targetEmpId },
          data: { reportingManagerId: null },
        });
      }
      // Remove person as Head/Deputy from any branch they are leaving (or if moved to Unallocated / Admin)
      await tx.orgBranch.updateMany({
        where: {
          headEmployeeId: targetEmpId,
          ...(effectiveBranch ? { id: { not: effectiveBranch.id } } : {}),
        },
        data: { headEmployeeId: null },
      });
      await tx.orgBranch.updateMany({
        where: {
          deputyEmployeeId: targetEmpId,
          ...(!input.asDeputy ? {} : effectiveBranch ? { id: { not: effectiveBranch.id } } : {}),
        },
        data: { deputyEmployeeId: null },
      });

      // If demoted from Head to EMPLOYEE inside the same branch, release branch head slot too
      if (
        effectiveBranch &&
        effectiveBranch.headEmployeeId === targetEmpId &&
        resolvedRole &&
        resolvedRole === "EMPLOYEE"
      ) {
        await tx.orgBranch.update({
          where: { id: effectiveBranch.id },
          data: { headEmployeeId: null },
        });
      }

      await tx.employee.update({
        where: { id: targetEmpId },
        data: {
          ...(targetUserId ? { userId: targetUserId } : {}),
          orgBranchId: effectiveBranch ? effectiveBranch.id : null,
          reportingManagerId: resolvedHeadId,
          ...(effectiveBranch?.departmentId
            ? { departmentId: effectiveBranch.departmentId }
            : {}),
          ...(resolvedRole ? { hrmRole: mapRoleCodeToHrmRole(resolvedRole) } : {}),
          ...(moveDemotedHeadToUnallocated || promoteAsBranchHead
            ? { isDeputyHead: false }
            : input.asDeputy !== undefined
            ? { isDeputyHead: input.asDeputy }
            : {}),
        },
      });

      if (promoteAsBranchHead && effectiveBranch) {
        const prevHeadId = effectiveBranch.headEmployeeId;
        await tx.orgBranch.update({
          where: { id: effectiveBranch.id },
          data: { headEmployeeId: targetEmpId },
        });
        // Transfer existing team reports & relocate/demote previous Head
        if (prevHeadId && prevHeadId !== targetEmpId) {
          await tx.employee.updateMany({
            where: { orgBranchId: effectiveBranch.id, reportingManagerId: prevHeadId },
            data: { reportingManagerId: targetEmpId },
          });

          const displaced = input.displacedHeadAction;
          if (displaced) {
            const prevEmp = await tx.employee.findUnique({
              where: { id: prevHeadId },
              select: { id: true, userId: true },
            });
            if (prevEmp?.userId === actor.id) {
              throw new Error("You cannot replace or demote your own Admin role.");
            }
            if (displaced.mode === "MOVE_UNALLOCATED") {
              await tx.employee.update({
                where: { id: prevHeadId },
                data: {
                  orgBranchId: null,
                  reportingManagerId: null,
                  hrmRole: HrmRole.EMPLOYEE,
                  isDeputyHead: false,
                },
              });
              if (effectiveBranch.deputyEmployeeId === prevHeadId) {
                await tx.orgBranch.update({
                  where: { id: effectiveBranch.id },
                  data: { deputyEmployeeId: null },
                });
              }
              if (prevEmp?.userId) {
                await tx.user.update({
                  where: { id: prevEmp.userId },
                  data: {
                    roleCode: "EMPLOYEE",
                    role: mapRoleCodeToLegacyEnum("EMPLOYEE"),
                    orgBranchId: null,
                    sessionVersion: { increment: 1 },
                  },
                });
              }
            } else if (displaced.mode === "DOWNGRADE_TO_EMPLOYEE") {
              await tx.employee.update({
                where: { id: prevHeadId },
                data: {
                  orgBranchId: effectiveBranch.id,
                  reportingManagerId: targetEmpId,
                  hrmRole: HrmRole.EMPLOYEE,
                  isDeputyHead: false,
                },
              });
              if (prevEmp?.userId) {
                await tx.user.update({
                  where: { id: prevEmp.userId },
                  data: {
                    roleCode: "EMPLOYEE",
                    role: mapRoleCodeToLegacyEnum("EMPLOYEE"),
                    orgBranchId: effectiveBranch.id,
                    sessionVersion: { increment: 1 },
                  },
                });
              }
            } else if (displaced.mode === "REASSIGN") {
              const targetDispRole = normalizeRoleCode(undefined, displaced.roleCode || "EMPLOYEE");
              const targetDispBranch = displaced.branchId
                ? await tx.orgBranch.findUnique({ where: { id: displaced.branchId } })
                : null;
              const promoteDispAsHead = Boolean(
                targetDispBranch &&
                  !targetDispBranch.headEmployeeId &&
                  targetDispRole === targetDispBranch.headRoleCode &&
                  targetDispRole !== "EMPLOYEE"
              );
              const dispMgrId = promoteDispAsHead
                ? rootAdminForHead && rootAdminForHead.id !== prevHeadId
                  ? rootAdminForHead.id
                  : null
                : targetDispBranch?.headEmployeeId && targetDispBranch.headEmployeeId !== prevHeadId
                ? targetDispBranch.headEmployeeId
                : null;
              await tx.employee.update({
                where: { id: prevHeadId },
                data: {
                  orgBranchId: targetDispBranch ? targetDispBranch.id : null,
                  reportingManagerId: dispMgrId,
                  ...(targetDispBranch?.departmentId
                    ? { departmentId: targetDispBranch.departmentId }
                    : {}),
                  hrmRole: mapRoleCodeToHrmRole(targetDispRole),
                  isDeputyHead: false,
                },
              });
              if (promoteDispAsHead && targetDispBranch) {
                await tx.orgBranch.update({
                  where: { id: targetDispBranch.id },
                  data: { headEmployeeId: prevHeadId },
                });
                await tx.employee.updateMany({
                  where: {
                    orgBranchId: targetDispBranch.id,
                    id: { not: prevHeadId },
                    reportingManagerId: null,
                  },
                  data: { reportingManagerId: prevHeadId },
                });
              }
              if (prevEmp?.userId) {
                await tx.user.update({
                  where: { id: prevEmp.userId },
                  data: {
                    roleCode: targetDispRole,
                    role: mapRoleCodeToLegacyEnum(targetDispRole),
                    orgBranchId: targetDispBranch ? targetDispBranch.id : null,
                    sessionVersion: { increment: 1 },
                  },
                });
              }
            }
          } else if (currentBranchHead?.orgBranchId === effectiveBranch.id) {
            await tx.employee.update({
              where: { id: prevHeadId },
              data: { reportingManagerId: targetEmpId },
            });
          }
        }
        await tx.employee.updateMany({
          where: {
            orgBranchId: effectiveBranch.id,
            id: { not: targetEmpId },
            reportingManagerId: null,
          },
          data: { reportingManagerId: targetEmpId },
        });
      } else if (input.asDeputy && effectiveBranch) {
        await tx.orgBranch.update({
          where: { id: effectiveBranch.id },
          data: { deputyEmployeeId: targetEmpId },
        });
      }
    }
  });

  await logAudit({
    actorId: actor.id,
    action: "ORG_ALLOCATE",
    entityType: targetUserId ? "User" : "Employee",
    entityId: targetUserId || targetEmpId || "org",
    after: {
      branchId: branch?.id ?? null,
      branchName: branch?.name ?? null,
      reportingHeadEmployeeId: resolvedHeadId,
      roleCode: resolvedRole,
      asDeputy: Boolean(input.asDeputy),
      reason: input.reason ?? "Allocated via Org Chart",
    },
    request,
  });

  return {
    ok: true,
    userId: targetUserId,
    employeeId: targetEmpId,
    invitePath: generatedInvitePath,
    oneTimePassword: generatedTempPassword,
  };
}

export async function assignOrReplaceBranchHead(
  actor: SessionUser,
  input: {
    branchId: string;
    headEmployeeId?: string | null;
    newPerson?: {
      name: string;
      email: string;
      phone?: string | null;
      designation?: string;
      authMode?: "INVITE_LINK" | "TEMP_PASSWORD";
    };
    asDeputy?: boolean;
    oldHeadAction?: "DOWNGRADE_TO_EMPLOYEE" | "DEACTIVATE" | "MOVE_UNALLOCATED";
    reason?: string;
  },
  request?: Request
) {
  if (actor.roleCode !== "ADMIN" || actor.isViewAsPreview) throw new Error("FORBIDDEN");

  const branch = await prisma.orgBranch.findUnique({ where: { id: input.branchId } });
  if (!branch) throw new Error("Branch not found.");
  const reason =
    input.reason?.trim() ||
    `Assigned ${input.asDeputy ? "Deputy" : "Head"} for ${branch.name}`;

  let nextHeadEmpId = input.headEmployeeId ?? null;
  let generatedInvitePath: string | null = null;
  let generatedTempPassword: string | null = null;

  if (!nextHeadEmpId && input.newPerson) {
    const created = await createOrAllocateOrgMember(
      actor,
      {
        createLogin: true,
        name: input.newPerson.name,
        email: input.newPerson.email,
        phone: input.newPerson.phone,
        designation: input.newPerson.designation || `${branch.name} Head`,
        branchId: branch.id,
        roleCode: branch.headRoleCode,
        asDeputy: input.asDeputy,
        authMode: input.newPerson.authMode ?? "INVITE_LINK",
        reason,
      },
      request
    );
    nextHeadEmpId = created.employeeId;
    generatedInvitePath = created.invitePath;
    generatedTempPassword = created.oneTimePassword;
  }

  if (!nextHeadEmpId) throw new Error("Select or create a Head employee.");

  const nextHeadEmp = await prisma.employee.findUnique({
    where: { id: nextHeadEmpId },
    select: { id: true, userId: true, fullName: true, status: true },
  });
  if (!nextHeadEmp || nextHeadEmp.status === "EXITED") throw new Error("Select a current employee.");
  if (input.asDeputy && branch.headEmployeeId === nextHeadEmp.id) {
    throw new Error("A head cannot also be their own deputy.");
  }
  if (input.asDeputy && await prisma.orgBranch.findFirst({ where: { headEmployeeId: nextHeadEmp.id } })) {
    throw new Error("Remove the current head assignment before appointing this deputy.");
  }

  if (input.asDeputy) {
    await prisma.$transaction(async (tx) => {
      await tx.orgBranch.update({
        where: { id: branch.id },
        data: { deputyEmployeeId: nextHeadEmp.id },
      });
      await tx.orgBranch.updateMany({
        where: { deputyEmployeeId: nextHeadEmp.id, id: { not: branch.id } },
        data: { deputyEmployeeId: null },
      });
      if (branch.deputyEmployeeId && branch.deputyEmployeeId !== nextHeadEmp.id) {
        await tx.employee.update({ where: { id: branch.deputyEmployeeId }, data: { isDeputyHead: false } });
      }
      if (nextHeadEmp.userId) {
        await tx.user.update({ where: { id: nextHeadEmp.userId }, data: { orgBranchId: branch.id } });
      }
      await tx.employee.update({
        where: { id: nextHeadEmp.id },
        data: {
          orgBranchId: branch.id,
          isDeputyHead: true,
          reportingManagerId: branch.headEmployeeId,
          ...(branch.departmentId ? { departmentId: branch.departmentId } : {}),
        },
      });
    });
    await logAudit({
      actorId: actor.id,
      action: "ORG_ASSIGN_DEPUTY",
      entityType: "OrgBranch",
      entityId: branch.id,
      after: { deputyEmployeeId: nextHeadEmp.id, reason },
      request,
    });
    return { ok: true, invitePath: generatedInvitePath, oneTimePassword: generatedTempPassword };
  }

  const oldHeadId = branch.headEmployeeId;
  if (oldHeadId && oldHeadId !== nextHeadEmp.id && oldHeadId === actor.employeeId) {
    throw new Error("You cannot replace or demote your own Admin role.");
  }

  const rootAdminEmp = await prisma.employee.findFirst({
    where: { user: { roleCode: "ADMIN", isActive: true }, deletedAt: null },
    select: { id: true },
    orderBy: { empCode: "asc" },
  });

  const effectiveOldHeadAction = input.oldHeadAction ?? "MOVE_UNALLOCATED";

  await prisma.$transaction(async (tx) => {
    await tx.employee.updateMany({
      where: { reportingManagerId: nextHeadEmp.id, orgBranch: { headEmployeeId: nextHeadEmp.id, id: { not: branch.id } } },
      data: { reportingManagerId: null },
    });
    // Release any other branch this incoming Head previously led
    await tx.orgBranch.updateMany({
      where: { headEmployeeId: nextHeadEmp.id, id: { not: branch.id } },
      data: { headEmployeeId: null },
    });
    await tx.orgBranch.updateMany({
      where: { deputyEmployeeId: nextHeadEmp.id, id: { not: branch.id } },
      data: { deputyEmployeeId: null },
    });

    // 1. Handle previous Head if replacing
    if (oldHeadId && oldHeadId !== nextHeadEmp.id) {
      // Transfer entire team from old Head to new Head
      await tx.employee.updateMany({
        where: { orgBranchId: branch.id, reportingManagerId: oldHeadId },
        data: { reportingManagerId: nextHeadEmp.id },
      });

      const oldEmp = await tx.employee.findUnique({
        where: { id: oldHeadId },
        select: { id: true, userId: true },
      });

      if (effectiveOldHeadAction === "DEACTIVATE") {
        if (oldEmp?.userId) {
          const oldUser = await tx.user.findUnique({
            where: { id: oldEmp.userId },
            select: { id: true, roleCode: true, isActive: true },
          });
          if (oldUser?.roleCode === "ADMIN" && oldUser.isActive) {
            const admins = await tx.user.count({ where: { roleCode: "ADMIN", isActive: true } });
            if (admins <= 1) {
              throw new Error("Last active Admin protection: cannot deactivate last Admin.");
            }
          }
          await tx.user.update({
            where: { id: oldEmp.userId },
            data: { isActive: false, sessionVersion: { increment: 1 } },
          });
        }
      } else {
        const nextRole = "EMPLOYEE";
        const moveToUnallocated = effectiveOldHeadAction === "MOVE_UNALLOCATED";
        await tx.employee.update({
          where: { id: oldHeadId },
          data: {
            hrmRole: HrmRole.EMPLOYEE,
            reportingManagerId: moveToUnallocated ? null : nextHeadEmp.id,
            orgBranchId: moveToUnallocated ? null : branch.id,
            ...(moveToUnallocated ? { isDeputyHead: false } : {}),
          },
        });
        if (oldEmp?.userId) {
          await tx.user.update({
            where: { id: oldEmp.userId },
            data: {
              roleCode: nextRole,
              role: mapRoleCodeToLegacyEnum(nextRole),
              orgBranchId: moveToUnallocated ? null : branch.id,
              sessionVersion: { increment: 1 },
            },
          });
        }
      }
    } else if (!oldHeadId) {
      // Branch was vacant — connect existing branch members to new Head
      await tx.employee.updateMany({
        where: {
          orgBranchId: branch.id,
          id: { not: nextHeadEmp.id },
          reportingManagerId: null,
        },
        data: { reportingManagerId: nextHeadEmp.id },
      });
    }

    // 2. Promote & assign new Head
    await tx.orgBranch.update({
      where: { id: branch.id },
      data: {
        headEmployeeId: nextHeadEmp.id,
        ...(branch.deputyEmployeeId === nextHeadEmp.id || (branch.deputyEmployeeId === oldHeadId && effectiveOldHeadAction === "MOVE_UNALLOCATED")
          ? { deputyEmployeeId: null }
          : {}),
      },
    });

    await tx.employee.update({
      where: { id: nextHeadEmp.id },
      data: {
        orgBranchId: branch.id,
        hrmRole: mapRoleCodeToHrmRole(branch.headRoleCode),
        reportingManagerId:
          rootAdminEmp && rootAdminEmp.id !== nextHeadEmp.id ? rootAdminEmp.id : null,
        isDeputyHead: false,
        ...(branch.departmentId ? { departmentId: branch.departmentId } : {}),
      },
    });

    if (nextHeadEmp.userId) {
      const currUser = await tx.user.findUnique({
        where: { id: nextHeadEmp.userId },
        select: { id: true, roleCode: true },
      });
      // Don't demote an Admin or self; otherwise set branch headRoleCode
      if (currUser && currUser.id !== actor.id && currUser.roleCode !== "ADMIN") {
        await tx.user.update({
          where: { id: currUser.id },
          data: {
            roleCode: branch.headRoleCode,
            role: mapRoleCodeToLegacyEnum(branch.headRoleCode),
            orgBranchId: branch.id,
            sessionVersion: { increment: 1 },
          },
        });
      } else if (currUser) {
        await tx.user.update({
          where: { id: currUser.id },
          data: { orgBranchId: branch.id },
        });
      }
    }
  });

  await logAudit({
    actorId: actor.id,
    action: oldHeadId ? "ORG_REPLACE_HEAD" : "ORG_ASSIGN_HEAD",
    entityType: "OrgBranch",
    entityId: branch.id,
    before: { headEmployeeId: oldHeadId ?? null },
    after: {
      headEmployeeId: nextHeadEmp.id,
      oldHeadAction: input.oldHeadAction ?? null,
      reason,
    },
    request,
  });

  return {
    ok: true,
    headEmployeeId: nextHeadEmp.id,
    invitePath: generatedInvitePath,
    oneTimePassword: generatedTempPassword,
  };
}

export async function removeBranchHead(
  actor: SessionUser,
  input: {
    branchId: string;
    reason?: string;
  },
  request?: Request
) {
  if (actor.roleCode !== "ADMIN" || actor.isViewAsPreview) throw new Error("FORBIDDEN");

  const branch = await prisma.orgBranch.findUnique({
    where: { id: input.branchId },
    select: { id: true, name: true, headEmployeeId: true, deputyEmployeeId: true },
  });
  if (!branch) throw new Error("Branch not found.");
  if (!branch.headEmployeeId) {
    throw new Error("This branch does not have an assigned Head.");
  }

  const oldHeadId = branch.headEmployeeId;
  if (oldHeadId === actor.employeeId) {
    throw new Error("You cannot remove your own Admin role.");
  }

  const oldEmp = await prisma.employee.findUnique({
    where: { id: oldHeadId },
    select: { id: true, userId: true, fullName: true },
  });

  if (oldEmp?.userId) {
    const oldUser = await prisma.user.findUnique({
      where: { id: oldEmp.userId },
      select: { id: true, roleCode: true, isActive: true },
    });
    if (oldUser?.roleCode === "ADMIN" && oldUser.isActive) {
      const admins = await prisma.user.count({ where: { roleCode: "ADMIN", isActive: true } });
      if (admins <= 1) {
        throw new Error("Last active Admin protection: cannot remove last Admin.");
      }
    }
  }

  await prisma.$transaction(async (tx) => {
    await tx.orgBranch.update({
      where: { id: branch.id },
      data: {
        headEmployeeId: null,
        ...(branch.deputyEmployeeId === oldHeadId ? { deputyEmployeeId: null } : {}),
      },
    });

    await tx.employee.updateMany({
      where: { orgBranchId: branch.id, reportingManagerId: oldHeadId },
      data: { reportingManagerId: null },
    });

    await tx.employee.update({
      where: { id: oldHeadId },
      data: {
        orgBranchId: null,
        reportingManagerId: null,
        hrmRole: HrmRole.EMPLOYEE,
        isDeputyHead: false,
      },
    });

    if (oldEmp?.userId) {
      await tx.user.update({
        where: { id: oldEmp.userId },
        data: {
          roleCode: "EMPLOYEE",
          role: mapRoleCodeToLegacyEnum("EMPLOYEE"),
          orgBranchId: null,
          sessionVersion: { increment: 1 },
        },
      });
    }
  });

  await logAudit({
    actorId: actor.id,
    action: "ORG_REMOVE_HEAD",
    entityType: "OrgBranch",
    entityId: branch.id,
    before: { headEmployeeId: oldHeadId },
    after: {
      headEmployeeId: null,
      movedToUnallocated: oldEmp?.fullName ?? oldHeadId,
      reason: input.reason ?? `Removed Head from ${branch.name} and moved to Unallocated`,
    },
    request,
  });

  return { ok: true };
}

export async function deactivateHeadWithSuccessor(
  actor: SessionUser,
  input: {
    userId: string;
    successorEmployeeId?: string | null;
    reason: string;
  },
  request?: Request
) {
  if (actor.roleCode !== "ADMIN" || actor.isViewAsPreview) throw new Error("FORBIDDEN");
  if (input.userId === actor.id) {
    throw new Error("You cannot deactivate your own account.");
  }

  const targetUser = await prisma.user.findUnique({
    where: { id: input.userId },
    include: {
      employee: { select: { id: true, reportingManagerId: true } },
    },
  });
  if (!targetUser) throw new Error("User not found.");

  if (targetUser.roleCode === "ADMIN" && targetUser.isActive) {
    const admins = await prisma.user.count({ where: { roleCode: "ADMIN", isActive: true } });
    if (admins <= 1) {
      throw new Error("Last active Admin protection: cannot deactivate the last active Admin.");
    }
  }

  const empId = targetUser.employee?.id;
  const headedBranches = empId
    ? await prisma.orgBranch.findMany({
        where: { headEmployeeId: empId, isActive: true },
        include: {
          employees: { where: { deletedAt: null, id: { not: empId } }, select: { id: true } },
        },
      })
    : [];

  const hasDirectReports = empId
    ? (await prisma.employee.count({ where: { reportingManagerId: empId, deletedAt: null } })) > 0
    : false;

  if ((headedBranches.length > 0 || hasDirectReports) && !input.successorEmployeeId) {
    throw new Error(
      "SUCCESSOR_REQUIRED: Select a successor to take over this Head's branch/team before deactivating."
    );
  }

  if (headedBranches.length > 1) throw new Error("Replace each additional team head before deactivating this login.");
  await prisma.$transaction(async (tx) => {
    if (empId && input.successorEmployeeId) {
      const successor = await tx.employee.findFirst({
        where: { id: input.successorEmployeeId, deletedAt: null, status: { not: "EXITED" } },
        select: {
          id: true, reportingManagerId: true,
          user: { select: { id: true, isActive: true, roleCode: true } },
          headOfBranches: { select: { id: true } },
        },
      });
      const team = headedBranches[0];
      if (!successor || successor.id === empId || (successor.user && !successor.user.isActive) ||
          (team && successor.headOfBranches.length)) {
        throw new Error("Choose a current employee who is available to take over this team.");
      }
      if (team?.headRoleCode === "ADMIN" && successor.user?.roleCode !== "ADMIN") {
        throw new Error("Choose an existing admin for an admin section.");
      }
      const parent = targetUser.employee?.reportingManagerId;
      await tx.employee.updateMany({
        where: { reportingManagerId: empId, id: { not: successor.id } },
        data: { reportingManagerId: successor.id },
      });
      if (team) {
        await tx.orgBranch.updateMany({
          where: { deputyEmployeeId: successor.id }, data: { deputyEmployeeId: null },
        });
        await tx.orgBranch.update({ where: { id: team.id }, data: { headEmployeeId: successor.id } });
        if (successor.user) {
          const roleCode = successor.user.roleCode === "ADMIN" ? "ADMIN" : team.headRoleCode;
          await tx.user.update({
            where: { id: successor.user.id },
            data: {
              orgBranchId: team.id, roleCode, role: mapRoleCodeToLegacyEnum(roleCode),
              sessionVersion: { increment: 1 },
            },
          });
        }
        await tx.employee.update({
          where: { id: empId }, data: { orgBranchId: null, reportingManagerId: null, isDeputyHead: false },
        });
      }
      await tx.employee.update({
        where: { id: successor.id },
        data: {
          ...(team ? {
            orgBranchId: team.id, isDeputyHead: false,
            hrmRole: mapRoleCodeToHrmRole(successor.user?.roleCode === "ADMIN" ? "ADMIN" : team.headRoleCode),
            ...(team.departmentId ? { departmentId: team.departmentId } : {}),
          } : {}),
          ...(team || successor.reportingManagerId === empId
            ? { reportingManagerId: parent && parent !== successor.id && parent !== empId ? parent : null }
            : {}),
        },
      });
    }

    await tx.user.update({
      where: { id: targetUser.id },
      data: {
        isActive: false, sessionVersion: { increment: 1 },
        ...(headedBranches.length ? { orgBranchId: null, roleCode: "EMPLOYEE", role: mapRoleCodeToLegacyEnum("EMPLOYEE") } : {}),
      },
    });
  });

  await logAudit({
    actorId: actor.id,
    action: "USER_DEACTIVATE",
    entityType: "User",
    entityId: targetUser.id,
    before: { isActive: true, roleCode: targetUser.roleCode },
    after: {
      isActive: false,
      successorEmployeeId: input.successorEmployeeId ?? null,
      reason: input.reason,
    },
    request,
  });

  return { ok: true };
}

export async function deleteOrgRole(
  actor: SessionUser,
  code: string,
  branchIds: string[]
) {
  if (actor.roleCode !== "ADMIN" || actor.isViewAsPreview || actor.mustChangePassword ||
      !hasPermission(actor, "settings:write")) throw new Error("FORBIDDEN");
  if (normalizeRoleCode(undefined, code) !== code) throw new Error("Select the current role code.");
  if (code === actor.roleCode) throw new Error("You cannot delete your own active role.");
  await prisma.$transaction(async tx => {
    const role = await tx.portalRole.findUnique({
      where: { code }, include: { permissions: true, history: true },
    });
    if (!role?.isActive) throw new Error("Select an active role.");
    const branches = await tx.orgBranch.findMany({ where: { headRoleCode: code } });
    if (branches.length !== branchIds.length || branches.some(b => !branchIds.includes(b.id))) {
      throw new Error("Linked sections have changed. Refresh the chart and review them again.");
    }
    const codes = [code, ...Object.keys(SYSTEM_ROLE_LABELS).filter(alias => normalizeRoleCode(undefined, alias) === code)];
    const assigned = await tx.user.count({
      where: { OR: [{ roleCode: { in: codes } }, { orgBranchId: { in: branchIds } }] },
    });
    if (assigned || branches.some(b => b.headEmployeeId || b.deputyEmployeeId || b.actingHeadEmployeeId) ||
        await tx.employee.count({ where: { orgBranchId: { in: branchIds } } })) {
      throw new Error("Reassign all users, employees and heads first. Inactive accounts also count.");
    }
    // Permission rows and their history cascade on deletion. Keep the snapshot in the audit log.
    await tx.auditLog.create({ data: {
      action: "PORTAL_ROLE_DELETE", entityType: "PortalRole", entityId: code, actorId: actor.id,
      before: JSON.parse(JSON.stringify({ role, branches })),
    } });
    await tx.orgBranch.deleteMany({ where: { headRoleCode: code, id: { in: branchIds } } });
    // System definitions are seeded on startup. Preserve the inactive marker across restarts.
    if (role.isSystem || SYSTEM_ROLE_CODES.some(key => key === code)) {
      await tx.portalRole.update({ where: { code }, data: { isActive: false } });
    } else {
      await tx.portalRole.delete({ where: { code } });
    }
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  invalidatePermissionMatrixCache();
}

export async function manageOrgBranch(
  actor: SessionUser,
  input: {
    action: "CREATE" | "UPDATE" | "HIDE_EMPTY" | "UNHIDE";
    branchId?: string;
    name?: string;
    code?: string;
    colorHex?: string;
    departmentId?: string | null;
    newDepartment?: { name: string; code: string };
    headRoleCode?: string;
    maxTeamSizeWarning?: number;
  },
  request?: Request
) {
  if (actor.roleCode !== "ADMIN" || actor.isViewAsPreview) throw new Error("FORBIDDEN");

  if (input.action === "CREATE") {
    const branchName = input.name?.trim();
    if (!branchName) throw new Error("Branch name is required.");
    const rawCode =
      (input.code || branchName)
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9_]+/g, "_") || `BR_${Date.now()}`;
    const dup = await prisma.orgBranch.findUnique({ where: { code: rawCode } });
    if (dup) throw new Error(`Branch code '${rawCode}' already exists.`);

    const headRole = normalizeRoleCode(undefined, input.headRoleCode || "EMPLOYEE");
    const displayName = formatPortalRoleDisplayName(headRole);
    const templateMatrix = getDefaultMatrixForRole("EMPLOYEE");

    const created = await prisma.$transaction(async (tx) => {
      let departmentId = input.departmentId || null;
      if (input.newDepartment) {
        const name = input.newDepartment.name.trim().replace(/\s+/g, " ");
        const code = input.newDepartment.code.trim().toUpperCase();
        const duplicate = await tx.department.findFirst({
          where: { OR: [{ name: { equals: name, mode: "insensitive" } }, { code: { equals: code, mode: "insensitive" } }] },
        });
        if (duplicate) throw new Error("This department name or code already exists. Select the existing department or use a different name and code.");
        const department = await tx.department.create({ data: { name, code } });
        departmentId = department.id;
        await tx.auditLog.create({ data: {
          action: "ORG_DEPARTMENT_CREATE", actorId: actor.id, entityType: "Department",
          entityId: department.id, after: { name, code },
        } });
      }
      const existingPortalRole = await tx.portalRole.findUnique({
        where: { code: headRole },
        select: { code: true, isActive: true },
      });
      if (existingPortalRole && !existingPortalRole.isActive) throw new Error("This role has been deleted. Choose another role.");
      if (!existingPortalRole) {
        await tx.portalRole.create({
          data: {
            code: headRole,
            name: displayName,
            description: `Custom section role for ${branchName}`,
            isSystem: false,
            defaultHrmRole: HrmRole.MANAGER,
            defaultScope: "TEAM",
            sortOrder: 90,
          },
        });
      }
      await tx.modulePermission.createMany({
        data: MODULE_DEFINITIONS.map((m) => ({
          roleCode: headRole,
          moduleKey: m.key,
          moduleLabel: m.label,
          sortOrder: m.sortOrder,
          accessLevel: templateMatrix[m.key]?.accessLevel ?? "NONE",
          scope: templateMatrix[m.key]?.scope ?? "OWN",
        })),
        skipDuplicates: true,
      });

      const last = await tx.orgBranch.aggregate({ _max: { sortOrder: true } });
      return tx.orgBranch.create({
        data: {
          code: rawCode,
          name: branchName,
          colorHex: input.colorHex || "#6366f1",
          departmentId,
          headRoleCode: headRole,
          maxTeamSizeWarning: input.maxTeamSizeWarning ?? 12,
          sortOrder: (last._max.sortOrder ?? 0) + 1,
        },
      });
    });
    invalidatePermissionMatrixCache();
    await logAudit({
      actorId: actor.id,
      action: "ORG_BRANCH_CREATE",
      entityType: "OrgBranch",
      entityId: created.id,
      after: created,
      request,
    });
    return created;
  }

  if (!input.branchId) throw new Error("branchId is required.");
  const existing = await prisma.orgBranch.findUnique({ where: { id: input.branchId } });
  if (!existing) throw new Error("Branch not found.");

  if (input.action === "HIDE_EMPTY") {
    const memberCount = await prisma.employee.count({
      where: { orgBranchId: existing.id, deletedAt: null },
    });
    if (memberCount > 0 || existing.headEmployeeId || existing.deputyEmployeeId || existing.actingHeadEmployeeId ||
        await prisma.user.count({ where: { orgBranchId: existing.id } })) {
      throw new Error("Only empty branches with no Head or members can be hidden.");
    }
    const updated = await prisma.orgBranch.update({
      where: { id: existing.id },
      data: { isHidden: true },
    });
    await logAudit({
      actorId: actor.id,
      action: "ORG_BRANCH_HIDE",
      entityType: "OrgBranch",
      entityId: existing.id,
      before: { isHidden: existing.isHidden },
      after: { isHidden: true },
      request,
    });
    return updated;
  }

  const updated = await prisma.orgBranch.update({
    where: { id: existing.id },
    data: {
      ...(input.action === "UNHIDE" ? { isHidden: false } : {}),
      ...(input.name?.trim() ? { name: input.name.trim() } : {}),
      ...(input.colorHex ? { colorHex: input.colorHex } : {}),
      ...(input.departmentId !== undefined ? { departmentId: input.departmentId || null } : {}),
      ...(input.headRoleCode ? { headRoleCode: normalizeRoleCode(undefined, input.headRoleCode) } : {}),
      ...(input.maxTeamSizeWarning !== undefined
        ? { maxTeamSizeWarning: input.maxTeamSizeWarning }
        : {}),
    },
  });

  await logAudit({
    actorId: actor.id,
    action: "ORG_BRANCH_UPDATE",
    entityType: "OrgBranch",
    entityId: existing.id,
    before: { name: existing.name, colorHex: existing.colorHex, isHidden: existing.isHidden },
    after: { name: updated.name, colorHex: updated.colorHex, isHidden: updated.isHidden },
    request,
  });
  return updated;
}

export async function createTeamInSameRole(
  actor: SessionUser,
  input: {
    sourceBranchId: string;
    teamName?: string;
    headEmployeeId?: string | null;
    memberEmployeeIds?: string[];
  },
  request?: Request
) {
  if (actor.roleCode !== "ADMIN" || actor.isViewAsPreview) throw new Error("FORBIDDEN");

  const source = await prisma.orgBranch.findUnique({ where: { id: input.sourceBranchId } });
  if (!source) throw new Error("Source section not found.");

  const sameRoleCount = await prisma.orgBranch.count({
    where: { headRoleCode: source.headRoleCode, isActive: true },
  });
  const teamName = input.teamName?.trim() || `Team ${sameRoleCount + 1}`;

  const baseCode =
    teamName
      .toUpperCase()
      .replace(/[^A-Z0-9_]+/g, "_")
      .replace(/^_+|_+$/g, "") || "TEAM";
  let uniqueCode = `${source.code}_${baseCode}`.slice(0, 40);
  const dup = await prisma.orgBranch.findUnique({ where: { code: uniqueCode } });
  if (dup) {
    uniqueCode = `${uniqueCode}_${Date.now().toString().slice(-4)}`;
  }

  const rootAdminEmp = await prisma.employee.findFirst({
    where: { user: { roleCode: "ADMIN", isActive: true }, deletedAt: null },
    select: { id: true },
    orderBy: { empCode: "asc" },
  });

  const headEmpId = input.headEmployeeId || null;
  const memberIds = [...new Set(input.memberEmployeeIds ?? [])].filter(id => id !== headEmpId);

  const created = await prisma.$transaction(async (tx) => {
    const ids = headEmpId ? [headEmpId, ...memberIds] : memberIds;
    if (ids.length) {
      const leaders = await tx.orgBranch.findFirst({
        where: { OR: [{ headEmployeeId: { in: ids } }, { deputyEmployeeId: { in: ids } }] },
      });
      const eligible = await tx.employee.count({
        where: { id: { in: ids }, deletedAt: null, status: { not: "EXITED" },
          OR: [{ userId: null }, { user: { roleCode: { not: "ADMIN" } } }] },
      });
      if (leaders || eligible !== ids.length) throw new Error("Select current employees who are not admins, heads or deputies.");
    }
    // Append after the last sibling so existing Team 2 does not become Team 3.
    const last = await tx.orgBranch.aggregate({
      where: { headRoleCode: source.headRoleCode }, _max: { sortOrder: true },
    });
    const position = (last._max.sortOrder ?? source.sortOrder) + 1;
    await tx.orgBranch.updateMany({
      where: { sortOrder: { gte: position } },
      data: { sortOrder: { increment: 1 } },
    });

    const team = await tx.orgBranch.create({
      data: {
        code: uniqueCode,
        name: teamName,
        colorHex: source.colorHex,
        headRoleCode: source.headRoleCode,
        departmentId: source.departmentId,
        headEmployeeId: headEmpId,
        maxTeamSizeWarning: source.maxTeamSizeWarning,
        sortOrder: position,
        isActive: true,
      },
    });

    if (headEmpId) {
      const headEmp = await tx.employee.findUnique({
        where: { id: headEmpId },
        select: { id: true, userId: true },
      });
      if (headEmp) {
        await tx.employee.update({
          where: { id: headEmp.id },
          data: {
            orgBranchId: team.id,
            hrmRole: mapRoleCodeToHrmRole(source.headRoleCode),
            reportingManagerId:
              rootAdminEmp && rootAdminEmp.id !== headEmp.id ? rootAdminEmp.id : null,
            ...(source.departmentId ? { departmentId: source.departmentId } : {}),
          },
        });
        if (headEmp.userId) {
          const headUser = await tx.user.findUnique({
            where: { id: headEmp.userId },
            select: { id: true, roleCode: true },
          });
          if (headUser && headUser.id !== actor.id && headUser.roleCode !== "ADMIN") {
            await tx.user.update({
              where: { id: headUser.id },
              data: {
                roleCode: source.headRoleCode,
                role: mapRoleCodeToLegacyEnum(source.headRoleCode),
                orgBranchId: team.id,
                sessionVersion: { increment: 1 },
              },
            });
          } else if (headUser) {
            await tx.user.update({
              where: { id: headUser.id },
              data: { orgBranchId: team.id },
            });
          }
        }
      }
    }

    if (memberIds.length > 0) {
      await tx.employee.updateMany({
        where: { id: { in: memberIds }, deletedAt: null },
        data: {
          orgBranchId: team.id,
          reportingManagerId: headEmpId,
          ...(source.departmentId ? { departmentId: source.departmentId } : {}),
        },
      });
      const memberEmps = await tx.employee.findMany({
        where: { id: { in: memberIds }, userId: { not: null } },
        select: { userId: true },
      });
      const memberUserIds = memberEmps.map((e) => e.userId).filter((x): x is string => Boolean(x));
      if (memberUserIds.length > 0) {
        await tx.user.updateMany({
          where: { id: { in: memberUserIds } },
          data: { orgBranchId: team.id },
        });
      }
    }

    return team;
  });

  await logAudit({
    actorId: actor.id,
    action: "ORG_TEAM_CREATE",
    entityType: "OrgBranch",
    entityId: created.id,
    after: {
      sourceBranchId: source.id,
      sourceBranchName: source.name,
      teamName: created.name,
      headRoleCode: created.headRoleCode,
      headEmployeeId: headEmpId,
      memberCount: memberIds.length,
    },
    request,
  });

  return created;
}

export async function setBranchActingHead(
  actor: SessionUser,
  input: {
    branchId: string;
    actingHeadEmployeeId: string | null;
    actingFrom?: string | null;
    actingTo?: string | null;
    reason: string;
  },
  request?: Request
) {
  if (actor.roleCode !== "ADMIN" || actor.isViewAsPreview) throw new Error("FORBIDDEN");

  const branch = await prisma.orgBranch.findUnique({ where: { id: input.branchId } });
  if (!branch) throw new Error("Branch not found.");

  if (input.actingHeadEmployeeId && input.actingHeadEmployeeId === branch.headEmployeeId) {
    throw new Error("Choose someone other than the current head.");
  }
  if (input.actingHeadEmployeeId && (!input.actingFrom || !input.actingTo)) {
    throw new Error("Start and end dates are required for an Acting Head delegation.");
  }

  const fromDate = input.actingFrom ? new Date(`${input.actingFrom.slice(0, 10)}T00:00:00Z`) : null;
  const toDate = input.actingTo ? new Date(`${input.actingTo.slice(0, 10)}T00:00:00Z`) : null;
  if (fromDate && toDate && fromDate > toDate) {
    throw new Error("Acting Head start date cannot be after end date.");
  }

  const updated = await prisma.orgBranch.update({
    where: { id: branch.id },
    data: {
      actingHeadEmployeeId: input.actingHeadEmployeeId,
      actingFrom: input.actingHeadEmployeeId ? fromDate : null,
      actingTo: input.actingHeadEmployeeId ? toDate : null,
    },
  });

  await logAudit({
    actorId: actor.id,
    action: "ORG_ACTING_HEAD",
    entityType: "OrgBranch",
    entityId: branch.id,
    before: {
      actingHeadEmployeeId: branch.actingHeadEmployeeId,
      actingFrom: branch.actingFrom,
      actingTo: branch.actingTo,
    },
    after: {
      actingHeadEmployeeId: updated.actingHeadEmployeeId,
      actingFrom: updated.actingFrom,
      actingTo: updated.actingTo,
      reason: input.reason,
    },
    request,
  });

  return updated;
}

export async function applyDraftOrgChanges(
  actor: SessionUser,
  input: {
    reason: string;
    changes: Array<{
      userId?: string | null;
      employeeId?: string | null;
      branchId: string | null;
      reportingManagerId: string | null;
      roleCode?: string;
    }>;
  },
  request?: Request
) {
  if (actor.roleCode !== "ADMIN" || actor.isViewAsPreview) throw new Error("FORBIDDEN");
  if (!input.reason || input.reason.trim().length < 3) {
    throw new Error("A reason is required to apply draft org changes.");
  }
  if (input.changes.length === 0) throw new Error("No draft changes to apply.");

  const summaryDiffs: Array<Record<string, unknown>> = [];
  await prisma.$transaction(async (tx) => {
    const branches = await tx.orgBranch.findMany();
    const branchMap = new Map(branches.map(b => [b.id, b]));
    const leaders = new Set(branches.flatMap(b => [b.headEmployeeId, b.deputyEmployeeId]));
    for (const ch of input.changes) {
      const branch = ch.branchId ? branchMap.get(ch.branchId) : null;
      if (ch.branchId && (!branch?.isActive || branch.isHidden)) throw new Error("Refresh the chart and choose a visible team.");
      if ((branch?.headEmployeeId ?? null) !== ch.reportingManagerId) throw new Error("The reporting head changed. Review the move again.");
      if (ch.roleCode) throw new Error("Use Edit Role to change an employee's permissions.");
      const user = ch.userId ? await tx.user.findUnique({
        where: { id: ch.userId }, select: { id: true, employee: { select: { id: true } } },
      }) : null;
      const employeeId = ch.employeeId || user?.employee?.id;
      if ((ch.userId && !user) || (!user && !employeeId) || (user && employeeId && user.employee?.id !== employeeId)) {
        throw new Error("The selected account changed. Refresh the chart.");
      }
      if (employeeId && leaders.has(employeeId)) throw new Error("Move heads and deputies individually using Edit Role.");
      if (user) {
        await tx.user.update({ where: { id: user.id }, data: { orgBranchId: branch?.id ?? null } });
      }
      if (employeeId) {
        const emp = await tx.employee.findUnique({
          where: { id: employeeId, deletedAt: null },
          select: { id: true, fullName: true, orgBranchId: true, reportingManagerId: true, userId: true },
        });
        if (!emp || emp.userId !== (user?.id ?? null)) throw new Error("The employee changed. Refresh the chart.");
        await tx.employee.update({
          where: { id: emp.id },
          data: {
            orgBranchId: branch?.id ?? null,
            reportingManagerId: ch.reportingManagerId,
            ...(branch?.departmentId ? { departmentId: branch.departmentId } : {}),
          },
        });
        summaryDiffs.push({
          employee: emp.fullName,
          fromBranchId: emp.orgBranchId,
          toBranchId: branch?.id ?? null,
          fromManagerId: emp.reportingManagerId,
          toManagerId: ch.reportingManagerId,
        });
      }
    }
  });

  await logAudit({
    actorId: actor.id,
    action: "ORG_DRAFT_BATCH_APPLY",
    entityType: "OrgBranch",
    entityId: "org-chart",
    after: {
      reason: input.reason.trim(),
      changeCount: input.changes.length,
      diffs: summaryDiffs,
    },
    request,
  });

  return { ok: true, appliedCount: input.changes.length };
}

export async function submitAccessReview(
  actor: SessionUser,
  input: {
    notes?: string;
    items: Array<{
      userId: string;
      confirmedRoleCode: string;
      status: "CONFIRMED" | "CHANGED" | "DEACTIVATE";
    }>;
  },
  request?: Request
) {
  if (actor.roleCode !== "ADMIN" || actor.isViewAsPreview) throw new Error("FORBIDDEN");

  const now = new Date();
  const nextDue = new Date(now.getTime() + 90 * 86_400_000);

  const review = await prisma.$transaction(async (tx) => {
    for (const item of input.items) {
      const target = await tx.user.findUnique({
        where: { id: item.userId },
        include: { employee: { select: { id: true } } },
      });
      if (!target) continue;

      if (item.status === "DEACTIVATE" && target.id !== actor.id) {
        if (target.roleCode === "ADMIN" && target.isActive) {
          const admins = await tx.user.count({ where: { roleCode: "ADMIN", isActive: true } });
          if (admins <= 1) {
            throw new Error("Last active Admin protection: cannot deactivate last active Admin.");
          }
        }
        await tx.user.update({
          where: { id: target.id },
          data: {
            isActive: false,
            sessionVersion: { increment: 1 },
            lastAccessReviewedAt: now,
            lastAccessReviewedById: actor.id,
          },
        });
      } else {
        const nextRole = normalizeRoleCode(undefined, item.confirmedRoleCode);
        const roleChanged = nextRole !== target.roleCode;
        if (roleChanged && target.id === actor.id) {
          throw new Error("You cannot change your own role during access review.");
        }
        await tx.user.update({
          where: { id: target.id },
          data: {
            lastAccessReviewedAt: now,
            lastAccessReviewedById: actor.id,
            ...(roleChanged
              ? {
                  roleCode: nextRole,
                  role: mapRoleCodeToLegacyEnum(nextRole),
                  sessionVersion: { increment: 1 },
                }
              : {}),
          },
        });
        if (roleChanged && target.employee?.id) {
          await tx.employee.update({
            where: { id: target.employee.id },
            data: { hrmRole: mapRoleCodeToHrmRole(nextRole) },
          });
        }
      }
    }

    return tx.accessReview.create({
      data: {
        reviewedById: actor.id,
        reviewedAt: now,
        nextDueAt: nextDue,
        notes: input.notes?.trim() || null,
        itemsJson: input.items as unknown as Prisma.InputJsonValue,
      },
    });
  });

  await logAudit({
    actorId: actor.id,
    action: "ACCESS_REVIEW_COMPLETE",
    entityType: "AccessReview",
    entityId: review.id,
    after: {
      reviewedCount: input.items.length,
      nextDueAt: nextDue.toISOString(),
      notes: input.notes ?? null,
    },
    request,
  });

  return review;
}

export async function exportOrgChartExcelBuffer(actor: SessionUser) {
  const ws = await getOrgChartWorkspace(actor);
  const branchNameMap = new Map(ws.branches.map((b) => [b.id, b.name]));

  const headers = [
    "Name",
    "Email",
    "Phone",
    "Employee Code",
    "Role",
    "Branch",
    "Department",
    "Designation",
    "Reporting Head",
    "Portal Status",
    "Employee Status",
    "Last Login",
    "2FA",
    "Allocation",
  ];

  const rows = ws.people.map((p) => [
    p.name,
    p.email,
    p.phone ?? "",
    p.empCode ?? "",
    p.roleName,
    p.orgBranchId ? branchNameMap.get(p.orgBranchId) ?? "" : "Unallocated",
    p.departmentName ?? "",
    p.designation,
    p.reportingManagerName ?? (p.isAdminRoot ? "Top Admin" : ""),
    p.portalStatus,
    p.employeeStatus ?? "",
    p.lastLoginAt ? p.lastLoginAt.slice(0, 10) : "Never",
    p.twoFactorEnabled ? "Enabled" : "Off",
    p.allocationBucket,
  ]);

  const xml = buildTableWorkbookXml(
    [
      {
        name: "OrgUsers",
        headers,
        rows,
      },
    ],
    (await prisma.companyProfile.findUnique({where:{id:"default"}}))?.companyName+" — Organisation Chart & User Directory"
  );

  await logAudit({
    actorId: actor.id,
    action: "ORG_EXPORT_EXCEL",
    entityType: "OrgBranch",
    entityId: "org-chart",
    after: { rowCount: rows.length },
  });

  return Buffer.from(xml, "utf8");
}
