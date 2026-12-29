import bcrypt from "bcryptjs";
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdminOnlyApi } from "@/lib/rbac";
import {
  mapRoleCodeToHrmRole,
  mapRoleCodeToLegacyEnum,
  normalizeLoginMobile,
  normalizeRoleCode,
  validatePasswordStrength,
} from "@/lib/rbac-matrix";
import { generateInviteToken, generateTempPassword } from "@/lib/security";
import { logAudit } from "@/lib/audit";

export const dynamic = "force-dynamic";

const createUserSchema = z.object({
  name: z.string().min(2).max(100),
  email: z.string().email(),
  phone: z.string().max(25).optional().nullable(),
  roleCode: z.string().min(2).max(40),
  employeeId: z.string().optional().nullable(),
  departmentId: z.string().optional().nullable(),
  reportingManagerId: z.string().optional().nullable(),
  authMode: z.enum(["TEMP_PASSWORD", "INVITE_LINK", "CUSTOM_PASSWORD"]).default("TEMP_PASSWORD"),
  password: z.string().max(128).optional().nullable(),
  forcePasswordChange: z.boolean().default(true),
});

const patchUserSchema = z.object({
  id: z.string().min(1),
  action: z
    .enum(["UPDATE", "RESET_PASSWORD", "FORCE_LOGOUT", "UNLOCK", "SEND_INVITE"])
    .default("UPDATE"),
  name: z.string().min(2).max(100).optional(),
  phone: z.string().max(25).optional().nullable(),
  roleCode: z.string().min(2).max(40).optional(),
  isActive: z.boolean().optional(),
  employeeId: z.string().optional().nullable(),
  departmentId: z.string().optional().nullable(),
  reportingManagerId: z.string().optional().nullable(),
  password: z.string().max(128).optional(),
  forcePasswordChange: z.boolean().optional(),
});

export async function GET(request: Request) {
  const { error } = await requireAdminOnlyApi();
  if (error) return error;

  const { searchParams } = new URL(request.url);

  const search = searchParams.get("search")?.trim() || "";
  const roleFilter = searchParams.get("role")?.trim() || "ALL";
  const statusFilter = searchParams.get("status")?.trim() || "ALL";

  const [users, unlinkedEmployees, roles, departments, managers] = await Promise.all([
    prisma.user.findMany({
      where: {
        ...(roleFilter !== "ALL" ? { roleCode: roleFilter } : {}),
        ...(statusFilter === "ACTIVE"
          ? { isActive: true }
          : statusFilter === "INACTIVE"
          ? { isActive: false }
          : {}),
        ...(search
          ? {
              OR: [
                { name: { contains: search, mode: "insensitive" } },
                { email: { contains: search, mode: "insensitive" } },
                { phone: { contains: search, mode: "insensitive" } },
              ],
            }
          : {}),
      },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        role: true,
        roleCode: true,
        isActive: true,
        mustChangePassword: true,
        twoFactorEnabled: true,
        failedLoginAttempts: true,
        lockedUntil: true,
        lastLoginAt: true,
        createdAt: true,
        employee: {
          select: {
            id: true,
            empCode: true,
            fullName: true,
            status: true,
            departmentId: true,
            reportingManagerId: true,
            department: { select: { name: true, code: true } },
            reportingManager: { select: { id: true, fullName: true, empCode: true } },
          },
        },
      },
      orderBy: [{ roleCode: "asc" }, { name: "asc" }],
    }),
    prisma.employee.findMany({
      where: { userId: null, deletedAt: null, status: { not: "EXITED" } },
      select: {
        id: true,
        empCode: true,
        fullName: true,
        email: true,
        phone: true,
        designation: true,
        departmentId: true,
        reportingManagerId: true,
        department: { select: { name: true } },
      },
      orderBy: { empCode: "asc" },
    }),
    prisma.portalRole.findMany({
      where: { isActive: true },
      orderBy: { sortOrder: "asc" },
      select: { code: true, name: true, description: true, isSystem: true },
    }),
    prisma.department.findMany({
      where: { isActive: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true, code: true },
    }),
    prisma.employee.findMany({
      where: { deletedAt: null, status: { not: "EXITED" } },
      orderBy: { fullName: "asc" },
      select: { id: true, empCode: true, fullName: true, designation: true },
    }),
  ]);

  const activeAdminCount = await prisma.user.count({
    where: { roleCode: "ADMIN", isActive: true },
  });

  return NextResponse.json({
    users,
    unlinkedEmployees,
    roles,
    departments,
    managers,
    activeAdminCount,
  });
}

