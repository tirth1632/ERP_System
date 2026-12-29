import { documentReminders } from "@/modules/hrm/services/document-reminders";
import { prisma } from "@/lib/prisma";
import { NextResponse } from "next/server";
import { logAudit } from "@/lib/audit";
import { isManagerOrHr, requireHrmActor } from "@/modules/hrm/rbac";
import { runEndOfShiftJobs } from "@/modules/hrm/services/flag-engine.service";
import { autoEscalateStaleRegularizations } from "@/modules/hrm/services/regularization.service";
import { runLeaveAutomationSweep } from "@/modules/hrm/services/leave.service";
import { runExpenseEscalationAndReminderSweep } from "@/modules/hrm/services/expense-actions.service";
import { refreshDailyReportCache } from "@/modules/hrm/services/reports.service";
import { runDueScheduledReportsSweep } from "@/modules/hrm/services/reports-actions.service";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const cronSecret = process.env.ATTENDANCE_CRON_SECRET;
  const headerSecret = request.headers.get("x-cron-secret");

  let actorUserId: string | null = null;
  if (!cronSecret || headerSecret !== cronSecret) {
    const { actor, error } = await requireHrmActor();
    if (error) return error;
    if (!isManagerOrHr(actor)) {
      return NextResponse.json(
        { error: "Only Manager or HR Admin can run scheduled attendance jobs" },
        { status: 403 }
      );
    }
    actorUserId = actor.user.id;
  }

  const now = new Date();
  const [result, escalatedRegularizations, leaveAutomation, expenseAutomation, reportsCache, scheduledReports] = await Promise.all([
    runEndOfShiftJobs(now),
    autoEscalateStaleRegularizations(now),
    runLeaveAutomationSweep(now, actorUserId),
    runExpenseEscalationAndReminderSweep(now),
    refreshDailyReportCache(now),
    runDueScheduledReportsSweep(now),
  ]);

  const reminders = await documentReminders(now);
  // Retention is opt-in. Only the authenticated scheduler may purge historical GPS samples.
  const days = Number(process.env.HRM_LOCATION_RETENTION_DAYS);
  const purged = cronSecret && headerSecret === cronSecret && Number.isSafeInteger(days) && days > 0 && days <= 36500
    ? (await prisma.employeeLocationTrack.deleteMany({where:{capturedAt:{lt:new Date(+now-days*86400000)}}})).count : 0;
  const summary = { reminders, purged, ...result, escalatedRegularizations, leaveAutomation, expenseAutomation, reportsCache, scheduledReports };

  await logAudit({
    actorId: actorUserId,
    action: "CREATE",
    entityType: "AttendanceShiftEndJob",
    entityId: "default",
    after: summary,
    request,
  });

  return NextResponse.json(summary);
}
