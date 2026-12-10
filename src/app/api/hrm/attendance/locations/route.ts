import { WorkLocationType } from "@prisma/client";
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { isHrAdmin, requireHrmActor } from "@/modules/hrm/rbac";
import { haversineDistanceMeters } from "@/modules/hrm/services/geofence.service";

export const dynamic = "force-dynamic";

const createLocationSchema = z.object({
  name: z.string().min(2, "Location name is required").max(120),
  type: z.nativeEnum(WorkLocationType).default(WorkLocationType.OFFICE),
  address: z.string().max(300).optional().nullable(),
  city: z.string().max(80).default("Ahmedabad"),
  state: z.string().max(80).default("Gujarat"),
  latitude: z.coerce.number().min(-90).max(90),
  longitude: z.coerce.number().min(-180).max(180),
  radiusMeters: z.coerce.number().int().min(30).max(10000).default(200),
  selfieRequired: z.boolean().default(false),
  isGlobal: z.boolean().default(true),
  employeeIds: z.array(z.string()).default([]),
  visitStartAt: z.string().optional().nullable(),
  visitDurationMins: z.coerce.number().int().min(15).max(1440).optional().nullable(),
});

const updateLocationSchema = createLocationSchema.extend({
  id: z.string().min(1),
});

const toggleLocationSchema = z.object({
  id: z.string().min(1),
  isActive: z.boolean(),
});

function parseFieldVisitSchedule(d: {
  type: WorkLocationType;
  visitStartAt?: string | null;
  visitDurationMins?: number | null;
}): { error?: string; visitStartAt: Date | null; visitDurationMins: number | null } {
  if (d.type !== WorkLocationType.FIELD_VISIT) {
    return { visitStartAt: null, visitDurationMins: null };
  }
  if (!d.visitStartAt) {
    return {
      error: "Start date & time are required for a Field Visit location.",
      visitStartAt: null,
      visitDurationMins: null,
    };
  }
  const startDt = new Date(d.visitStartAt);
  if (Number.isNaN(startDt.getTime())) {
    return {
      error: "Invalid Field Visit start date/time.",
      visitStartAt: null,
      visitDurationMins: null,
    };
  }
  return {
    visitStartAt: startDt,
    visitDurationMins: d.visitDurationMins ?? 120,
  };
}

function normalizedEmployeeSetKey(isGlobal: boolean, employeeIds: string[]): string {
  if (isGlobal) return "GLOBAL";
  return Array.from(new Set(employeeIds)).sort().join(",");
}

async function findDuplicateLocationConfig(params: {
  excludeId?: string;
  name: string;
  type: WorkLocationType;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  isGlobal: boolean;
  employeeIds: string[];
  selfieRequired: boolean;
  visitStartAt: Date | null;
  visitDurationMins: number | null;
}): Promise<string | null> {
  const existingLocations = await prisma.workLocation.findMany({
    where: params.excludeId ? { id: { not: params.excludeId } } : {},
    include: {
      assignedEmployees: { select: { employeeId: true } },
    },
  });

  const cleanName = params.name.trim().toLowerCase();
  const targetEmpKey = normalizedEmployeeSetKey(params.isGlobal, params.employeeIds);

  for (const loc of existingLocations) {
    if (loc.name.trim().toLowerCase() === cleanName) {
      return `Location "${loc.name}" already exists. A location with this name cannot be duplicated.`;
    }

    const locLat = loc.latitude !== null ? Number(loc.latitude) : null;
    const locLng = loc.longitude !== null ? Number(loc.longitude) : null;
    if (locLat === null || locLng === null) continue;

    const distanceMeters = haversineDistanceMeters(
      params.latitude,
      params.longitude,
      locLat,
      locLng
    );
    const sameSpot = distanceMeters <= 120;
    const sameType = loc.type === params.type;
    const sameRadius = loc.radiusMeters === params.radiusMeters;
    const locEmpKey = normalizedEmployeeSetKey(
      loc.isGlobal,
      loc.assignedEmployees.map((a) => a.employeeId)
    );
    const sameScope = targetEmpKey === locEmpKey;
    const sameSelfie = loc.selfieRequired === params.selfieRequired;

    const sameVisitWindow =
      params.type !== WorkLocationType.FIELD_VISIT ||
      (loc.visitStartAt?.getTime() === params.visitStartAt?.getTime() &&
        (loc.visitDurationMins ?? 120) === (params.visitDurationMins ?? 120));

    if (sameSpot && sameType && sameRadius && sameScope && sameSelfie && sameVisitWindow) {
      const scopeDesc = loc.isGlobal
        ? "All Employees"
        : `${loc.assignedEmployees.length} specific employee(s)`;
      return `This location with this specific configuration already exists as "${loc.name}" (${loc.type}, ${loc.radiusMeters}m radius, ${scopeDesc}, within ${Math.round(distanceMeters)}m).`;
    }
  }

  return null;
}

