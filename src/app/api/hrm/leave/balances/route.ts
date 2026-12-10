import { NextResponse } from "next/server";
import { z } from "zod";
import { requireHrmActor } from "@/modules/hrm/rbac";
import {
  adjustEmployeeLeaveBalance,
  creditCompOffFromWork,
} from "@/modules/hrm/services/leave.service";
import { getEmployeeLedger } from "@/modules/hrm/services/leave-reports.service";

export const dynamic = "force-dynamic";

const postSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("ADJUST"),
    employeeId: z.string().min(1),
    policyCode: z.string().min(1),
    fyYear: z.string().optional(),
    deltaDays: z.coerce.number().min(-60).max(60),
    reason: z.string().min(3, "Reason is required").max(400),
  }),
  z.object({
    action: z.literal("CREDIT_COMPOFF"),
    employeeId: z.string().min(1),
    workedDate: z.string().min(8),
    days: z.coerce.number().refine((v) => v === 0.5 || v === 1, {
      message: "Comp-off credit must be 0.5 or 1 day",
    }),
    sourceType: z.enum(["ATTENDANCE_RECORD", "REGULARIZATION", "OVERTIME"]).optional(),
    attendanceRecordId: z.string().optional(),
    reason: z.string().min(3).max(400),
  }),
]);

export async function GET(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  const { searchParams } = new URL(request.url);
  const employeeId = searchParams.get("employeeId") || actor.employeeId;
  if (!employeeId) {
    return NextResponse.json({ error: "employeeId is required" }, { status: 400 });
  }

  try {
    const ledger = await getEmployeeLedger(
      actor,
      employeeId,
      searchParams.get("fyYear") || undefined
    );
    return NextResponse.json({
      ledger: ledger.map((l) => ({
        ...l,
        days: Number(l.days),
        balanceAfter: Number(l.balanceAfter),
        createdAt: l.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    const msg = (err as Error).message;
    if (msg === "FORBIDDEN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}

export async function POST(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  const raw = await request.json();
  const parsed = postSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid balance action" },
      { status: 400 }
    );
  }

  try {
    if (parsed.data.action === "ADJUST") {
      const balance = await adjustEmployeeLeaveBalance(actor, parsed.data, request);
      return NextResponse.json({ balance });
    }
    const credit = await creditCompOffFromWork(actor, parsed.data, request);
    return NextResponse.json({ credit }, { status: 201 });
  } catch (err) {
    const msg = (err as Error).message;
    if (msg === "FORBIDDEN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
