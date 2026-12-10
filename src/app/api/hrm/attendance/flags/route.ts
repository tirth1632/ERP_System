import { AttendanceFlagStatus, FlagGroup, FlagSeverity } from "@prisma/client";
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { isHrAdmin, isManagerOrHr, requireHrmActor } from "@/modules/hrm/rbac";
import {
  queryAttendanceFlagQueue,
  resolveAttendanceFlag,
} from "@/modules/hrm/services/flag-engine.service";

export const dynamic = "force-dynamic";

const resolveFlagSchema = z.object({
  flagId: z.string().min(1),
  decision: z.enum(["APPROVE", "REJECT"]),
  reasonCode: z.string().min(2, "Reason code is required").max(80),
  comment: z.string().min(2, "Review comment is required").max(500),
});

const deviceActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("TRUST_DEVICE"),
    employeeId: z.string().min(1),
    deviceId: z.string().min(1),
  }),
  z.object({
    action: z.literal("ADD_KIOSK"),
    deviceId: z.string().min(3).max(160),
    name: z.string().min(2).max(120),
    locationId: z.string().optional().nullable(),
  }),
  z.object({
    action: z.literal("REMOVE_KIOSK"),
    id: z.string().min(1),
  }),
]);

export async function GET(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  const { searchParams } = new URL(request.url);
  const status = (searchParams.get("status") || "OPEN") as AttendanceFlagStatus | "ALL";
  const severity = (searchParams.get("severity") || "ALL") as FlagSeverity | "ALL";
  const group = (searchParams.get("group") || "ALL") as FlagGroup | "ALL";
  const code = searchParams.get("code") || "ALL";
  const includeLow = searchParams.get("includeLow") === "true";

  const data = await queryAttendanceFlagQueue(actor, {
    status,
    severity,
    group,
    code,
    includeLow,
  });

  return NextResponse.json(data);
}

export async function PATCH(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  if (!isManagerOrHr(actor)) {
    return NextResponse.json(
      { error: "Only Manager or HR Admin can resolve attendance flags" },
      { status: 403 }
    );
  }

  const body = await request.json();
  const parsed = resolveFlagSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid resolution payload" },
      { status: 400 }
    );
  }

  try {
    const flag = await resolveAttendanceFlag(actor, parsed.data, request);
    return NextResponse.json({ ok: true, flag });
  } catch (err) {
    const msg = (err as Error).message;
    if (msg === "NOT_FOUND") {
      return NextResponse.json({ error: "Flag not found" }, { status: 404 });
    }
    if (msg === "FORBIDDEN") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}

export async function POST(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  if (!isHrAdmin(actor)) {
    return NextResponse.json(
      { error: "Only HR Admin / Super Admin can manage trusted devices and kiosks" },
      { status: 403 }
    );
  }

  const body = await request.json();
  const parsed = deviceActionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid device payload" },
      { status: 400 }
    );
  }

  if (parsed.data.action === "TRUST_DEVICE") {
    const dev = await prisma.employeeDevice.upsert({
      where: {
        employeeId_deviceId: {
          employeeId: parsed.data.employeeId,
          deviceId: parsed.data.deviceId,
        },
      },
      update: { isTrusted: true, lastSeenAt: new Date() },
      create: {
        employeeId: parsed.data.employeeId,
        deviceId: parsed.data.deviceId,
        label: "Approved by HR",
        isTrusted: true,
      },
    });
    await logAudit({
      actorId: actor.user.id,
      action: "UPDATE",
      entityType: "EmployeeDevice",
      entityId: dev.id,
      after: { isTrusted: true, deviceId: dev.deviceId },
      request,
    });
    return NextResponse.json({ ok: true, device: dev });
  }

  if (parsed.data.action === "ADD_KIOSK") {
    const kiosk = await prisma.sharedKioskDevice.upsert({
      where: { deviceId: parsed.data.deviceId.trim() },
      update: {
        name: parsed.data.name.trim(),
        locationId: parsed.data.locationId || null,
        isActive: true,
      },
      create: {
        deviceId: parsed.data.deviceId.trim(),
        name: parsed.data.name.trim(),
        locationId: parsed.data.locationId || null,
      },
    });
    await logAudit({
      actorId: actor.user.id,
      action: "CREATE",
      entityType: "SharedKioskDevice",
      entityId: kiosk.id,
      after: kiosk,
      request,
    });
    return NextResponse.json({ ok: true, kiosk });
  }

  await prisma.sharedKioskDevice.update({
    where: { id: parsed.data.id },
    data: { isActive: false },
  });
  await logAudit({
    actorId: actor.user.id,
    action: "DELETE",
    entityType: "SharedKioskDevice",
    entityId: parsed.data.id,
    request,
  });
  return NextResponse.json({ ok: true });
}
