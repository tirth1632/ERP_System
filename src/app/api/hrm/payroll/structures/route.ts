import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { isHrAdmin, requireHrmActor } from "@/modules/hrm/rbac";
import { calculateStructureFromCtc } from "@/modules/hrm/payroll/calculations";
import {
  bulkUpdateEmployeeOvertimeConfig,
  createSalaryStructure,
  migrateExistingSalaryStructures,
  previewOrApplyBulkRevision,
  updateEmployeeOvertimeConfig,
} from "@/modules/hrm/services/payroll.service";

export const dynamic = "force-dynamic";

const customCompSchema = z.object({
  code: z.string().min(1).max(30),
  name: z.string().min(1).max(60),
  kind: z.enum(["EARNING", "DEDUCTION"]),
  mode: z.enum(["FIXED", "PERCENT_BASIC", "PERCENT_GROSS"]),
  value: z.coerce.number().min(0),
});

const bodySchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("UPSERT_STRUCTURE"),
    employeeId: z.string().min(1),
    effectiveFrom: z.string().min(8),
    basic: z.coerce.number().min(0),
    hra: z.coerce.number().min(0),
    conveyanceAllowance: z.coerce.number().min(0).default(0),
    medicalAllowance: z.coerce.number().min(0).default(0),
    specialAllowance: z.coerce.number().min(0).default(0),
    otherAllowances: z.coerce.number().min(0).default(0),
    customComponentsJson: z.array(customCompSchema).optional(),
    pfApplicable: z.boolean().default(true),
    pfOnFullBasic: z.boolean().default(false),
    esiApplicable: z.boolean().optional(),
    ptApplicable: z.boolean().optional(),
    taxRegime: z.enum(["NEW", "OLD"]).default("NEW"),
    otherDeductions: z.coerce.number().min(0).default(0),
    templateGrade: z.string().optional(),
    revisionReason: z.string().max(300).optional(),
    overtimeEligible: z.boolean().optional(),
    bankName: z.string().max(120).optional().nullable(),
    bankAccountNumber: z.string().max(50).optional().nullable(),
    bankIfsc: z.string().max(20).optional().nullable(),
    uanNumber: z.string().max(30).optional().nullable(),
    esicNumber: z.string().max(30).optional().nullable(),
    overtimeConfig: z
      .object({
        hourlyRateOverride: z.coerce.number().min(0).default(0),
        multiplierOverride: z.coerce.number().min(0).max(10).default(0),
        extraOtAllowance: z.coerce.number().min(0).default(0),
      })
      .optional(),
  }),
  z.object({
    action: z.literal("UPDATE_OVERTIME_CONFIG"),
    employeeId: z.string().min(1),
    overtimeConfig: z.object({
      overtimeEligible: z.boolean().optional().nullable(),
      hourlyRateOverride: z.coerce.number().min(0).default(0),
      multiplierOverride: z.coerce.number().min(0).max(10).default(0),
      extraOtAllowance: z.coerce.number().min(0).default(0),
    }),
  }),
  z.object({
    action: z.literal("BULK_UPDATE_OVERTIME_CONFIG"),
    employeeIds: z.array(z.string().min(1)).min(1),
    overtimeConfig: z.object({
      overtimeEligible: z.boolean().optional().nullable(),
      hourlyRateOverride: z.coerce.number().min(0).default(0),
      multiplierOverride: z.coerce.number().min(0).max(10).default(0),
      extraOtAllowance: z.coerce.number().min(0).default(0),
    }),
  }),
  z.object({
    action: z.literal("BULK_REVISION"),
    departmentId: z.string().optional(),
    incrementPercent: z.coerce.number().min(-50).max(100),
    effectiveFrom: z.string().min(8),
    reason: z.string().min(3).max(300),
    apply: z.boolean().default(false),
  }),
  z.object({
    action: z.literal("MIGRATE_SALARIES"),
  }),
  z.object({
    action: z.literal("CTC_CALCULATE"),
    targetMonthlyCtc: z.coerce.number().min(0),
    basicPercent: z.coerce.number().min(10).max(90).default(50),
    hraPercentOfBasic: z.coerce.number().min(0).max(100).default(40),
    conveyanceFixed: z.coerce.number().min(0).default(1600),
    medicalFixed: z.coerce.number().min(0).default(1250),
    otherAllowancesFixed: z.coerce.number().min(0).default(0),
    pfApplicable: z.boolean().default(true),
    pfOnFullBasic: z.boolean().default(false),
    esiApplicable: z.boolean().default(false),
  }),
  z.object({
    action: z.literal("UPSERT_TEMPLATE"),
    name: z.string().min(2).max(80),
    grade: z.string().min(1).max(20),
    basicPercent: z.coerce.number().min(10).max(90),
    hraPercent: z.coerce.number().min(0).max(100),
    conveyanceFixed: z.coerce.number().min(0),
    medicalFixed: z.coerce.number().min(0),
    otherAllowancesFixed: z.coerce.number().min(0).default(0),
    pfApplicable: z.boolean().default(true),
    pfOnFullBasic: z.boolean().default(false),
    esiApplicable: z.boolean().default(false),
    ptApplicable: z.boolean().default(true),
  }),
]);

