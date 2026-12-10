import { NextResponse } from "next/server";
import { z } from "zod";
import { isHrAdmin, isManagerOrHr, requireHrmActor } from "@/modules/hrm/rbac";
import { getLeaveMonthKeyForDate } from "@/modules/hrm/leave/rules";
import {
  runLeaveAutomationSweep,
  runMonthlyLeaveAccrualJob,
  runYearEndRolloverJob,
} from "@/modules/hrm/services/leave.service";

export const dynamic = "force-dynamic";

const jobSchema = z.discriminatedUnion("jobType", [
  z.object({
    jobType: z.literal("MONTHLY_ACCRUAL"),
    year: z.coerce.number().int().min(2020).max(2100),
    month: z.coerce.number().int().min(1).max(12),
  }),
  z.object({
    jobType: z.literal("FY_ROLLOVER"),
    closingFyYear: z.string().min(5).optional(),
    processEncashment: z.boolean().optional().default(true),
  }),
  z.object({
    jobType: z.literal("AUTOMATION_SWEEP"),
  }),
]);

export async function POST(request: Request) {
  const cronSecret = process.env.ATTENDANCE_CRON_SECRET;
  const headerSecret = request.headers.get("x-cron-secret");

  let actorUserId: string | null = null;
  const isCron = Boolean(cronSecret && headerSecret === cronSecret);

  if (!isCron) {
    const { actor, error } = await requireHrmActor();
    if (error) return error;
    if (!isManagerOrHr(actor)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const rawPreview = await request.clone().json().catch(() => ({}));
    if (rawPreview?.jobType !== "AUTOMATION_SWEEP" && !isHrAdmin(actor)) {
      return NextResponse.json(
        { error: "Only HR Admin can run accrual or FY rollover jobs" },
        { status: 403 }
      );
    }
    actorUserId = actor.user.id;
  }

  const raw = await request.json();
  const parsed = jobSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid leave job payload" },
      { status: 400 }
    );
  }

  if (parsed.data.jobType === "MONTHLY_ACCRUAL") {
    const res = await runMonthlyLeaveAccrualJob({
      year: parsed.data.year,
      month: parsed.data.month,
      actorUserId,
      request,
    });
    return NextResponse.json(res);
  }

  if (parsed.data.jobType === "FY_ROLLOVER") {
    const res = await runYearEndRolloverJob({
      closingFyYear: parsed.data.closingFyYear || getLeaveMonthKeyForDate(),
      processEncashment: parsed.data.processEncashment,
      actorUserId,
      request,
    });
    return NextResponse.json(res);
  }

  const sweep = await runLeaveAutomationSweep(new Date(), actorUserId);
  return NextResponse.json({ sweep });
}
