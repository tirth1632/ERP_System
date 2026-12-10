import { NextResponse } from "next/server";
import { requireHrmActor } from "@/modules/hrm/rbac";
import { canActorViewReportTab, CustomReportDataSource, ReportPreset, ReportTabKey } from "@/modules/hrm/reports/calculations";
import { exportHrReportDocument } from "@/modules/hrm/services/reports-actions.service";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;
  if (!canActorViewReportTab(actor.hrmRole, "OVERVIEW")) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  try {
    const url = new URL(request.url);
    const jobId = url.searchParams.get("jobId") || undefined;
    const reportKey = (url.searchParams.get("reportKey") || "OVERVIEW") as ReportTabKey | "CUSTOM";
    const format = (url.searchParams.get("format") || "EXCEL").toUpperCase() as "EXCEL" | "PDF" | "CSV";
    const background = url.searchParams.get("background") === "1";

    const dataSource = url.searchParams.get("dataSource") as CustomReportDataSource | null;
    const colsRaw = url.searchParams.get("columns");

    const res = await exportHrReportDocument(
      actor,
      {
        jobId,
        reportKey,
        format,
        background,
        filters: {
          preset: (url.searchParams.get("preset") || "THIS_MONTH") as ReportPreset,
          from: url.searchParams.get("from") || undefined,
          to: url.searchParams.get("to") || undefined,
          departmentId: url.searchParams.get("departmentId") || undefined,
          locationId: url.searchParams.get("locationId") || undefined,
          employmentType: url.searchParams.get("employmentType") || undefined,
          grade: url.searchParams.get("grade") || undefined,
          managerId: url.searchParams.get("managerId") || undefined,
          status: url.searchParams.get("status") || undefined,
        },
        customParams:
          reportKey === "CUSTOM" && dataSource
            ? {
                dataSource,
                columns: colsRaw ? colsRaw.split(",").filter(Boolean) : [],
                groupBy: url.searchParams.get("groupBy") || undefined,
              }
            : undefined,
      },
      request
    );

    if (background && res.queuedJobId) {
      return NextResponse.json({ queuedJobId: res.queuedJobId, filename: res.filename });
    }

    const body = typeof res.content === "string" ? res.content : new Uint8Array(res.content);
    return new NextResponse(body, {
      status: 200,
      headers: {
        "Content-Type": res.mimeType,
        "Content-Disposition": `attachment; filename="${res.filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Report export failed";
    const status = msg === "FORBIDDEN" ? 403 : msg.startsWith("RATE_LIMIT_EXCEEDED") ? 429 : 400;
    return NextResponse.json({ error: msg }, { status });
  }
}
