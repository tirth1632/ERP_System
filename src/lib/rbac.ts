import { cache } from "react";
import { DataScope, PermissionLevel, Role } from "@prisma/client";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma, primary } from "@/lib/prisma";
import {hasCrmEdit, hasGrant, hasExited} from "@/lib/company-access";
import {companyKey, requestCompanyKey} from "@/lib/company-context";
import { logAudit } from "@/lib/audit";
import { verifyViewAsToken, VIEW_AS_COOKIE_NAME } from "@/lib/view-as";
import {
  evaluateLegacyPermission,
  getDefaultMatrixForRole,
  LegacyPermission,
  MatrixEntry,
  ModuleKey,
  normalizeRoleCode,
  satisfiesAccessLevel,
  SYSTEM_ROLE_LABELS,
} from "@/lib/rbac-matrix";

export type Permission = LegacyPermission;

export interface SessionUser {
  company?:string;
  home?:string;
  id: string;
  name: string;
  email: string;
  role: Role;
  roleCode: string;
  roleName: string;
  phone?: string | null;
  employeeId: string | null;
  empCode: string | null;
  departmentId: string | null;
  departmentName: string | null;
  sessionVersion: number;
  mustChangePassword: boolean;
  twoFactorEnabled: boolean;
  isViewAsPreview?: boolean;
  realAdminId?: string;
  realAdminName?: string;
  matrix: Record<ModuleKey, MatrixEntry>;
}

const MATRIX_CACHE_TTL_MS = 30_000;
type MatrixCache = {
  expiresAt: number;
  byRole: Map<string, Record<ModuleKey, MatrixEntry>>;
  roleNames: Map<string, string>;
};
const matrixCaches=new Map<string,MatrixCache>();

export function invalidatePermissionMatrixCache() {
  matrixCaches.delete(companyKey());
}

export async function loadPermissionMatrixFromDb(): Promise<{
  byRole: Map<string, Record<ModuleKey, MatrixEntry>>;
  roleNames: Map<string, string>;
}> {
  const key=companyKey();
  let matrixCache=matrixCaches.get(key);
  if (matrixCache && Date.now() < matrixCache.expiresAt) {
    return matrixCache;
  }

  const [roles, rows] = await Promise.all([
    prisma.portalRole.findMany({ select: { code: true, name: true, isActive: true } }),
    prisma.modulePermission.findMany({
      orderBy: [{ sortOrder: "asc" }],
    }),
  ]);

  const roleNames = new Map<string, string>(
    Object.entries(SYSTEM_ROLE_LABELS)
  );
  const inactive = new Set(roles.filter(r => !r.isActive).map(r => r.code));
  for (const systemCode of roleNames.keys()) {
    if (inactive.has(normalizeRoleCode(undefined, systemCode))) roleNames.delete(systemCode);
  }
  for (const r of roles) if (r.isActive) roleNames.set(r.code, r.name);

  const byRole = new Map<string, Record<ModuleKey, MatrixEntry>>();
  for (const row of rows) {
    if (inactive.has(row.roleCode)) continue;
    let map = byRole.get(row.roleCode);
    if (!map) {
      map = getDefaultMatrixForRole(row.roleCode);
      byRole.set(row.roleCode, map);
    }
    const key = row.moduleKey as ModuleKey;
    map[key] = {
      moduleKey: key,
      moduleLabel: row.moduleLabel,
      accessLevel: row.accessLevel,
      scope: row.scope,
      notes: row.notes,
      constraintsJson: (row.constraintsJson as Record<string, unknown> | null) ?? null,
    };
  }

  matrixCache = {
    expiresAt: Date.now() + MATRIX_CACHE_TTL_MS,
    byRole,
    roleNames,
  };

  matrixCaches.set(key,matrixCache);
  return matrixCache;
}

export async function getRoleMatrix(roleCode: string): Promise<Record<ModuleKey, MatrixEntry>> {
  const norm = normalizeRoleCode(undefined, roleCode);
  try {
    const { byRole } = await loadPermissionMatrixFromDb();
    return byRole.get(norm) ?? getDefaultMatrixForRole(norm);
  } catch {
    return getDefaultMatrixForRole(norm);
  }
}

