import { HrmRole, Role } from "@prisma/client";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser, SessionUser } from "@/lib/rbac";

export interface HrmActor {
  user: SessionUser;
  employeeId: string | null;
  hrmRole: HrmRole;
  departmentId: string | null;
}

export const HRM_ROLE_LABELS: Record<HrmRole, string> = {
  HR_ADMIN: "HR Admin",
  MANAGER: "Manager",
  ACCOUNTANT: "Accountant",
  EMPLOYEE: "Employee",
};

export async function getHrmActor(): Promise<HrmActor | null> {
  const user = await getCurrentUser();
  if (!user) return null;

  let linkedEmployee: {
    id: string;
    hrmRole: HrmRole;
    departmentId: string | null;
  } | null = null;

  if (user.id !== "guest-admin") {
    linkedEmployee = await prisma.employee.findFirst({
      where: { userId: user.id, deletedAt: null },
      select: { id: true, hrmRole: true, departmentId: true },
    });
  }

  let effectiveRole: HrmRole;
  if (user.role === Role.SUPER_ADMIN) {
    effectiveRole = HrmRole.HR_ADMIN;
  } else if (linkedEmployee) {
    effectiveRole = linkedEmployee.hrmRole;
  } else if (user.role === Role.SALES_MANAGER) {
    effectiveRole = HrmRole.MANAGER;
  } else {
    effectiveRole = HrmRole.EMPLOYEE;
  }

  return {
    user,
    employeeId: linkedEmployee?.id ?? null,
    hrmRole: effectiveRole,
    departmentId: linkedEmployee?.departmentId ?? null,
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
  return { actor, error: null };
}

export function isHrAdmin(actor: HrmActor): boolean {
  return actor.hrmRole === HrmRole.HR_ADMIN;
}

export function isManagerOrHr(actor: HrmActor): boolean {
  return actor.hrmRole === HrmRole.HR_ADMIN || actor.hrmRole === HrmRole.MANAGER;
}

export function isAccountantOrHr(actor: HrmActor): boolean {
  return actor.hrmRole === HrmRole.HR_ADMIN || actor.hrmRole === HrmRole.ACCOUNTANT;
}

export function employeeScopeWhere(actor: HrmActor) {
  if (actor.hrmRole === HrmRole.HR_ADMIN || actor.hrmRole === HrmRole.ACCOUNTANT) {
    return { deletedAt: null };
  }
  if (actor.hrmRole === HrmRole.MANAGER && actor.employeeId) {
    return {
      deletedAt: null,
      OR: [
        { id: actor.employeeId },
        { reportingManagerId: actor.employeeId },
      ],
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
  if (actor.hrmRole === HrmRole.HR_ADMIN || actor.hrmRole === HrmRole.ACCOUNTANT) {
    return true;
  }
  if (actor.employeeId === targetEmployeeId) {
    return true;
  }
  if (actor.hrmRole === HrmRole.MANAGER && actor.employeeId) {
    const count = await prisma.employee.count({
      where: {
        id: targetEmployeeId,
        deletedAt: null,
        reportingManagerId: actor.employeeId,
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

export function canViewUnmaskedAadhaar(actor: HrmActor): boolean {
  return actor.hrmRole === HrmRole.HR_ADMIN;
}

export function canViewUnmaskedBank(actor: HrmActor): boolean {
  return actor.hrmRole === HrmRole.HR_ADMIN || actor.hrmRole === HrmRole.ACCOUNTANT;
}
