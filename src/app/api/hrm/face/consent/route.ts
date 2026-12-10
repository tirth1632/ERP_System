import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { isHrAdmin, requireHrmActor } from "@/modules/hrm/rbac";
import {
  getOrCreateAttendanceSettings,
  withdrawBiometricConsent,
} from "@/modules/hrm/services/face.service";

export const dynamic = "force-dynamic";

const consentActionSchema = z.object({
  employeeId: z.string().optional(),
  action: z.enum(["ACCEPT", "WITHDRAW"]),
});

export async function GET(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  const { searchParams } = new URL(request.url);
  const targetId = searchParams.get("employeeId") || actor.employeeId;
  if (!targetId) {
    return NextResponse.json({ error: "No employee selected" }, { status: 400 });
  }
  if (!isHrAdmin(actor) && targetId !== actor.employeeId) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const [settings, employee, logs] = await Promise.all([
    getOrCreateAttendanceSettings(),
    prisma.employee.findUnique({
      where: { id: targetId },
      select: {
        id: true,
        empCode: true,
        fullName: true,
        faceStatus: true,
        faceEnrolledAt: true,
        dpdpConsentGiven: true,
        dpdpConsentAt: true,
        dpdpConsentVersion: true,
      },
    }),
    prisma.locationConsentLog.findMany({
      where: { employeeId: targetId },
      orderBy: { consentedAt: "desc" },
      take: 10,
    }),
  ]);

  if (!employee) {
    return NextResponse.json({ error: "Employee not found" }, { status: 404 });
  }

  const policyUpdated =
    employee.dpdpConsentGiven &&
    employee.dpdpConsentVersion !== settings.dpdpPolicyVersion;

  return NextResponse.json({
    employee,
    policy: {
      version: settings.dpdpPolicyVersion,
      text: settings.dpdpPolicyText,
      policyUpdated,
    },
    logs,
  });
}

export async function POST(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  const body = await request.json();
  const parsed = consentActionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid consent request" }, { status: 400 });
  }

  const targetId = parsed.data.employeeId || actor.employeeId;
  if (!targetId) {
    return NextResponse.json({ error: "Employee ID required" }, { status: 400 });
  }
  if (!isHrAdmin(actor) && targetId !== actor.employeeId) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  if (parsed.data.action === "WITHDRAW") {
    await withdrawBiometricConsent(targetId, actor.user.id, request);
    return NextResponse.json({
      ok: true,
      message:
        "Consent withdrawn. Stored face embeddings have been deleted; use attendance regularization.",
    });
  }

  const settings = await getOrCreateAttendanceSettings();
  await prisma.$transaction([
    prisma.employee.update({
      where: { id: targetId },
      data: {
        dpdpConsentGiven: true,
        dpdpConsentAt: new Date(),
        dpdpConsentVersion: settings.dpdpPolicyVersion,
      },
    }),
    prisma.locationConsentLog.create({
      data: {
        employeeId: targetId,
        consentType: "BIOMETRIC_AND_LOCATION",
        consentVersion: settings.dpdpPolicyVersion,
        consentText: settings.dpdpPolicyText,
        accepted: true,
        ipAddress: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
        userAgent: request.headers.get("user-agent") ?? null,
      },
    }),
  ]);

  await logAudit({
    actorId: actor.user.id,
    action: "UPDATE",
    entityType: "EmployeeConsent",
    entityId: targetId,
    after: { accepted: true, version: settings.dpdpPolicyVersion },
    request,
  });

  return NextResponse.json({ ok: true });
}
