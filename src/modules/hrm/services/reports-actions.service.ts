import { HrmRole, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { mapRoleCodeToHrmRole, normalizeRoleCode } from "@/lib/rbac-matrix";
import { HrmActor, isHrAdmin } from "@/modules/hrm/rbac";
import { assertExportRateLimit } from "@/modules/hrm/services/payroll-exports.service";
import { buildTablePdf, buildTableWorkbookXml } from "@/modules/hrm/payroll/pdf-zip";
import {
  canActorViewReportTab,
  CustomReportDataSource,
  getAllowedCustomReportColumns,
  ReportTabKey,
} from "@/modules/hrm/reports/calculations";
import {
  ensureReportSettings,
  executeCustomReportQuery,
  getReportsWorkspace,
  ReportFilterInput,
} from "@/modules/hrm/services/reports.service";

export async function saveFilterView(
  actor: HrmActor,
  input: { name: string; filters: ReportFilterInput; isShared?: boolean },
  request?: Request
) {
  if (!canActorViewReportTab(actor.hrmRole, "OVERVIEW")) throw new Error("FORBIDDEN");
  const created = await prisma.hrSavedReportView.create({
    data: {
      name: input.name.trim(),
      ownerId: actor.user.id,
      filtersJson: input.filters as unknown as Prisma.InputJsonValue,
      isShared: Boolean(input.isShared) && isHrAdmin(actor),
    },
  });
  await logAudit({
    actorId: actor.user.id,
    action: "CREATE",
    entityType: "HrSavedReportView",
    entityId: created.id,
    after: { name: created.name },
    request,
  });
  return created;
}

export async function saveCustomReportConfig(
  actor: HrmActor,
  input: {
    name: string;
    description?: string;
    dataSource: CustomReportDataSource;
    columns: string[];
    filters?: ReportFilterInput;
    groupBy?: string;
    sortBy?: string;
    sortDir?: "asc" | "desc";
    chartType?: string;
    visibility?: "PRIVATE" | "ROLE_SHARED";
  },
  request?: Request
) {
  const allowedCols = getAllowedCustomReportColumns(input.dataSource, actor.hrmRole);
  if (allowedCols.length === 0) throw new Error("FORBIDDEN");
  const allowedSet = new Set(allowedCols.map((c) => c.key));
  const cleanCols = input.columns.filter((c) => allowedSet.has(c));

  const created = await prisma.hrCustomReport.create({
    data: {
      name: input.name.trim(),
      description: input.description?.trim() || null,
      dataSource: input.dataSource,
      columnsJson: (cleanCols.length > 0 ? cleanCols : allowedCols.map((c) => c.key)) as unknown as Prisma.InputJsonValue,
      filtersJson: (input.filters ?? {}) as unknown as Prisma.InputJsonValue,
      groupBy: input.groupBy && allowedSet.has(input.groupBy) ? input.groupBy : null,
      sortBy: input.sortBy && allowedSet.has(input.sortBy) ? input.sortBy : null,
      sortDir: input.sortDir === "asc" ? "asc" : "desc",
      chartType: ["TABLE", "BAR", "LINE", "PIE"].includes(input.chartType ?? "") ? input.chartType! : "TABLE",
      visibility: input.visibility === "ROLE_SHARED" && isHrAdmin(actor) ? "ROLE_SHARED" : "PRIVATE",
      createdById: actor.user.id,
    },
  });

  await logAudit({
    actorId: actor.user.id,
    action: "CREATE",
    entityType: "HrCustomReport",
    entityId: created.id,
    after: { name: created.name, dataSource: created.dataSource },
    request,
  });

  return created;
}

export async function createScheduledReport(
  actor: HrmActor,
  input: {
    name: string;
    reportKey: ReportTabKey;
    customReportId?: string;
    frequency: "DAILY" | "WEEKLY" | "MONTHLY";
    format: "EXCEL" | "PDF" | "CSV";
    filters?: ReportFilterInput;
    recipientUserIds: string[];
  },
  request?: Request
) {
  if (!canActorViewReportTab(actor.hrmRole, input.reportKey)) throw new Error("FORBIDDEN");
  const nextRun = new Date(
    Date.now() + (input.frequency === "DAILY" ? 1 : input.frequency === "WEEKLY" ? 7 : 30) * 86_400_000
  );
  const created = await prisma.hrScheduledReport.create({
    data: {
      name: input.name.trim(),
      reportKey: input.reportKey,
      customReportId: input.customReportId ?? null,
      frequency: input.frequency,
      format: input.format,
      filtersJson: (input.filters ?? {}) as unknown as Prisma.InputJsonValue,
      recipientUserIdsJson: input.recipientUserIds as unknown as Prisma.InputJsonValue,
      nextRunAt: nextRun,
      createdById: actor.user.id,
    },
  });
  await logAudit({
    actorId: actor.user.id,
    action: "CREATE",
    entityType: "HrScheduledReport",
    entityId: created.id,
    after: { name: created.name, frequency: created.frequency },
    request,
  });
  return created;
}

/**
 * Executes due scheduled HR reports, enforcing per-recipient permission check before sending notifications.
 */
export async function runDueScheduledReportsSweep(now = new Date()) {
  const schedules = await prisma.hrScheduledReport.findMany({
    where: { isActive: true, OR: [{ nextRunAt: null }, { nextRunAt: { lte: now } }] },
  });

  let runsCreated = 0;
  for (const sched of schedules) {
    const recIds = Array.isArray(sched.recipientUserIdsJson) ? (sched.recipientUserIdsJson as string[]) : [];
    const users = await prisma.user.findMany({
      where: { id: { in: recIds }, isActive: true },
      include: { employee: { select: { hrmRole: true } } },
    });

    let delivered = 0;
    let skipped = 0;
    for (const u of users) {
      const code = normalizeRoleCode(u.role, u.roleCode);
      const effRole =
        code === "ADMIN"
          ? HrmRole.HR_ADMIN
          : u.employee?.hrmRole ?? mapRoleCodeToHrmRole(code);

      if (!canActorViewReportTab(effRole, sched.reportKey as ReportTabKey)) {
        skipped += 1;
        continue;
      }

      await prisma.notification.create({
        data: {
          userId: u.id,
          title: `Scheduled HR Report Ready: ${sched.name}`,
          message: `Your ${sched.frequency.toLowerCase()} ${sched.reportKey} report (${sched.format}) has been generated. Open Reports tab to download.`,
          type: "HR_SCHEDULED_REPORT",
          link: "/hrm?tab=reports",
        },
      });
      delivered += 1;
    }

    const nextRun = new Date(
      now.getTime() + (sched.frequency === "DAILY" ? 1 : sched.frequency === "WEEKLY" ? 7 : 30) * 86_400_000
    );

    await prisma.$transaction([
      prisma.hrScheduledReportRun.create({
        data: {
          scheduleId: sched.id,
          status: skipped > 0 && delivered > 0 ? "PARTIAL" : delivered > 0 ? "SUCCESS" : "FAILED",
          rowCount: delivered,
          deliveredCount: delivered,
          skippedCount: skipped,
          ranAt: now,
        },
      }),
      prisma.hrScheduledReport.update({
        where: { id: sched.id },
        data: { lastRunAt: now, nextRunAt: nextRun },
      }),
    ]);
    runsCreated += 1;
  }

  return { checkedSchedules: schedules.length, runsCreated };
}

function buildRowsForStandardReport(
  reportKey: ReportTabKey,
  ws: Awaited<ReturnType<typeof getReportsWorkspace>>
): { title: string; headers: string[]; rows: string[][] } {
  switch (reportKey) {
    case "HEADCOUNT":
      return {
        title: "Headcount Breakdown by Department",
        headers: ["Department", "Active Count", "Sanctioned Strength", "Vacancy"],
        rows: ws.headcount.byDepartment.map((d) => [
          d.department,
          String(d.count),
          d.sanctioned !== null ? String(d.sanctioned) : "-",
          d.vacancy !== null ? String(d.vacancy) : "-",
        ]),
      };
    case "ATTRITION":
      return {
        title: "Attrition Analysis (Formula: Leavers / Avg Headcount)",
        headers: ["Department", "Attrition Count"],
        rows: (ws.attrition?.byDepartment ?? []).map((d) => [d.label, String(d.count)]),
      };
    case "ATTENDANCE":
      return {
        title: "Daily Attendance & Punctuality Summary",
        headers: ["Date", "Present", "Absent", "Late Marks"],
        rows: ws.attendance.dailyTrend.map((d) => [d.date, String(d.present), String(d.absent), String(d.late)]),
      };
    case "LEAVE":
      return {
        title: "Leave Usage by Type",
        headers: ["Leave Type", "Days Used"],
        rows: (ws.leave?.usageByType ?? []).map((t) => [t.name, String(t.days)]),
      };
    case "OVERTIME":
      return {
        title: "Employee Overtime Summary",
        headers: ["Emp Code", "Employee", "Department", "Approved Hrs", "Pending Hrs", "Estimated Cost (INR)"],
        rows: ws.overtime.byEmployee.map((e) => [
          e.empCode,
          e.employeeName,
          e.departmentName,
          String(e.hours),
          String(e.pendingHours),
          e.cost !== null ? String(e.cost) : "Restricted",
        ]),
      };
    case "PAYROLL_COST":
      return {
        title: "Employee-Wise Payroll Cost Register (Reconciled)",
        headers: ["Emp Code", "Employee", "Department", "Gross", "Deductions", "Employer Cost", "Net Pay"],
        rows: (ws.payrollCost?.employeeWise ?? []).map((p) => [
          p.empCode ?? "-",
          p.employeeName ?? "-",
          p.departmentName,
          String(p.grossEarnings),
          String(p.totalDeductions),
          String(p.employerCost),
          String(p.netPay),
        ]),
      };
    case "EXPENSES":
      return {
        title: "Expenses & Reimbursements Register",
        headers: ["Claim #", "Employee", "Department", "Category", "Date", "Claimed", "Approved", "Status"],
        rows: (ws.expenses?.claims ?? []).map((c) => [
          c.claimNumber,
          c.employeeName,
          c.departmentName,
          c.category,
          c.expenseDate,
          String(c.amount),
          String(c.approvedAmount),
          c.status,
        ]),
      };
    default:
      return {
        title: "HRM Executive Summary (12-Month Trend)",
        headers: ["Period", "Headcount", "Attrition %", "Absenteeism %", "Payroll Cost"],
        rows: ws.overview.trends12m.map((t) => [
          t.period,
          String(t.headcount),
          String(t.attritionRate),
          String(t.absenteeismPct),
          t.payrollCost !== null ? String(t.payrollCost) : "Restricted",
        ]),
      };
  }
}

export async function exportHrReportDocument(
  actor: HrmActor,
  params: {
    reportKey: ReportTabKey | "CUSTOM";
    format: "EXCEL" | "PDF" | "CSV";
    filters?: ReportFilterInput;
    customParams?: {
      dataSource: CustomReportDataSource;
      columns: string[];
      groupBy?: string;
      sortBy?: string;
      sortDir?: "asc" | "desc";
    };
    background?: boolean;
    jobId?: string;
  },
  request?: Request
): Promise<{
  queuedJobId?: string;
  filename: string;
  mimeType: string;
  content: Buffer | string;
}> {
  if (params.jobId) {
    const job = await prisma.hrReportExportJob.findUnique({ where: { id: params.jobId } });
    if (!job || (job.requestedById !== actor.user.id && !isHrAdmin(actor))) {
      throw new Error("FORBIDDEN");
    }
    return {
      filename: job.fileName,
      mimeType: job.mimeType,
      content: job.payloadBase64 ? Buffer.from(job.payloadBase64, "base64") : "",
    };
  }

  assertExportRateLimit(actor.user.id, "hrm-reports-export", 20);
  const settings = await ensureReportSettings();

  let title = "HR Analytics Report";
  let headers: string[] = [];
  let rows: string[][] = [];
  let dataAsOf = new Date().toISOString();
  let isProvisional = false;
  let rangeLabel = "Current Period";

  if (params.reportKey === "CUSTOM" && params.customParams) {
    const res = await executeCustomReportQuery(actor, {
      ...params.customParams,
      filters: params.filters,
    });
    title = `Custom HR Report — ${params.customParams.dataSource}`;
    headers = res.columns.map((c) => c.label);
    rows = res.rows.map((r) => res.columns.map((c) => String(r[c.key] ?? "")));
  } else {
    const key = params.reportKey as ReportTabKey;
    if (!canActorViewReportTab(actor.hrmRole, key)) {
      throw new Error("FORBIDDEN");
    }
    const ws = await getReportsWorkspace(actor, params.filters ?? {});
    dataAsOf = ws.dataAsOf;
    isProvisional = ws.isProvisional;
    rangeLabel = ws.rangeLabel;
    const built = buildRowsForStandardReport(key, ws);
    title = built.title;
    headers = built.headers;
    rows = built.rows;
  }

  const company = await prisma.companyProfile.findUnique({ where: { id: "default" } });
  const stamp = new Date().toISOString().slice(0, 10);
  const baseFile = `Joyous-${params.reportKey.toLowerCase()}-${stamp}`;

  let filename = `${baseFile}.xlsx`;
  let mimeType = "application/vnd.ms-excel";
  let content: Buffer | string;

  if (params.format === "CSV") {
    filename = `${baseFile}.csv`;
    mimeType = "text/csv; charset=utf-8";
    const esc = (s: string) => `"${s.replaceAll('"', '""')}"`;
    content = [headers.map(esc).join(","), ...rows.map((r) => r.map(esc).join(","))].join("\n");
  } else if (params.format === "PDF") {
    filename = `${baseFile}.pdf`;
    mimeType = "application/pdf";
    const chartBars = rows
      .map((r) => {
        const numericVal = r.find((cell, idx) => idx > 0 && !Number.isNaN(Number(cell)));
        return numericVal !== undefined ? { label: String(r[0] ?? ""), value: Number(numericVal) } : null;
      })
      .filter((x): x is { label: string; value: number } => x !== null)
      .slice(0, 12);
    content = buildTablePdf({
      title: `${company?.companyName??"HRM"} — ${title}`,
      subtitle: `Filters: ${rangeLabel} | Generated by ${actor.user.name} (${actor.hrmRole}) | Data as of: ${dataAsOf.slice(0, 19).replace("T", " ")} UTC`,
      companyName: company?.companyName ?? "Joyous Industries",
      companyAddress: company?.addressLine1 ?? company?.city ?? "Ahmedabad, Gujarat",
      tanOrRegNumber: `Total Rows: ${rows.length} | Generated: ${stamp}`,
      isProvisional,
      headers,
      rows: rows.slice(0, 40),
      chartBars,
      disclaimer:
        "Read-only HRM Analytics Export reconciled to source modules. Confidential — restricted to authorized roles.",
    });
  } else {
    content = buildTableWorkbookXml(
      [{ name: params.reportKey.slice(0, 28), headers, rows }],
      `${title} (${rangeLabel}) | Generated by ${actor.user.name} | Data as of ${dataAsOf}`
    );
  }

  await logAudit({
    actorId: actor.user.id,
    action: "VIEW_SENSITIVE",
    entityType: "HrAnalyticsReportExport",
    entityId: params.reportKey,
    after: {
      operation: "EXPORT",
      format: params.format,
      filters: params.filters ?? {},
      rowCount: rows.length,
      provisional: isProvisional,
    },
    request,
  });

  if (params.background || rows.length > settings.largeExportRowThreshold) {
    const buf = typeof content === "string" ? Buffer.from(content, "utf-8") : content;
    const job = await prisma.hrReportExportJob.create({
      data: {
        requestedById: actor.user.id,
        reportKey: params.reportKey,
        format: params.format,
        status: "READY",
        filtersJson: (params.filters ?? {}) as unknown as Prisma.InputJsonValue,
        rowCount: rows.length,
        fileName: filename,
        mimeType,
        payloadBase64: buf.toString("base64"),
        completedAt: new Date(),
      },
    });
    await prisma.notification.create({
      data: {
        userId: actor.user.id,
        title: `Report Export Ready (${rows.length} rows)`,
        message: `${title} (${params.format}) finished processing.`,
        type: "HR_REPORT_EXPORT",
        link: `/api/hrm/reports/export?jobId=${job.id}`,
      },
    });
    return { queuedJobId: job.id, filename, mimeType, content };
  }

  return { filename, mimeType, content };
}
