import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { isAdminRole } from "@/lib/rbac";
import { requireHrmActor } from "@/modules/hrm/rbac";

import { getIstDateOnlyUtc } from "@/modules/hrm/services/shift-attendance.service";

export const dynamic = "force-dynamic";

const trackSchema = z.object({
  sessionId: z.string().min(1).optional(),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  accuracyMeters: z.number().min(0).max(50000).optional().nullable(),
  eventType: z.enum(["LOGIN", "HEARTBEAT", "MANUAL_SYNC"]).default("HEARTBEAT"),
  deviceInfo: z.string().max(180).optional().nullable(),
  deviceType: z.string().max(40).optional().nullable(),
  batteryLevel: z.number().int().min(0).max(100).optional().nullable(),
  isCharging: z.boolean().optional().nullable(),
  networkType: z.string().max(64).optional().nullable(),
  signalBars: z.number().int().min(0).max(4).optional().nullable(),
});

async function activeSession(employeeId: string | null, userId: string) {
  if (!employeeId) return null;
  const now = new Date();
  const record = await prisma.attendanceRecord.findFirst({
    where: {
      employeeId, checkInAt: { lte: now, gte: new Date(+now - 24 * 3600000) }, checkOutAt: null,
      employee: { userId, deletedAt: null, status: { not: "EXITED" }, trackingEnabled: true, dpdpConsentGiven: true },
    },
    select: { id: true, checkInAt: true, date: true, shift: { select: { startTime: true, endTime: true } } },
    orderBy: { checkInAt: "desc" },
  });
  if (!record?.checkInAt) return null;
  const minutes = (time: string) => {
    const [h, m] = time.split(":").map(Number);
    return h * 60 + m;
  };
  const shift = record.shift;
  // The attendance date is stored as UTC midnight for the IST work day.
  let end = +record.checkInAt + 8 * 3600000;
  if (shift) {
    const start = minutes(shift.startTime);
    const finish = minutes(shift.endTime);
    const midnight = +record.date - 330 * 60000;
    if (!Number.isFinite(start + finish) || +now < midnight + start * 60000) return null;
    end = midnight + (finish + (finish <= start ? 1440 : 0)) * 60000;
  }
  if (+now >= end) {
    const plan = await prisma.overtimePlan.findFirst({
      where: { employeeId, date: record.date, status: "APPROVED" },
      select: { minutes: true },
    });
    if (!plan || +now >= end + plan.minutes * 60000) return null;
  }
  return record;
}