export async function POST(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  const raw = await request.json();
  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid structure payload" },
      { status: 400 }
    );
  }

  try {
    if (parsed.data.action === "CTC_CALCULATE") {
      return NextResponse.json({ breakdown: calculateStructureFromCtc(parsed.data) });
    }
    if (parsed.data.action === "UPSERT_STRUCTURE") {
      const structure = await createSalaryStructure(actor, parsed.data, request);
      return NextResponse.json({ structure }, { status: 201 });
    }
    if (parsed.data.action === "UPDATE_OVERTIME_CONFIG") {
      const structure = await updateEmployeeOvertimeConfig(actor, parsed.data, request);
      return NextResponse.json({ structure });
    }
    if (parsed.data.action === "BULK_UPDATE_OVERTIME_CONFIG") {
      const result = await bulkUpdateEmployeeOvertimeConfig(actor, parsed.data, request);
      return NextResponse.json(result);
    }
    if (parsed.data.action === "BULK_REVISION") {
      const result = await previewOrApplyBulkRevision(actor, parsed.data, request);
      return NextResponse.json(result);
    }
    if (parsed.data.action === "MIGRATE_SALARIES") {
      if (!isHrAdmin(actor)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      const result = await migrateExistingSalaryStructures();
      return NextResponse.json(result);
    }

    if (!isHrAdmin(actor)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const g = parsed.data.grade.trim().toUpperCase();
    const tpl = await prisma.salaryTemplate.upsert({
      where: { grade: g },
      update: {
        name: parsed.data.name,
        basicPercent: parsed.data.basicPercent,
        hraPercent: parsed.data.hraPercent,
        conveyanceFixed: parsed.data.conveyanceFixed,
        medicalFixed: parsed.data.medicalFixed,
        otherAllowancesFixed: parsed.data.otherAllowancesFixed,
        pfApplicable: parsed.data.pfApplicable,
        pfOnFullBasic: parsed.data.pfOnFullBasic,
        esiApplicable: parsed.data.esiApplicable,
        ptApplicable: parsed.data.ptApplicable,
      },
      create: {
        grade: g,
        name: parsed.data.name,
        basicPercent: parsed.data.basicPercent,
        hraPercent: parsed.data.hraPercent,
        conveyanceFixed: parsed.data.conveyanceFixed,
        medicalFixed: parsed.data.medicalFixed,
        otherAllowancesFixed: parsed.data.otherAllowancesFixed,
        pfApplicable: parsed.data.pfApplicable,
        pfOnFullBasic: parsed.data.pfOnFullBasic,
        esiApplicable: parsed.data.esiApplicable,
        ptApplicable: parsed.data.ptApplicable,
      },
    });
    await logAudit({
      actorId: actor.user.id,
      action: "UPDATE",
      entityType: "SalaryTemplate",
      entityId: tpl.id,
      after: { grade: g, name: parsed.data.name },
      request,
    });
    return NextResponse.json({ template: tpl });
  } catch (err) {
    const msg = (err as Error).message;
    if (msg === "FORBIDDEN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