export function hasModuleAccess(
  userOrRole: SessionUser | Role | string | undefined | null,
  moduleKey: ModuleKey,
  requiredLevel: PermissionLevel = "VIEW"
): boolean {
  if (!userOrRole) return false;
  if (typeof userOrRole === "object" && "matrix" in userOrRole) {
    const entry = userOrRole.matrix[moduleKey];
    return satisfiesAccessLevel(entry?.accessLevel, requiredLevel);
  }
  const roleCode = normalizeRoleCode(String(userOrRole));
  const defaults = getDefaultMatrixForRole(roleCode);
  return satisfiesAccessLevel(defaults[moduleKey]?.accessLevel, requiredLevel);
}

export function getModuleAccess(
  user: SessionUser | null | undefined,
  moduleKey: ModuleKey
): { accessLevel: PermissionLevel; scope: DataScope; constraintsJson?: Record<string, unknown> | null } {
  if (!user) return { accessLevel: "NONE", scope: "OWN" };
  const entry = user.matrix[moduleKey];
  if (!entry) return { accessLevel: "NONE", scope: "OWN" };
  return {
    accessLevel: entry.accessLevel,
    scope: entry.scope,
    constraintsJson: entry.constraintsJson,
  };
}

export function isModulePartVisible(
  user: SessionUser | null | undefined,
  moduleKey: ModuleKey,
  partKey: string
): boolean {
  if (!user) return false;
  const entry = user.matrix[moduleKey];
  if (!entry || entry.accessLevel === "NONE") return false;
  const visibleParts = entry.constraintsJson?.visibleParts as Record<string, boolean> | undefined;
  if (!visibleParts) return true;
  if (partKey in visibleParts) return Boolean(visibleParts[partKey]);
  return true;
}

/**
 * Resolves legacy permissions against either a live SessionUser (DB matrix) or a Role/roleCode fallback.
 */
export function hasPermission(
  roleOrUser: SessionUser | Role | string | undefined | null,
  permission: Permission
): boolean {
  if (!roleOrUser) return false;
  if (typeof roleOrUser === "object" && "matrix" in roleOrUser) {
    return evaluateLegacyPermission(roleOrUser.matrix, permission);
  }
  const norm = normalizeRoleCode(String(roleOrUser));
  return evaluateLegacyPermission(getDefaultMatrixForRole(norm), permission);
}

export function isAdminRole(userOrRole: SessionUser | Role | string | undefined | null): boolean {
  if (!userOrRole) return false;
  const code =
    typeof userOrRole === "object" && "roleCode" in userOrRole
      ? userOrRole.roleCode
      : normalizeRoleCode(String(userOrRole));
  return code === "ADMIN";
}

export function isRecordScopedToUser(
  roleOrUser: SessionUser | Role | string,
  crmScopeOverride?: string | null
): boolean {
  if (typeof roleOrUser === "object" && "matrix" in roleOrUser) {
    const cell = roleOrUser.matrix.crm;
    if (!cell || cell.accessLevel === "NONE") return true;
    if (roleOrUser.roleCode === "ADMIN") return false;
    // Until team membership can be resolved, restrict non-company scopes to assigned records.
    return cell.accessLevel === "ASSIGNED" || cell.accessLevel === "OWN" ||
      (crmScopeOverride ?? cell.scope) !== "ALL";
  }
  const norm = normalizeRoleCode(String(roleOrUser));
  if (norm === "ADMIN") return false;
  if (norm === "SALES_HEAD") return false;
  return true;
}

export function canAccessAssignedRecord(
  user: SessionUser,
  assignedToId: string | null | undefined,
  createdById?: string | null
): boolean {
  if (!isRecordScopedToUser(user)) return true;
  if (assignedToId === user.id) return true;
  if (!assignedToId && createdById === user.id) return true;
  return false;
}

export function ownershipWhereFilter(user: SessionUser) {
  if (!isRecordScopedToUser(user)) return {};
  return {
    OR: [
      { assignedToId: user.id },
      { assignedToId: null, createdById: user.id },
    ],
  };
}

