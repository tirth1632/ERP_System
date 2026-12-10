import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

interface AuditParams {
  actorId?: string | null;
  action:
    | "CREATE"
    | "UPDATE"
    | "DELETE"
    | "STAGE_CHANGE"
    | "CONVERT"
    | "LOGIN"
    | "REVISE"
    | "VIEW_SENSITIVE"
    | "VIEW_BIOMETRIC";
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

    const resolvedActorId =
      actorId && actorId !== "guest-admin" ? actorId : null;

    await prisma.auditLog.create({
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
