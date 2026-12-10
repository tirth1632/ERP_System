import { NextResponse } from "next/server";
import { z } from "zod";
import { requireHrmActor } from "@/modules/hrm/rbac";
import { createOrManageLoanAdvance } from "@/modules/hrm/services/payroll-exports.service";

export const dynamic = "force-dynamic";

const loanSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("CREATE"),
    employeeId: z.string().min(1),
    type: z.enum(["ADVANCE", "LOAN"]),
    amount: z.coerce.number().positive(),
    monthlyEmi: z.coerce.number().positive(),
    startMonth: z.coerce.number().int().min(1).max(12),
    startYear: z.coerce.number().int().min(2020).max(2100),
    reason: z.string().max(400).optional(),
  }),
  z.object({
    action: z.literal("APPROVE"),
    id: z.string().min(1),
  }),
  z.object({
    action: z.literal("SKIP_EMI"),
    loanId: z.string().min(1),
    month: z.coerce.number().int().min(1).max(12),
    year: z.coerce.number().int().min(2020).max(2100),
    reason: z.string().min(3).max(300),
  }),
  z.object({
    action: z.literal("FORECLOSE"),
    id: z.string().min(1),
    reason: z.string().min(3).max(300),
  }),
]);

export async function POST(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  const raw = await request.json();
  const parsed = loanSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid loan payload" },
      { status: 400 }
    );
  }

  try {
    const result = await createOrManageLoanAdvance(actor, parsed.data, request);
    return NextResponse.json({ result });
  } catch (err) {
    const msg = (err as Error).message;
    if (msg === "FORBIDDEN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