// React memoizes only within the current server render, never across user requests.
export const getCurrentUser = cache(async function getCurrentUser(mode?: "passive"): Promise<SessionUser | null> {
  const session = await auth();
  if (!session?.user?.id) {
    return null;
  }

  try {
    const company=await requestCompanyKey(),home=session.user.home??"main";
    if(company!==(session.user.company??"main"))return null;
    let sourceAdmin=false;
    if(company!==home){
      if(home!=="main")return null;
      const userId=session.user.id;
      const [grant,source]=await Promise.all([
        hasGrant(company, userId),
        primary.user.findUnique({where:{id:userId},select:{
          isActive:true,mustChangePassword:true,sessionVersion:true,lockedUntil:true,roleCode:true,
          employee:{select:{status:true,exitDate:true}}
        }})
      ]);
      if(!grant||!source?.isActive||source.mustChangePassword||source.sessionVersion!==session.user.homeVersion||
         (source.lockedUntil&&source.lockedUntil>new Date())||hasExited(source.employee))return null;
      sourceAdmin=source.roleCode==="ADMIN";
      if(!sourceAdmin && !await hasCrmEdit(primary, source.roleCode))return null;
    }
    const [dbUser, profileSettings] = await Promise.all([
      prisma.user.findUnique({
        where: { id: session.user.id },
        select: {
          id: true,
          name: true,
          email: true,
          phone: true,
          role: true,
          roleCode: true,
          isActive: true,
          sessionVersion: true,
          mustChangePassword: true,
          twoFactorEnabled: true,
          lastActivityAt: true,
          lockedUntil: true,
          employee: {
            select: {
              id: true,
              empCode: true,
              status: true,
              exitDate: true,
              departmentId: true,
              department: { select: { name: true } },
            },
          },
        },
      }),
      prisma.companyProfile.findUnique({
        where: { id: "default" },
        select: { sessionTimeoutMinutes: true },
      }),
    ]);

    if (!dbUser || !dbUser.isActive) return null;
    if(company!==home && dbUser.mustChangePassword)return null;

    // Immediate session invalidation on role change, password reset, deactivation, or logout-all
    if (
      typeof session.user.sessionVersion === "number" &&
      dbUser.sessionVersion !== session.user.sessionVersion
    ) {
      return null;
    }

    // Check brute-force lock
    if (dbUser.lockedUntil && dbUser.lockedUntil.getTime() > Date.now()) {
      return null;
    }

    // Session idle timeout enforcement
    const timeoutMins = profileSettings?.sessionTimeoutMinutes ?? 480;
    if (
      timeoutMins > 0 &&
      dbUser.lastActivityAt &&
      Date.now() - dbUser.lastActivityAt.getTime() > timeoutMins * 60_000
    ) {
      return null;
    }

    // Auto-deactivate exited employees once last working day is reached
    if (hasExited(dbUser.employee)) {
      await prisma.user.update({
        where: { id: dbUser.id },
        data: { isActive: false, sessionVersion: { increment: 1 } },
      });
      await logAudit({
        actorId: dbUser.id,
        action: "USER_AUTO_DEACTIVATE",
        entityType: "User",
        entityId: dbUser.id,
        after: { reason: "Employee marked EXITED on last working day" },
      });
      return null;
    }

    // Refresh activity timestamp passively (throttled to >60s writes)
    if (mode !== "passive" && (
      !dbUser.lastActivityAt ||
      Date.now() - dbUser.lastActivityAt.getTime() > 60_000
    )) {
      void prisma.user
        .update({
          where: { id: dbUser.id },
          data: { lastActivityAt: new Date() },
        })
        .catch(() => {});
    }

    const effectiveRoleCode = normalizeRoleCode(dbUser.role, dbUser.roleCode);
    const requestHeaders = await headers();
    if (effectiveRoleCode === "ADMIN" && requestHeaders.get("x-joyous-pair") === "employee") return null;
    if (requestHeaders.get("x-joyous-workspace") === "1" && effectiveRoleCode !== "ADMIN") return null;
    // A failed permission lookup must never restore access revoked in the database.
    const { byRole, roleNames } = await loadPermissionMatrixFromDb();

    // Check optional Read-Only "View As Role" preview cookie (ADMIN only)
    let previewPayload = null;
    if (effectiveRoleCode === "ADMIN") {
      try {
        const cookieStore = await cookies();
        const rawCookie = cookieStore.get(VIEW_AS_COOKIE_NAME)?.value;
        const verified = verifyViewAsToken(rawCookie);
        if (verified && verified.startedById === dbUser.id) {
          previewPayload = verified;
        }
      } catch {
        // cookies() unavailable in non-request test contexts
      }
    }

    const finalRoleCode = previewPayload
      ? normalizeRoleCode(undefined, previewPayload.roleCode)
      : effectiveRoleCode;
    if (!roleNames.has(finalRoleCode)) return null;
    const matrix = byRole.get(finalRoleCode) ?? getDefaultMatrixForRole(finalRoleCode);
    const phoneCrm = requestHeaders.get("x-joyous-workspace") === "crm";
    if (company !== home && !sourceAdmin && effectiveRoleCode === "ADMIN") return null;
    if (effectiveRoleCode !== "ADMIN" && (company !== home || phoneCrm)) {
      if (home !== "main" || dbUser.mustChangePassword || !["EDIT","FULL"].includes(matrix.crm.accessLevel) ||
          !await hasCrmEdit(prisma, effectiveRoleCode)) return null;
    }

    return {
      company,home,
      id: previewPayload?.targetUserId ?? dbUser.id,
      name: previewPayload?.targetName ?? dbUser.name,
      email: dbUser.email,
      role: dbUser.role,
      roleCode: finalRoleCode,
      roleName: roleNames.get(finalRoleCode) ?? finalRoleCode,
      phone: dbUser.phone,
      employeeId: previewPayload ? (previewPayload.targetEmployeeId ?? null) : (dbUser.employee?.id ?? null),
      empCode: previewPayload ? null : (dbUser.employee?.empCode ?? null),
      departmentId: previewPayload
        ? (previewPayload.targetDepartmentId ?? null)
        : (dbUser.employee?.departmentId ?? null),
      departmentName: previewPayload
        ? (previewPayload.targetDepartmentName ?? null)
        : (dbUser.employee?.department?.name ?? null),
      sessionVersion: dbUser.sessionVersion,
      mustChangePassword: dbUser.mustChangePassword,
      twoFactorEnabled: dbUser.twoFactorEnabled,
      isViewAsPreview: Boolean(previewPayload),
      realAdminId: previewPayload ? dbUser.id : undefined,
      realAdminName: previewPayload ? dbUser.name : undefined,
      matrix,
    };
  } catch {
    return null;
  }
});

