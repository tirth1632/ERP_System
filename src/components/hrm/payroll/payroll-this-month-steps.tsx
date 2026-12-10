"use client";

import { useState } from "react";
import { PayrollRunStatus } from "@prisma/client";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  AlertCircle,
  AlertTriangle,
  Archive,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Download,
  ExternalLink,
  FileSpreadsheet,
  Loader2,
  Lock,
  PauseCircle,
  Play,
  Sliders,
  Unlock,
  X,
  XCircle,
} from "lucide-react";
import { formatDateIN, formatINR } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import type {
  PayrollItemRow,
  PayrollRunDetail,
  PayrollWorkspacePayload,
} from "@/components/hrm/payroll/payroll-types";
import { buildPayrollCalculationSteps } from "@/modules/hrm/payroll/calculations";
import {
  computeStatutorySummary,
  evaluateNeedsAttention,
  validateAdjustmentInput,
  validateHoldInput,
  type ChecklistDeepLink,
  type ChecklistItemView,
} from "@/components/hrm/payroll/payroll-ui-helpers";

const SEVERITY_BADGE: Record<ChecklistItemView["severity"], string> = {
  green: "bg-emerald-50 text-emerald-700 border-emerald-200",
  amber: "bg-amber-50 text-amber-800 border-amber-200",
  red: "bg-red-50 text-red-700 border-red-200",
};

