import { HrmRole } from "@prisma/client";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser, hasModuleAccess, hasPermission, SessionUser } from "@/lib/rbac";
import { isHeadRoleCode, mapRoleCodeToHrmRole } from "@/lib/rbac-matrix";

export interface HrmActor {
  user: SessionUser;
  employeeId: string | null;
  hrmRole: HrmRole;
  departmentId: string | null;
  actingDepartmentIds?: string[];
  actingForHeadEmployeeIds?: string[];
  actingBranchNames?: string[];
}

export const HRM_ROLE_LABELS: Record<HrmRole, string> = {
  HR_ADMIN: "HR Admin",
  MANAGER: "Department Head",
  ACCOUNTANT: "Accountant",
  EMPLOYEE: "Employee",
};

export async function getHrmActor(): Promise<HrmActor | null> {
  const user = await getCurrentUser();
  if (!user) return null;

  const linkedEmployee = !user.isViewAsPreview
    ? await prisma.employee.findFirst({
        where: { userId: user.id, deletedAt: null },
        select: { id: true, hrmRole: true, departmentId: true },
      })
    : user.employeeId
    ? await prisma.employee.findFirst({
        where: { id: user.employeeId, deletedAt: null },
        select: { id: true, hrmRole: true, departmentId: true },
      })
    : null;

  const effectiveRole = mapRoleCodeToHrmRole(user.roleCode);

  // Keep Employee.hrmRole automatically synced with Portal User role (never mutate in View-As preview)
  if (!user.isViewAsPreview && linkedEmployee && linkedEmployee.hrmRole !== effectiveRole) {
    void prisma.employee
      .update({
        where: { id: linkedEmployee.id },
        data: { hrmRole: effectiveRole },
      })
      .catch(() => {});
  }

  const resolvedEmployeeId = linkedEmployee?.id ?? user.employeeId ?? null;
  const resolvedDepartmentId = linkedEmployee?.departmentId ?? user.departmentId ?? null;

  let actingDepartmentIds: string[] = [];
  let actingForHeadEmployeeIds: string[] = [];
  let actingBranchNames: string[] = [];

  if (resolvedEmployeeId && "orgBranch" in prisma && prisma.orgBranch) {
    const todayStart = new Date();
    todayStart.setUTCHours(0, 0, 0, 0);
    const actingBranches = await prisma.orgBranch
      .findMany({
        where: {
          actingHeadEmployeeId: resolvedEmployeeId,
          isActive: true,
          actingFrom: { lte: todayStart },
          actingTo: { gte: todayStart },
        },
        select: {
          name: true,
          departmentId: true,
          headEmployeeId: true,
        },
      })
      .catch(() => []);

    actingDepartmentIds = actingBranches
      .map((b) => b.departmentId)
      .filter((x): x is string => Boolean(x));
    actingForHeadEmployeeIds = actingBranches
      .map((b) => b.headEmployeeId)
      .filter((x): x is string => Boolean(x));
    actingBranchNames = actingBranches.map((b) => b.name);
  }

  return {
    user,
    employeeId: resolvedEmployeeId,
    hrmRole: effectiveRole,
    departmentId: resolvedDepartmentId,
    actingDepartmentIds,
    actingForHeadEmployeeIds,
    actingBranchNames,
  };
}

export async function requireHrmActor(): Promise<
  { actor: HrmActor; error: null } | { actor: null; error: NextResponse }
