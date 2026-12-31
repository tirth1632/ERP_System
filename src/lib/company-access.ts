import type { PrismaClient } from "@prisma/client";
import type { SessionUser } from "./rbac";
import { companyDb, primary } from "./prisma";
import { normalizeRoleCode } from "./rbac-matrix";

export function hasExited(employee: { status: string; exitDate: Date | null } | null) {
  const end = new Date();
  end.setUTCHours(23, 59, 59, 999);
  return employee?.status === "EXITED" && (!employee.exitDate || employee.exitDate <= end);
}

export function canSwitch(user: SessionUser) {
  return user.home === "main" && !user.isViewAsPreview && !user.mustChangePassword &&
    (user.roleCode === "ADMIN" || ["EDIT", "FULL"].includes(user.matrix.crm?.accessLevel));
}

// Switching and linked sessions must not depend on the cached permission matrix.
export async function hasCrmEdit(db: PrismaClient, roleCode: string) {
  return !!await db.modulePermission.findFirst({
    where: { roleCode, moduleKey: "crm", role: { isActive: true }, accessLevel: { in: ["EDIT", "FULL"] } },
    select: { roleCode: true },
  });
}

export async function hasGrant(company: string, userId: string) {
  return !!await primary.companyGrant.findUnique({
    where: { company_userId: { company, userId }, space: { ready: true } },
    select: { company: true },
  });
}

// Call only for the authenticated home or a company selected by a live grant.
async function account(code: string, user: SessionUser) {
  const db = companyDb(code);
  const target = await db.user.findUnique({
    where: { id: user.id },
    select: {
      id: true, name: true, email: true, phone: true, role: true, roleCode: true,
      sessionVersion: true, mustChangePassword: true, isActive: true, lockedUntil: true,
      employee: { select: { status: true, exitDate: true } },
    },
  });
  if (!target?.isActive || target.mustChangePassword ||
      (target.lockedUntil && target.lockedUntil > new Date())) return null;
  if (hasExited(target.employee)) return null;

  const role = normalizeRoleCode(target.role, target.roleCode);
  // A grant made before an admin was demoted may still point at an admin identity.
  if (role === "ADMIN") return user.roleCode === "ADMIN" ? target : null;
  return await hasCrmEdit(db, role) ? target : null;
}

export async function switchTarget(user: SessionUser, code: string) {
  if (!canSwitch(user) || code === user.company) return null;
  if (code !== "main" && !await hasGrant(code, user.id)) return null;
  if (user.company === "main" && user.roleCode !== "ADMIN" && !await hasCrmEdit(primary, user.roleCode)) return null;
  return account(code, user);
}

export async function choices(user: SessionUser) {
  if (!canSwitch(user)) return [];
  if (user.company === "main" && user.roleCode !== "ADMIN" && !await hasCrmEdit(primary, user.roleCode)) return [];
  const [base, spaces] = await Promise.all([
    primary.companyProfile.findUnique({ where: { id: "default" }, select: { companyName: true } }),
    primary.companySpace.findMany({
      where: { ready: true, grants: { some: { userId: user.id } } },
      select: { code: true, name: true }, orderBy: { name: "asc" },
    }),
  ]);
  const available = await Promise.all(spaces.map(async space => {
    if (space.code === user.company) return space;
    try {
      return await account(space.code, user) ? space : null;
    } catch {
      // A single unavailable schema must not take down the current workspace.
      return null;
    }
  }));
  return [{ code: "main", name: base?.companyName ?? "Main company" }, ...available.filter(s => s !== null)];
}
