import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

interface AuditParams {
  db?: typeof prisma;
  actorId?: string | null;
  action:
    | "CREATE"
    | "UPDATE"
    | "DELETE"
    | "STAGE_CHANGE"
    | "CONVERT"
    | "LOGIN"
    | "LOGIN_FAILED"
    | "LOGOUT_ALL"
    | "PASSWORD_CHANGE"
    | "PASSWORD_SET_VIA_INVITE"
    | "PASSWORD_RESET"
    | "USER_CREATE"
    | "USER_UPDATE"
    | "USER_DEACTIVATE"
    | "USER_REACTIVATE"
    | "USER_AUTO_DEACTIVATE"
    | "USER_FORCE_LOGOUT"
    | "USER_UNLOCK"
    | "USER_INVITE_SENT"
    | "ROLE_CHANGE"
    | "PERMISSION_MATRIX_UPDATE"
    | "PORTAL_ROLE_CREATE"
    | "SECURITY_POLICY_UPDATE"
    | "2FA_TOGGLE"
    | "REVISE"
    | "VIEW_SENSITIVE"
    | "VIEW_BIOMETRIC"
    | (string & {});
  entityType: string;
  entityId: string;
  before?: unknown;
  after?: unknown;
  request?: Request;
}

function toJsonValue(val: unknown): Prisma.InputJsonValue | undefined {
  if (val === undefined || val === null) return undefined;
  return JSON.parse(JSON.stringify(val)) as Prisma.InputJsonValue;
}

export async function logAudit({
  db=prisma,
  actorId,
  action,
  entityType,
  entityId,
  before,
  after,
  request,
}: AuditParams): Promise<void> {
  try {
    const ipAddress =
      request?.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
      request?.headers.get("x-real-ip") ??
      null;
    const userAgent = request?.headers.get("user-agent") ?? null;

    let resolvedActorId: string | null =
      actorId && actorId !== "guest-admin" ? actorId : null;
    if (resolvedActorId) {
      const exists = await db.user.findUnique({
        where: { id: resolvedActorId },
        select: { id: true },
      });
      if (!exists) resolvedActorId = null;
    }

    await db.auditLog.create({
      data: {
        actorId: resolvedActorId,
        action,
        entityType,
        entityId,
        before: toJsonValue(before),
        after: toJsonValue(after),
        ipAddress,
        userAgent,
      },
    });
  } catch (err) {
    console.error("Failed to write audit log:", err);
  }
}