export async function POST(request: Request) {
  const { user: actor, error } = await requireAdminOnlyApi();
  if (error) return error;

  const body = await request.json();
  const parsed = createUserSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", issues: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const email = parsed.data.email.trim().toLowerCase();
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    return NextResponse.json({ error: "Email is already registered" }, { status: 409 });
  }

  const roleCode = normalizeRoleCode(undefined, parsed.data.roleCode);
  const roleExists = await prisma.portalRole.findUnique({ where: { code: roleCode } });
  if (!roleExists?.isActive) {
    return NextResponse.json({ error: `Unknown role: ${roleCode}` }, { status: 400 });
  }

  let oneTimePassword: string | null = null;
  let invitePath: string | null = null;
  let inviteTokenHash: string | null = null;
  let inviteExpiresAt: Date | null = null;
  let rawPasswordToHash: string;

  if (parsed.data.authMode === "CUSTOM_PASSWORD" && parsed.data.password) {
    const strengthErr = validatePasswordStrength(parsed.data.password);
    if (strengthErr) {
      return NextResponse.json({ error: strengthErr }, { status: 400 });
    }
    rawPasswordToHash = parsed.data.password;
  } else if (parsed.data.authMode === "INVITE_LINK") {
    const inv = generateInviteToken();
    inviteTokenHash = inv.tokenHash;
    inviteExpiresAt = new Date(Date.now() + 72 * 3600_000);
    invitePath = `/set-password?token=${inv.token}`;
    rawPasswordToHash = generateTempPassword();
  } else {
    oneTimePassword = parsed.data.password?.trim() || generateTempPassword();
    if (parsed.data.password) {
      const strengthErr = validatePasswordStrength(oneTimePassword);
      if (strengthErr) {
        return NextResponse.json({ error: strengthErr }, { status: 400 });
      }
    }
    rawPasswordToHash = oneTimePassword;
  }

  const passwordHash = await bcrypt.hash(rawPasswordToHash, 10);
  const mobileNorm = parsed.data.phone ? normalizeLoginMobile(parsed.data.phone) : null;

  const created = await prisma.$transaction(async (tx) => {
    const newUser = await tx.user.create({
      data: {
        name: parsed.data.name.trim(),
        email,
        passwordHash,
        phone: parsed.data.phone?.trim() || null,
        mobileNormalized: mobileNorm,
        role: mapRoleCodeToLegacyEnum(roleCode),
        roleCode,
        isActive: true,
        mustChangePassword:
          parsed.data.authMode === "INVITE_LINK" || parsed.data.forcePasswordChange,
        inviteTokenHash,
        inviteExpiresAt,
      },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        role: true,
        roleCode: true,
        isActive: true,
        mustChangePassword: true,
        twoFactorEnabled: true,
        lastLoginAt: true,
        lockedUntil: true,
        createdAt: true,
      },
    });

    if (parsed.data.employeeId) {
      await tx.employee.update({
        where: { id: parsed.data.employeeId },
        data: {
          userId: newUser.id,
          hrmRole: mapRoleCodeToHrmRole(roleCode),
          ...(parsed.data.departmentId !== undefined
            ? { departmentId: parsed.data.departmentId || null }
            : {}),
          ...(parsed.data.reportingManagerId !== undefined
            ? { reportingManagerId: parsed.data.reportingManagerId || null }
            : {}),
        },
      });
    }

    return newUser;
  });

  await logAudit({
    actorId: actor.id,
    action: "USER_CREATE",
    entityType: "User",
    entityId: created.id,
    after: {
      email: created.email,
      roleCode: created.roleCode,
      employeeId: parsed.data.employeeId ?? null,
      authMode: parsed.data.authMode,
    },
    request,
  });

  return NextResponse.json(
    {
      user: created,
      oneTimePassword,
      invitePath,
    },
    { status: 201 }
  );
}

