import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdminOnlyApi } from "@/lib/rbac";
import {
  mapRoleCodeToHrmRole,
  mapRoleCodeToLegacyEnum,
  normalizeRoleCode,
} from "@/lib/rbac-matrix";
import { generateInviteToken, generateTempPassword } from "@/lib/security";
import { logAudit } from "@/lib/audit";
import bcrypt from "bcryptjs";
import {
  applyDraftOrgChanges,
  assignOrReplaceBranchHead,
  createOrAllocateOrgMember,
  createTeamInSameRole,
  deactivateHeadWithSuccessor,
  deleteOrgRole,
  getOrgChartWorkspace,
  manageOrgBranch,
  removeBranchHead,
  setBranchActingHead,
} from "@/modules/settings/org-chart.service";

export const dynamic = "force-dynamic";

const actionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("DELETE_ROLE"),
    roleCode: z.string().trim().min(1),
    branchIds: z.array(z.string().min(1)),
  }),
  z.object({
    action: z.literal("ALLOCATE"),
    userId: z.string().optional().nullable(),
    employeeId: z.string().optional().nullable(),
    branchId: z.string().optional().nullable(),
    reportingHeadEmployeeId: z.string().optional().nullable(),
    roleCode: z.string().optional(),
    asDeputy: z.boolean().optional(),
    createLogin: z.boolean().optional(),
    name: z.string().optional(),
    email: z.string().optional(),
    phone: z.string().optional().nullable(),
    designation: z.string().optional(),
    authMode: z.enum(["INVITE_LINK", "TEMP_PASSWORD"]).optional(),
    reason: z.string().optional(),
    displacedHeadAction: z
      .object({
        mode: z.enum(["MOVE_UNALLOCATED", "REASSIGN", "DOWNGRADE_TO_EMPLOYEE"]),
        branchId: z.string().optional().nullable(),
        roleCode: z.string().optional(),
      })
      .optional(),
  }),
  z.object({
    action: z.literal("ASSIGN_HEAD"),
    branchId: z.string().min(1),
    headEmployeeId: z.string().optional().nullable(),
    newPerson: z
      .object({
        name: z.string().min(2),
        email: z.string().email(),
        phone: z.string().optional().nullable(),
        designation: z.string().optional(),
        authMode: z.enum(["INVITE_LINK", "TEMP_PASSWORD"]).optional(),
      })
      .optional(),
    asDeputy: z.boolean().optional(),
    oldHeadAction: z
      .enum(["DOWNGRADE_TO_EMPLOYEE", "DEACTIVATE", "MOVE_UNALLOCATED"])
      .optional(),
    reason: z.string().optional(),
  }),
  z.object({
    action: z.literal("REMOVE_HEAD"),
    branchId: z.string().min(1),
    reason: z.string().optional(),
  }),
  z.object({
    action: z.literal("DEACTIVATE_HEAD"),
    userId: z.string().min(1),
    successorEmployeeId: z.string().optional().nullable(),
    reason: z.string().min(3),
  }),
  z.object({
    action: z.literal("MANAGE_BRANCH"),
    branchAction: z.enum(["CREATE", "UPDATE", "HIDE_EMPTY", "UNHIDE"]),
    branchId: z.string().optional(),
    name: z.string().optional(),
    code: z.string().optional(),
    colorHex: z.string().optional(),
    departmentId: z.string().optional().nullable(),
    newDepartment: z.object({
      name: z.string().trim().min(2).max(100),
      code: z.string().trim().min(2).max(24).regex(/^[A-Za-z0-9_-]+$/, "Use letters, numbers, hyphens or underscores for the department code."),
    }).optional(),
    headRoleCode: z.string().optional(),
    maxTeamSizeWarning: z.coerce.number().int().min(1).max(200).optional(),
  }),
  z.object({
    action: z.literal("ADD_TEAM"),
    sourceBranchId: z.string().min(1),
    teamName: z.string().max(80).optional(),
    headEmployeeId: z.string().optional().nullable(),
    memberEmployeeIds: z.array(z.string()).optional(),
  }),
  z.object({
    action: z.literal("SET_ACTING_HEAD"),
    branchId: z.string().min(1),
    actingHeadEmployeeId: z.string().nullable(),
    actingFrom: z.string().optional().nullable(),
    actingTo: z.string().optional().nullable(),
    reason: z.string().min(3),
  }),
  z.object({
    action: z.literal("APPLY_DRAFT"),
    reason: z.string().min(3),
    changes: z.array(
      z.object({
        userId: z.string().optional().nullable(),
        employeeId: z.string().optional().nullable(),
        branchId: z.string().nullable(),
        reportingManagerId: z.string().nullable(),
        roleCode: z.string().optional(),
      })
    ),
  }),
  z.object({
    action: z.literal("BULK_ACTION"),
    bulkAction: z.enum(["ALLOCATE", "MOVE", "INVITE", "DEACTIVATE"]),
    userIds: z.array(z.string()).default([]),
    employeeIds: z.array(z.string()).default([]),
    branchId: z.string().optional().nullable(),
    reportingHeadEmployeeId: z.string().optional().nullable(),
    roleCode: z.string().optional(),
    reason: z.string().optional(),
  }),
  z.object({
    action: z.literal("FIX_EXITED_USER"),
    userId: z.string().min(1),
  }),
]);

