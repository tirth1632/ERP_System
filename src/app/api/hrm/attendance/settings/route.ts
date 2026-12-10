import { EmployeeStatus, FlagSeverity, Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { getStorageProvider } from "@/lib/storage";
import { isHrAdmin, requireHrmActor } from "@/modules/hrm/rbac";
import { parseSalaryOvertimeConfig } from "@/modules/hrm/payroll/calculations";
import { getOrCreateAttendanceSettings } from "@/modules/hrm/services/face.service";
import { listRuleConfigs } from "@/modules/hrm/services/flag-engine.service";

export const dynamic = "force-dynamic";

const overrideEntrySchema = z.object({
  enabled: z.boolean().optional(),
  severity: z.nativeEnum(FlagSeverity).optional(),
  thresholds: z.record(z.string(), z.union([z.number(), z.boolean(), z.string()])).optional(),
});

const updateSettingsSchema = z.object({
  settings: z
    .object({
      faceMatchThreshold: z.coerce.number().min(0.2).max(0.95),
      maxFaceRetries: z.coerce.number().int().min(1).max(10),
      selfieRetentionDays: z.coerce.number().int().min(7).max(365),
      maxGpsAccuracyMeters: z.coerce.number().int().min(20).max(2000),
      maxTravelSpeedKmh: z.coerce.number().int().min(30).max(1000),
      patternAlertThreshold30d: z.coerce.number().int().min(2).max(20).optional(),
      random1nSampleRate: z.coerce.number().min(0).max(1).optional(),
      regularizationWindowDays: z.coerce.number().int().min(1).max(90).optional(),
      regularizationMonthlyCap: z.coerce.number().int().min(1).max(30).optional(),
      regularizationAutoEscalateDays: z.coerce.number().int().min(1).max(30).optional(),
      dpdpPolicyVersion: z.string().min(3).max(50),
      dpdpPolicyText: z.string().min(20).max(3000),
    })
    .optional(),
  location: z
    .object({
      id: z.string().min(1),
      latitude: z.coerce.number().min(-90).max(90),
      longitude: z.coerce.number().min(-180).max(180),
      radiusMeters: z.coerce.number().int().min(30).max(5000),
      selfieRequired: z.boolean(),
    })
    .optional(),
  shift: z
    .object({
      id: z.string().min(1),
      startTime: z.string().regex(/^\d{2}:\d{2}$/),
      endTime: z.string().regex(/^\d{2}:\d{2}$/),
      graceMinutes: z.coerce.number().int().min(0).max(120),
      fullDayHours: z.coerce.number().min(1).max(16).optional(),
      halfDayHours: z.coerce.number().min(0.5).max(12).optional(),
      secondFourthSatOff: z.boolean(),
      overtimeEligible: z.boolean(),
      overtimeMultiplier: z.coerce.number().min(1).max(4),
      hourlyRateDivisorDays: z.coerce.number().int().min(20).max(31),
      hourlyRateDivisorHours: z.coerce.number().int().min(1).max(24),
    })
    .optional(),
  defaultWorkSchedule: z
    .object({
      targetShiftId: z.string().min(1).optional(),
      startTime: z.string().regex(/^\d{2}:\d{2}$/),
      endTime: z.string().regex(/^\d{2}:\d{2}$/),
      dailyWorkHours: z.coerce.number().min(1).max(16),
      halfDayHours: z.coerce.number().min(0.5).max(12),
      graceMinutes: z.coerce.number().int().min(0).max(120),
      syncDailyHoursToAllShifts: z.boolean().default(true),
    })
    .optional(),
  flagRule: z
    .object({
      code: z.string().min(1),
      enabled: z.boolean(),
      severity: z.nativeEnum(FlagSeverity),
      thresholds: z.record(z.string(), z.union([z.number(), z.boolean(), z.string()])),
      locationOverrides: z.record(z.string(), overrideEntrySchema).optional().nullable(),
      shiftOverrides: z.record(z.string(), overrideEntrySchema).optional().nullable(),
    })
    .optional(),
});

export async function GET() {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  const canEdit = isHrAdmin(actor);
  const [settings, locations, shifts, flagRules, sharedKiosks, payrollSettings, employees] =
    await Promise.all([
      getOrCreateAttendanceSettings(),
      prisma.workLocation.findMany({ where: { isActive: true }, orderBy: { name: "asc" } }),
      prisma.shift.findMany({ where: { isActive: true }, orderBy: { name: "asc" } }),
      listRuleConfigs(),
      prisma.sharedKioskDevice.findMany({ where: { isActive: true }, orderBy: { createdAt: "desc" } }),
      prisma.payrollSettings.findUnique({
        where: { id: "default" },
        select: { hourlyRateDivisorHours: true },
      }),
      canEdit
        ? prisma.employee.findMany({
            where: { deletedAt: null, status: { not: EmployeeStatus.EXITED } },
            orderBy: { empCode: "asc" },
            select: {
              id: true,
              empCode: true,
              fullName: true,
              department: { select: { name: true } },
              salaryStructures: {
                where: { isCurrent: true },
                take: 1,
                select: { id: true, grossMonthly: true, notes: true },
              },
            },
          })
        : Promise.resolve([]),
    ]);

  return NextResponse.json({
    settings,
    canEdit,
    payrollWorkHours: payrollSettings?.hourlyRateDivisorHours ?? 8,
    locations: locations.map((l) => ({
      ...l,
      latitude: l.latitude !== null ? Number(l.latitude) : null,
      longitude: l.longitude !== null ? Number(l.longitude) : null,
    })),
    shifts: shifts.map((s) => ({
      ...s,
      halfDayHours: Number(s.halfDayHours),
      fullDayHours: Number(s.fullDayHours),
      overtimeMultiplier: Number(s.overtimeMultiplier),
    })),
    flagRules,
    sharedKiosks,
    employees: employees.map((e) => {
      const struct = e.salaryStructures[0] ?? null;
      const otCfg = parseSalaryOvertimeConfig(struct?.notes);
      return {
        id: e.id,
        empCode: e.empCode,
        fullName: e.fullName,
        departmentName: e.department?.name ?? "Unassigned",
        hasStructure: Boolean(struct),
        grossMonthly: struct ? Number(struct.grossMonthly) : 0,
        overtimeConfig: {
          overtimeEligible: otCfg.overtimeEligible ?? null,
          hourlyRateOverride: otCfg.hourlyRateOverride ?? 0,
          multiplierOverride: otCfg.multiplierOverride ?? 0,
          extraOtAllowance: otCfg.extraOtAllowance ?? 0,
        },
      };
    }),
  });
}

export async function PATCH(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  if (!isHrAdmin(actor)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await request.json();
  const parsed = updateSettingsSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", issues: parsed.error.flatten() },
      { status: 400 }
    );
  }

  if (parsed.data.settings) {
    const updated = await prisma.attendanceSettings.upsert({
      where: { id: "default" },
      update: parsed.data.settings,
      create: { id: "default", ...parsed.data.settings },
    });
    await logAudit({
      actorId: actor.user.id,
      action: "UPDATE",
      entityType: "AttendanceSettings",
      entityId: "default",
      after: updated,
      request,
    });
  }

  if (parsed.data.location) {
    const loc = parsed.data.location;
    await prisma.workLocation.update({
      where: { id: loc.id },
      data: {
        latitude: loc.latitude,
        longitude: loc.longitude,
        radiusMeters: loc.radiusMeters,
        selfieRequired: loc.selfieRequired,
      },
    });
    await logAudit({
      actorId: actor.user.id,
      action: "UPDATE",
      entityType: "WorkLocation",
      entityId: loc.id,
      after: loc,
      request,
    });
  }

  if (parsed.data.shift) {
    const sh = parsed.data.shift;
    const derivedHours = sh.fullDayHours ?? sh.hourlyRateDivisorHours;
    const derivedDivisorHours = Math.max(1, Math.min(24, Math.round(derivedHours)));
    const derivedHalfDayHours =
      sh.halfDayHours ?? Math.max(0.5, Math.round((derivedHours / 2) * 2) / 2);
    await prisma.shift.update({
      where: { id: sh.id },
      data: {
        startTime: sh.startTime,
        endTime: sh.endTime,
        graceMinutes: sh.graceMinutes,
        ...(sh.fullDayHours !== undefined ? { fullDayHours: sh.fullDayHours } : {}),
        halfDayHours: derivedHalfDayHours,
        secondFourthSatOff: sh.secondFourthSatOff,
        overtimeEligible: sh.overtimeEligible,
        overtimeMultiplier: sh.overtimeMultiplier,
        hourlyRateDivisorDays: sh.hourlyRateDivisorDays,
        hourlyRateDivisorHours: derivedDivisorHours,
      },
    });
    await logAudit({
      actorId: actor.user.id,
      action: "UPDATE",
      entityType: "Shift",
      entityId: sh.id,
      after: sh,
      request,
    });
  }

  if (parsed.data.defaultWorkSchedule) {
    const ws = parsed.data.defaultWorkSchedule;
    const roundedDivisor = Math.max(1, Math.min(24, Math.round(ws.dailyWorkHours)));
    const targetShift = ws.targetShiftId
      ? await prisma.shift.findUnique({ where: { id: ws.targetShiftId } })
      : await prisma.shift.findFirst({
          where: { isActive: true },
          orderBy: [{ type: "asc" }, { createdAt: "asc" }],
        });

    if (targetShift) {
      await prisma.shift.update({
        where: { id: targetShift.id },
        data: {
          startTime: ws.startTime,
          endTime: ws.endTime,
          fullDayHours: ws.dailyWorkHours,
          halfDayHours: ws.halfDayHours,
          graceMinutes: ws.graceMinutes,
          hourlyRateDivisorHours: roundedDivisor,
        },
      });
    }

    if (ws.syncDailyHoursToAllShifts) {
      await prisma.shift.updateMany({
        where: {
          isActive: true,
          ...(targetShift ? { id: { not: targetShift.id } } : {}),
        },
        data: {
          fullDayHours: ws.dailyWorkHours,
          halfDayHours: ws.halfDayHours,
          hourlyRateDivisorHours: roundedDivisor,
        },
      });
      await prisma.payrollSettings.upsert({
        where: { id: "default" },
        update: { hourlyRateDivisorHours: roundedDivisor },
        create: { id: "default", hourlyRateDivisorHours: roundedDivisor },
      });
    }

    await logAudit({
      actorId: actor.user.id,
      action: "UPDATE",
      entityType: "WorkScheduleSettings",
      entityId: targetShift?.id ?? "default",
      after: ws,
      request,
    });
  }

  if (parsed.data.flagRule) {
    const fr = parsed.data.flagRule;
    const before = await prisma.attendanceFlagRuleConfig.findUnique({
      where: { code: fr.code },
    });
    const updatedRule = await prisma.attendanceFlagRuleConfig.update({
      where: { code: fr.code },
      data: {
        enabled: fr.enabled,
        severity: fr.severity,
        thresholds: fr.thresholds as Prisma.InputJsonValue,
        ...(fr.locationOverrides !== undefined
          ? {
              locationOverrides: fr.locationOverrides
                ? (fr.locationOverrides as Prisma.InputJsonValue)
                : Prisma.JsonNull,
            }
          : {}),
        ...(fr.shiftOverrides !== undefined
          ? {
              shiftOverrides: fr.shiftOverrides
                ? (fr.shiftOverrides as Prisma.InputJsonValue)
                : Prisma.JsonNull,
            }
          : {}),
      },
    });
    await logAudit({
      actorId: actor.user.id,
      action: "UPDATE",
      entityType: "AttendanceFlagRuleConfig",
      entityId: fr.code,
      before,
      after: updatedRule,
      request,
    });
  }

  return NextResponse.json({ ok: true });
}

export async function POST(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;
  if (!isHrAdmin(actor)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const settings = await getOrCreateAttendanceSettings();
  const cutoff = new Date(Date.now() - settings.selfieRetentionDays * 24 * 3600 * 1000);

  const expired = await prisma.attendancePunch.findMany({
    where: {
      selfieUrl: { not: null },
      serverTimestamp: { lt: cutoff },
    },
    select: { id: true, selfieUrl: true },
  });

  const storage = getStorageProvider();
  for (const row of expired) {
    if (row.selfieUrl) {
      await storage.remove(row.selfieUrl.replace(/^\/api\/files\//, ""));
    }
  }

  if (expired.length > 0) {
    await prisma.attendancePunch.updateMany({
      where: { id: { in: expired.map((r) => r.id) } },
      data: { selfieUrl: null },
    });
  }

  await logAudit({
    actorId: actor.user.id,
    action: "DELETE",
    entityType: "SelfieRetentionPurge",
    entityId: "default",
    after: { purgedCount: expired.length, retentionDays: settings.selfieRetentionDays },
    request,
  });

  return NextResponse.json({ purgedCount: expired.length });
}
