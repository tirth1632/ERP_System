import { Role } from "@prisma/client";
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export type Permission =
  | "hrm:read"
  | "hrm:write"
  | "leads:read"
  | "leads:write"
  | "leads:delete"
  | "leads:reopen"
  | "leads:import"
  | "leads:export"
  | "customers:read"
  | "customers:write"
  | "customers:delete"
  | "activities:write"
  | "quotations:read"
  | "quotations:write"
  | "quotations:convert"
  | "products:read"
  | "products:write"
  | "reports:read"
  | "reports:export"
  | "settings:read"
  | "settings:write"
  | "users:manage"
  | "audit:read";

const ROLE_PERMISSIONS: Record<Role, Set<Permission>> = {
  SUPER_ADMIN: new Set<Permission>([
    "hrm:read",
    "hrm:write",
    "leads:read",
    "leads:write",
    "leads:delete",
    "leads:reopen",
    "leads:import",
    "leads:export",
    "customers:read",
    "customers:write",
    "customers:delete",
    "activities:write",
    "quotations:read",
    "quotations:write",
    "quotations:convert",
    "products:read",
    "products:write",
    "reports:read",
    "reports:export",
    "settings:read",
    "settings:write",
    "users:manage",
    "audit:read",
  ]),
  SALES_MANAGER: new Set<Permission>([
    "hrm:read",
    "hrm:write",
    "leads:read",
    "leads:write",
    "leads:delete",
    "leads:reopen",
    "leads:import",
    "leads:export",
    "customers:read",
    "customers:write",
    "customers:delete",
    "activities:write",
    "quotations:read",
    "quotations:write",
    "quotations:convert",
    "products:read",
    "products:write",
    "reports:read",
    "reports:export",
    "settings:read",
    "audit:read",
  ]),
  SALES_EXECUTIVE: new Set<Permission>([
    "hrm:read",
    "leads:read",
    "leads:write",
    "leads:import",
    "leads:export",
    "customers:read",
    "customers:write",
    "activities:write",
    "quotations:read",
    "quotations:write",
    "quotations:convert",
    "products:read",
    "reports:read",
    "reports:export",
  ]),
  VIEWER: new Set<Permission>([
    "hrm:read",
    "leads:read",
    "customers:read",
    "quotations:read",
    "products:read",
    "reports:read",
    "reports:export",
  ]),
};

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  phone?: string | null;
}

export function hasPermission(role: Role | undefined | null, permission: Permission): boolean {
  if (!role) return false;
  return ROLE_PERMISSIONS[role]?.has(permission) ?? false;
}

export function isRecordScopedToUser(role: Role): boolean {
  return role === Role.SALES_EXECUTIVE;
}

export function canAccessAssignedRecord(
  user: SessionUser,
  assignedToId: string | null | undefined,
  createdById?: string | null
): boolean {
  if (!isRecordScopedToUser(user.role)) return true;
  if (assignedToId === user.id) return true;
  if (!assignedToId && createdById === user.id) return true;
  return false;
}

export function ownershipWhereFilter(user: SessionUser) {
  if (!isRecordScopedToUser(user.role)) return {};
  return {
    OR: [
      { assignedToId: user.id },
      { assignedToId: null, createdById: user.id },
    ],
  };
}

export async function getCurrentUser(): Promise<SessionUser | null> {
  const session = await auth();
  if (session?.user?.id && session.user.role) {
    return {
      id: session.user.id,
      name: session.user.name ?? "",
      email: session.user.email ?? "",
      role: session.user.role,
      phone: session.user.phone,
    };
  }

  // Login bypassed for now: resolve default Super Admin from DB or guest fallback
  try {
    const defaultAdmin = await prisma.user.findFirst({
      where: { isActive: true, role: Role.SUPER_ADMIN },
      select: { id: true, name: true, email: true, role: true, phone: true },
      orderBy: { createdAt: "asc" },
    });
    if (defaultAdmin) {
      return defaultAdmin;
    }
  } catch {
    // Fallback if DB is not yet initialized
  }

  return {
    id: "guest-admin",
    name: "Joyous Admin",
    email: "admin@joyousindustries.in",
    role: Role.SUPER_ADMIN,
    phone: null,
  };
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
  if (permission && !hasPermission(user.role, permission)) {
    return {
      user: null,
      error: NextResponse.json({ error: "Forbidden: insufficient permissions" }, { status: 403 }),
    };
  }
  return { user, error: null };
}

export const ROLE_LABELS: Record<Role, string> = {
  SUPER_ADMIN: "Super Admin",
  SALES_MANAGER: "Sales Manager",
  SALES_EXECUTIVE: "Sales Executive",
  VIEWER: "Viewer",
};