export async function GET() {
  const { user, error } = await requireAdminOnlyApi();
  if (error) return error;

  try {
    const workspace = await getOrgChartWorkspace(user);
    return NextResponse.json(workspace);
  } catch (err) {
    const msg = (err as Error).message;
    if (msg === "FORBIDDEN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}

export async function POST(request: Request) {
  const { user: actor, error } = await requireAdminOnlyApi();
  if (error) return error;

  const body = await request.json();
  const parsed = actionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid org chart action" },
      { status: 400 }
    );
  }

  try {
    const d = parsed.data;
    if (d.action === "DELETE_ROLE") {
      await deleteOrgRole(actor, d.roleCode, d.branchIds);
      return NextResponse.json({ ok: true });
    }
    if (d.action === "ALLOCATE") {
      const res = await createOrAllocateOrgMember(actor, d, request);
      return NextResponse.json(res);
    }
    if (d.action === "ASSIGN_HEAD") {
      const res = await assignOrReplaceBranchHead(actor, d, request);
      return NextResponse.json(res);
    }
    if (d.action === "REMOVE_HEAD") {
      const res = await removeBranchHead(actor, d, request);
      return NextResponse.json(res);
    }
    if (d.action === "DEACTIVATE_HEAD") {
      const res = await deactivateHeadWithSuccessor(actor, d, request);
      return NextResponse.json(res);
    }
    if (d.action === "MANAGE_BRANCH") {
      const branch = await manageOrgBranch(
        actor,
        {
          action: d.branchAction,
          branchId: d.branchId,
          name: d.name,
          code: d.code,
          colorHex: d.colorHex,
          departmentId: d.departmentId,
          newDepartment: d.newDepartment,
          headRoleCode: d.headRoleCode,
          maxTeamSizeWarning: d.maxTeamSizeWarning,
        },
        request
      );
      return NextResponse.json({ branch });
    }
    if (d.action === "ADD_TEAM") {
      const branch = await createTeamInSameRole(actor, d, request);
      return NextResponse.json({ branch });
    }
    if (d.action === "SET_ACTING_HEAD") {
      const branch = await setBranchActingHead(actor, d, request);
      return NextResponse.json({ branch });
    }
    if (d.action === "APPLY_DRAFT") {
      const res = await applyDraftOrgChanges(actor, d, request);
      return NextResponse.json(res);
    }
    if (d.action === "FIX_EXITED_USER") {
      if (d.userId === actor.id) {
        return NextResponse.json({ error: "Cannot deactivate self" }, { status: 400 });
      }
      await prisma.user.update({
        where: { id: d.userId },
        data: { isActive: false, sessionVersion: { increment: 1 } },
      });
      await logAudit({
        actorId: actor.id,
        action: "USER_AUTO_DEACTIVATE",
        entityType: "User",
        entityId: d.userId,
        after: { reason: "Deactivated exited employee login from Org Chart alert" },
        request,
      });
      return NextResponse.json({ ok: true });
    }

    // BULK_ACTION
    if (d.bulkAction === "ALLOCATE" || d.bulkAction === "MOVE") {
      const target = {
        branchId: d.branchId ?? null,
        reportingManagerId: d.reportingHeadEmployeeId ?? null,
      };
      await applyDraftOrgChanges(actor, {
        reason: d.reason ?? "Bulk move",
        changes: [
          ...d.userIds.map(userId => ({ userId, ...target })),
          ...d.employeeIds.map(employeeId => ({ employeeId, ...target })),
        ],
      }, request);
      return NextResponse.json({ ok: true });
    }

    if (d.bulkAction === "INVITE") {
      const assignedRoleCode = d.roleCode
        ? normalizeRoleCode(undefined, d.roleCode)
        : null;
      const targetBranch = d.branchId
        ? await prisma.orgBranch.findUnique({
            where: { id: d.branchId },
            select: { id: true, departmentId: true, headEmployeeId: true },
          })
        : null;

      const invites: Array<{
        userId: string;
        name: string;
        email: string;
        roleCode: string;
        invitePath: string;
      }> = [];

      for (const uid of d.userIds) {
        const u = await prisma.user.findUnique({
          where: { id: uid },
          select: {
            id: true,
            name: true,
            email: true,
            roleCode: true,
            employee: {
              select: {
                id: true,
                headOfBranches: {
                  select: { id: true, headRoleCode: true, departmentId: true },
                  take: 1,
                },
              },
            },
          },
        });
        if (!u) continue;
        const ledBranch = u.employee?.headOfBranches?.[0] ?? null;
        const inv = generateInviteToken();
        const effectiveTargetRole = ledBranch ? ledBranch.headRoleCode : assignedRoleCode;
        const nextRole =
          effectiveTargetRole && u.id !== actor.id ? effectiveTargetRole : u.roleCode;
        const roleChanged = Boolean(
          effectiveTargetRole && u.id !== actor.id && effectiveTargetRole !== u.roleCode
        );
        const effectiveBranch = ledBranch ?? targetBranch;

        await prisma.user.update({
          where: { id: u.id },
          data: {
            inviteTokenHash: inv.tokenHash,
            inviteExpiresAt: new Date(Date.now() + 72 * 3600_000),
            mustChangePassword: true,
            ...(roleChanged
              ? {
                  roleCode: nextRole,
                  role: mapRoleCodeToLegacyEnum(nextRole),
                  sessionVersion: { increment: 1 },
                }
              : {}),
            ...(effectiveBranch ? { orgBranchId: effectiveBranch.id } : {}),
          },
        });

        if (u.employee?.id && (roleChanged || effectiveBranch)) {
          await prisma.employee.update({
            where: { id: u.employee.id },
            data: {
              ...(roleChanged ? { hrmRole: mapRoleCodeToHrmRole(nextRole) } : {}),
              ...(effectiveBranch
                ? {
                    orgBranchId: effectiveBranch.id,
                    ...(effectiveBranch.departmentId
                      ? { departmentId: effectiveBranch.departmentId }
                      : {}),
                    ...(!ledBranch
                      ? {
                          reportingManagerId:
                            targetBranch?.headEmployeeId &&
                            targetBranch.headEmployeeId !== u.employee.id
                              ? targetBranch.headEmployeeId
                              : null,
                        }
                      : {}),
                  }
                : {}),
            },
          });
        }

        invites.push({
          userId: u.id,
          name: u.name,
          email: u.email,
          roleCode: nextRole,
          invitePath: `/set-password?token=${inv.token}`,
        });
      }

      for (const eid of d.employeeIds) {
        const emp = await prisma.employee.findUnique({
          where: { id: eid },
          select: {
            id: true,
            fullName: true,
            email: true,
            phone: true,
            orgBranchId: true,
            reportingManagerId: true,
            userId: true,
            headOfBranches: {
              select: { id: true, headRoleCode: true, departmentId: true },
              take: 1,
            },
          },
        });
        if (!emp || emp.userId) continue;
        const ledBranch = emp.headOfBranches?.[0] ?? null;
        const effectiveBranch = ledBranch ?? targetBranch;
        const nextRole = ledBranch ? ledBranch.headRoleCode : assignedRoleCode || "EMPLOYEE";
        const normalizedEmail = emp.email.trim().toLowerCase();
        const existingByEmail = await prisma.user.findUnique({
          where: { email: normalizedEmail },
          select: { id: true, roleCode: true, employee: { select: { id: true } } },
        });
        if (existingByEmail) {
          // Never overwrite an Admin user or collide with another linked employee
          if (existingByEmail.roleCode === "ADMIN" || existingByEmail.employee) {
            continue;
          }
          const inv = generateInviteToken();
          const effectiveBranchId = effectiveBranch?.id ?? emp.orgBranchId;
          await prisma.user.update({
            where: { id: existingByEmail.id },
            data: {
              roleCode: nextRole,
              role: mapRoleCodeToLegacyEnum(nextRole),
              orgBranchId: effectiveBranchId,
              mustChangePassword: true,
              inviteTokenHash: inv.tokenHash,
              inviteExpiresAt: new Date(Date.now() + 72 * 3600_000),
              sessionVersion: { increment: 1 },
            },
          });
          await prisma.employee.update({
            where: { id: emp.id },
            data: {
              userId: existingByEmail.id,
              hrmRole: mapRoleCodeToHrmRole(nextRole),
              ...(effectiveBranch
                ? {
                    orgBranchId: effectiveBranch.id,
                    ...(effectiveBranch.departmentId
                      ? { departmentId: effectiveBranch.departmentId }
                      : {}),
                    ...(!ledBranch
                      ? {
                          reportingManagerId:
                            targetBranch?.headEmployeeId &&
                            targetBranch.headEmployeeId !== emp.id
                              ? targetBranch.headEmployeeId
                              : null,
                        }
                      : {}),
                  }
                : {}),
            },
          });
          invites.push({
            userId: existingByEmail.id,
            name: emp.fullName,
            email: normalizedEmail,
            roleCode: nextRole,
            invitePath: `/set-password?token=${inv.token}`,
          });
          continue;
        }
        const inv = generateInviteToken();
        const pwdHash = await bcrypt.hash(generateTempPassword(), 10);
        const effectiveBranchId = effectiveBranch?.id ?? emp.orgBranchId;

        const created = await prisma.user.create({
          data: {
            name: emp.fullName,
            email: normalizedEmail,
            passwordHash: pwdHash,
            phone: emp.phone,
            roleCode: nextRole,
            role: mapRoleCodeToLegacyEnum(nextRole),
            orgBranchId: effectiveBranchId,
            mustChangePassword: true,
            inviteTokenHash: inv.tokenHash,
            inviteExpiresAt: new Date(Date.now() + 72 * 3600_000),
          },
        });
        await prisma.employee.update({
          where: { id: emp.id },
          data: {
            userId: created.id,
            hrmRole: mapRoleCodeToHrmRole(nextRole),
            ...(effectiveBranch
              ? {
                  orgBranchId: effectiveBranch.id,
                  ...(effectiveBranch.departmentId
                    ? { departmentId: effectiveBranch.departmentId }
                    : {}),
                  ...(!ledBranch
                    ? {
                        reportingManagerId:
                          targetBranch?.headEmployeeId &&
                          targetBranch.headEmployeeId !== emp.id
                            ? targetBranch.headEmployeeId
                            : null,
                      }
                    : {}),
                }
              : {}),
          },
        });
        invites.push({
          userId: created.id,
          name: emp.fullName,
          email: normalizedEmail,
          roleCode: nextRole,
          invitePath: `/set-password?token=${inv.token}`,
        });
      }

      await logAudit({
        actorId: actor.id,
        action: "ORG_BULK_INVITE",
        entityType: "User",
        entityId: "bulk",
        after: {
          count: invites.length,
          roleCode: assignedRoleCode ?? "EXISTING_OR_EMPLOYEE",
          branchId: targetBranch?.id ?? null,
        },
        request,
      });
      return NextResponse.json({ ok: true, invites });
    }

    if (d.bulkAction === "DEACTIVATE") {
      for (const uid of d.userIds) {
        await deactivateHeadWithSuccessor(
          actor,
          { userId: uid, reason: d.reason || "Bulk deactivate from Org Chart" },
          request
        );
      }
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ error: "Unsupported bulk action" }, { status: 400 });
  } catch (err) {
    const msg = (err as Error).message;
    if (msg === "FORBIDDEN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
