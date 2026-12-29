import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { requireAdminOnlyApi } from "@/lib/rbac";
import { normalizeRoleCode } from "@/lib/rbac-matrix";
import { signViewAsToken, VIEW_AS_COOKIE_NAME } from "@/lib/view-as";
import { logAudit } from "@/lib/audit";

export const dynamic = "force-dynamic";

const schema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("START"),
    roleCode: z.string().min(2),
    targetUserId: z.string().optional().nullable(),
    targetName: z.string().optional().nullable(),
    targetEmployeeId: z.string().optional().nullable(),
    targetDepartmentId: z.string().optional().nullable(),
    targetDepartmentName: z.string().optional().nullable(),
  }),
  z.object({
    action: z.literal("EXIT"),
  }),
]);

export async function POST(request: Request) {
  const body = await request.json();
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid preview request" }, { status: 400 });
  }

  if (parsed.data.action === "EXIT") {
    const session = await auth();
    if (session?.user?.id) {
      const dbUser = await prisma.user.findUnique({
        where: { id: session.user.id },
        select: { id: true, roleCode: true },
      });
      if (dbUser?.roleCode === "ADMIN") {
        await logAudit({
          actorId: dbUser.id,
          action: "VIEW_AS_ROLE_END",
          entityType: "User",
          entityId: dbUser.id,
          after: { endedAt: new Date().toISOString() },
          request,
        });
      }
    }
    const res = NextResponse.json({ ok: true });
    res.cookies.set(VIEW_AS_COOKIE_NAME, "", { maxAge: 0, path: "/" });
    return res;
  }

  const { user: admin, error } = await requireAdminOnlyApi();
  if (error) return error;

  const roleCode = normalizeRoleCode(undefined, parsed.data.roleCode);
  const token = signViewAsToken({
    roleCode,
    targetUserId: parsed.data.targetUserId ?? null,
    targetName: parsed.data.targetName ?? `Preview (${roleCode})`,
    targetEmployeeId: parsed.data.targetEmployeeId ?? null,
    targetDepartmentId: parsed.data.targetDepartmentId ?? null,
    targetDepartmentName: parsed.data.targetDepartmentName ?? null,
    startedById: admin.id,
    exp: Date.now() + 60 * 60_000,
  });

  await logAudit({
    actorId: admin.id,
    action: "VIEW_AS_ROLE_START",
    entityType: "User",
    entityId: parsed.data.targetUserId ?? admin.id,
    after: {
      previewRoleCode: roleCode,
      targetName: parsed.data.targetName ?? null,
      readOnly: true,
    },
    request,
  });

  const res = NextResponse.json({ ok: true, roleCode });
  res.cookies.set(VIEW_AS_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 3600,
  });
  return res;
}