export async function POST(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  if (!isHrAdmin(actor)) {
    return NextResponse.json({ error: "Only HR Admin / Super Admin can add locations" }, { status: 403 });
  }

  const body = await request.json();
  const parsed = createLocationSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid location data" },
      { status: 400 }
    );
  }

  const d = parsed.data;
  if (!d.isGlobal && d.employeeIds.length === 0) {
    return NextResponse.json(
      { error: "Select at least one employee for a person-specific location." },
      { status: 400 }
    );
  }

  const sched = parseFieldVisitSchedule(d);
  if (sched.error) {
    return NextResponse.json({ error: sched.error }, { status: 400 });
  }
  const parsedVisitStartAt = sched.visitStartAt;
  const parsedVisitDurationMins = sched.visitDurationMins;

  const dupError = await findDuplicateLocationConfig({
    name: d.name,
    type: d.type,
    latitude: d.latitude,
    longitude: d.longitude,
    radiusMeters: d.radiusMeters,
    isGlobal: d.isGlobal,
    employeeIds: d.employeeIds,
    selfieRequired: d.selfieRequired,
    visitStartAt: parsedVisitStartAt,
    visitDurationMins: parsedVisitDurationMins,
  });
  if (dupError) {
    return NextResponse.json({ error: dupError }, { status: 409 });
  }

  const baseCode = d.name
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 10);
  const code = `${baseCode || "LOC"}-${String(Date.now()).slice(-4)}`;

  const created = await prisma.workLocation.create({
    data: {
      name: d.name.trim(),
      code,
      type: d.type,
      address: d.address?.trim() || null,
      city: d.city,
      state: d.state,
      latitude: d.latitude,
      longitude: d.longitude,
      radiusMeters: d.radiusMeters,
      selfieRequired: d.selfieRequired,
      isGlobal: d.isGlobal,
      visitStartAt: parsedVisitStartAt,
      visitDurationMins: parsedVisitDurationMins,
      ...(d.isGlobal || d.employeeIds.length === 0
        ? {}
        : {
            assignedEmployees: {
              create: d.employeeIds.map((employeeId) => ({ employeeId })),
            },
          }),
    },
    include: {
      assignedEmployees: {
        include: { employee: { select: { id: true, userId: true, fullName: true, empCode: true } } },
      },
    },
  });

  if (created.type === WorkLocationType.FIELD_VISIT && parsedVisitStartAt) {
    const userIds = created.assignedEmployees
      .map((ae) => ae.employee.userId)
      .filter((uid): uid is string => Boolean(uid));
    if (userIds.length > 0) {
      await prisma.notification.createMany({
        data: userIds.map((userId) => ({
          userId,
          title: `Field Visit Assigned: ${created.name}`,
          message: `Mark attendance at ${created.name} on ${parsedVisitStartAt.toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} (${parsedVisitDurationMins} min window).`,
          type: "ATTENDANCE_FIELD_VISIT_ASSIGNED",
          link: "/hrm?tab=attendance",
        })),
      });
    }
  }

  await logAudit({
    actorId: actor.user.id,
    action: "CREATE",
    entityType: "WorkLocation",
    entityId: created.id,
    after: {
      name: created.name,
      isGlobal: created.isGlobal,
      assignedCount: created.assignedEmployees.length,
    },
    request,
  });

  return NextResponse.json(
    {
      location: {
        ...created,
        latitude: created.latitude !== null ? Number(created.latitude) : null,
        longitude: created.longitude !== null ? Number(created.longitude) : null,
        visitStartAt: created.visitStartAt?.toISOString() ?? null,
        assignedEmployees: created.assignedEmployees.map((ae) => ({
          id: ae.employee.id,
          fullName: ae.employee.fullName,
          empCode: ae.employee.empCode,
        })),
      },
    },
    { status: 201 }
  );
}