export async function GET(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  if (new URL(request.url).searchParams.has("session")) {
    const session = !actor.user.isViewAsPreview && await activeSession(actor.employeeId, actor.user.id);
    return NextResponse.json({ active: !!session, started: session ? session.checkInAt : null,
      sessionId: session ? session.id : undefined }, { headers: { "Cache-Control": "no-store" } });
  }
  if (!isAdminRole(actor.user)) {
    return NextResponse.json(
      { error: "Forbidden: Live location tracking is restricted to Admin only." },
      { status: 403 }
    );
  }

  const { searchParams } = new URL(request.url);
  const dateParam = searchParams.get("date");
  const employeeIdFilter = searchParams.get("employeeId") || undefined;
  const departmentIdFilter = searchParams.get("departmentId") || undefined;

  if (dateParam && !z.string().date().safeParse(dateParam).success) return NextResponse.json({ error: "Invalid date" }, { status: 400 });
  const targetDayUtc = dateParam
    ? new Date(`${dateParam}T00:00:00.000Z`)
    : getIstDateOnlyUtc(new Date());
  // Convert IST day [00:00, 23:59:59] to UTC window
  const dayStart = new Date(targetDayUtc.getTime() - 330 * 60_000);
  const dayEnd = new Date(dayStart.getTime() + 86_400_000 - 1);

  const employees = await prisma.employee.findMany({
    where: {
      deletedAt: null,
      status: { not: "EXITED" },
      ...(employeeIdFilter ? { id: employeeIdFilter } : {}),
      ...(departmentIdFilter ? { departmentId: departmentIdFilter } : {}),
    },
    select: {
      id: true,
      userId: true,
      empCode: true,
      fullName: true,
      designation: true,
      empGroup: true,
      phone: true,
      department: { select: { id: true, name: true } },
      workLocation: { select: { id: true, name: true } },
      trackingEnabled: true,
      dpdpConsentGiven: true,
      attendanceRecords: { where: { date: targetDayUtc }, select: { checkInAt: true, checkOutAt: true, workMinutes: true } },
      locationTracks: {
        where: {
          capturedAt: { gte: dayStart, lte: dayEnd },
        },
        orderBy: { capturedAt: "desc" },
        take: 5760,
      },
    },
    orderBy: { empCode: "asc" },
  });

  const nowMs = Date.now();
  const isToday = getIstDateOnlyUtc(new Date(nowMs)).getTime() === targetDayUtc.getTime();
  let liveNowCount = 0;
  let trackedTodayCount = 0;
  let loginCapturesToday = 0;
  let totalPingsToday = 0;

  const employeeTrackSummaries = employees
    .map((emp) => {
      const tracks = emp.locationTracks;
      const latest = tracks[0] ?? null;
      const loginPing =
        [...tracks].reverse().find((t) => t.eventType === "LOGIN") ?? null;

      if (tracks.length > 0) trackedTodayCount += 1;
      totalPingsToday += tracks.length;
      if (loginPing) loginCapturesToday += 1;

      let liveStatus: "LIVE" | "RECENT" | "IDLE" | "OFFLINE" = "OFFLINE";
      const day = emp.attendanceRecords[0];
      if (isToday && latest && day?.checkInAt && !day.checkOutAt && emp.trackingEnabled && emp.dpdpConsentGiven && latest.capturedAt >= day.checkInAt) {
        const ageMins = (nowMs - latest.capturedAt.getTime()) / 60_000;
        if (ageMins >= 0 && ageMins <= 3) {
          liveStatus = "LIVE";
          liveNowCount += 1;
        } else if (ageMins <= 90) {
          liveStatus = "RECENT";
        } else {
          liveStatus = "IDLE";
        }
      }

      return {
        checkInAt: day?.checkInAt,
        checkOutAt: day?.checkOutAt,
        minutes: day?.checkOutAt ? day.workMinutes :
          isToday && day?.checkInAt && +day.checkInAt <= nowMs
            ? Math.floor((nowMs - +day.checkInAt) / 60000) : null,
        employeeId: emp.id,
        userId: emp.userId,
        empCode: emp.empCode,
        fullName: emp.fullName,
        designation: emp.designation,
        empGroup: emp.empGroup,
        phone: emp.phone,
        department: emp.department,
        workLocation: emp.workLocation,
        liveStatus,
        pingCountToday: tracks.length,
        lastPing: latest
          ? {
              id: latest.id,
              latitude: latest.latitude,
              longitude: latest.longitude,
              accuracyMeters: latest.accuracyMeters,
              address: latest.address,
              eventType: latest.eventType,
              deviceInfo: latest.deviceInfo,
              deviceType: latest.deviceType,
              batteryLevel: latest.batteryLevel,
              isCharging: latest.isCharging,
              networkType: latest.networkType,
              signalBars: latest.signalBars,
              capturedAt: latest.capturedAt.toISOString(),
            }
          : null,
        loginPing: loginPing
          ? {
              id: loginPing.id,
              latitude: loginPing.latitude,
              longitude: loginPing.longitude,
              accuracyMeters: loginPing.accuracyMeters,
              address: loginPing.address,
              deviceType: loginPing.deviceType,
              batteryLevel: loginPing.batteryLevel,
              isCharging: loginPing.isCharging,
              networkType: loginPing.networkType,
              signalBars: loginPing.signalBars,
              capturedAt: loginPing.capturedAt.toISOString(),
            }
          : null,
        trail: [...tracks]
          .reverse()
          .map((t) => ({
            id: t.id,
            latitude: t.latitude,
            longitude: t.longitude,
            accuracyMeters: t.accuracyMeters,
            address: t.address,
            eventType: t.eventType,
            deviceInfo: t.deviceInfo,
            deviceType: t.deviceType,
            batteryLevel: t.batteryLevel,
            isCharging: t.isCharging,
            networkType: t.networkType,
            signalBars: t.signalBars,
            capturedAt: t.capturedAt.toISOString(),
          })),
      };
    })
    .sort((a, b) => {
      const rank = { LIVE: 0, RECENT: 1, IDLE: 2, OFFLINE: 3 };
      const diff = rank[a.liveStatus] - rank[b.liveStatus];
      if (diff !== 0) return diff;
      const aTime = a.lastPing ? new Date(a.lastPing.capturedAt).getTime() : 0;
      const bTime = b.lastPing ? new Date(b.lastPing.capturedAt).getTime() : 0;
      return bTime - aTime;
    });

  return NextResponse.json({
    date: targetDayUtc.toISOString().slice(0, 10),
    summary: {
      totalEmployees: employees.length,
      trackedTodayCount,
      liveNowCount,
      loginCapturesToday,
      totalPingsToday,
    },
    employees: employeeTrackSummaries,
  });
}

export async function POST(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  const raw = await request.json().catch(() => null);
  const parsed = trackSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid tracking coordinates" },
      { status: 400 }
    );
  }

  const session = !actor.user.isViewAsPreview && await activeSession(actor.employeeId, actor.user.id);
  if (!session || (parsed.data.sessionId && parsed.data.sessionId !== session.id)) {
    return NextResponse.json({ error: "No active tracking session" }, { status: 403 });
  }
  // Throttle duplicate HEARTBEAT pings within 15 seconds (allows live battery/signal updates)
  if (parsed.data.eventType === "HEARTBEAT") {
    const recent = await prisma.employeeLocationTrack.findFirst({
      where: {
        userId: actor.user.id,
        capturedAt: { gte: new Date(Date.now() - 15_000) },
      },
      select: { id: true },
    });
    if (recent) {
      return NextResponse.json({ ok: true, throttled: true });
    }
  }

  const track = await prisma.employeeLocationTrack.create({
    data: {
      userId: actor.user.id,
      employeeId: actor.employeeId,
      latitude: parsed.data.latitude,
      longitude: parsed.data.longitude,
      accuracyMeters: parsed.data.accuracyMeters ?? null,
      address: null,
      eventType: parsed.data.eventType,
      deviceInfo: parsed.data.deviceInfo ?? null,
      deviceType: parsed.data.deviceType ?? null,
      batteryLevel: parsed.data.batteryLevel ?? null,
      isCharging: parsed.data.isCharging ?? null,
      networkType: parsed.data.networkType ?? null,
      signalBars: parsed.data.signalBars ?? null,
    },
  });

  return NextResponse.json({ ok: true, id: track.id }, { status: 201 });
}
