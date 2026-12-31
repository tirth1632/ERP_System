import { DataScope, HrmRole, PermissionLevel, Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { invalidatePermissionMatrixCache, requireApiAuth } from "@/lib/rbac";
import { getDefaultMatrixForRole, MODULE_DEFINITIONS } from "@/lib/rbac-matrix";
import { ensureRbacMatrixSeeded } from "@/lib/rbac-seed";
import { sections } from "@/lib/portal-access";
import { logAudit } from "@/lib/audit";

const labels = new Map<string,string>(sections.flatMap(s=>s.keys.map(k=>[k,s.label] as const)));
const unavailable = () => NextResponse.json({ error: "Only admins can manage role access." }, {status:403});

export const dynamic = "force-dynamic";

const updateCellsSchema = z.object({
  action: z.literal("UPDATE_MATRIX"),
  reason: z.string().min(3).max(500),
  updates: z.array(
    z.object({
      roleCode: z.string().min(2),
      moduleKey: z.string().min(2),
      accessLevel: z.nativeEnum(PermissionLevel),
      scope: z.nativeEnum(DataScope),
      notes: z.string().max(300).optional().nullable(),
      constraintsJson: z.record(z.string(), z.unknown()).optional().nullable(),
    })
  ),
});

const createRoleSchema = z.object({
  action: z.literal("CREATE_ROLE"),
  code: z.string().min(2).max(32),
  name: z.string().min(2).max(60),
  description: z.string().max(300).optional().nullable(),
  defaultHrmRole: z.nativeEnum(HrmRole).default(HrmRole.EMPLOYEE),
  defaultScope: z.nativeEnum(DataScope).default(DataScope.OWN),
  cloneFromRoleCode: z.string().default("EMPLOYEE"),
  reason: z.string().min(3).max(500),
});

const policySchema = z.object({
  action: z.literal("UPDATE_SECURITY_POLICY"),
  salesMaxDiscountPercent: z.coerce.number().min(0).max(100),
  salesHeadCrmScope: z.enum(["ALL", "TEAM"]),
  sessionTimeoutMinutes: z.coerce.number().int().min(15).max(10080),
  maxLoginFailures: z.coerce.number().int().min(3).max(20),
  lockoutMinutes: z.coerce.number().int().min(1).max(1440),
  reason: z.string().min(3).max(500),
});

export async function GET() {
  const { user, error } = await requireApiAuth("settings:read");
  if (error) return error;

  if (user.roleCode !== "ADMIN" || user.isViewAsPreview) return unavailable();
  await ensureRbacMatrixSeeded(prisma);

  const [roles, cells, history, profile] = await Promise.all([
    prisma.portalRole.findMany({
      where: { isActive: true },
      orderBy: { sortOrder: "asc" },
    }),
    prisma.modulePermission.findMany({
      where: { role: { isActive: true }, moduleKey: { in: Array.from(labels.keys()) } },
      orderBy: [{ sortOrder: "asc" }],
    }),
    prisma.permissionMatrixHistory.findMany({
      include: {
        changedBy: { select: { name: true, email: true } },
      },
      orderBy: { changedAt: "desc" },
      take: 60,
    }),
    prisma.companyProfile.findUnique({
      where: { id: "default" },
      select: {
        salesMaxDiscountPercent: true,
        salesHeadCrmScope: true,
        sessionTimeoutMinutes: true,
        maxLoginFailures: true,
        lockoutMinutes: true,
      },
    }),
  ]);

  return NextResponse.json({
    roles,
    cells: cells.map(({roleCode,moduleKey,accessLevel,scope})=>({roleCode,moduleKey,accessLevel,scope})),
    history: history.map((h) => ({
      ...h,
      moduleLabel: labels.get(h.moduleKey) ?? h.moduleLabel,
      changedAt: h.changedAt.toISOString(),
    })),
    policyConfig: {
      salesMaxDiscountPercent: Number(profile?.salesMaxDiscountPercent ?? 15),
      salesHeadCrmScope: profile?.salesHeadCrmScope ?? "ALL",
      sessionTimeoutMinutes: profile?.sessionTimeoutMinutes ?? 480,
      maxLoginFailures: profile?.maxLoginFailures ?? 5,
      lockoutMinutes: profile?.lockoutMinutes ?? 15,
    },
  });
}

export async function PATCH(request: Request) {
  const { user: actor, error } = await requireApiAuth("settings:write");
  if (error) return error;

  if (actor.roleCode !== "ADMIN" || actor.isViewAsPreview) return unavailable();
  const body = await request.json();

  if (body?.action === "UPDATE_MATRIX") {
    const parsed = updateCellsSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Validation failed" },
        { status: 400 }
      );
    }

    const { updates, reason } = parsed.data;
    if (updates.some(u=>!labels.has(u.moduleKey))) {
      return NextResponse.json({error:"This permission cannot be edited here."},{status:400});
    }
    const modMap = new Map(MODULE_DEFINITIONS.map((m) => [m.key, m]));
    let changedCount = 0;

    await prisma.$transaction(async (tx) => {
      for (const upd of updates) {
        const existing = await tx.modulePermission.findUnique({
          where: {
            roleCode_moduleKey: {
              roleCode: upd.roleCode,
              moduleKey: upd.moduleKey,
            },
          },
        });

        const modDef = modMap.get(upd.moduleKey as never);
        const modLabel = labels.get(upd.moduleKey) ?? modDef?.label ?? upd.moduleKey;

        const constraintsChanged =
          upd.constraintsJson !== undefined &&
          JSON.stringify(existing?.constraintsJson ?? null) !==
            JSON.stringify(upd.constraintsJson ?? null);

        const changed =
          !existing ||
          existing.accessLevel !== upd.accessLevel ||
          existing.scope !== upd.scope ||
          constraintsChanged;

        if (!changed) continue;

        const nextJson =
          upd.constraintsJson === null
            ? Prisma.JsonNull
            : upd.constraintsJson !== undefined
            ? (upd.constraintsJson as Prisma.InputJsonValue)
            : undefined;

        await tx.modulePermission.upsert({
          where: {
            roleCode_moduleKey: {
              roleCode: upd.roleCode,
              moduleKey: upd.moduleKey,
            },
          },
          update: {
            accessLevel: upd.accessLevel,
            scope: upd.scope,
            ...(upd.notes !== undefined ? { notes: upd.notes } : {}),
            ...(nextJson !== undefined ? { constraintsJson: nextJson } : {}),
            updatedById: actor.id,
          },
          create: {
            roleCode: upd.roleCode,
            moduleKey: upd.moduleKey,
            moduleLabel: modLabel,
            accessLevel: upd.accessLevel,
            scope: upd.scope,
            notes: upd.notes ?? null,
            ...(nextJson !== undefined ? { constraintsJson: nextJson } : {}),
            sortOrder: modDef?.sortOrder ?? 99,
            updatedById: actor.id,
          },
        });

        await tx.permissionMatrixHistory.create({
          data: {
            roleCode: upd.roleCode,
            moduleKey: upd.moduleKey,
            moduleLabel: modLabel,
            previousLevel: existing?.accessLevel ?? null,
            nextLevel: upd.accessLevel,
            previousScope: existing?.scope ?? null,
            nextScope: upd.scope,
            reason: reason.trim(),
            changedById: actor.id,
          },
        });
        changedCount += 1;
      }
    }, { timeout: 30000 });

    invalidatePermissionMatrixCache();

    await logAudit({
      actorId: actor.id,
      action: "PERMISSION_MATRIX_UPDATE",
      entityType: "ModulePermission",
      entityId: "matrix",
      after: { changedCount, reason },
      request,
    });

    return NextResponse.json({ ok: true, changedCount });
  }

  if (body?.action === "CREATE_ROLE") {
    const parsed = createRoleSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid role input" },
        { status: 400 }
      );
    }

    const code = parsed.data.code
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_]+/g, "_");
    const dup = await prisma.portalRole.findUnique({ where: { code } });
    if (dup) {
      return NextResponse.json({ error: `Role code '${code}' already exists.` }, { status: 409 });
    }

    const templateCells = await prisma.modulePermission.findMany({
      where: { roleCode: parsed.data.cloneFromRoleCode },
    });
    const fallbackMap = getDefaultMatrixForRole(parsed.data.cloneFromRoleCode);

    const roleCount = await prisma.portalRole.count();

    await prisma.$transaction(async (tx) => {
      await tx.portalRole.create({
        data: {
          code,
          name: parsed.data.name.trim(),
          description: parsed.data.description?.trim() || null,
          defaultHrmRole: parsed.data.defaultHrmRole,
          defaultScope: parsed.data.defaultScope,
          isSystem: false,
          isActive: true,
          sortOrder: roleCount + 1,
        },
      });

      for (const mod of MODULE_DEFINITIONS) {
        const cloned = templateCells.find((c) => c.moduleKey === mod.key);
        const fb = fallbackMap[mod.key];
        await tx.modulePermission.create({
          data: {
            roleCode: code,
            moduleKey: mod.key,
            moduleLabel: mod.label,
            accessLevel: mod.key==="settings_admin" ? "NONE" : cloned?.accessLevel ?? fb.accessLevel,
            scope: cloned?.scope ?? fb.scope,
            notes: cloned?.notes ?? fb.notes ?? null,
            sortOrder: mod.sortOrder,
            updatedById: actor.id,
          },
        });
      }

      await tx.permissionMatrixHistory.create({
        data: {
          roleCode: code,
          moduleKey: "*ROLE*",
          moduleLabel: `Created Role ${parsed.data.name.trim()}`,
          previousLevel: null,
          nextLevel: PermissionLevel.VIEW,
          previousScope: null,
          nextScope: parsed.data.defaultScope,
          reason: parsed.data.reason.trim(),
          changedById: actor.id,
        },
      });
    });

    invalidatePermissionMatrixCache();

    await logAudit({
      actorId: actor.id,
      action: "PORTAL_ROLE_CREATE",
      entityType: "PortalRole",
      entityId: code,
      after: { name: parsed.data.name, cloneFrom: parsed.data.cloneFromRoleCode, reason: parsed.data.reason },
      request,
    });

    return NextResponse.json({ ok: true, code });
  }

  if (body?.action === "UPDATE_SECURITY_POLICY") {
    const parsed = policySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid policy input" },
        { status: 400 }
      );
    }

    const before = await prisma.companyProfile.findUnique({
      where: { id: "default" },
      select: {
        salesMaxDiscountPercent: true,
        salesHeadCrmScope: true,
        sessionTimeoutMinutes: true,
        maxLoginFailures: true,
        lockoutMinutes: true,
      },
    });

    await prisma.companyProfile.update({
      where: { id: "default" },
      data: {
        salesMaxDiscountPercent: parsed.data.salesMaxDiscountPercent,
        salesHeadCrmScope: parsed.data.salesHeadCrmScope,
        sessionTimeoutMinutes: parsed.data.sessionTimeoutMinutes,
        maxLoginFailures: parsed.data.maxLoginFailures,
        lockoutMinutes: parsed.data.lockoutMinutes,
      },
    });

    await logAudit({
      actorId: actor.id,
      action: "SECURITY_POLICY_UPDATE",
      entityType: "CompanyProfile",
      entityId: "default",
      before,
      after: parsed.data,
      request,
    });

    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ error: "Unsupported action" }, { status: 400 });
}