> {
  const actor = await getHrmActor();
  if (!actor) {
    return {
      actor: null,
      error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    };
  }
  if (!hasPermission(actor.user, "hrm:read") || actor.user.mustChangePassword) {
    return { actor: null, error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  }
  return { actor, error: null };
}

export function isHrAdmin(actor: HrmActor): boolean {
  return (
    actor.user.roleCode === "ADMIN" ||
    actor.hrmRole === HrmRole.HR_ADMIN ||
    hasModuleAccess(actor.user, "hrm_admin_payroll", "FULL")
  );
}

export function isManagerOrHr(actor: HrmActor): boolean {
  return (
    isHrAdmin(actor) ||
    actor.hrmRole === HrmRole.MANAGER ||
    isHeadRoleCode(actor.user.roleCode) ||
    (actor.actingDepartmentIds?.length ?? 0) > 0 ||
    (actor.actingForHeadEmployeeIds?.length ?? 0) > 0 ||
    hasModuleAccess(actor.user, "hrm_team_approvals", "EDIT")
  );
}

export function canProcessPayments(actor: HrmActor): boolean {
  return !actor.user.isViewAsPreview && (isHrAdmin(actor) ||
    actor.hrmRole === HrmRole.ACCOUNTANT ||
    hasModuleAccess(actor.user, "hrm_admin_payroll", "EDIT"));
}

export function isAccountantOrHr(actor: HrmActor): boolean {
  return (
    isHrAdmin(actor) ||
    actor.hrmRole === HrmRole.ACCOUNTANT ||
    hasModuleAccess(actor.user, "hrm_admin_payroll", "VIEW")
  );
}

/**
 * Strict data scope for HRM employee queries:
 * - ADMIN: ALL active employees
 * - *_HEAD (TEAM): Self + Reporting Chain + Same Department (excluding HR_ADMIN records)
 * - EMPLOYEE (OWN): Strictly own record only
 */
export function employeeScopeWhere(actor: HrmActor) {
  if (isHrAdmin(actor) || actor.hrmRole === HrmRole.ACCOUNTANT) {
    return { deletedAt: null };
  }
  if (isManagerOrHr(actor)) {
    const teamClauses: Array<Record<string, unknown>> = [];
    if (actor.employeeId) {
      teamClauses.push({ id: actor.employeeId });
      teamClauses.push({ reportingManagerId: actor.employeeId });
    }
    if (actor.departmentId) {
      teamClauses.push({
        departmentId: actor.departmentId,
        hrmRole: { not: HrmRole.HR_ADMIN },
      });
    }
    if ((actor.actingDepartmentIds?.length ?? 0) > 0) {
      teamClauses.push({
        departmentId: { in: actor.actingDepartmentIds },
        hrmRole: { not: HrmRole.HR_ADMIN },
      });
    }
    if ((actor.actingForHeadEmployeeIds?.length ?? 0) > 0) {
      teamClauses.push({
        reportingManagerId: { in: actor.actingForHeadEmployeeIds },
        hrmRole: { not: HrmRole.HR_ADMIN },
      });
    }
    if (teamClauses.length === 0) {
      return { deletedAt: null, id: "__none__" };
    }
    return {
      deletedAt: null,
      OR: teamClauses,
    };
  }
  if (actor.employeeId) {
    return { deletedAt: null, id: actor.employeeId };
  }
  return { deletedAt: null, id: "__none__" };
}

export async function canAccessEmployeeById(
  actor: HrmActor,
  targetEmployeeId: string
): Promise<boolean> {
  if (isHrAdmin(actor) || actor.hrmRole === HrmRole.ACCOUNTANT) {
    return true;
  }
  if (actor.employeeId === targetEmployeeId) {
    return true;
  }
  if (isManagerOrHr(actor)) {
    const orClauses: Array<Record<string, unknown>> = [];
    if (actor.employeeId) {
      orClauses.push({ reportingManagerId: actor.employeeId });
    }
    if (actor.departmentId) {
      orClauses.push({
        departmentId: actor.departmentId,
        hrmRole: { not: HrmRole.HR_ADMIN },
      });
    }
    if ((actor.actingDepartmentIds?.length ?? 0) > 0) {
      orClauses.push({
        departmentId: { in: actor.actingDepartmentIds },
        hrmRole: { not: HrmRole.HR_ADMIN },
      });
    }
    if ((actor.actingForHeadEmployeeIds?.length ?? 0) > 0) {
      orClauses.push({
        reportingManagerId: { in: actor.actingForHeadEmployeeIds },
        hrmRole: { not: HrmRole.HR_ADMIN },
      });
    }
    if (orClauses.length === 0) return false;
    const count = await prisma.employee.count({
      where: {
        id: targetEmployeeId,
        deletedAt: null,
        OR: orClauses,
      },
    });
    return count > 0;
  }
  return false;
}

export function maskAadhaar(value: string | null | undefined): string | null {
  if (!value) return null;
  const digits = value.replace(/\D/g, "");
  if (digits.length < 4) return "XXXX";
  return `XXXX-XXXX-${digits.slice(-4)}`;
}

export function maskBankAccount(value: string | null | undefined): string | null {
  if (!value) return null;
  const cleaned = value.trim();
  if (cleaned.length <= 4) return "XXXX";
  return `${"X".repeat(Math.max(4, cleaned.length - 4))}${cleaned.slice(-4)}`;
}

export function maskPan(value: string | null | undefined): string | null {
  if (!value) return null;
  const cleaned = value.trim();
  if (cleaned.length <= 4) return "XXXXX";
  return `XXXXXX${cleaned.slice(-4)}`;
}

export function canViewUnmaskedAadhaar(actor: HrmActor): boolean {
  return isHrAdmin(actor);
}

export function canViewUnmaskedBank(actor: HrmActor): boolean {
  return isHrAdmin(actor) || actor.hrmRole === HrmRole.ACCOUNTANT;
}

export function canViewEmployeeCompensation(actor: HrmActor, targetEmployeeId?: string | null): boolean {
  if (isHrAdmin(actor) || actor.hrmRole === HrmRole.ACCOUNTANT) return true;
  if (targetEmployeeId && actor.employeeId === targetEmployeeId) return true;
  return false;
}