export async function PATCH(request: Request) {
  const { user: actor, error } = await requireAdminOnlyApi();
  if (error) return error;

  const body = await request.json();
  const parsed = patchUserSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", issues: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const existing = await prisma.user.findUnique({
    where: { id: parsed.data.id },
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      role: true,
      roleCode: true,
      isActive: true,
      mustChangePassword: true,
      sessionVersion: true,
      employee: { select: { id: true, departmentId: true, reportingManagerId: true, hrmRole: true } },
    },
  });
  if (!existing) {
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }

  const nextRoleCode =
    parsed.data.roleCode !== undefined
      ? normalizeRoleCode(undefined, parsed.data.roleCode)
      : existing.roleCode;

  // Users cannot change their own role or deactivate themselves
  if (existing.id === actor.id && nextRoleCode !== existing.roleCode) {
    return NextResponse.json(
      { error: "You cannot change your own role." },
      { status: 400 }
    );
  }
  if (existing.id === actor.id && parsed.data.isActive === false) {
    return NextResponse.json(
      { error: "You cannot deactivate your own account." },
      { status: 400 }
    );
  }

  // Last active Admin protection
  const isDemotingAdmin =
    existing.roleCode === "ADMIN" &&
    existing.isActive &&
    (nextRoleCode !== "ADMIN" || parsed.data.isActive === false);
  if (isDemotingAdmin) {
    const activeAdmins = await prisma.user.count({
      where: { roleCode: "ADMIN", isActive: true },
    });
    if (activeAdmins <= 1) {
      return NextResponse.json(
        { error: "Last active Admin protection: cannot demote or deactivate the only active Admin." },
        { status: 400 }
      );
    }
  }

  // Head deactivation protection: require successor if Head leads a branch or has subordinates
  if (parsed.data.isActive === false && existing.isActive && existing.employee?.id) {
    const [headedCount, subCount] = await Promise.all([
      prisma.orgBranch.count({ where: { headEmployeeId: existing.employee.id, isActive: true } }),
      prisma.employee.count({ where: { reportingManagerId: existing.employee.id, deletedAt: null } }),
    ]);
    if (headedCount > 0 || subCount > 0) {
      return NextResponse.json(
        {
          error:
            "SUCCESSOR_REQUIRED: Choose a successor in the Org Chart to take over this Head's branch/team before deactivating.",
        },
        { status: 400 }
      );
    }
  }

  let oneTimePassword: string | null = null;
  let invitePath: string | null = null;
  const updateData: Record<string, unknown> = {};
  let auditAction = "USER_UPDATE";
  let bumpSession = false;

  if (parsed.data.action === "FORCE_LOGOUT") {
    bumpSession = true;
    auditAction = "USER_FORCE_LOGOUT";
  } else if (parsed.data.action === "UNLOCK") {
    updateData.failedLoginAttempts = 0;
    updateData.lockedUntil = null;
    auditAction = "USER_UNLOCK";
  } else if (parsed.data.action === "RESET_PASSWORD") {
    const pwd = parsed.data.password?.trim() || generateTempPassword();
    if (parsed.data.password) {
      const errMsg = validatePasswordStrength(pwd);
      if (errMsg) return NextResponse.json({ error: errMsg }, { status: 400 });
    }
    updateData.passwordHash = await bcrypt.hash(pwd, 10);
    updateData.mustChangePassword = parsed.data.forcePasswordChange ?? true;
    updateData.failedLoginAttempts = 0;
    updateData.lockedUntil = null;
    oneTimePassword = pwd;
    bumpSession = true;
    auditAction = "PASSWORD_RESET";
  } else if (parsed.data.action === "SEND_INVITE") {
    const inv = generateInviteToken();
    updateData.inviteTokenHash = inv.tokenHash;
    updateData.inviteExpiresAt = new Date(Date.now() + 72 * 3600_000);
    updateData.mustChangePassword = true;
    invitePath = `/set-password?token=${inv.token}`;
    auditAction = "USER_INVITE_SENT";
  } else {
    if (parsed.data.name !== undefined) updateData.name = parsed.data.name.trim();
    if (parsed.data.phone !== undefined) {
      updateData.phone = parsed.data.phone?.trim() || null;
      updateData.mobileNormalized = parsed.data.phone
        ? normalizeLoginMobile(parsed.data.phone)
        : null;
    }
    if (parsed.data.roleCode !== undefined && nextRoleCode !== existing.roleCode) {
      const roleExists = await prisma.portalRole.findUnique({ where: { code: nextRoleCode } });
      if (!roleExists?.isActive) {
        return NextResponse.json({ error: `Unknown role: ${nextRoleCode}` }, { status: 400 });
      }
      updateData.roleCode = nextRoleCode;
      updateData.role = mapRoleCodeToLegacyEnum(nextRoleCode);
      bumpSession = true;
      auditAction = "ROLE_CHANGE";
    }
    if (parsed.data.isActive !== undefined && parsed.data.isActive !== existing.isActive) {
      updateData.isActive = parsed.data.isActive;
      if (!parsed.data.isActive) {
        bumpSession = true;
        auditAction = "USER_DEACTIVATE";
      } else {
        updateData.failedLoginAttempts = 0;
        updateData.lockedUntil = null;
        auditAction = "USER_REACTIVATE";
      }
    }
    if (parsed.data.forcePasswordChange !== undefined) {
      updateData.mustChangePassword = parsed.data.forcePasswordChange;
    }
    if (parsed.data.password) {
      const errMsg = validatePasswordStrength(parsed.data.password);
      if (errMsg) return NextResponse.json({ error: errMsg }, { status: 400 });
      updateData.passwordHash = await bcrypt.hash(parsed.data.password, 10);
      bumpSession = true;
    }
  }

  if (bumpSession) {
    updateData.sessionVersion = { increment: 1 };
  }

  const updated = await prisma.$transaction(async (tx) => {
    const u = await tx.user.update({
      where: { id: existing.id },
      data: updateData,
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        role: true,
        roleCode: true,
        isActive: true,
        mustChangePassword: true,
        twoFactorEnabled: true,
        failedLoginAttempts: true,
        lockedUntil: true,
        lastLoginAt: true,
        sessionVersion: true,
        createdAt: true,
        employee: {
          select: {
            id: true,
            empCode: true,
            fullName: true,
            status: true,
            departmentId: true,
            reportingManagerId: true,
            department: { select: { name: true, code: true } },
            reportingManager: { select: { id: true, fullName: true, empCode: true } },
          },
        },
      },
    });

    const targetEmployeeId =
      parsed.data.employeeId !== undefined
        ? parsed.data.employeeId
        : existing.employee?.id ?? null;

    if (parsed.data.employeeId !== undefined && existing.employee && parsed.data.employeeId !== existing.employee.id) {
      await tx.employee.update({
        where: { id: existing.employee.id },
        data: { userId: null },
      });
    }

    if (targetEmployeeId) {
      await tx.employee.update({
        where: { id: targetEmployeeId },
        data: {
          userId: u.id,
          hrmRole: mapRoleCodeToHrmRole(u.roleCode),
          ...(parsed.data.departmentId !== undefined
            ? { departmentId: parsed.data.departmentId || null }
            : {}),
          ...(parsed.data.reportingManagerId !== undefined
            ? { reportingManagerId: parsed.data.reportingManagerId || null }
            : {}),
        },
      });
    }

    return u;
  });

  await logAudit({
    actorId: actor.id,
    action: auditAction,
    entityType: "User",
    entityId: updated.id,
    before: {
      roleCode: existing.roleCode,
      isActive: existing.isActive,
      name: existing.name,
      employeeId: existing.employee?.id ?? null,
    },
    after: {
      roleCode: updated.roleCode,
      isActive: updated.isActive,
      name: updated.name,
      sessionInvalidated: bumpSession,
    },
    request,
  });

  return NextResponse.json({
    user: updated,
    oneTimePassword,
    invitePath,
  });
}
