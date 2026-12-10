import { NextResponse } from "next/server";
import { requireHrmActor } from "@/modules/hrm/rbac";
import { getWeeklyFlagSummaryReport } from "@/modules/hrm/services/flag-engine.service";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  const { searchParams } = new URL(request.url);
  const days = Math.min(90, Math.max(1, Number(searchParams.get("days") || "7")));
  const report = await getWeeklyFlagSummaryReport(actor, days);
  return NextResponse.json(report);
}
