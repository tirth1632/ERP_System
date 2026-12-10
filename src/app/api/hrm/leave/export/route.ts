import { NextResponse } from "next/server";
import { isAccountantOrHr, isManagerOrHr, requireHrmActor } from "@/modules/hrm/rbac";
import {
  buildLeaveReportExcelXml,
  getLeaveAnalyticsReport,
} from "@/modules/hrm/services/leave-reports.service";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  if (!isManagerOrHr(actor) && !isAccountantOrHr(actor)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { searchParams } = new URL(request.url);
  const report = await getLeaveAnalyticsReport(actor, {
    fyYear: searchParams.get("fyYear") || undefined,
    month: searchParams.get("month") ? Number(searchParams.get("month")) : undefined,
    year: searchParams.get("year") ? Number(searchParams.get("year")) : undefined,
    departmentId: searchParams.get("departmentId") || undefined,
  });

  const xml = buildLeaveReportExcelXml(report);
  const fileDate = new Date().toISOString().slice(0, 10);

  return new NextResponse(xml, {
    status: 200,
    headers: {
      "Content-Type": "application/vnd.ms-excel; charset=utf-8",
      "Content-Disposition": `attachment; filename="leave-analytics-${report.fyYear}-${fileDate}.xls"`,
      "Cache-Control": "no-store",
    },
  });
}