export async function PATCH(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  if (!isHrAdmin(actor)) {
    return NextResponse.json(
      { error: "Only HR Admin / Super Admin can edit locations" },
      { status: 403 }
    );
  }

  const body = await request.json();

  if (
    body &&
    typeof body === "object" &&
    "isActive" in body &&
    !("name" in body)
  ) {
    const toggleParsed = toggleLocationSchema.safeParse(body);
    if (!toggleParsed.success) {
      return NextResponse.json(
        { error: "Invalid toggle payload" },
        { status: 400 }
      );
    }
    const existingLoc = await prisma.workLocation.findUnique({
      where: { id: toggleParsed.data.id },
    });
    if (!existingLoc) {
      return NextResponse.json({ error: "Location not found" }, { status: 404 });
    }
    const toggled = await prisma.workLocation.update({
      where: { id: existingLoc.id },
      data: { isActive: toggleParsed.data.isActive },
      include: {
        assignedEmployees: {
          include: { employee: { select: { id: true, fullName: true, empCode: true } } },
        },
      },
    });
    await logAudit({
      actorId: actor.user.id,
      action: "UPDATE",
      entityType: "WorkLocation",
      entityId: toggled.id,
      before: { isActive: existingLoc.isActive },
      after: { isActive: toggled.isActive },
      request,
    });
    return NextResponse.json({
      location: {
        ...toggled,
        latitude: toggled.latitude !== null ? Number(toggled.latitude) : null,
        longitude: toggled.longitude !== null ? Number(toggled.longitude) : null,
        visitStartAt: toggled.visitStartAt?.toISOString() ?? null,
        assignedEmployees: toggled.assignedEmployees.map((ae) => ae.employee),
      },
    });
  }

  const parsed = updateLocationSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid location payload" },
      { status: 400 }
    );
  }

  const d = parsed.data;
  if (!d.isGlobal && d.employeeIds.length === 0) {
    return NextResponse.json(
      { error: "Select at least one employee for a person-specific location." },
      { status: 400 }
    );
  }

  const sched = parseFieldVisitSchedule(d);
  if (sched.error) {
    return NextResponse.json({ error: sched.error }, { status: 400 });
  }
  const parsedVisitStartAt = sched.visitStartAt;
  const parsedVisitDurationMins = sched.visitDurationMins;

  const existing = await prisma.workLocation.findUnique({ where: { id: d.id } });
  if (!existing) {
    return NextResponse.json({ error: "Location not found" }, { status: 404 });
  }

  const dupError = await findDuplicateLocationConfig({
    excludeId: d.id,
    name: d.name,
    type: d.type,
    latitude: d.latitude,
    longitude: d.longitude,
    radiusMeters: d.radiusMeters,
    isGlobal: d.isGlobal,
    employeeIds: d.employeeIds,
    selfieRequired: d.selfieRequired,
    visitStartAt: parsedVisitStartAt,
    visitDurationMins: parsedVisitDurationMins,
  });
  if (dupError) {
    return NextResponse.json({ error: dupError }, { status: 409 });
  }

  const updated = await prisma.$transaction(async (tx) => {
    await tx.employeeAllowedLocation.deleteMany({ where: { workLocationId: d.id } });
    return tx.workLocation.update({
      where: { id: d.id },
      data: {
        name: d.name.trim(),
        type: d.type,
        address: d.address?.trim() || null,
        city: d.city,
        state: d.state,
        latitude: d.latitude,
        longitude: d.longitude,
        radiusMeters: d.radiusMeters,
        selfieRequired: d.selfieRequired,
        isGlobal: d.isGlobal,
        visitStartAt: parsedVisitStartAt,
        visitDurationMins: parsedVisitDurationMins,
        ...(d.isGlobal || d.employeeIds.length === 0
          ? {}
          : {
              assignedEmployees: {
                create: d.employeeIds.map((employeeId) => ({ employeeId })),
              },
            }),
      },
      include: {
        assignedEmployees: {
          include: { employee: { select: { id: true, fullName: true, empCode: true } } },
        },
      },
    });
  });

  await logAudit({
    actorId: actor.user.id,
    action: "UPDATE",
    entityType: "WorkLocation",
    entityId: updated.id,
    before: { name: existing.name, isGlobal: existing.isGlobal, radiusMeters: existing.radiusMeters },
    after: {
      name: updated.name,
      isGlobal: updated.isGlobal,
      radiusMeters: updated.radiusMeters,
      assignedCount: updated.assignedEmployees.length,
    },
    request,
  });

  return NextResponse.json({
    location: {
      ...updated,
      latitude: updated.latitude !== null ? Number(updated.latitude) : null,
      longitude: updated.longitude !== null ? Number(updated.longitude) : null,
      visitStartAt: updated.visitStartAt?.toISOString() ?? null,
      assignedEmployees: updated.assignedEmployees.map((ae) => ae.employee),
    },
  });
}

export async function DELETE(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;
  if (!isHrAdmin(actor)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id");
  if (!id) {
    return NextResponse.json({ error: "Location id is required" }, { status: 400 });
  }

  const updated = await prisma.workLocation.delete({
    where: { id },
  });

  await logAudit({
    actorId: actor.user.id,
    action: "DELETE",
    entityType: "WorkLocation",
    entityId: id,
    before: { name: updated.name },
    request,
  });

  return NextResponse.json({ ok: true });
}