export function PayrollCheckStep({
  monthLabel,
  year,
  items,
  minBasicPercent,
  onChangeMinBasicPercent,
  overrideReason,
  onChangeOverrideReason,
  onFixItem,
  onProceed,
  canProceed,
  hasRed,
  isHrAdmin,
}: {
  monthLabel: string;
  year: number;
  items: ChecklistItemView[];
  minBasicPercent: number;
  onChangeMinBasicPercent: (pct: number) => void;
  overrideReason: string;
  onChangeOverrideReason: (v: string) => void;
  onFixItem: (target: ChecklistDeepLink) => void;
  onProceed: () => void;
  canProceed: boolean;
  hasRed: boolean;
  isHrAdmin: boolean;
}) {
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const redCount = items.filter((i) => i.severity === "red").length;
  const amberCount = items.filter((i) => i.severity === "amber").length;
  const greenCount = items.filter((i) => i.severity === "green").length;

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-3 flex flex-row flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle className="text-base">
              Step 1: Pre-Run Readiness &amp; Data Quality Check ({monthLabel} {year})
            </CardTitle>
            <CardDescription className="text-xs">
              Click any item to inspect details, use Fix to resolve issues on the linked screen, or configure structure rules.
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Badge variant="outline" className={SEVERITY_BADGE.green}>
              {greenCount} Clear
            </Badge>
            {amberCount > 0 && (
              <Badge variant="outline" className={SEVERITY_BADGE.amber}>
                {amberCount} Amber (Advisory)
              </Badge>
            )}
            {redCount > 0 && (
              <Badge variant="outline" className={SEVERITY_BADGE.red}>
                {redCount} Red (Blocker)
              </Badge>
            )}
            <div className="flex items-center gap-1.5 border-l border-slate-200 pl-2">
              <Label className="text-[11px] text-slate-600 whitespace-nowrap">
                Min Basic % of Gross:
              </Label>
              <Input
                type="number"
                min={10}
                max={90}
                value={minBasicPercent}
                onChange={(e) =>
                  onChangeMinBasicPercent(Math.max(10, Math.min(90, Number(e.target.value) || 50)))
                }
                className="w-16 h-7 text-xs"
                aria-label="Min Basic Percentage of Gross"
              />
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-2 text-xs">
          {items.map((item) => {
            const isExpanded = expandedId === item.id;
            return (
              <div
                key={item.id}
                className={`rounded-lg border transition-colors ${
                  item.severity === "red"
                    ? "border-red-200 bg-red-50/40"
                    : item.severity === "amber"
                    ? "border-amber-200 bg-amber-50/40"
                    : "border-slate-200 bg-white"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
                  <button
                    type="button"
                    onClick={() => setExpandedId(isExpanded ? null : item.id)}
                    className="flex items-center gap-2.5 text-left flex-1 min-w-[220px] cursor-pointer"
                  >
                    {item.severity === "green" ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                    ) : item.severity === "amber" ? (
                      <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                    ) : (
                      <XCircle className="h-4 w-4 text-red-600 shrink-0" />
                    )}
                    <div>
                      <p className="font-semibold text-slate-900 flex items-center gap-2">
                        <span>{item.label}</span>
                        <Badge variant="outline" className={SEVERITY_BADGE[item.severity]}>
                          {item.count}
                        </Badge>
                      </p>
                      <p className="text-[11px] text-slate-600">{item.description}</p>
                    </div>
                  </button>

                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant={item.count > 0 ? "outline" : "ghost"}
                      className="h-7 px-2.5 text-xs"
                      onClick={() => onFixItem(item.fixTarget)}
                    >
                      Fix <ExternalLink className="h-3 w-3 ml-1" />
                    </Button>
                    {item.affectedEmployees.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setExpandedId(isExpanded ? null : item.id)}
                        className="p-1 text-slate-500 hover:text-slate-800 cursor-pointer"
                        aria-label={`Toggle details for ${item.label}`}
                      >
                        {isExpanded ? (
                          <ChevronDown className="h-4 w-4" />
                        ) : (
                          <ChevronRight className="h-4 w-4" />
                        )}
                      </button>
                    )}
                  </div>
                </div>

                {isExpanded && item.affectedEmployees.length > 0 && (
                  <div className="border-t border-slate-200/70 bg-white/80 px-4 py-2 space-y-1">
                    {item.affectedEmployees.map((emp) => (
                      <div
                        key={`${item.id}-${emp.employeeId}`}
                        className="flex items-center justify-between text-[11px] text-slate-700"
                      >
                        <span>
                          <strong>{emp.fullName}</strong> ({emp.empCode})
                        </span>
                        <span className="text-slate-500">{emp.detail}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}

          {hasRed ? (
            <div className="rounded-lg border border-red-200 bg-red-50 p-3 mt-3 space-y-2">
              <Label className="text-xs font-semibold text-red-900">
                Red blockers detected — override reason required to calculate payroll
              </Label>
              <Textarea
                rows={2}
                value={overrideReason}
                onChange={(e) => onChangeOverrideReason(e.target.value)}
                placeholder="Enter reason to override open red items (minimum 3 characters)..."
                className="bg-white text-xs"
              />
              <div className="flex items-center justify-between">
                <p className="text-[11px] text-red-700">
                  Audit-logged against the payroll run if you proceed without resolving red items.
                </p>
                {isHrAdmin && (
                  <Button
                    type="button"
                    size="sm"
                    disabled={!canProceed}
                    onClick={onProceed}
                    className="bg-amber-600 hover:bg-amber-700 text-white"
                  >
                    Override &amp; Continue <ArrowRight className="h-3.5 w-3.5" />
                  </Button>
                )}
              </div>
            </div>
          ) : (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-3 mt-3 flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-medium text-emerald-900">
                {amberCount > 0
                  ? "No red blockers. You can proceed to Calculate with advisory amber notices."
                  : "All readiness checks passed. Ready to calculate payroll."}
              </p>
              <Button type="button" size="sm" onClick={onProceed}>
                Continue to Calculate <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export function PayrollCalculateStep({
  monthLabel,
  year,
  run,
  busy,
  calcSummary,
  isHrAdmin,
  canCalculate,
  onCalculate,
  onOpenOffCycle,
  onGoReview,
}: {
  monthLabel: string;
  year: number;
  run: PayrollRunDetail | null;
  busy: boolean;
  calcSummary: { employeesProcessed: number; warningsCount: number } | null;
  isHrAdmin: boolean;
  canCalculate: boolean;
  onCalculate: () => void;
  onOpenOffCycle: () => void;
  onGoReview: () => void;
}) {
  const isDraftOrNew = !run || run.status === PayrollRunStatus.DRAFT;
  const totalWarnings =
    calcSummary?.warningsCount ??
    (run ? run.items.reduce((s, it) => s + it.warnings.length, 0) : 0);

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">
          Step 2: Calculate Payroll ({monthLabel} {year})
        </CardTitle>
        <CardDescription className="text-xs">
          Computes pro-rata days, overtime, incentives, arrears, PF, ESI, PT, Section 192 TDS, and expense payouts.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 text-xs">
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-6 flex flex-col items-center text-center gap-3">
          {busy ? (
            <div className="space-y-2 py-2">
              <Loader2 className="h-7 w-7 animate-spin text-blue-600 mx-auto" />
              <p className="text-sm font-semibold text-slate-900">
                Calculating {monthLabel} {year} Payroll...
              </p>
              <p className="text-xs text-slate-500">
                Processing attendance, statutory deductions, incentives, and approved expenses.
              </p>
            </div>
          ) : (
            <>
              <Button
                type="button"
                size="lg"
                disabled={!isHrAdmin || !isDraftOrNew || !canCalculate}
                onClick={onCalculate}
                className="bg-blue-600 hover:bg-blue-700 text-white px-6"
              >
                <Play className="h-4 w-4" />
                {run?.status === PayrollRunStatus.DRAFT
                  ? "Recalculate Draft Payroll"
                  : "Calculate Payroll"}
              </Button>
              {!isDraftOrNew && run && (
                <p className="text-xs text-slate-600">
                  Current run is already <strong>{run.status}</strong> and cannot be recalculated unless unlocked.
                </p>
              )}
              {isHrAdmin && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={onOpenOffCycle}
                  className="text-slate-600"
                >
                  + Create Off-Cycle / Bonus / Arrears / F&amp;F Run
                </Button>
              )}
            </>
          )}
        </div>

        {(calcSummary || run) && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-bold text-emerald-900 flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                Calculation Summary
              </p>
              <Button type="button" size="sm" onClick={onGoReview}>
                Go to Review <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="rounded bg-white border border-emerald-100 p-2.5">
                <p className="text-[11px] text-slate-500">Employees Processed</p>
                <p className="text-lg font-bold text-slate-900">
                  {calcSummary?.employeesProcessed ?? run?.totalEmployees ?? 0}
                </p>
              </div>
              <div className="rounded bg-white border border-amber-100 p-2.5">
                <p className="text-[11px] text-slate-500">Warnings Count</p>
                <p className="text-lg font-bold text-amber-700">{totalWarnings}</p>
              </div>
              <div className="rounded bg-white border border-slate-200 p-2.5">
                <p className="text-[11px] text-slate-500">Total Take-home</p>
                <p className="text-lg font-bold text-emerald-700">
                  {formatINR(run?.totalNetPay ?? 0)}
                </p>
              </div>
              <div className="rounded bg-white border border-slate-200 p-2.5">
                <p className="text-[11px] text-slate-500">Cost to company</p>
                <p className="text-lg font-bold text-blue-700">
                  {formatINR(run?.totalEmployerCost ?? 0)}
                </p>
              </div>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function PayrollReviewStep({
  workspace,
  run,
  minBasicPercent,
  onSelectEmployeeItem,
}: {
  workspace: PayrollWorkspacePayload;
  run: PayrollRunDetail;
  minBasicPercent: number;
  onSelectEmployeeItem: (item: PayrollItemRow) => void;
}) {
  const [filterMode, setFilterMode] = useState<"ALL" | "ATTENTION" | "OVERTIME">("ALL");
  const [deptFilter, setDeptFilter] = useState("ALL");
  const [insightsOpen, setInsightsOpen] = useState(false);

  const varianceThreshold = workspace.settings?.varianceAlertPercent ?? 20;
  const { attentionEntries, attentionIds, normalCount } = evaluateNeedsAttention({
    items: run.items,
    employeeStructures: workspace.employeeStructures,
    varianceAlertPercent: varianceThreshold,
    minBasicPercent,
    runMonth: run.month,
    runYear: run.year,
  });

  const attentionSeverityMap = new Map(
    attentionEntries.map((e) => [e.item.employeeId, e.severity])
  );

  const overtimeItems = run.items.filter(
    (it) => it.overtimeHours > 0 || it.overtimePay > 0
  );
  const totalOvertimeHours =
    Math.round(overtimeItems.reduce((s, it) => s + it.overtimeHours, 0) * 100) / 100;
  const totalOvertimePay = overtimeItems.reduce((s, it) => s + it.overtimePay, 0);

  const filteredItems = run.items.filter((it) => {
    if (filterMode === "ATTENTION" && !attentionIds.has(it.employeeId)) return false;
    if (filterMode === "OVERTIME" && it.overtimeHours <= 0 && it.overtimePay <= 0) return false;
    if (deptFilter !== "ALL" && it.departmentName !== deptFilter) return false;
    return true;
  });

  const deptNames = Array.from(new Set(run.items.map((i) => i.departmentName))).sort();

  return (
    <div className="space-y-4">
      {/* Exception-First Needs Attention Card */}
      <Card className={attentionEntries.length > 0 ? "border-amber-200 bg-amber-50/30" : "border-emerald-200 bg-emerald-50/30"}>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-bold flex items-center gap-2">
            {attentionEntries.length > 0 ? (
              <AlertTriangle className="h-4 w-4 text-amber-600" />
            ) : (
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            )}
            Needs attention ({attentionEntries.length})
          </CardTitle>
          <CardDescription className="text-xs">
            Shows take-home changes (&gt; {workspace.settings?.varianceAlertPercent ?? 20}%), missing bank details, holds, overtime, loans, incentives, joiners, leavers, and zero/negative Take-home.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2 text-xs">
          {attentionEntries.length === 0 ? (
            <p className="text-emerald-800 font-medium">
              No exceptions found in this payroll run.
            </p>
          ) : (
            <div className="max-h-64 overflow-y-auto space-y-1.5 pr-1">
              {attentionEntries.map(({ item, reasons, severity }) => (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2"
                >
                  <div className="flex items-center gap-2 flex-wrap">
                    {severity === "red" ? (
                      <AlertCircle className="h-4 w-4 text-red-600 shrink-0" />
                    ) : (
                      <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                    )}
                    <span className="font-semibold text-slate-900">
                      {item.fullName} ({item.empCode})
                    </span>
                    <span className="text-slate-400">&bull;</span>
                    <span className="text-slate-600 font-medium">
                      Take-home {formatINR(item.netPay)}
                    </span>
                    <div className="flex flex-wrap gap-1">
                      {reasons.map((r) => (
                        <Badge
                          key={r}
                          variant="outline"
                          className={
                            severity === "red"
                              ? "bg-red-50 text-red-700 border-red-200 text-[10px]"
                              : "bg-amber-50 text-amber-800 border-amber-200 text-[10px]"
                          }
                        >
                          {r}
                        </Badge>
                      ))}
                    </div>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 px-2.5 text-xs"
                    onClick={() => onSelectEmployeeItem(item)}
                  >
                    Open
                  </Button>
                </div>
              ))}
            </div>
          )}
          <p className="text-xs font-medium text-slate-600 pt-1">
            {normalCount} employees look normal
          </p>
        </CardContent>
      </Card>

      {/* Overtime Done Summary Section */}
      <Card className="border-blue-200 bg-blue-50/30">
        <CardHeader className="pb-2 flex flex-row flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="text-sm font-bold flex items-center gap-2">
              <Clock className="h-4 w-4 text-blue-600" />
              Overtime Done ({overtimeItems.length})
            </CardTitle>
            <CardDescription className="text-xs">
              Employees with approved overtime worked this month and their computed overtime pay.
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Badge variant="outline" className="bg-white text-slate-800 border-blue-200">
              Total OT Hours: <strong className="ml-1">{totalOvertimeHours}h</strong>
            </Badge>
            <Badge variant="outline" className="bg-white text-blue-800 border-blue-200">
              Total OT Pay: <strong className="ml-1">{formatINR(totalOvertimePay)}</strong>
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="text-xs">
          {overtimeItems.length === 0 ? (
            <p className="text-slate-600">No approved overtime recorded for this month.</p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-52 overflow-y-auto pr-1">
              {overtimeItems.map((it) => (
                <div
                  key={it.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-blue-100 bg-white px-3 py-2"
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900 truncate">
                      {it.fullName} ({it.empCode})
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {it.departmentName} &bull;{" "}
                      <strong className="text-blue-700">{it.overtimeHours}h overtime</strong> &bull;{" "}
                      <strong className="text-emerald-700">{formatINR(it.overtimePay)}</strong>
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 px-2.5 text-xs shrink-0"
                    onClick={() => onSelectEmployeeItem(it)}
                  >
                    Open
                  </Button>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Filter Bar + Review Table (with Overtime column) */}
      <Card>
        <CardHeader className="pb-3 flex flex-row flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant={filterMode === "ALL" ? "default" : "outline"}
              onClick={() => setFilterMode("ALL")}
              className="h-8 text-xs"
            >
              All ({run.items.length})
            </Button>
            <Button
              type="button"
              size="sm"
              variant={filterMode === "ATTENTION" ? "default" : "outline"}
              onClick={() => setFilterMode("ATTENTION")}
              className="h-8 text-xs"
            >
              Needs attention ({attentionEntries.length})
            </Button>
            <Button
              type="button"
              size="sm"
              variant={filterMode === "OVERTIME" ? "default" : "outline"}
              onClick={() => setFilterMode("OVERTIME")}
              className="h-8 text-xs"
            >
              Overtime done ({overtimeItems.length})
            </Button>
          </div>
          <Select
            value={deptFilter}
            onChange={(e) => setDeptFilter(e.target.value)}
            className="w-52 h-8 text-xs"
            aria-label="Filter by Department"
          >
            <option value="ALL">All Departments</option>
            {deptNames.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </Select>
        </CardHeader>

        <CardContent className="p-0 overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Employee</TableHead>
                <TableHead>Days Paid</TableHead>
                <TableHead>Overtime</TableHead>
                <TableHead>Gross</TableHead>
                <TableHead>Deductions</TableHead>
                <TableHead>Take-home</TableHead>
                <TableHead className="text-right">Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredItems.map((it) => {
                const sev = attentionSeverityMap.get(it.employeeId);
                const daysPaid = Math.min(
                  it.workingDays,
                  Math.round((it.presentDays + it.paidLeaveDays) * 100) / 100
                );
                return (
                  <TableRow
                    key={it.id}
                    onClick={() => onSelectEmployeeItem(it)}
                    className={`cursor-pointer hover:bg-slate-50 ${
                      it.isHeld ? "bg-amber-50/40" : ""
                    }`}
                  >
                    <TableCell>
                      <p className="font-semibold text-slate-900">{it.fullName}</p>
                      <p className="text-[11px] text-slate-500">
                        {it.empCode} &bull; {it.departmentName}
                      </p>
                    </TableCell>
                    <TableCell className="text-xs">
                      <span className="font-medium text-slate-900">
                        {daysPaid}/{it.workingDays}d
                      </span>
                      {(it.lopDays > 0 || it.paidLeaveDays > 0) && (
                        <span className="block text-[10px] text-slate-500">
                          {it.paidLeaveDays > 0 ? `${it.paidLeaveDays}d Leave` : ""}
                          {it.paidLeaveDays > 0 && it.lopDays > 0 ? " · " : ""}
                          {it.lopDays > 0 ? `${it.lopDays}d LOP` : ""}
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="text-xs">
                      {it.overtimeHours > 0 || it.overtimePay > 0 ? (
                        <div>
                          <span className="font-semibold text-blue-700">{it.overtimeHours}h</span>
                          <span className="block text-[10px] text-emerald-700 font-medium">
                            {formatINR(it.overtimePay)}
                          </span>
                        </div>
                      ) : (
                        <span className="text-slate-400">&mdash;</span>
                      )}
                    </TableCell>
                    <TableCell className="text-xs font-medium">
                      {formatINR(it.grossEarnings)}
                    </TableCell>
                    <TableCell className="text-xs text-slate-700">
                      {formatINR(it.totalDeductions)}
                    </TableCell>
                    <TableCell className="text-xs font-bold text-emerald-700">
                      {formatINR(it.netPay)}
                    </TableCell>
                    <TableCell className="text-right">
                      <span
                        className="inline-flex items-center justify-end"
                        title={
                          sev === "red"
                            ? "Critical issue / blocker"
                            : sev === "amber"
                            ? "Needs review"
                            : "Looks normal"
                        }
                      >
                        {sev === "red" ? (
                          <AlertCircle className="h-4 w-4 text-red-600" />
                        ) : sev === "amber" ? (
                          <AlertTriangle className="h-4 w-4 text-amber-500" />
                        ) : (
                          <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                        )}
                      </span>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Collapsible Insights Section (Collapsed by Default) */}
      <Card>
        <CardHeader className="py-3">
          <button
            type="button"
            onClick={() => setInsightsOpen((prev) => !prev)}
            className="flex w-full items-center justify-between text-left cursor-pointer"
          >
            <div>
              <CardTitle className="text-sm font-bold">Insights (Month-on-Month &amp; Department Breakdown)</CardTitle>
              <CardDescription className="text-xs">
                Expand to compare monthly Take-home vs Cost to company and department totals.
              </CardDescription>
            </div>
            {insightsOpen ? (
              <ChevronDown className="h-4 w-4 text-slate-600" />
            ) : (
              <ChevronRight className="h-4 w-4 text-slate-600" />
            )}
          </button>
        </CardHeader>
        {insightsOpen && (
          <CardContent className="pt-0 grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-7 h-56">
              {workspace.monthlyComparison && workspace.monthlyComparison.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={workspace.monthlyComparison}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar dataKey="gross" name="Gross Earnings" fill="#3b82f6" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="netPay" name="Take-home" fill="#10b981" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="employerCost" name="Cost to company" fill="#6366f1" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              ) : (
                <div className="h-full flex items-center justify-center text-xs text-slate-400">
                  Run payroll across months to view comparison trends.
                </div>
              )}
            </div>

            <div className="lg:col-span-5 space-y-2 text-xs">
              {(workspace.departmentCosts ?? []).map((dc) => (
                <div
                  key={dc.department}
                  className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50 px-3 py-2"
                >
                  <div>
                    <p className="font-semibold text-slate-900">{dc.department}</p>
                    <p className="text-[11px] text-slate-500">{dc.headcount} employees</p>
                  </div>
                  <div className="text-right">
                    <p className="font-bold text-slate-900">{formatINR(dc.net)} Take-home</p>
                    <p className="text-[11px] text-slate-500">
                      Cost to company {formatINR(dc.employerCost)}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        )}
      </Card>
    </div>
  );
}

export function PayrollEmployeeSidePanel({
  item,
  runStatus,
  canEdit,
  pwMode,
  busy,
  onClose,
  onSaveAdjustment,
}: {
  item: PayrollItemRow | null;
  runStatus: PayrollRunStatus;
  canEdit: boolean;
  pwMode: string;
  busy: boolean;
  onClose: () => void;
  onSaveAdjustment: (params: {
    payrollItemId: string;
    manualAdjustment: number;
    manualAdjustmentReason: string;
    isHeld: boolean;
    holdReason?: string;
  }) => Promise<boolean>;
}) {
  const [adjMode, setAdjMode] = useState<"ADD" | "DEDUCT">(
    (item?.manualAdjustment ?? 0) < 0 ? "DEDUCT" : "ADD"
  );
  const [adjVal, setAdjVal] = useState(String(Math.abs(item?.manualAdjustment ?? 0)));
  const [adjReason, setAdjReason] = useState(item?.manualAdjustmentReason || "");
  const [holdVal, setHoldVal] = useState(Boolean(item?.isHeld));
  const [holdReason, setHoldReason] = useState(item?.holdReason || "");
  const [showCalc, setShowCalc] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  if (!item) return null;

  const isEditable =
    canEdit &&
    (runStatus === PayrollRunStatus.DRAFT || runStatus === PayrollRunStatus.REVIEWED);
  const prevNet = item.prevNetPay ?? null;
  const netDelta = prevNet !== null ? item.netPay - prevNet : null;
  const calcSteps = buildPayrollCalculationSteps(item);

  async function handleSaveAdj(e: React.FormEvent) {
    e.preventDefault();
    if (!item) return;
    const rawNum = Math.abs(Number(adjVal));
    const signedAmount = adjMode === "DEDUCT" ? -rawNum : rawNum;
    const adjCheck = validateAdjustmentInput({
      amount: signedAmount,
      reason: adjReason,
    });
    if (!adjCheck.valid || rawNum <= 0) {
      setFormError(rawNum <= 0 ? "Amount must be greater than 0." : adjCheck.error || "Invalid adjustment");
      return;
    }
    setFormError(null);
    await onSaveAdjustment({
      payrollItemId: item.id,
      manualAdjustment: signedAmount,
      manualAdjustmentReason: adjReason.trim(),
      isHeld: item.isHeld,
      holdReason: item.holdReason || undefined,
    });
  }

  async function handleSaveHold(e: React.FormEvent) {
    e.preventDefault();
    if (!item) return;
    const holdCheck = validateHoldInput({
      hold: holdVal,
      reason: holdReason,
    });
    if (!holdCheck.valid) {
      setFormError(holdCheck.error || "Hold reason is required");
      return;
    }
    setFormError(null);
    await onSaveAdjustment({
      payrollItemId: item.id,
      manualAdjustment: item.manualAdjustment,
      manualAdjustmentReason: item.manualAdjustmentReason || "",
      isHeld: holdVal,
      holdReason: holdVal ? holdReason.trim() : "",
    });
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/30">
      <div
        className="w-full max-w-lg bg-white h-full shadow-2xl border-l border-slate-200 overflow-y-auto p-5 space-y-4 text-xs"
        role="dialog"
        aria-label={`Payroll breakdown for ${item.fullName}`}
      >
        <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              {item.fullName} ({item.empCode})
            </h3>
            <p className="text-slate-500">
              {item.designation} &bull; {item.departmentName}
            </p>
            {item.isHeld && (
              <Badge variant="outline" className="mt-1 bg-amber-50 text-amber-900 border-amber-200">
                Salary Held: {item.holdReason || "Reason recorded"}
              </Badge>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-slate-500 hover:bg-slate-100 cursor-pointer"
            aria-label="Close panel"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Last Month Comparison */}
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1">
          <p className="font-semibold text-slate-800">Last Month Comparison</p>
          <div className="grid grid-cols-3 gap-2">
            <div>
              <p className="text-[11px] text-slate-500">Last Month Take-home</p>
              <p className="font-semibold text-slate-800">
                {prevNet !== null ? formatINR(prevNet) : "First run / N/A"}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-slate-500">This Month Take-home</p>
              <p className="font-bold text-emerald-700">{formatINR(item.netPay)}</p>
            </div>
            <div>
              <p className="text-[11px] text-slate-500">Difference</p>
              <p className="font-semibold text-slate-900">
                {netDelta !== null
                  ? `${netDelta >= 0 ? "+" : ""}${formatINR(netDelta)}`
                  : "-"}
                {item.variancePercent !== null
                  ? ` (${item.variancePercent > 0 ? "+" : ""}${item.variancePercent}%)`
                  : ""}
              </p>
            </div>
          </div>
        </div>

        {/* Earnings & Deductions Breakdown */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="rounded-lg border border-slate-200 p-3 space-y-1">
            <p className="font-semibold text-slate-900 mb-1.5">Earnings</p>
            <div className="flex justify-between"><span>Basic</span><span>{formatINR(item.basicEarned)}</span></div>
            <div className="flex justify-between"><span>HRA</span><span>{formatINR(item.hraEarned)}</span></div>
            <div className="flex justify-between"><span>Allowances</span><span>{formatINR(item.allowancesEarned)}</span></div>
            <div className="flex justify-between"><span>Overtime ({item.overtimeHours}h)</span><span>{formatINR(item.overtimePay)}</span></div>
            <div className="flex justify-between"><span>Incentives / Bonus</span><span>{formatINR(item.incentiveBonus)}</span></div>
            <div className="flex justify-between"><span>Arrears</span><span>{formatINR(item.arrearsEarned)}</span></div>
            <div className="flex justify-between"><span>Expenses</span><span>{formatINR(item.expenseReimbursement)}</span></div>
            {item.manualAdjustment > 0 && (
              <div className="flex justify-between text-purple-700">
                <span>Manual Adj (+)</span>
                <span>+{formatINR(item.manualAdjustment)}</span>
              </div>
            )}
            <div className="border-t border-slate-100 pt-1 mt-1 flex justify-between font-bold text-slate-900">
              <span>Gross Earnings</span>
              <span>{formatINR(item.grossEarnings)}</span>
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 p-3 space-y-1">
            <p className="font-semibold text-slate-900 mb-1.5">Deductions &amp; Employer</p>
            <div className="flex justify-between"><span>PF (Employee)</span><span>{formatINR(item.pfEmployee)}</span></div>
            <div className="flex justify-between"><span>ESI (Employee)</span><span>{formatINR(item.esiEmployee)}</span></div>
            <div className="flex justify-between"><span>Professional Tax</span><span>{formatINR(item.professionalTax)}</span></div>
            <div className="flex justify-between"><span>TDS (Sec 192)</span><span>{formatINR(item.tds)}</span></div>
            <div className="flex justify-between"><span>Loan / Advance EMI</span><span>{formatINR(item.loanEmiDeducted + item.advanceRecovery)}</span></div>
            <div className="flex justify-between"><span>Other / Fines</span><span>{formatINR(item.otherDeductions + (item.manualAdjustment < 0 ? Math.abs(item.manualAdjustment) : 0))}</span></div>
            <div className="border-t border-slate-100 pt-1 mt-1 flex justify-between font-bold text-slate-900">
              <span>Total Deductions</span>
              <span>{formatINR(item.totalDeductions)}</span>
            </div>
            <div className="pt-1 text-[11px] text-slate-500">
              Employer PF: {formatINR(item.pfEmployer)} (EPS {formatINR(item.pfEmployerEps)} + EPF {formatINR(item.pfEmployerEpf)}) &bull; ESI: {formatINR(item.esiEmployer)}
            </div>
            <div className="flex justify-between font-semibold text-blue-700 pt-1">
              <span>Cost to company</span>
              <span>{formatINR(item.employerCost)}</span>
            </div>
          </div>
        </div>

        {/* Plain-step Show Calculation Explainer */}
        <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-slate-800">Show calculation (plain steps)</span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-6 px-2 text-[11px] bg-white"
              onClick={() => setShowCalc((v) => !v)}
            >
              {showCalc ? "Hide steps" : "Show calculation"}
            </Button>
          </div>
          {showCalc && (
            <div className="space-y-1.5 pt-1 border-t border-slate-200 text-[11px] text-slate-700">
              {calcSteps.map((st) => (
                <div key={st.label}>
                  <span className="font-semibold text-slate-900">{st.label}:</span> {st.detail}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* TDS Working */}
        {item.tdsWorking && (
          <div className="rounded border border-blue-200 bg-blue-50/40 p-2.5 space-y-1 text-[11px]">
            <p className="font-semibold text-blue-900">
              Section 192 TDS Working ({item.tdsWorking.taxRegime || "NEW"} Regime)
            </p>
            <p>
              Projected Annual Gross: {formatINR(item.tdsWorking.projectedAnnualGross ?? 0)} &bull; Taxable:{" "}
              {formatINR(item.tdsWorking.taxableIncome ?? 0)} &bull; Monthly TDS:{" "}
              <strong>{formatINR(item.tdsWorking.monthlyTds ?? item.tds)}</strong>
            </p>
          </div>
        )}

        {formError && (
          <div className="rounded border border-red-200 bg-red-50 px-3 py-2 text-red-700">
            {formError}
          </div>
        )}

        {/* Side Panel Actions: Add one-time addition / deduction */}
        {isEditable && (
          <form onSubmit={handleSaveAdj} className="rounded-lg border border-slate-200 p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <p className="font-semibold text-slate-900 flex items-center gap-1.5">
                <Sliders className="h-3.5 w-3.5" /> One-time Addition / Deduction
              </p>
              <div className="flex gap-1">
                <Button
                  type="button"
                  size="sm"
                  variant={adjMode === "ADD" ? "default" : "outline"}
                  className="h-6 px-2 text-[11px]"
                  onClick={() => setAdjMode("ADD")}
                >
                  Add one-time addition
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={adjMode === "DEDUCT" ? "default" : "outline"}
                  className="h-6 px-2 text-[11px]"
                  onClick={() => setAdjMode("DEDUCT")}
                >
                  Add one-time deduction
                </Button>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <Label>{adjMode === "ADD" ? "Addition Amount (INR)" : "Deduction Amount (INR)"}</Label>
                <Input
                  type="number"
                  min="0"
                  value={adjVal}
                  onChange={(e) => setAdjVal(e.target.value)}
                />
              </div>
              <div>
                <Label>Reason (required)</Label>
                <Input
                  value={adjReason}
                  onChange={(e) => setAdjReason(e.target.value)}
                  placeholder={adjMode === "ADD" ? "Bonus / arrears reason" : "Fine / recovery reason"}
                  required
                />
              </div>
            </div>
            <Button type="submit" size="sm" disabled={busy}>
              {adjMode === "ADD" ? "Save One-time Addition" : "Save One-time Deduction"}
            </Button>
          </form>
        )}

        {/* Side Panel Actions: Hold salary (reason required) */}
        {isEditable && (
          <form onSubmit={handleSaveHold} className="rounded-lg border border-slate-200 p-3 space-y-2">
            <p className="font-semibold text-slate-900 flex items-center gap-1.5">
              <PauseCircle className="h-3.5 w-3.5 text-amber-600" /> Hold salary (reason required)
            </p>
            <label className="flex items-center gap-2 font-medium text-amber-900">
              <input
                type="checkbox"
                checked={holdVal}
                onChange={(e) => setHoldVal(e.target.checked)}
              />
              Place employee salary on HOLD (skip bank transfer &amp; bulk ZIP)
            </label>
            {holdVal && (
              <div>
                <Label>Hold Reason</Label>
                <Input
                  value={holdReason}
                  onChange={(e) => setHoldReason(e.target.value)}
                  placeholder="Required hold reason (e.g. pending clearance)"
                  required
                />
              </div>
            )}
            <Button type="submit" size="sm" variant="outline" disabled={busy}>
              {holdVal ? "Save Salary Hold" : "Release Salary Hold"}
            </Button>
          </form>
        )}

        {/* View Payslip Action */}
        <div className="pt-1 flex justify-end">
          <a
            href={`/api/hrm/payroll/export?type=payslip&itemId=${item.id}&passwordMode=${pwMode}`}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800"
          >
            <Download className="h-3.5 w-3.5" /> View payslip
          </a>
        </div>
      </div>
    </div>
  );
}

export function PayrollApprovePayStep({
  run,
  pwModeExport,
  permissions,
  busy,
  onTransition,
  onOpenMarkPaid,
  onInspectSkipped,
  onNavigateReports,
}: {
  run: PayrollRunDetail;
  pwModeExport: string;
  permissions: PayrollWorkspacePayload["permissions"];
  busy: boolean;
  onTransition: (
    action: "MARK_REVIEWED" | "APPROVE" | "ACCOUNTANT_CONFIRM" | "LOCK" | "UNLOCK",
    extra?: { reason?: string }
  ) => void;
  onOpenMarkPaid: () => void;
  onInspectSkipped: () => void;
  onNavigateReports: () => void;
}) {
  const statutory = computeStatutorySummary(run.items);
  const isApprovedOrPaid =
    run.status === PayrollRunStatus.APPROVED ||
    run.status === PayrollRunStatus.LOCKED ||
    run.status === PayrollRunStatus.PAID;
  const canApprove =
    permissions.canMarkPaid &&
    (run.status === PayrollRunStatus.DRAFT || run.status === PayrollRunStatus.REVIEWED);
  const canPayNow =
    permissions.canMarkPaid &&
    (run.status === PayrollRunStatus.APPROVED || run.status === PayrollRunStatus.LOCKED);
  const canUnlockRun =
    permissions.canUnlock &&
    (run.status === PayrollRunStatus.APPROVED || run.status === PayrollRunStatus.LOCKED);

  return (
    <div className="space-y-4">
      {/* 4 Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs font-medium text-slate-500">Total Gross</p>
            <p className="text-2xl font-bold text-slate-900 mt-1">
              {formatINR(run.totalGross)}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs font-medium text-slate-500">Total Deductions</p>
            <p className="text-2xl font-bold text-rose-700 mt-1">
              {formatINR(run.totalDeductions)}
            </p>
          </CardContent>
        </Card>
        <Card className="border-emerald-200/80">
          <CardContent className="p-4">
            <p className="text-xs font-medium text-slate-500">Total Take-home</p>
            <p className="text-2xl font-bold text-emerald-700 mt-1">
              {formatINR(run.totalNetPay)}
            </p>
          </CardContent>
        </Card>
        <Card className="border-blue-200/80">
          <CardContent className="p-4">
            <p className="text-xs font-medium text-slate-500">Cost to company</p>
            <p className="text-2xl font-bold text-blue-700 mt-1">
              {formatINR(run.totalEmployerCost)}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Status Action Panel: Draft -> Approved (locked) -> Paid */}
      <Card>
        <CardHeader className="pb-2 flex flex-row flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="text-base">Approval &amp; Payment Controls</CardTitle>
            <CardDescription className="text-xs">
              {run.label} &bull; {run.totalEmployees} employees &bull;{" "}
              {run.lockedAt ? `Approved & locked on ${formatDateIN(run.lockedAt)}` : "Draft (editable)"}
              {run.paymentRef ? ` • Bank Ref: ${run.paymentRef}` : ""}
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canApprove && (
              <Button
                type="button"
                size="sm"
                disabled={busy}
                onClick={() => onTransition("APPROVE")}
                className="bg-amber-600 hover:bg-amber-700 text-white"
              >
                <Lock className="h-3.5 w-3.5" /> Approve
              </Button>
            )}
            {canPayNow && (
              <Button
                type="button"
                size="sm"
                disabled={busy}
                onClick={onOpenMarkPaid}
                className="bg-emerald-600 hover:bg-emerald-700 text-white"
              >
                Mark Paid
              </Button>
            )}
            {canUnlockRun && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  const reason = window.prompt("Super Admin Unlock Reason (audit-logged):");
                  if (reason && reason.trim().length >= 3) {
                    onTransition("UNLOCK", { reason });
                  }
                }}
                className="text-red-600 border-red-200"
              >
                <Unlock className="h-3.5 w-3.5" /> Unlock
              </Button>
            )}
          </div>
        </CardHeader>
      </Card>

      {/* Download Panel (Shown After Approval) */}
      {isApprovedOrPaid && (
        <Card className="border-purple-200 bg-purple-50/30">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Downloads &amp; Bank Payout Files</CardTitle>
            <CardDescription className="text-xs">
              Payroll is {run.status === PayrollRunStatus.PAID ? "paid" : "approved & locked"}. Download register, bank transfer CSV (excludes holds/missing bank), skipped list, or payslips ZIP.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center gap-2 text-xs">
            <a
              href={`/api/hrm/payroll/export?type=excel&runId=${run.id}`}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-2 font-medium text-slate-800 hover:bg-slate-50"
            >
              <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600" /> Payroll Register (Excel)
            </a>
            <a
              href={`/api/hrm/payroll/export?type=bank-csv&runId=${run.id}`}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-2 font-medium text-slate-800 hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5 text-blue-600" /> Bank Transfer CSV
            </a>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="bg-white h-9"
              onClick={onInspectSkipped}
            >
              Skipped list ({run.heldCount})
            </Button>
            <a
              href={`/api/hrm/payroll/export?type=payslips-zip&runId=${run.id}&passwordMode=${pwModeExport}`}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-2 font-medium text-slate-800 hover:bg-slate-50"
            >
              <Archive className="h-3.5 w-3.5 text-purple-600" /> Payslips ZIP
            </a>
          </CardContent>
        </Card>
      )}

      {/* Statutory Summary Card */}
      <Card>
        <CardHeader className="pb-2 flex flex-row flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="text-base">Statutory Summary (PF, ESI, PT &amp; TDS)</CardTitle>
            <CardDescription className="text-xs">
              Combined employee and employer statutory dues computed for {run.periodLabel}.
            </CardDescription>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={onNavigateReports}
          >
            View Payroll &amp; Statutory Reports <ExternalLink className="h-3.5 w-3.5 ml-1" />
          </Button>
        </CardHeader>
        <CardContent className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="rounded-lg border border-slate-200 p-3">
            <p className="text-slate-500">PF Total</p>
            <p className="text-lg font-bold text-slate-900 mt-0.5">{formatINR(statutory.pfTotal)}</p>
            <p className="text-[11px] text-slate-500">
              Emp {formatINR(statutory.pfEmployee)} + Er {formatINR(statutory.pfEmployer)}
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 p-3">
            <p className="text-slate-500">ESI Total</p>
            <p className="text-lg font-bold text-slate-900 mt-0.5">{formatINR(statutory.esiTotal)}</p>
            <p className="text-[11px] text-slate-500">
              Emp {formatINR(statutory.esiEmployee)} + Er {formatINR(statutory.esiEmployer)}
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 p-3">
            <p className="text-slate-500">Professional Tax (PT)</p>
            <p className="text-lg font-bold text-slate-900 mt-0.5">{formatINR(statutory.ptTotal)}</p>
            <p className="text-[11px] text-slate-500">Gujarat monthly slab total</p>
          </div>
          <div className="rounded-lg border border-slate-200 p-3">
            <p className="text-slate-500">TDS (Sec 192)</p>
            <p className="text-lg font-bold text-slate-900 mt-0.5">{formatINR(statutory.tdsTotal)}</p>
            <p className="text-[11px] text-slate-500">Monthly income tax withheld</p>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
