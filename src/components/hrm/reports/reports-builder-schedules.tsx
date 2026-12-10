"use client";

import { useState } from "react";
import { CalendarClock, Download, Play, Plus, RefreshCw, Save } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ReportFilterState, ReportsWorkspacePayload } from "./reports-types";

const PIE_COLORS = ["#d97706", "#0f766e", "#2563eb", "#7c3aed", "#dc2626", "#475569"];

export function ReportsBuilderAndSchedules({
  mode,
  data,
  filters,
  onReload,
}: {
  mode: "CUSTOM_REPORTS" | "SCHEDULED_REPORTS";
  data: ReportsWorkspacePayload;
  filters: ReportFilterState;
  onReload: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  // Custom report builder state
  const [reportName, setReportName] = useState("Department Workforce & Spend Summary");
  const [dataSource, setDataSource] = useState(data.customReports.allowedSources[0] ?? "EMPLOYEES");
  const availCols = data.customReports.columnsBySource[dataSource] ?? [];
  const [selectedCols, setSelectedCols] = useState<string[]>(availCols.slice(0, 5).map((c) => c.key));
  const [groupBy, setGroupBy] = useState("");
  const [sortBy, setSortBy] = useState("");
  const [chartType, setChartType] = useState<"TABLE" | "BAR" | "LINE" | "PIE">("TABLE");
  const [visibility, setVisibility] = useState<"PRIVATE" | "ROLE_SHARED">("PRIVATE");
  const [previewResult, setPreviewResult] = useState<{
    columns: Array<{ key: string; label: string; type: string }>;
    rows: Array<Record<string, unknown>>;
    groupedSummary: Array<{ group: string; count: number; totalMetric: number }>;
  } | null>(null);

  // Scheduled report form state
  const [schedName, setSchedName] = useState("Weekly HR & Attendance Digest");
  const [schedReportKey, setSchedReportKey] = useState(data.allowedTabs[0] ?? "OVERVIEW");
  const [schedFreq, setSchedFreq] = useState("WEEKLY");
  const [schedFormat, setSchedFormat] = useState("EXCEL");

  function switchSource(src: string) {
    setDataSource(src);
    const cols = data.customReports.columnsBySource[src] ?? [];
    setSelectedCols(cols.slice(0, 5).map((c) => c.key));
    setGroupBy("");
    setSortBy("");
    setPreviewResult(null);
  }

  function toggleCol(key: string) {
    setSelectedCols((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  }

  async function runPreview() {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const res = await fetch("/api/hrm/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "RUN_CUSTOM_REPORT",
          dataSource,
          columns: selectedCols,
          groupBy: groupBy || undefined,
          sortBy: sortBy || undefined,
          filters,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to execute custom report");
      setPreviewResult(json);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to run custom report");
    } finally {
      setBusy(false);
    }
  }

  async function saveCustomReport() {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const res = await fetch("/api/hrm/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "SAVE_CUSTOM_REPORT",
          name: reportName,
          dataSource,
          columns: selectedCols,
          groupBy: groupBy || undefined,
          sortBy: sortBy || undefined,
          chartType,
          visibility,
          filters,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to save custom report");
      setMsg("Custom report configuration saved");
      await onReload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to save");
    } finally {
      setBusy(false);
    }
  }

  async function createSchedule(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const res = await fetch("/api/hrm/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "CREATE_SCHEDULE",
          name: schedName,
          reportKey: schedReportKey,
          frequency: schedFreq,
          format: schedFormat,
          filters,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to create schedule");
      setMsg("Scheduled report created cleanly");
      await onReload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to schedule report");
    } finally {
      setBusy(false);
    }
  }

  async function triggerSweepNow() {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const res = await fetch("/api/hrm/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "REFRESH_CACHE_AND_RUN_SCHEDULES" }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to run scheduled sweep");
      setMsg(`Summary cache refreshed (${json.cache?.upsertedMonths ?? 12} months) & schedules checked (${json.sched?.runsCreated ?? 0} run(s)).`);
      await onReload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Sweep failed");
    } finally {
      setBusy(false);
    }
  }

  if (mode === "CUSTOM_REPORTS") {
    const chartData =
      previewResult?.groupedSummary && previewResult.groupedSummary.length > 0
        ? previewResult.groupedSummary.map((g) => ({ name: g.group, value: g.totalMetric || g.count }))
        : (previewResult?.rows ?? []).slice(0, 12).map((r, idx) => ({
            name: String(Object.values(r)[0] ?? `Row ${idx + 1}`),
            value: Number(Object.values(r).find((v) => typeof v === "number") ?? 1),
          }));

    const customExportQs = `reportKey=CUSTOM&dataSource=${dataSource}&columns=${encodeURIComponent(selectedCols.join(","))}&groupBy=${encodeURIComponent(groupBy)}&preset=${filters.preset}`;

    return (
      <div className="space-y-4">
        {msg && <div className="rounded border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">{msg}</div>}
        {err && <div className="rounded border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">{err}</div>}

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Whitelisted Custom Report Builder</CardTitle>
            <CardDescription className="text-xs">
              Select an allowed data source &amp; columns permitted for your role ({data.role}). Raw SQL is disabled for security.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Report Name</label>
                <input
                  type="text"
                  className="w-full rounded border px-2 py-1.5"
                  value={reportName}
                  onChange={(e) => setReportName(e.target.value)}
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Data Source</label>
                <select
                  className="w-full rounded border bg-white px-2 py-1.5"
                  value={dataSource}
                  onChange={(e) => switchSource(e.target.value)}
                >
                  {data.customReports.allowedSources.map((src) => (
                    <option key={src} value={src}>
                      {src}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Group By (Optional)</label>
                <select
                  className="w-full rounded border bg-white px-2 py-1.5"
                  value={groupBy}
                  onChange={(e) => setGroupBy(e.target.value)}
                >
                  <option value="">No Grouping</option>
                  {availCols.map((c) => (
                    <option key={c.key} value={c.key}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Chart Visualization</label>
                <select
                  className="w-full rounded border bg-white px-2 py-1.5"
                  value={chartType}
                  onChange={(e) => setChartType(e.target.value as "TABLE" | "BAR" | "LINE" | "PIE")}
                >
                  <option value="TABLE">Table Only</option>
                  <option value="BAR">Bar Chart</option>
                  <option value="LINE">Line Chart</option>
                  <option value="PIE">Pie Chart</option>
                </select>
              </div>
            </div>

            <div>
              <div className="font-medium text-slate-700 mb-1.5">Allowed Columns (Whitelist)</div>
              <div className="flex flex-wrap gap-2">
                {availCols.map((col) => (
                  <label key={col.key} className="inline-flex items-center gap-1.5 rounded border px-2 py-1 bg-slate-50 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={selectedCols.includes(col.key)}
                      onChange={() => toggleCol(col.key)}
                    />
                    <span>{col.label}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t">
              <div className="flex items-center gap-2">
                {data.isHr && (
                  <select
                    className="rounded border bg-white px-2 py-1"
                    value={visibility}
                    onChange={(e) => setVisibility(e.target.value as "PRIVATE" | "ROLE_SHARED")}
                  >
                    <option value="PRIVATE">Private to Me</option>
                    <option value="ROLE_SHARED">Shared Across Roles</option>
                  </select>
                )}
                <Button size="sm" disabled={busy} onClick={() => void runPreview()}>
                  <Play className="h-3.5 w-3.5 mr-1.5" />
                  Run Report
                </Button>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void saveCustomReport()}>
                  <Save className="h-3.5 w-3.5 mr-1.5" />
                  Save Builder
                </Button>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" asChild>
                  <a href={`/api/hrm/reports/export?format=EXCEL&${customExportQs}`} target="_blank" rel="noreferrer">
                    <Download className="h-3.5 w-3.5 mr-1" /> Excel
                  </a>
                </Button>
                <Button size="sm" variant="outline" asChild>
                  <a href={`/api/hrm/reports/export?format=CSV&${customExportQs}`} target="_blank" rel="noreferrer">
                    <Download className="h-3.5 w-3.5 mr-1" /> CSV
                  </a>
                </Button>
                <Button size="sm" variant="outline" asChild>
                  <a href={`/api/hrm/reports/export?format=PDF&${customExportQs}`} target="_blank" rel="noreferrer">
                    <Download className="h-3.5 w-3.5 mr-1" /> PDF + Chart
                  </a>
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>

        {previewResult && (
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">Query Results ({previewResult.rows.length} rows)</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {chartType !== "TABLE" && chartData.length > 0 && (
                <div className="h-60">
                  <ResponsiveContainer width="100%" height="100%">
                    {chartType === "BAR" ? (
                      <BarChart data={chartData}>
                        <CartesianGrid strokeDasharray="3 3" />
                        <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                        <YAxis tick={{ fontSize: 10 }} />
                        <Tooltip />
                        <Bar dataKey="value" fill="#d97706" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    ) : chartType === "LINE" ? (
                      <LineChart data={chartData}>
                        <CartesianGrid strokeDasharray="3 3" />
                        <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                        <YAxis tick={{ fontSize: 10 }} />
                        <Tooltip />
                        <Line type="monotone" dataKey="value" stroke="#0f766e" strokeWidth={2} />
                      </LineChart>
                    ) : (
                      <PieChart>
                        <Pie data={chartData} dataKey="value" nameKey="name" outerRadius={85} label>
                          {chartData.map((_, i) => (
                            <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />
                          ))}
                        </Pie>
                        <Tooltip />
                      </PieChart>
                    )}
                  </ResponsiveContainer>
                </div>
              )}

              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b text-left text-slate-500">
                      {previewResult.columns.map((c) => (
                        <th key={c.key} className="py-1.5 pr-3">
                          {c.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {previewResult.rows.slice(0, 50).map((row, idx) => (
                      <tr key={idx}>
                        {previewResult.columns.map((c) => (
                          <td key={c.key} className="py-1.5 pr-3">
                            {String(row[c.key] ?? "-")}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        )}

        {/* Saved Custom Reports Library */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Saved Custom Reports ({data.customReports.savedReports.length})</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            {data.customReports.savedReports.map((cr) => (
              <div key={cr.id} className="flex flex-wrap items-center justify-between gap-2 rounded border p-2.5">
                <div>
                  <span className="font-semibold text-slate-900">{cr.name}</span>{" "}
                  <Badge variant="secondary">{cr.dataSource}</Badge>{" "}
                  <Badge variant={cr.visibility === "ROLE_SHARED" ? "info" : "secondary"}>{cr.visibility}</Badge>
                  <div className="text-slate-500 mt-0.5">Columns: {cr.columns.join(", ")}</div>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setDataSource(cr.dataSource);
                    setSelectedCols(cr.columns);
                    setGroupBy(cr.groupBy ?? "");
                    setChartType((cr.chartType as "TABLE" | "BAR" | "LINE" | "PIE") ?? "TABLE");
                    void runPreview();
                  }}
                >
                  Load &amp; Run
                </Button>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    );
  }

  // SCHEDULED REPORTS & BACKGROUND EXPORT JOBS SUB-TAB
  return (
    <div className="space-y-4">
      {msg && <div className="rounded border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">{msg}</div>}
      {err && <div className="rounded border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">{err}</div>}

      <Card>
        <CardHeader className="flex flex-row items-center justify-between pb-2">
          <div>
            <CardTitle className="text-base">Scheduled Report Delivery &amp; Cache Refresh</CardTitle>
            <CardDescription className="text-xs">
              Recipients only receive notifications for reports their role is permitted to view.
            </CardDescription>
          </div>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void triggerSweepNow()}>
            <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
            Refresh Summary Cache &amp; Run Due Schedules
          </Button>
        </CardHeader>
        <CardContent>
          <form onSubmit={createSchedule} className="grid grid-cols-1 md:grid-cols-5 gap-2 text-xs">
            <input
              type="text"
              className="md:col-span-2 rounded border px-2 py-1.5"
              value={schedName}
              onChange={(e) => setSchedName(e.target.value)}
              placeholder="Schedule title"
            />
            <select
              className="rounded border bg-white px-2 py-1.5"
              value={schedReportKey}
              onChange={(e) => setSchedReportKey(e.target.value as typeof schedReportKey)}
            >
              {data.allowedTabs.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
            <select
              className="rounded border bg-white px-2 py-1.5"
              value={schedFreq}
              onChange={(e) => setSchedFreq(e.target.value)}
            >
              <option value="DAILY">Daily</option>
              <option value="WEEKLY">Weekly</option>
              <option value="MONTHLY">Monthly</option>
            </select>
            <div className="flex gap-2">
              <select
                className="flex-1 rounded border bg-white px-2 py-1.5"
                value={schedFormat}
                onChange={(e) => setSchedFormat(e.target.value)}
              >
                <option value="EXCEL">Excel</option>
                <option value="PDF">PDF</option>
                <option value="CSV">CSV</option>
              </select>
              <Button type="submit" size="sm" disabled={busy}>
                <Plus className="h-3.5 w-3.5 mr-1" /> Add
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-2">
              <CalendarClock className="h-4 w-4 text-amber-600" /> Active Schedules &amp; Execution Log
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {data.scheduledReports.schedules.map((s) => (
              <div key={s.id} className="rounded border p-2.5 space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-semibold">{s.name}</span>
                  <Badge variant={s.isActive ? "success" : "secondary"}>
                    {s.frequency} · {s.format}
                  </Badge>
                </div>
                <div className="text-slate-500">Report: {s.reportKey} · Last Run: {s.lastRunAt ? s.lastRunAt.slice(0, 16).replace("T", " ") : "Never"}</div>
                {s.recentRuns.map((r) => (
                  <div key={r.id} className="bg-slate-50 px-2 py-1 rounded flex justify-between">
                    <span>{r.ranAt.slice(0, 16).replace("T", " ")}</span>
                    <span className="font-medium">
                      {r.status} (Delivered {r.deliveredCount} / Skipped {r.skippedCount})
                    </span>
                  </div>
                ))}
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Queued / Background Export Jobs</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {data.scheduledReports.exportJobs.length === 0 ? (
              <p className="text-slate-500">No background export jobs queued yet. Click &ldquo;Queue Large Export&rdquo; from the top bar anytime.</p>
            ) : (
              data.scheduledReports.exportJobs.map((j) => (
                <div key={j.id} className="flex items-center justify-between rounded border p-2">
                  <div>
                    <div className="font-semibold">{j.fileName}</div>
                    <div className="text-slate-500">{j.rowCount} rows · {j.format} · {j.status}</div>
                  </div>
                  <Button size="sm" variant="outline" asChild>
                    <a href={`/api/hrm/reports/export?jobId=${j.id}`} target="_blank" rel="noreferrer">
                      <Download className="h-3.5 w-3.5 mr-1" /> Download
                    </a>
                  </Button>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