export async function requirePageAccess(
  moduleKey?: ModuleKey,
  requiredLevel: PermissionLevel = "VIEW"
): Promise<SessionUser> {
  const session = await auth();
  const user = await getCurrentUser();
  if (!user) {
    if (session?.user?.id) {
      redirect("/api/auth/session-expired");
    }
    redirect("/login");
  }
  if (user.mustChangePassword) {
    redirect("/change-password");
  }
  if (moduleKey && !hasModuleAccess(user, moduleKey, requiredLevel)) {
    redirect("/forbidden");
  }
  return user;
}

export async function requireApiAuth(permission?: Permission): Promise<
  | { user: SessionUser; error: null }
  | { user: null; error: NextResponse }
> {
  const user = await getCurrentUser();
  if (!user) {
    return {
      user: null,
      error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    };
  }
  if (permission && !hasPermission(user, permission)) {
    return {
      user: null,
      error: NextResponse.json(
        { error: "Forbidden: insufficient permissions", requiredPermission: permission },
        { status: 403 }
      ),
    };
  }
  return { user, error: null };
}

export async function requireModuleApiAccess(
  moduleKey: ModuleKey,
  requiredLevel: PermissionLevel = "VIEW"
): Promise<
  | { user: SessionUser; error: null }
  | { user: null; error: NextResponse }
> {
  const user = await getCurrentUser();
  if (!user) {
    return {
      user: null,
      error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    };
  }
  if (!hasModuleAccess(user, moduleKey, requiredLevel)) {
    return {
      user: null,
      error: NextResponse.json(
        {
          error: "Forbidden: you do not have access to this module or action.",
          moduleKey,
          requiredLevel,
        },
        { status: 403 }
      ),
    };
  }
  return { user, error: null };
}

export async function requireAdminOnlyApi(): Promise<
  | { user: SessionUser; error: null }
  | { user: null; error: NextResponse }
> {
  const user = await getCurrentUser();
  if (!user) {
    return {
      user: null,
      error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    };
  }
  if (user.isViewAsPreview || user.roleCode !== "ADMIN") {
    return {
      user: null,
      error: NextResponse.json(
        { error: "Forbidden: Admin access required" },
        { status: 403 }
      ),
    };
  }
  return { user, error: null };
}

export const ROLE_LABELS: Record<string, string> = SYSTEM_ROLE_LABELS;
