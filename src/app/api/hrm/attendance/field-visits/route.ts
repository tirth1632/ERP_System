import { AttendanceStatus, FaceEnrollmentStatus, PunchType, WorkLocationType } from "@prisma/client";
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { employeeScopeWhere, isHrAdmin, requireHrmActor } from "@/modules/hrm/rbac";
import { faceService, getOrCreateAttendanceSettings } from "@/modules/hrm/services/face.service";
import { reverseGeocodeCached } from "@/modules/hrm/services/geocode.service";
import { isWorkLocationWindowActive, validateGeofence } from "@/modules/hrm/services/geofence.service";
import { getIstDateOnlyUtc } from "@/modules/hrm/services/attendance.service";

export const dynamic = "force-dynamic";

const fieldVisitSchema = z.object({
  employeeId: z.string().optional(),
  customerId: z.string().optional().nullable(),
  customerName: z.string().min(2, "Customer name is required").max(150),
  purpose: z.string().max(250).optional(),
  notes: z.string().max(1000).optional(),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  gpsAccuracyMeters: z.number().min(0),
  imageBase64: z.string().min(50),
  livenessFrames: z.array(z.string().min(50)).optional(),
});

export async function GET() {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  const [visits, customers] = await Promise.all([
    prisma.fieldVisit.findMany({
      where: { employee: employeeScopeWhere(actor) },
      include: {
        employee: { select: { id: true, empCode: true, fullName: true } },
        customer: { select: { id: true, companyName: true, billingCity: true } },
      },
      orderBy: { checkInAt: "desc" },
      take: 40,
    }),
    prisma.customer.findMany({
      where: { deletedAt: null },
      select: { id: true, companyName: true, billingCity: true },
      orderBy: { companyName: "asc" },
      take: 100,
    }),
  ]);

  return NextResponse.json({
    visits: visits.map((v) => ({
      ...v,
      latitude: v.latitude !== null ? Number(v.latitude) : null,
      longitude: v.longitude !== null ? Number(v.longitude) : null,
    })),
    customers,
  });
}

export async function POST(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  const body = await request.json();
  const parsed = fieldVisitSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid field visit payload" },
      { status: 400 }
    );
  }

  const targetId = parsed.data.employeeId || actor.employeeId;
  if (!targetId) {
    return NextResponse.json({ error: "Employee ID required" }, { status: 400 });
  }
  if (!isHrAdmin(actor) && targetId !== actor.employeeId) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const emp = await prisma.employee.findUnique({
    where: { id: targetId },
    select: { id: true, faceStatus: true, shiftId: true },
  });
  if (!emp) {
    return NextResponse.json({ error: "Employee not found" }, { status: 404 });
  }
  if (emp.faceStatus !== FaceEnrollmentStatus.ENROLLED) {
    return NextResponse.json(
      { error: "Complete face enrollment before logging a field visit." },
      { status: 400 }
    );
  }

  const settings = await getOrCreateAttendanceSettings();
  const verify = await faceService.verify({
    employeeId: emp.id,
    imageBase64: parsed.data.imageBase64,
    livenessFrames: parsed.data.livenessFrames,
    threshold: settings.faceMatchThreshold,
  });

  if (!verify.livenessPassed || !verify.matched) {
    return NextResponse.json(
      {
        error: !verify.livenessPassed
          ? verify.livenessReason
          : `Face verification failed (${Math.round(verify.score * 100)}%). Please retry.`,
      },
      { status: 400 }
    );
  }

  const serverNow = new Date();
  const visitDate = getIstDateOnlyUtc(serverNow);
  const address = await reverseGeocodeCached(parsed.data.latitude, parsed.data.longitude);

  // Check if employee is checking in at an assigned scheduled FIELD_VISIT location
  const activeFieldLocs = await prisma.workLocation.findMany({
    where: {
      isActive: true,
      type: WorkLocationType.FIELD_VISIT,
      latitude: { not: null },
      longitude: { not: null },
      OR: [
        { isGlobal: true },
        { assignedEmployees: { some: { employeeId: emp.id } } },
      ],
    },
  });
  const activeWindowLocs = activeFieldLocs.filter((loc) =>
    isWorkLocationWindowActive(loc, serverNow)
  );
  const matchedFieldLoc = validateGeofence(
    parsed.data.latitude,
    parsed.data.longitude,
    activeWindowLocs.map((l) => ({
      id: l.id,
      name: l.name,
      latitude: Number(l.latitude),
      longitude: Number(l.longitude),
      radiusMeters: l.radiusMeters,
    }))
  );

  const visit = await prisma.$transaction(async (tx) => {
    const rec = await tx.attendanceRecord.upsert({
      where: { employeeId_date: { employeeId: emp.id, date: visitDate } },
      update: {
        status: AttendanceStatus.FIELD_VISIT,
      },
      create: {
        employeeId: emp.id,
        date: visitDate,
        shiftId: emp.shiftId,
        status: AttendanceStatus.FIELD_VISIT,
        checkInAt: serverNow,
        checkInLat: parsed.data.latitude,
        checkInLng: parsed.data.longitude,
        checkInAddress: address,
      },
    });

    await tx.attendancePunch.create({
      data: {
        employeeId: emp.id,
        attendanceRecordId: rec.id,
        punchType: PunchType.FIELD_VISIT_START,
        serverTimestamp: serverNow,
        latitude: parsed.data.latitude,
        longitude: parsed.data.longitude,
        gpsAccuracyMeters: parsed.data.gpsAccuracyMeters,
        address,
        matchedLocationName: `Field: ${parsed.data.customerName}`,
        outsideGeofence: false,
        faceMatchScore: verify.score,
        livenessPassed: verify.livenessPassed,
      },
    });

    return tx.fieldVisit.create({
      data: {
        employeeId: emp.id,
        attendanceId: rec.id,
        workLocationId: matchedFieldLoc.matchedSite?.id ?? null,
        visitDate,
        checkInAt: serverNow,
        latitude: parsed.data.latitude,
        longitude: parsed.data.longitude,
        gpsAccuracyMeters: parsed.data.gpsAccuracyMeters,
        address,
        customerId: parsed.data.customerId || null,
        customerName: parsed.data.customerName.trim(),
        purpose: parsed.data.purpose?.trim() || null,
        notes: parsed.data.notes?.trim() || null,
        faceMatchScore: verify.score,
        livenessPassed: verify.livenessPassed,
      },
    });
  });

  await logAudit({
    actorId: actor.user.id,
    action: "CREATE",
    entityType: "FieldVisit",
    entityId: visit.id,
    after: {
      customerName: visit.customerName,
      address,
      faceMatchScore: verify.score,
    },
    request,
  });

  return NextResponse.json({ visit }, { status: 201 });
}
