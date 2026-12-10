import { AttendanceStatus, PunchType } from "@prisma/client";
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { evaluateFlagRules } from "@/modules/hrm/attendance/flags";
import { isHrAdmin, requireHrmActor } from "@/modules/hrm/rbac";
import {
  executePunch,
  listAttendanceOverview,
} from "@/modules/hrm/services/attendance.service";
import {
  loadRuntimeRuleOverrides,
  persistEvaluatedFlags,
} from "@/modules/hrm/services/flag-engine.service";

export const dynamic = "force-dynamic";

const gpsReadingSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  accuracy: z.number().min(0),
  altitude: z.number().nullable(),
  speed: z.number().nullable(),
  heading: z.number().nullable(),
  timestampMs: z.number(),
});

const deviceHintsSchema = z.object({
  webdriver: z.boolean(),
  webglRenderer: z.string().max(200).nullable().optional(),
  maxTouchPoints: z.number().int().min(0),
  userAgent: z.string().max(300),
});

const punchSchema = z.object({
  employeeId: z.string().optional(),
  punchType: z.nativeEnum(PunchType),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  gpsAccuracyMeters: z.number().min(0).nullable().optional(),
  locationUnavailable: z.boolean().optional(),
  locationUnavailableReason: z.string().max(200).optional(),
  gpsReadings: z.array(gpsReadingSchema).max(10).optional(),
  imageBase64: z.string().min(50).optional(),
  livenessFrames: z.array(z.string().min(50)).optional(),
  deviceInfo: z.string().max(200).optional(),
  deviceId: z.string().max(160).optional(),
  uaHash: z.string().max(128).optional(),
  deviceHints: deviceHintsSchema.optional(),
  clientTimestamp: z.string().optional(),
  isOfflineSynced: z.boolean().optional(),
  attemptNumber: z.number().int().min(1).max(10).optional(),
  allowLowAccuracyFlag: z.boolean().optional(),
});

const adminEditSchema = z.object({
  attendanceRecordId: z.string().min(1),
  status: z.nativeEnum(AttendanceStatus),
  checkInAt: z.string().optional().nullable(),
  checkOutAt: z.string().optional().nullable(),
  workMinutes: z.coerce.number().int().min(0).optional(),
  overtimeMinutes: z.coerce.number().int().min(0).optional(),
  remarks: z.string().max(500).optional().nullable(),
  editReason: z.string().min(3, "Audit reason is required").max(500),
});

export async function GET(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  const { searchParams } = new URL(request.url);
  try {
    const data = await listAttendanceOverview(actor, {
      date: searchParams.get("date") || undefined,
      employeeId: searchParams.get("employeeId") || undefined,
      status:
        (searchParams.get("status") as
          | AttendanceStatus
          | "ALL"
          | "OUTSIDE_GEOFENCE") || "ALL",
      departmentId: searchParams.get("departmentId") || undefined,
      month: searchParams.get("month") ? Number(searchParams.get("month")) : undefined,
      year: searchParams.get("year") ? Number(searchParams.get("year")) : undefined,
    });
    return NextResponse.json(data);
  } catch (err) {
    if ((err as Error).message === "FORBIDDEN") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    return NextResponse.json({ error: (err as Error).message }, { status: 400 });
  }
}

export async function POST(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  const body = await request.json();
  const parsed = punchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid punch payload", issues: parsed.error.flatten() },
      { status: 400 }
    );
  }

  try {
    const result = await executePunch(actor, parsed.data, request);
    const statusCode =
      result.outcome === "SUCCESS" || result.outcome === "FLAGGED_SUCCESS"
        ? 201
        : result.outcome === "RETRY_FACE" ||
          result.outcome === "LOW_GPS_ACCURACY" ||
          result.outcome === "DUPLICATE_IGNORED"
        ? 200
        : 400;
    return NextResponse.json(result, { status: statusCode });
  } catch (err) {
    return NextResponse.json(
      { error: (err as Error).message || "Punch failed" },
      { status: 400 }
    );
  }
}

export async function PATCH(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  if (!isHrAdmin(actor)) {
    return NextResponse.json(
      { error: "Only HR Admin / Super Admin can manually edit attendance" },
      { status: 403 }
    );
  }

  const body = await request.json();
  const parsed = adminEditSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid edit request" },
      { status: 400 }
    );
  }

  const existing = await prisma.attendanceRecord.findUnique({
    where: { id: parsed.data.attendanceRecordId },
    include: {
      employee: { select: { id: true, empGroup: true, faceStatus: true, workLocationId: true } },
    },
  });
  if (!existing) {
    return NextResponse.json({ error: "Attendance record not found" }, { status: 404 });
  }

  const attMonth = existing.date.getUTCMonth() + 1;
  const attYear = existing.date.getUTCFullYear();
  const lockedRun = await prisma.payrollRun.findFirst({
    where: {
      month: attMonth,
      year: attYear,
      cycleKey: "REGULAR",
      OR: [{ status: "LOCKED" }, { status: "PAID" }, { lockedAt: { not: null } }],
    },
    select: { id: true },
  });
  if (lockedRun) {
    return NextResponse.json(
      {
        error: `PAYROLL_LOCKED: Payroll for ${String(attMonth).padStart(2, "0")}/${attYear} is locked. Attendance cannot be edited.`,
      },
      { status: 409 }
    );
  }

  const updated = await prisma.attendanceRecord.update({
    where: { id: existing.id },
    data: {
      status: parsed.data.status,
      checkInAt: parsed.data.checkInAt ? new Date(parsed.data.checkInAt) : existing.checkInAt,
      checkOutAt: parsed.data.checkOutAt
        ? new Date(parsed.data.checkOutAt)
        : existing.checkOutAt,
      workMinutes: parsed.data.workMinutes ?? existing.workMinutes,
      overtimeMinutes: parsed.data.overtimeMinutes ?? existing.overtimeMinutes,
      remarks: parsed.data.remarks ?? existing.remarks,
      editedById: actor.user.id,
      editReason: parsed.data.editReason.trim(),
    },
  });

  // Automatically create MANUAL_EDIT_BY_ADMIN (and NOT_ENROLLED if applicable) via Flag Engine
  const overrides = await loadRuntimeRuleOverrides();
  const editFlags = evaluateFlagRules(
    {
      phase: "ADMIN_EDIT",
      serverNow: new Date(),
      employee: {
        id: existing.employee.id,
        empGroup: existing.employee.empGroup,
        faceStatus: existing.employee.faceStatus,
      },
      policy: {
        adminEdit: {
          before: {
            status: existing.status,
            workMinutes: existing.workMinutes,
            overtimeMinutes: existing.overtimeMinutes,
          },
          after: {
            status: updated.status,
            workMinutes: updated.workMinutes,
            overtimeMinutes: updated.overtimeMinutes,
          },
          reason: parsed.data.editReason.trim(),
        },
      },
    },
    { overrides, locationId: existing.employee.workLocationId, shiftId: existing.shiftId }
  );

  if (editFlags.length > 0) {
    await persistEvaluatedFlags({
      employeeId: existing.employeeId,
      attendanceRecordId: updated.id,
      flags: editFlags,
    });
  }

  await logAudit({
    actorId: actor.user.id,
    action: "UPDATE",
    entityType: "AttendanceRecord",
    entityId: updated.id,
    before: { status: existing.status, workMinutes: existing.workMinutes },
    after: {
      status: updated.status,
      workMinutes: updated.workMinutes,
      editReason: parsed.data.editReason.trim(),
    },
    request,
  });

  return NextResponse.json({ record: updated });
}
