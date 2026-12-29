"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  BookmarkPlus,
  Clock,
  Download,
  Lock,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useHrmLiveRefresh } from "@/lib/hrm-live-sync";
import { formatINR } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ReportPreset, ReportTabKey } from "@/modules/hrm/reports/calculations";
import { ReportsBuilderAndSchedules } from "./reports-builder-schedules";
import { MetricInfoTooltip, ReportsDomainSubtabs } from "./reports-domain-subtabs";
import { ReportFilterState, ReportsWorkspacePayload } from "./reports-types";

const TAB_LABELS: Record<ReportTabKey, string> = {
  OVERVIEW: "Overview",
  HEADCOUNT: "Headcount",
  ATTRITION: "Attrition",
  ATTENDANCE: "Attendance",
  LEAVE: "Leave",
  OVERTIME: "Overtime",
  PAYROLL_COST: "Payroll Cost",
  EXPENSES: "Expenses",
  CUSTOM_REPORTS: "Custom Reports",
  SCHEDULED_REPORTS: "Scheduled Reports",
};

const INITIAL_FILTERS: ReportFilterState = {
  preset: "THIS_MONTH",
  from: "",
  to: "",
  departmentId: "ALL",
  locationId: "ALL",
  employmentType: "ALL",
  grade: "ALL",
  managerId: "ALL",
  status: "ALL",
};

