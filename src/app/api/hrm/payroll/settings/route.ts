import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { isAdminRole } from "@/lib/rbac";
import { isHrAdmin, requireHrmActor } from "@/modules/hrm/rbac";
import { updateStandardPayrollRules } from "@/modules/hrm/services/payroll.service";

export const dynamic = "force-dynamic";

const settingsPatchSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("PAYROLL_SETTINGS"),
    effectiveFrom: z.string().min(8),
    hourlyRateFormula: z.enum(["GROSS_26_8", "GROSS_CALENDAR_8", "BASIC_26_8"]),
    hourlyRateDivisorDays: z.coerce.number().int().min(1).max(31),
    hourlyRateDivisorHours: z.coerce.number().int().min(1).max(24),
    roundingRule: z.enum(["NEAREST_RUPEE", "CEIL_RUPEE", "FLOOR_RUPEE", "EXACT_PAISE"]),
    varianceAlertPercent: z.coerce.number().min(1).max(100),
    payslipPasswordMode: z.enum(["NONE", "DOB_DDMMYYYY", "PAN_LAST4"]),
    defaultSalesIncentivePct: z.coerce.number().min(0).max(25),
  }),
  z.object({
    action: z.literal("STATUTORY_CONFIG"),
    effectiveFrom: z.string().min(8),
    pfWageCeiling: z.coerce.number().min(0).max(200000),
    pfEmployeePercent: z.coerce.number().min(0).max(25),
    pfEmployerPercent: z.coerce.number().min(0).max(25),
    pfComputeOnFullBasic: z.boolean(),
    esiWageCeiling: z.coerce.number().min(0).max(100000),
    esiEmployeePercent: z.coerce.number().min(0).max(10),
    esiEmployerPercent: z.coerce.number().min(0).max(10),
  }),
  z.object({
    action: z.literal("UPSERT_PT_SLAB"),
    id: z.string().optional(),
    minGross: z.coerce.number().min(0),
    maxGross: z.coerce.number().nullable(),
    monthlyTax: z.coerce.number().min(0).max(2500),
    effectiveFrom: z.string().min(8),
  }),
  z.object({
    action: z.literal("STANDARD_RULES"),
    effectiveFrom: z.string().min(8),
    reason: z.string().min(3).max(400),
    rules: z.object({
      pfEmployeePercent: z.coerce.number().min(0).max(25).optional(),
      pfEmployerPercent: z.coerce.number().min(0).max(25).optional(),
      pfEpsPercent: z.coerce.number().min(0).max(15).optional(),
      pfEpfPercent: z.coerce.number().min(0).max(15).optional(),
      pfCeilingBeforeSep17: z.coerce.number().min(0).max(200000).optional(),
      pfCeilingFromSep17: z.coerce.number().min(0).max(200000).optional(),
      pfEdliPercent: z.coerce.number().min(0).max(5).optional(),
      pfAdminPercent: z.coerce.number().min(0).max(5).optional(),
      esiEmployeePercent: z.coerce.number().min(0).max(10).optional(),
      esiEmployerPercent: z.coerce.number().min(0).max(10).optional(),
      esiWageCeiling: z.coerce.number().min(0).max(100000).optional(),
      overtimeDivisorDays: z.coerce.number().int().min(1).max(31).optional(),
      overtimeDivisorHours: z.coerce.number().int().min(1).max(24).optional(),
      overtimeMultiplier: z.coerce.number().min(1).max(5).optional(),
      tdsStandardDeductionNew: z.coerce.number().min(0).max(500000).optional(),
      tdsRebateLimitNew: z.coerce.number().min(0).max(5000000).optional(),
      tdsCessPercent: z.coerce.number().min(0).max(20).optional(),
      defaultBasicPercent: z.coerce.number().min(10).max(90).optional(),
      defaultHraPercentOfBasic: z.coerce.number().min(0).max(100).optional(),
      minBasicPercent: z.coerce.number().min(10).max(90).optional(),
    }),
  }),
]);

export async function PATCH(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;
  if (!isHrAdmin(actor)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const raw = await request.json();
  const parsed = settingsPatchSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid payroll settings" },
      { status: 400 }
    );
  }

  if (parsed.data.action === "STANDARD_RULES") {
    if (!isAdminRole(actor.user)) {
      return NextResponse.json(
        { error: "Only Admin can edit Standard Rules." },
        { status: 403 }
      );
    }
    const rules = await updateStandardPayrollRules(actor, parsed.data, request);
    return NextResponse.json({ rules });
  }

  if (parsed.data.action === "PAYROLL_SETTINGS") {
    const before = await prisma.payrollSettings.findUnique({ where: { id: "default" } });
    const data = {
      effectiveFrom: new Date(`${parsed.data.effectiveFrom.slice(0, 10)}T00:00:00Z`),
      hourlyRateFormula: parsed.data.hourlyRateFormula,
      hourlyRateDivisorDays: parsed.data.hourlyRateDivisorDays,
      hourlyRateDivisorHours: parsed.data.hourlyRateDivisorHours,
      roundingRule: parsed.data.roundingRule,
      varianceAlertPercent: parsed.data.varianceAlertPercent,
      payslipPasswordMode: parsed.data.payslipPasswordMode,
      defaultSalesIncentivePct: parsed.data.defaultSalesIncentivePct,
    };
    const settings = await prisma.payrollSettings.upsert({
      where: { id: "default" },
      update: data,
      create: { id: "default", ...data },
    });
    await logAudit({
      actorId: actor.user.id,
      action: "UPDATE",
      entityType: "PayrollSettings",
      entityId: "default",
      before,
      after: settings,
      request,
    });
    return NextResponse.json({ settings });
  }

  if (parsed.data.action === "STATUTORY_CONFIG") {
    const before = await prisma.payrollSettings.findUnique({ where: { id: "default" } });
    const statData = {
      effectiveFrom: new Date(`${parsed.data.effectiveFrom.slice(0, 10)}T00:00:00Z`),
      pfWageCeiling: parsed.data.pfWageCeiling,
      pfEmployeePercent: parsed.data.pfEmployeePercent,
      pfEmployerPercent: parsed.data.pfEmployerPercent,
      pfComputeOnFullBasic: parsed.data.pfComputeOnFullBasic,
      esiWageCeiling: parsed.data.esiWageCeiling,
      esiEmployeePercent: parsed.data.esiEmployeePercent,
      esiEmployerPercent: parsed.data.esiEmployerPercent,
    };
    const config = await prisma.payrollSettings.upsert({
      where: { id: "default" },
      update: statData,
      create: { id: "default", ...statData },
    });
    await logAudit({
      actorId: actor.user.id,
      action: "UPDATE",
      entityType: "PayrollSettingsStatutory",
      entityId: "default",
      before,
      after: config,
      request,
    });
    return NextResponse.json({ config });
  }

  const slabData = {
    state: "Gujarat",
    minGross: parsed.data.minGross,
    maxGross: parsed.data.maxGross,
    monthlyTax: parsed.data.monthlyTax,
    effectiveFrom: new Date(`${parsed.data.effectiveFrom.slice(0, 10)}T00:00:00Z`),
    isActive: true,
  };
  const slab = parsed.data.id
    ? await prisma.professionalTaxSlab.update({ where: { id: parsed.data.id }, data: slabData })
    : await prisma.professionalTaxSlab.create({ data: slabData });

  await logAudit({
    actorId: actor.user.id,
    action: parsed.data.id ? "UPDATE" : "CREATE",
    entityType: "ProfessionalTaxSlab",
    entityId: slab.id,
    after: slab,
    request,
  });
  return NextResponse.json({ slab });
}
