import { NextResponse } from "next/server";
import { z } from "zod";
import { requireHrmActor } from "@/modules/hrm/rbac";
import {
  createOrRecalculatePayrollRun,
  transitionPayrollRun,
  updatePayrollItemAdjustment,
} from "@/modules/hrm/services/payroll.service";
import { getPayrollWorkspace } from "@/modules/hrm/services/payroll-exports.service";

export const dynamic = "force-dynamic";

const createRunSchema = z.object({
  month: z.coerce.number().int().min(1).max(12),
  year: z.coerce.number().int().min(2020).max(2100),
  runType: z
    .enum(["REGULAR", "OFF_CYCLE", "BONUS", "ARREARS", "FNF"])
    .optional()
    .default("REGULAR"),
  label: z.string().max(120).optional(),
  overrideFlagBlock: z.boolean().optional().default(false),
  overrideReason: z.string().max(400).optional(),
  targetEmployeeIds: z.array(z.string().min(1)).optional(),
});

const patchSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("ADJUST_ITEM"),
    payrollItemId: z.string().min(1),
    manualAdjustment: z.coerce.number().optional(),
    manualAdjustmentReason: z.string().max(400).optional(),
    isHeld: z.boolean().optional(),
    holdReason: z.string().max(400).optional(),
  }),
  z.object({
    action: z.enum([
      "MARK_REVIEWED",
      "APPROVE",
      "ACCOUNTANT_CONFIRM",
      "LOCK",
      "UNLOCK",
      "MARK_PAID",
    ]),
    id: z.string().min(1),
    reason: z.string().max(400).optional(),
    paymentDate: z.string().optional(),
    paymentRef: z.string().max(120).optional(),
  }),
]);

export async function GET(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  const { searchParams } = new URL(request.url);
  const now = new Date();
  const month = Number(searchParams.get("month") || now.getMonth() + 1);
  const year = Number(searchParams.get("year") || now.getFullYear());

  const workspace = await getPayrollWorkspace(
    actor,
    {
      month,
      year,
      fyYear: searchParams.get("fyYear") || undefined,
    },
    request
  );
  return NextResponse.json(workspace);
}

export async function POST(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  const raw = await request.json();
  const parsed = createRunSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid payroll run payload" },
      { status: 400 }
    );
  }

  try {
    const run = await createOrRecalculatePayrollRun(actor, parsed.data, request);
    return NextResponse.json({ run }, { status: 201 });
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
      { error: parsed.error.issues[0]?.message || "Invalid payroll update" },
      { status: 400 }
    );
  }

  try {
    if (parsed.data.action === "ADJUST_ITEM") {
      const item = await updatePayrollItemAdjustment(actor, parsed.data, request);
      return NextResponse.json({ item });
    }
    const run = await transitionPayrollRun(actor, parsed.data, request);
    return NextResponse.json({ run });
  } catch (err) {
    const msg = (err as Error).message;
    if (msg === "FORBIDDEN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