export function ReportsWorkspaceView({
  scheduleOnly = false,
  finance = false,
  initialSubtab,
  navSeq,
}: {
  scheduleOnly?: boolean;
  finance?: boolean;
  initialSubtab?: ReportTabKey;
  navSeq?: number;
} = {}) {
  const [filters, setFilters] = useState<ReportFilterState>(INITIAL_FILTERS);
  const [data, setData] = useState<ReportsWorkspacePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [subTab, setSubTab] = useState<ReportTabKey>(initialSubtab || "OVERVIEW");

  useEffect(() => {
    if (initialSubtab) setSubTab(initialSubtab);
  }, [initialSubtab, navSeq]);
  const [saveViewName, setSaveViewName] = useState("");
  const [showSaveView, setShowSaveView] = useState(false);

  const latestRequest = useRef(0);
  const loadReports = useCallback(async () => {
    const id = ++latestRequest.current;
    setLoading(true);
    setErrorMsg(null);
    try {
      const qs = new URLSearchParams();
      qs.set("preset", filters.preset);
      if (filters.from) qs.set("from", filters.from);
      if (filters.to) qs.set("to", filters.to);
      if (filters.departmentId !== "ALL") qs.set("departmentId", filters.departmentId);
      if (filters.locationId !== "ALL") qs.set("locationId", filters.locationId);
      if (filters.employmentType !== "ALL") qs.set("employmentType", filters.employmentType);
      if (filters.grade !== "ALL") qs.set("grade", filters.grade);
      if (filters.managerId !== "ALL") qs.set("managerId", filters.managerId);
      if (filters.status !== "ALL") qs.set("status", filters.status);

      const res = await fetch(`/api/hrm/reports?${qs.toString()}`, { cache: "no-store" });
      if (res.status === 403) {
        throw new Error("FORBIDDEN");
      }
      const json = (await res.json()) as ReportsWorkspacePayload & { error?: string };
      if (id !== latestRequest.current) return;
      if (!res.ok) throw new Error(json.error || "Failed to load HR Analytics");
      setData(json);
      const allowed = json.allowedTabs.filter(key => scheduleOnly
        ? key === "SCHEDULED_REPORTS"
        : key !== "SCHEDULED_REPORTS" && finance === ["PAYROLL_COST", "EXPENSES"].includes(key));
      if (!allowed.length) throw new Error("FORBIDDEN");
      setSubTab(current => allowed.includes(current) ? current : allowed[0]);
    } catch (e) {
      if (id !== latestRequest.current) return;
      setData(null);
      setErrorMsg(e instanceof Error ? e.message : "Failed to load reports");
    } finally {
      if (id === latestRequest.current) setLoading(false);
    }
  }, [filters, finance, scheduleOnly]);

  useEffect(() => {
    void loadReports();
  }, [loadReports]);

  useHrmLiveRefresh(() => void loadReports(), { ignoreSource: "reports" });

  async function handleSaveView() {
    if (!saveViewName.trim()) return;
    try {
      const res = await fetch("/api/hrm/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "SAVE_VIEW",
          name: saveViewName.trim(),
          filters,
          isShared: data?.isHr ?? false,
        }),
      });
      if (!res.ok) throw new Error("Failed to save view");
      setSaveViewName("");
      setShowSaveView(false);
      setBanner("Saved filter view added");
      await loadReports();
    } catch {
      setErrorMsg("Could not save view");
    }
  }

  async function queueBackgroundExport() {
    setBanner(null);
    const qs = new URLSearchParams({
      reportKey: subTab === "CUSTOM_REPORTS" || subTab === "SCHEDULED_REPORTS" ? "OVERVIEW" : subTab,
      format: "EXCEL",
      background: "1",
      preset: filters.preset,
    });
    const res = await fetch(`/api/hrm/reports/export?${qs.toString()}`);
    if (res.ok) {
      setBanner("Background export queued — check Notifications or Scheduled Reports tab for the download link.");
      await loadReports();
    }
  }

  if (errorMsg === "FORBIDDEN") {
    return (
      <Card>
        <CardContent className="py-12 text-center text-xs text-slate-600 space-y-2">
          <Lock className="h-7 w-7 mx-auto text-slate-400" />
          <div className="text-sm font-semibold text-slate-800">
            Company Analytics Restricted by Role
          </div>
          <p>
            Regular employees do not have access to company-wide HR Reports. View your personal attendance, leave balance, and expense summary inside your Employee Profile.
          </p>
        </CardContent>
      </Card>
    );
  }

  if (loading && !data) {
    return (
      <Card>
        <CardContent className="py-12 text-center text-sm text-slate-500">
          {finance ? "Loading financial reports…" : "Loading HR reports…"}
        </CardContent>
      </Card>
    );
  }

  if (!data) {
    return (
      <Card>
        <CardContent className="py-10 text-center text-sm text-rose-600">
          {errorMsg || "Unable to load HR Analytics."}
        </CardContent>
      </Card>
    );
  }

  if (scheduleOnly) return <ReportsBuilderAndSchedules mode="SCHEDULED_REPORTS" data={data} filters={filters} onReload={loadReports} />;

  const exportKey = subTab === "CUSTOM_REPORTS" || subTab === "SCHEDULED_REPORTS" ? "OVERVIEW" : subTab;
  const exportBaseQs = new URLSearchParams({
    reportKey: exportKey,
    preset: filters.preset,
    ...(filters.from ? { from: filters.from } : {}),
    ...(filters.to ? { to: filters.to } : {}),
    ...(filters.departmentId !== "ALL" ? { departmentId: filters.departmentId } : {}),
    ...(filters.locationId !== "ALL" ? { locationId: filters.locationId } : {}),
  }).toString();

  return (
    <div className="space-y-4">
      {/* Persistent Top Filter Bar & Exports */}
      <div className="rounded-lg border bg-white p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {!finance && <Badge variant="info">{data.role.replaceAll("_"," ")}</Badge>}
            <Badge variant="secondary">Period: {data.rangeLabel}</Badge>
            <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
              <Clock className="h-3 w-3" /> Data as of {data.dataAsOf.slice(0, 16).replace("T", " ")} UTC
            </span>
            {data.isProvisional && (
              <Badge variant="warning">Includes draft or unresolved data</Badge>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <Button size="sm" variant="outline" asChild>
              <a href={`/api/hrm/reports/export?format=EXCEL&${exportBaseQs}`} target="_blank" rel="noreferrer">
                <Download className="h-3.5 w-3.5 mr-1" /> Excel
              </a>
            </Button>
            <Button size="sm" variant="outline" asChild>
              <a href={`/api/hrm/reports/export?format=PDF&${exportBaseQs}`} target="_blank" rel="noreferrer">
                <Download className="h-3.5 w-3.5 mr-1" /> PDF + Chart
              </a>
            </Button>
            <Button size="sm" variant="outline" onClick={() => void queueBackgroundExport()}>
              Export in background
            </Button>
            <Button size="sm" variant="outline" onClick={() => setShowSaveView((v) => !v)}>
              <BookmarkPlus className="h-3.5 w-3.5 mr-1" /> Save View
            </Button>
            <Button size="sm" variant="outline" aria-label="Refresh report" onClick={() => void loadReports()} disabled={loading}>
              <RefreshCw className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>

        {/* Filter Controls */}
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 text-xs">
          <select
            className="rounded border bg-white px-2 py-1.5"
            value={filters.preset}
            onChange={(e) => setFilters((p) => ({ ...p, preset: e.target.value as ReportPreset }))}
          >
            <option value="THIS_MONTH">This Month</option>
            <option value="LAST_MONTH">Last Month</option>
            <option value="THIS_QUARTER">This Quarter</option>
            <option value="THIS_FY">This FY</option>
            <option value="LAST_FY">Last FY</option>
            <option value="CUSTOM">Custom Range</option>
          </select>

          <select
            className="rounded border bg-white px-2 py-1.5"
            value={filters.departmentId}
            onChange={(e) => setFilters((p) => ({ ...p, departmentId: e.target.value }))}
          >
            <option value="ALL">All Departments</option>
            {data.masters.departments.map((d) => (
              <option key={d.id} value={d.id}>{d.name}</option>
            ))}
          </select>

          <select
            className="rounded border bg-white px-2 py-1.5"
            value={filters.locationId}
            onChange={(e) => setFilters((p) => ({ ...p, locationId: e.target.value }))}
          >
            <option value="ALL">All Locations</option>
            {data.masters.locations.map((l) => (
              <option key={l.id} value={l.id}>{l.name}</option>
            ))}
          </select>

          <select
            className="rounded border bg-white px-2 py-1.5"
            value={filters.employmentType}
            onChange={(e) => setFilters((p) => ({ ...p, employmentType: e.target.value }))}
          >
            <option value="ALL">All Employment Types</option>
            {data.masters.employmentTypes.map((et) => (
              <option key={et} value={et}>{et}</option>
            ))}
          </select>

          <select
            className="rounded border bg-white px-2 py-1.5"
            value={filters.grade}
            onChange={(e) => setFilters((p) => ({ ...p, grade: e.target.value }))}
          >
            <option value="ALL">All Grades</option>
            {data.masters.grades.map((g) => (
              <option key={g} value={g}>{g}</option>
            ))}
          </select>

          <select
            className="rounded border bg-white px-2 py-1.5"
            value={filters.status}
            onChange={(e) => setFilters((p) => ({ ...p, status: e.target.value }))}
          >
            <option value="ALL">All Statuses</option>
            {data.masters.statuses.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>

          <select
            className="rounded border bg-white px-2 py-1.5"
            defaultValue=""
            onChange={(e) => {
              const found = data.savedViews.find((v) => v.id === e.target.value);
              if (found) setFilters((prev) => ({ ...prev, ...found.filters }));
            }}
          >
            <option value="">Load Saved View...</option>
            {data.savedViews.map((v) => (
              <option key={v.id} value={v.id}>{v.name}</option>
            ))}
          </select>
        </div>

        {filters.preset === "CUSTOM" && (
          <div className="flex flex-wrap gap-2 text-xs pt-1">
            <input type="date" className="rounded border px-2 py-1" value={filters.from} onChange={(e) => setFilters((p) => ({ ...p, from: e.target.value }))} />
            <input type="date" className="rounded border px-2 py-1" value={filters.to} onChange={(e) => setFilters((p) => ({ ...p, to: e.target.value }))} />
          </div>
        )}

        {showSaveView && (
          <div className="flex items-center gap-2 text-xs pt-1 border-t">
            <input
              type="text"
              className="w-64 rounded border px-2 py-1"
              placeholder="Name this filter view (e.g. Plant Shift FY26)"
              value={saveViewName}
              onChange={(e) => setSaveViewName(e.target.value)}
            />
            <Button size="sm" onClick={() => void handleSaveView()}>Save Filter View</Button>
          </div>
        )}
      </div>

      {banner && <div className="rounded border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">{banner}</div>}

      {/* Role-Filtered 12 Sub-Tabs */}
      <Tabs value={subTab} onValueChange={(v) => setSubTab(v as ReportTabKey)} className="space-y-4">
        <TabsList className="flex flex-wrap h-auto gap-1 bg-slate-100 p-1">
          {data.allowedTabs.filter(key => key !== "SCHEDULED_REPORTS" && finance === ["PAYROLL_COST","EXPENSES"].includes(key)).map((key) => (
            <TabsTrigger key={key} value={key} className="text-xs">
              {TAB_LABELS[key]}
            </TabsTrigger>
          ))}
        </TabsList>

        {/* 1. OVERVIEW */}
        <TabsContent value="OVERVIEW" className="space-y-4">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <Card className="cursor-pointer hover:border-amber-400" onClick={() => setSubTab("HEADCOUNT")}>
              <CardHeader className="pb-1">
                <CardDescription className="text-xs flex items-center">
                  Active Headcount <MetricInfoTooltip text={data.metricDefinitions.headcount.formula} />
                </CardDescription>
                <CardTitle className="text-2xl">{data.overview.kpis.headcount.value}</CardTitle>
                <p className="text-[11px] text-slate-500">Δ {data.overview.kpis.headcount.delta.pctChange}% vs prev</p>
              </CardHeader>
            </Card>
            <Card className="cursor-pointer hover:border-amber-400" onClick={() => data.allowedTabs.includes("ATTRITION") && setSubTab("ATTRITION")}>
              <CardHeader className="pb-1">
                <CardDescription className="text-xs flex items-center">
                  Attrition Rate <MetricInfoTooltip text={data.metricDefinitions.attritionRate.formula} />
                </CardDescription>
                <CardTitle className="text-2xl text-amber-700">{data.overview.kpis.attritionRate.value}%</CardTitle>
                <p className="text-[11px] text-slate-500">Monthly leavers / avg HC</p>
              </CardHeader>
            </Card>
            <Card className="cursor-pointer hover:border-amber-400" onClick={() => data.allowedTabs.includes("ATTENDANCE") && setSubTab("ATTENDANCE")}>
              <CardHeader className="pb-1">
                <CardDescription className="text-xs flex items-center">
                  Absenteeism % <MetricInfoTooltip text={data.metricDefinitions.absenteeismPct.formula} />
                </CardDescription>
                <CardTitle className="text-2xl text-rose-700">{data.overview.kpis.absenteeismPct.value}%</CardTitle>
                <p className="text-[11px] text-slate-500">Δ {data.overview.kpis.absenteeismPct.delta.pctChange}% vs prev</p>
              </CardHeader>
            </Card>
            {finance && data.canSeeSalary && (
              <>
                <Card className="cursor-pointer hover:border-amber-400" onClick={() => setSubTab("PAYROLL_COST")}>
                  <CardHeader className="pb-1">
                    <CardDescription className="text-xs flex items-center">
                      Payroll Cost (CTC) <MetricInfoTooltip text={data.metricDefinitions.payrollCost.formula} />
                    </CardDescription>
                    <CardTitle className="text-2xl">{formatINR(data.overview.kpis.payrollCost.value ?? 0)}</CardTitle>
                    <p className="text-[11px] text-slate-500">Reconciled to Payroll Run</p>
                  </CardHeader>
                </Card>
                <Card className="cursor-pointer hover:border-amber-400" onClick={() => setSubTab("PAYROLL_COST")}>
                  <CardHeader className="pb-1">
                    <CardDescription className="text-xs flex items-center">
                      Cost / Employee <MetricInfoTooltip text={data.metricDefinitions.costPerEmployee.formula} />
                    </CardDescription>
                    <CardTitle className="text-2xl">{formatINR(data.overview.kpis.costPerEmployee.value ?? 0)}</CardTitle>
                  </CardHeader>
                </Card>
                <Card className="cursor-pointer hover:border-amber-400" onClick={() => data.allowedTabs.includes("OVERTIME") && setSubTab("OVERTIME")}>
                  <CardHeader className="pb-1">
                    <CardDescription className="text-xs flex items-center">
                      Overtime Cost <MetricInfoTooltip text={data.metricDefinitions.overtimeCost.formula} />
                    </CardDescription>
                    <CardTitle className="text-2xl">{formatINR(data.overview.kpis.overtimeCost.value ?? 0)}</CardTitle>
                  </CardHeader>
                </Card>
              </>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">12-Month Headcount &amp; Absenteeism Trend</CardTitle>
              </CardHeader>
              <CardContent className="h-60">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={data.overview.trends12m}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="period" tick={{ fontSize: 10 }} />
                    <YAxis tick={{ fontSize: 10 }} />
                    <Tooltip />
                    <Line type="monotone" dataKey="headcount" stroke="#0f766e" name="Headcount" strokeWidth={2} />
                    <Line type="monotone" dataKey="absenteeismPct" stroke="#dc2626" name="Absenteeism %" strokeWidth={2} />
                  </LineChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">
                  {data.canSeeSalary ? "Payroll CTC Cost by Department" : "Needs Attention (Team Summary)"}
                </CardTitle>
              </CardHeader>
              <CardContent className="h-60">
                {data.canSeeSalary && data.overview.payrollByDepartment.length > 0 ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.overview.payrollByDepartment}>
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis dataKey="department" tick={{ fontSize: 10 }} />
                      <YAxis tick={{ fontSize: 10 }} />
                      <Tooltip />
                      <Bar dataKey="ctc" fill="#d97706" name="Monthly CTC" />
                    </BarChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="space-y-2 text-xs pt-2">
                    <div className="flex justify-between rounded border p-2"><span>Pending OT / Reg Approvals</span><Badge variant="warning">{data.overview.needsAttention.pendingApprovalsCount}</Badge></div>
                    <div className="flex justify-between rounded border p-2"><span>High Severity Attendance Flags</span><Badge variant="destructive">{data.overview.needsAttention.highFlagsCount}</Badge></div>
                    <div className="flex justify-between rounded border p-2"><span>Employees on Notice Period</span><Badge variant="info">{data.overview.needsAttention.employeesOnNoticeCount}</Badge></div>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Needs Attention & Data Health Panel */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 text-amber-600" /> Needs Attention
                </CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-2 gap-2">
                <div className="rounded border p-2">Pending Approvals: <strong>{data.overview.needsAttention.pendingApprovalsCount}</strong></div>
                <div className="rounded border p-2">High Attendance Flags: <strong>{data.overview.needsAttention.highFlagsCount}</strong></div>
                <div className="rounded border p-2">On Notice Period: <strong>{data.overview.needsAttention.employeesOnNoticeCount}</strong></div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-emerald-700" /> Data Health &amp; Quality Panel
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-1.5">
                <div className="flex justify-between"><span>Employees Missing Key KYC Fields</span><Badge variant={data.dataHealth.missingFieldsCount > 0 ? "warning" : "success"}>{data.dataHealth.missingFieldsCount}</Badge></div>
                <div className="flex justify-between"><span>Attendance Days w/ Unresolved Flags</span><Badge variant={data.dataHealth.unresolvedAttendanceFlagsCount > 0 ? "warning" : "success"}>{data.dataHealth.unresolvedAttendanceFlagsCount}</Badge></div>
                <div className="flex justify-between"><span>Unlocked / Draft Payroll Runs</span><Badge variant={data.dataHealth.unlockedPayrollMonthsCount > 0 ? "warning" : "success"}>{data.dataHealth.unlockedPayrollMonthsCount}</Badge></div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* DOMAIN SUB-TABS 2..8 */}
        {["HEADCOUNT", "ATTRITION", "ATTENDANCE", "LEAVE", "OVERTIME", "PAYROLL_COST", "EXPENSES"].map((key) => (
          <TabsContent key={key} value={key}>
            <ReportsDomainSubtabs activeSubTab={key} data={data} />
          </TabsContent>
        ))}

        {/* 11. CUSTOM REPORTS */}
        <TabsContent value="CUSTOM_REPORTS">
          <ReportsBuilderAndSchedules mode="CUSTOM_REPORTS" data={data} filters={filters} onReload={loadReports} />
        </TabsContent>

        {/* 12. SCHEDULED REPORTS */}
        <TabsContent value="SCHEDULED_REPORTS">
          <ReportsBuilderAndSchedules mode="SCHEDULED_REPORTS" data={data} filters={filters} onReload={loadReports} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
