import { NextResponse } from "next/server";
import { requireHrmActor } from "@/modules/hrm/rbac";
import { canActorViewReportTab, CustomReportDataSource, ReportPreset, ReportTabKey } from "@/modules/hrm/reports/calculations";
import {
  executeCustomReportQuery,
  getReportsWorkspace,
  refreshDailyReportCache,
  ReportFilterInput,
} from "@/modules/hrm/services/reports.service";
import {
  createScheduledReport,
  runDueScheduledReportsSweep,
  saveCustomReportConfig,
  saveFilterView,
} from "@/modules/hrm/services/reports-actions.service";

export const dynamic = "force-dynamic";

function parseFiltersFromUrl(url: URL): ReportFilterInput {
  return {
    preset: (url.searchParams.get("preset") || "THIS_MONTH") as ReportPreset,
    from: url.searchParams.get("from") || undefined,
    to: url.searchParams.get("to") || undefined,
    departmentId: url.searchParams.get("departmentId") || undefined,
    locationId: url.searchParams.get("locationId") || undefined,
    employmentType: url.searchParams.get("employmentType") || undefined,
    grade: url.searchParams.get("grade") || undefined,
    managerId: url.searchParams.get("managerId") || undefined,
    status: url.searchParams.get("status") || undefined,
  };
}

export async function GET(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;
  if (!canActorViewReportTab(actor.hrmRole, "OVERVIEW")) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  try {
    const url = new URL(request.url);
    const filters = parseFiltersFromUrl(url);
    const payload = await getReportsWorkspace(actor, filters);
    return NextResponse.json(payload);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to load HR reports";
    return NextResponse.json({ error: msg }, { status: msg === "FORBIDDEN" ? 403 : 400 });
  }
}

export async function POST(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;
  if (!canActorViewReportTab(actor.hrmRole, "OVERVIEW")) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  try {
    const body = (await request.json()) as Record<string, unknown>;
    const action = String(body.action || "");

    if (action === "SAVE_VIEW") {
      const view = await saveFilterView(
        actor,
        {
          name: String(body.name || "Saved View"),
          filters: (body.filters ?? {}) as ReportFilterInput,
          isShared: Boolean(body.isShared),
        },
        request
      );
      return NextResponse.json({ view });
    }

    if (action === "RUN_CUSTOM_REPORT") {
      const res = await executeCustomReportQuery(actor, {
        dataSource: String(body.dataSource || "EMPLOYEES") as CustomReportDataSource,
        columns: Array.isArray(body.columns) ? body.columns.map(String) : [],
        groupBy: body.groupBy ? String(body.groupBy) : undefined,
        sortBy: body.sortBy ? String(body.sortBy) : undefined,
        sortDir: body.sortDir === "asc" ? "asc" : "desc",
        filters: (body.filters ?? {}) as ReportFilterInput,
      });
      return NextResponse.json(res);
    }

    if (action === "SAVE_CUSTOM_REPORT") {
      const report = await saveCustomReportConfig(
        actor,
        {
          name: String(body.name || "Custom Report"),
          description: body.description ? String(body.description) : undefined,
          dataSource: String(body.dataSource || "EMPLOYEES") as CustomReportDataSource,
          columns: Array.isArray(body.columns) ? body.columns.map(String) : [],
          filters: (body.filters ?? {}) as ReportFilterInput,
          groupBy: body.groupBy ? String(body.groupBy) : undefined,
          sortBy: body.sortBy ? String(body.sortBy) : undefined,
          sortDir: body.sortDir === "asc" ? "asc" : "desc",
          chartType: body.chartType ? String(body.chartType) : "TABLE",
          visibility: body.visibility === "ROLE_SHARED" ? "ROLE_SHARED" : "PRIVATE",
        },
        request
      );
      return NextResponse.json({ report });
    }

    if (action === "CREATE_SCHEDULE") {
      const schedule = await createScheduledReport(
        actor,
        {
          name: String(body.name || "Scheduled HR Digest"),
          reportKey: String(body.reportKey || "OVERVIEW") as ReportTabKey,
          frequency: (["DAILY", "WEEKLY", "MONTHLY"].includes(String(body.frequency))
            ? String(body.frequency)
            : "WEEKLY") as "DAILY" | "WEEKLY" | "MONTHLY",
          format: (["EXCEL", "PDF", "CSV"].includes(String(body.format))
            ? String(body.format)
            : "EXCEL") as "EXCEL" | "PDF" | "CSV",
          filters: (body.filters ?? {}) as ReportFilterInput,
          recipientUserIds: Array.isArray(body.recipientUserIds)
            ? body.recipientUserIds.map(String)
            : [actor.user.id],
        },
        request
      );
      return NextResponse.json({ schedule });
    }

    if (action === "REFRESH_CACHE_AND_RUN_SCHEDULES") {
      const [cache, sched] = await Promise.all([
        refreshDailyReportCache(),
        runDueScheduledReportsSweep(),
      ]);
      return NextResponse.json({ cache, sched });
    }

    return NextResponse.json({ error: "Unsupported report action" }, { status: 400 });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Report operation failed";
    return NextResponse.json({ error: msg }, { status: msg === "FORBIDDEN" ? 403 : 400 });
  }
}
