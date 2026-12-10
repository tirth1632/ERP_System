import { EmploymentType } from "@prisma/client";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireHrmActor } from "@/modules/hrm/rbac";
import {
  softDeleteLeavePolicy,
  updateDepartmentStaffing,
  updateLeaveSettings,
  upsertLeavePolicy,
} from "@/modules/hrm/services/leave-reports.service";

export const dynamic = "force-dynamic";

const policyPayloadSchema = z.object({
  id: z.string().optional(),
  code: z.string().min(2).max(40),
  name: z.string().min(2).max(80),
  description: z.string().max(300).optional(),
  colorHex: z.string().max(20).optional(),
  yearlyQuota: z.coerce.number().int().min(0).max(365).optional(),
  accrualMode: z.enum(["UPFRONT", "MONTHLY", "NONE"]).optional().default("MONTHLY"),
  accrualPerMonth: z.coerce.number().int().min(0).max(31).default(1),
  carryForwardMax: z.coerce.number().int().min(0).max(365).optional().default(0),
  encashmentAllowed: z.boolean().optional().default(false),
  encashmentMax: z.coerce.number().int().min(0).max(365).optional().default(0),
  maxConsecutiveDays: z.coerce.number().int().min(0).max(365).optional().default(0),
  minNoticeDays: z.coerce.number().int().min(0).max(90).optional().default(0),
  allowHalfDay: z.boolean().default(false),
  isPaid: z.boolean().default(true),
  requiresDocument: z.boolean().default(false),
  documentRequiredAfterDays: z.coerce.number().int().min(0).max(90).default(0),
  countSandwichDays: z.boolean().default(false),
  allowProbation: z.boolean().default(true),
  applicableGender: z.enum(["ALL", "FEMALE", "MALE"]).default("ALL"),
  applicableEmploymentTypes: z
    .array(z.nativeEnum(EmploymentType))
    .default([EmploymentType.PERMANENT, EmploymentType.CONTRACT, EmploymentType.TRAINEE]),
  proRataEnabled: z.boolean().default(true),
  effectiveFrom: z.string().min(8),
  isActive: z.boolean().optional(),
});

const patchSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("UPSERT_POLICY"),
    policy: policyPayloadSchema,
  }),
  z.object({
    action: z.literal("UPDATE_SETTINGS"),
    settings: z.object({
      managerApprovalMaxDays: z.coerce.number().int().min(1).max(60).optional(),
      autoEscalateDays: z.coerce.number().int().min(1).max(30).optional(),
      backdatedMaxDays: z.coerce.number().int().min(0).max(60).optional(),
      autoConvertExcessToUnpaid: z.boolean().optional(),
      compOffExpiryDays: z.coerce.number().int().min(7).max(365).optional(),
      lowBalanceThreshold: z.coerce.number().min(0).max(30).optional(),
      weeklyOffDays: z.array(z.number().int().min(0).max(6)).optional(),
      secondFourthSatOff: z.boolean().optional(),
    }),
  }),
  z.object({
    action: z.literal("UPDATE_DEPARTMENT_STAFFING"),
    departmentId: z.string().min(1),
    minStaffingCount: z.coerce.number().int().min(0).max(500),
    minStaffingPercent: z.coerce.number().int().min(0).max(100),
  }),
]);

export async function POST(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  const raw = await request.json();
  const parsed = policyPayloadSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid policy input" },
      { status: 400 }
    );
  }
  try {
    const policy = await upsertLeavePolicy(actor, parsed.data, request);
    return NextResponse.json({ policy }, { status: 201 });
  } catch (err) {
    const msg = (err as Error).message;
    if (msg === "FORBIDDEN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}

export async function PATCH(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  const raw = await request.json();
  const parsed = patchSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid policy update" },
      { status: 400 }
    );
  }
  try {
    if (parsed.data.action === "UPSERT_POLICY") {
      const policy = await upsertLeavePolicy(actor, parsed.data.policy, request);
      return NextResponse.json({ policy });
    }
    if (parsed.data.action === "UPDATE_SETTINGS") {
      const settings = await updateLeaveSettings(actor, parsed.data.settings, request);
      return NextResponse.json({ settings });
    }
    const department = await updateDepartmentStaffing(actor, parsed.data, request);
    return NextResponse.json({ department });
  } catch (err) {
    const msg = (err as Error).message;
    if (msg === "FORBIDDEN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}

export async function DELETE(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id");
  if (!id) return NextResponse.json({ error: "id is required" }, { status: 400 });

  try {
    const policy = await softDeleteLeavePolicy(actor, id, request);
    return NextResponse.json({ policy });
  } catch (err) {
    const msg = (err as Error).message;
    if (msg === "FORBIDDEN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
