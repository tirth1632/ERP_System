"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { PayrollRunStatus } from "@prisma/client";
import {
  Archive,
  Banknote,
  BookOpenCheck,
  CheckCircle2,
  ChevronRight,
  Download,
  FileSpreadsheet,
  History,
  Loader2,
  Search,
  Sparkles,
  Users,
} from "lucide-react";
import { emitHrmLiveUpdate, useHrmLiveRefresh } from "@/lib/hrm-live-sync";
import { formatDateIN, formatINR } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
import type { PayrollWorkspacePayload } from "@/components/hrm/payroll/payroll-types";
import {
  MonthlyAdditionsDialog,
  MonthlyLoansDialog,
  MyPayslipsAndDeclarationsView,
  SalaryManagementView,
  StandardRulesView,
} from "@/components/hrm/payroll/payroll-subtabs";
import {
  PayrollApprovePayStep,
  PayrollCalculateStep,
  PayrollCheckStep,
  PayrollEmployeeSidePanel,
  PayrollReviewStep,
} from "@/components/hrm/payroll/payroll-this-month-steps";
import {
  buildChecklistItems,
  canProceedFromCheckStep,
  filterPayslipItems,
  getDefaultStepForRun,
  getPrimaryNextStepConfig,
  getRunStatusMeta,
  STEPPER_STEPS,
  type ChecklistDeepLink,
  type PayrollStep,
  type PayrollTopView,
} from "@/components/hrm/payroll/payroll-ui-helpers";

const MONTH_OPTIONS = [
  { m: 1, label: "January" },
  { m: 2, label: "February" },
  { m: 3, label: "March" },
  { m: 4, label: "April" },
  { m: 5, label: "May" },
  { m: 6, label: "June" },
  { m: 7, label: "July" },
  { m: 8, label: "August" },
  { m: 9, label: "September" },
  { m: 10, label: "October" },
  { m: 11, label: "November" },
  { m: 12, label: "December" },
];

export interface HrmNavigationTarget {
  tab: string;
  subtab?: string;
  statusFilter?: string;
}

export function PayrollWorkspaceView({
  actorEmployeeId,
  onNavigate,
}: {
  actorEmployeeId: string | null;
  onNavigate?: (target: HrmNavigationTarget) => void;
}) {
  const now = new Date();
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [year, setYear] = useState(now.getFullYear());
  const [workspace, setWorkspace] = useState<PayrollWorkspacePayload | null>(null);
  const [loading, setLoading] = useState(true);

  const [topView, setTopView] = useState<PayrollTopView>("monthly");
  const [step, setStep] = useState<PayrollStep>(1);
  const [stepSyncedRunKey, setStepSyncedRunKey] = useState<string>("");
  const [selectedRunId, setSelectedRunId] = useState<string>("");
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);

  const [minBasicPercent, setMinBasicPercent] = useState(50);
  const [overrideReason, setOverrideReason] = useState("");
  const [calcSummary, setCalcSummary] = useState<{
    employeesProcessed: number;
    warningsCount: number;
  } | null>(null);

  const [payslipSearch, setPayslipSearch] = useState("");
  const [pwModeExport, setPwModeExport] = useState("NONE");
  const [busy, setBusy] = useState(false);

  // Per-month modals
  const [loansOpen, setLoansOpen] = useState(false);
  const [additionsOpen, setAdditionsOpen] = useState(false);

  // Off-cycle & Mark Paid & Skipped CSV modals
  const [offCycleOpen, setOffCycleOpen] = useState(false);
  const [offCycleType, setOffCycleType] = useState<"BONUS" | "ARREARS" | "OFF_CYCLE" | "FNF">("BONUS");
  const [offCycleLabel, setOffCycleLabel] = useState("");

  const [paidModalOpen, setPaidModalOpen] = useState(false);
  const [paymentDate, setPaymentDate] = useState(now.toISOString().slice(0, 10));
  const [paymentRef, setPaymentRef] = useState("");
  const [skippedPreview, setSkippedPreview] = useState<Array<{
    empCode: string;
    fullName: string;
    reason: string;
    netPay: number;
  }> | null>(null);

  void actorEmployeeId;

  const loadWorkspace = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/hrm/payroll?month=${month}&year=${year}`, {
        cache: "no-store",
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Failed to load payroll workspace");
        return;
      }
      setWorkspace(data);
      if (data.settings?.payslipPasswordMode) {
        setPwModeExport(data.settings.payslipPasswordMode);
      }
      if (data.standardRules?.minBasicPercent) {
        setMinBasicPercent(data.standardRules.minBasicPercent);
      }
      const runs = (data.runs ?? []) as NonNullable<PayrollWorkspacePayload["runs"]>;
      const matchingMonth = runs.filter((r) => r.month === month && r.year === year);
      const preferred =
        matchingMonth.find((r) => r.cycleKey === "REGULAR") ?? matchingMonth[0] ?? null;

      setSelectedRunId((prev) =>
        matchingMonth.some((r) => r.id === prev) ? prev : preferred?.id ?? ""
      );

      const syncKey = `${month}-${year}-${preferred?.id ?? "none"}-${preferred?.status ?? "none"}`;
      if (stepSyncedRunKey !== syncKey) {
        setStepSyncedRunKey(syncKey);
        setStep(getDefaultStepForRun(preferred));
      }
    } finally {
      setLoading(false);
    }
  }, [month, year, stepSyncedRunKey]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  useHrmLiveRefresh(() => void loadWorkspace(), { ignoreSource: "payroll" });

  async function runPayrollCalculation(options?: {
    runType?: "REGULAR" | "BONUS" | "ARREARS" | "OFF_CYCLE" | "FNF";
    label?: string;
    override?: boolean;
  }) {
    setBusy(true);
    try {
      const res = await fetch("/api/hrm/payroll", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          month,
          year,
          runType: options?.runType ?? "REGULAR",
          label: options?.label,
          overrideFlagBlock: options?.override ?? false,
          overrideReason: options?.override ? overrideReason.trim() : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Failed to calculate payroll");
        return;
      }
      toast.success("Payroll calculation completed cleanly");
      setOffCycleOpen(false);
      const run = data.run;
      const warningsCount = (run?.items ?? []).filter(
        (it: { warnings?: string[] }) => Array.isArray(it.warnings) && it.warnings.length > 0
      ).length;
      setCalcSummary({
        employeesProcessed: run?.totalEmployees ?? 0,
        warningsCount,
      });
      if (run?.id) {
        setSelectedRunId(run.id);
        setStepSyncedRunKey(`${month}-${year}-${run.id}-${run.status}`);
        setStep(3);
      }
      await loadWorkspace();
      emitHrmLiveUpdate("payroll");
    } finally {
      setBusy(false);
    }
  }

  async function runTransition(
    id: string,
    action: "MARK_REVIEWED" | "APPROVE" | "ACCOUNTANT_CONFIRM" | "LOCK" | "UNLOCK" | "MARK_PAID",
    extra?: { reason?: string; paymentDate?: string; paymentRef?: string }
  ) {
    setBusy(true);
    try {
      const res = await fetch("/api/hrm/payroll", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, action, ...extra }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Payroll state transition failed");
        return;
      }
      toast.success(`Payroll updated (${action})`);
      setPaidModalOpen(false);
      if (action === "APPROVE" || action === "LOCK" || action === "MARK_PAID") {
        setStepSyncedRunKey(`${month}-${year}-${id}-${action === "MARK_PAID" ? "PAID" : "APPROVED"}`);
        setStep(4);
      } else if (action === "UNLOCK") {
        setStepSyncedRunKey(`${month}-${year}-${id}-DRAFT`);
        setStep(3);
      }
      await loadWorkspace();
      emitHrmLiveUpdate("payroll");
    } finally {
      setBusy(false);
    }
  }

  async function saveSidePanelAdjustment(params: {
    payrollItemId: string;
    manualAdjustment: number;
    manualAdjustmentReason: string;
    isHeld: boolean;
    holdReason?: string;
  }): Promise<boolean> {
    setBusy(true);
    try {
      const res = await fetch("/api/hrm/payroll", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "ADJUST_ITEM",
          ...params,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Failed to update employee payroll item");
        return false;
      }
      toast.success("Payroll updated & totals recalculated");
      await loadWorkspace();
      emitHrmLiveUpdate("payroll");
      return true;
    } finally {
      setBusy(false);
    }
  }

  async function inspectBankSkipped(runId: string) {
    const res = await fetch(`/api/hrm/payroll/export?type=bank-csv&runId=${runId}&preview=true`);
    const data = await res.json();
    if (res.ok) {
      setSkippedPreview(data.skipped || []);
    }
  }

  function handleChecklistFix(target: ChecklistDeepLink) {
    if (target.type === "salary") {
      setTopView("salary");
      return;
    }
    if (target.type === "standard_rules") {
      setTopView("standard_rules");
      return;
    }
    if (target.tab) {
      if (onNavigate) {
        onNavigate({
          tab: target.tab,
          subtab: target.subtab,
          statusFilter: target.statusFilter,
        });
      } else {
        const sp = new URLSearchParams({ tab: target.tab });
        if (target.subtab) sp.set("subtab", target.subtab);
        if (target.statusFilter) sp.set("statusFilter", target.statusFilter);
        window.location.href = `/hrm?${sp.toString()}`;
      }
    }
  }

  if (loading && !workspace) {
    return (
      <Card>
        <CardContent className="p-8 flex items-center justify-center gap-2 text-sm text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading Payroll &amp; Payslips...
        </CardContent>
      </Card>
    );
  }

  if (!workspace) return null;

  const { permissions } = workspace;

  // Non-Accountant / Non-HR roles (Manager headcount-only + Employee own payslips only)
  if (!permissions.isAccountantOrHr) {
    return (
      <div className="space-y-4">
        {permissions.isManagerHeadcountOnly && workspace.managerHeadcountSummary && (
          <Card className="border-blue-200 bg-blue-50/40">
            <CardHeader className="pb-2">
              <CardTitle className="text-base flex items-center gap-2">
                <Users className="h-4 w-4 text-blue-700" />
                Manager Team Headcount Summary ({MONTH_OPTIONS.find((x) => x.m === month)?.label}{" "}
                {year})
              </CardTitle>
              <CardDescription className="text-xs">
                Headcount-only visibility (salary data is hidden for Manager role).
              </CardDescription>
            </CardHeader>
            <CardContent className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="rounded-lg bg-white border border-slate-200 p-3">
                <p className="text-slate-400">Team Headcount</p>
                <p className="text-xl font-bold text-slate-900">
                  {workspace.managerHeadcountSummary.totalTeamHeadcount}
                </p>
              </div>
              <div className="rounded-lg bg-white border border-slate-200 p-3">
                <p className="text-slate-400">Approved Overtime Staff</p>
                <p className="text-xl font-bold text-blue-700">
                  {workspace.managerHeadcountSummary.employeesWithApprovedOt}
                </p>
              </div>
              <div className="rounded-lg bg-white border border-slate-200 p-3">
                <p className="text-slate-400">Staff with Leave Days</p>
                <p className="text-xl font-bold text-amber-700">
                  {workspace.managerHeadcountSummary.employeesWithLeaveDays}
                </p>
              </div>
              <div className="rounded-lg bg-white border border-slate-200 p-3 space-y-0.5">
                <p className="text-slate-400">By Department</p>
                {workspace.managerHeadcountSummary.byDepartment.map((d) => (
                  <p key={d.department} className="font-semibold">
                    {d.department}: {d.headcount}
                  </p>
                ))}
              </div>
            </CardContent>
          </Card>
        )}

        <MyPayslipsAndDeclarationsView workspace={workspace} onReload={loadWorkspace} />
      </div>
    );
  }

  const allRuns = workspace.runs ?? [];
  const monthRuns = allRuns.filter((r) => r.month === month && r.year === year);
  const activeRun =
    monthRuns.find((r) => r.id === selectedRunId) ??
    monthRuns.find((r) => r.cycleKey === "REGULAR") ??
    monthRuns[0] ??
    null;

  const monthLabel = MONTH_OPTIONS.find((x) => x.m === month)?.label ?? String(month);
  const checklistItems = buildChecklistItems({
    checklist: workspace.checklist,
    employeeStructures: workspace.employeeStructures,
    minBasicPercent,
  });
  const checkGate = canProceedFromCheckStep(checklistItems, overrideReason);
  const statusMeta = getRunStatusMeta(activeRun?.status);

  const primaryNext = getPrimaryNextStepConfig({
    step,
    run: activeRun,
    canProceedFromCheck: checkGate.allowed,
    hasRedChecklist: checkGate.hasRed,
    isHrAdmin: permissions.isHrAdmin,
    canMarkPaid: permissions.canMarkPaid,
    busy,
  });

  function handlePrimaryNextAction() {
    switch (primaryNext.actionType) {
      case "GO_CALCULATE":
        setStep(2);
        return;
      case "CALCULATE":
        void runPayrollCalculation({
          runType: "REGULAR",
          override: checkGate.hasRed,
        });
        return;
      case "GO_REVIEW":
        setStep(3);
        return;
      case "MARK_REVIEWED":
      case "GO_APPROVE_PAY":
        setStep(4);
        return;
      case "APPROVE":
        if (activeRun) void runTransition(activeRun.id, "APPROVE");
        return;
      case "OPEN_MARK_PAID":
        setPaidModalOpen(true);
        return;
      case "OPEN_PAYSLIPS":
        setTopView("payslips_history");
        return;
      default:
        return;
    }
  }

  const activeSidePanelItem =
    selectedItemId && activeRun
      ? activeRun.items.find((i) => i.id === selectedItemId) ?? null
      : null;

  const filteredPayslipRows = activeRun
    ? filterPayslipItems(activeRun.items, payslipSearch)
    : [];

  const isDraftOrEmpty = !activeRun || activeRun.status === PayrollRunStatus.DRAFT;

  return (
    <div className="space-y-4">
      {/* Top Bar: Strictly 3 Screens + Subtle Standard Rules Link */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-2.5">
        <div
          className="inline-flex rounded-lg bg-slate-100 p-1 gap-1"
          role="tablist"
          aria-label="Payroll screens"
        >
          {(
            [
              { id: "monthly", label: "Monthly Payroll" },
              { id: "salary", label: "Salary" },
              { id: "payslips_history", label: "Payslips & History" },
            ] as Array<{ id: PayrollTopView; label: string }>
          ).map((tab) => {
            const active = topView === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTopView(tab.id)}
                className={`rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                  active
                    ? "bg-white text-slate-900 shadow-sm"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => setTopView("standard_rules")}
          className={`inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1.5 rounded-md transition-colors ${
            topView === "standard_rules"
              ? "bg-blue-50 text-blue-700"
              : "text-slate-600 hover:text-blue-700 hover:bg-slate-50"
          }`}
        >
          <BookOpenCheck className="h-3.5 w-3.5" /> Standard Rules
        </button>
      </div>

      {/* SCREEN ROUTER */}
      {topView === "standard_rules" ? (
        <StandardRulesView
          workspace={workspace}
          onClose={() => setTopView("monthly")}
          onReload={async () => {
            await loadWorkspace();
            emitHrmLiveUpdate("payroll");
          }}
        />
      ) : topView === "salary" ? (
        <SalaryManagementView
          workspace={workspace}
          minBasicPercent={minBasicPercent}
          onReload={async () => {
            await loadWorkspace();
            emitHrmLiveUpdate("payroll");
          }}
        />
      ) : topView === "monthly" ? (
        <div className="space-y-4">
          {/* Month Selector + Status Badge + Per-month Quick Actions + Single Primary Next Step */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <Select
                value={String(month)}
                onChange={(e) => {
                  setMonth(Number(e.target.value));
                  setSelectedItemId(null);
                  setCalcSummary(null);
                }}
                className="w-36 h-9 text-xs font-medium"
                aria-label="Payroll Month"
              >
                {MONTH_OPTIONS.map((o) => (
                  <option key={o.m} value={o.m}>
                    {o.label}
                  </option>
                ))}
              </Select>
              <Select
                value={String(year)}
                onChange={(e) => {
                  setYear(Number(e.target.value));
                  setSelectedItemId(null);
                  setCalcSummary(null);
                }}
                className="w-24 h-9 text-xs font-medium"
                aria-label="Payroll Year"
              >
                {[2025, 2026, 2027].map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </Select>

              {monthRuns.length > 1 && activeRun && (
                <Select
                  value={activeRun.id}
                  onChange={(e) => {
                    const next = monthRuns.find((r) => r.id === e.target.value) ?? null;
                    setSelectedRunId(e.target.value);
                    setStepSyncedRunKey(
                      `${month}-${year}-${next?.id ?? "none"}-${next?.status ?? "none"}`
                    );
                    setStep(getDefaultStepForRun(next));
                  }}
                  className="w-48 h-9 text-xs"
                  aria-label="Select Payroll Cycle"
                >
                  {monthRuns.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.label} ({r.runType})
                    </option>
                  ))}
                </Select>
              )}

              <Badge variant="outline" className={statusMeta.badgeClass}>
                {statusMeta.label}
              </Badge>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {permissions.isHrAdmin && isDraftOrEmpty && (
                <>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setAdditionsOpen(true)}
                  >
                    <Sparkles className="h-3.5 w-3.5 text-emerald-600" /> One-time Additions
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setLoansOpen(true)}
                  >
                    <Banknote className="h-3.5 w-3.5 text-blue-600" /> Loans &amp; Advances
                  </Button>
                </>
              )}

              <Button
                type="button"
                size="sm"
                disabled={primaryNext.disabled}
                onClick={handlePrimaryNextAction}
                className="bg-blue-600 hover:bg-blue-700 text-white font-semibold"
              >
                {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {primaryNext.label}
                {!primaryNext.disabled && <ChevronRight className="h-3.5 w-3.5" />}
              </Button>
            </div>
          </div>

          {/* 4-Step Guided Stepper */}
          <nav
            aria-label="Payroll steps"
            className="grid grid-cols-2 sm:grid-cols-4 gap-2 rounded-xl border border-slate-200 bg-white p-2"
          >
            {STEPPER_STEPS.map((st, idx) => {
              const isCurrent = step === st.step;
              const isCompleted =
                (st.step === 1 && step > 1) ||
                (st.step === 2 && Boolean(activeRun)) ||
                (st.step === 3 &&
                  Boolean(activeRun) &&
                  (activeRun!.status === PayrollRunStatus.APPROVED ||
                    activeRun!.status === PayrollRunStatus.PAID)) ||
                (st.step === 4 && activeRun?.status === PayrollRunStatus.PAID);
              const canOpenStep = st.step <= 2 || Boolean(activeRun);

              return (
                <button
                  key={st.step}
                  type="button"
                  disabled={!canOpenStep}
                  onClick={() => canOpenStep && setStep(st.step)}
                  className={`flex items-center justify-between rounded-lg border px-3 py-2 text-left transition-colors ${
                    isCurrent
                      ? "border-blue-500 bg-blue-50/70 text-blue-950"
                      : isCompleted
                      ? "border-emerald-200 bg-emerald-50/40 text-emerald-900"
                      : canOpenStep
                      ? "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                      : "border-slate-100 bg-slate-50 text-slate-400 cursor-not-allowed"
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`h-6 w-6 rounded-full text-xs font-bold flex items-center justify-center shrink-0 ${
                        isCurrent
                          ? "bg-blue-600 text-white"
                          : isCompleted
                          ? "bg-emerald-600 text-white"
                          : "bg-slate-200 text-slate-700"
                      }`}
                    >
                      {isCompleted && !isCurrent ? (
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      ) : (
                        st.step
                      )}
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-bold truncate">
                        {st.step} {st.label}
                      </p>
                      <p className="text-[10px] text-slate-500 truncate">{st.shortDesc}</p>
                    </div>
                  </div>
                  {idx < STEPPER_STEPS.length - 1 && (
                    <ChevronRight className="h-3.5 w-3.5 text-slate-300 shrink-0 hidden xl:block" />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Step Body */}
          {step === 1 && (
            <PayrollCheckStep
              monthLabel={monthLabel}
              year={year}
              items={checklistItems}
              minBasicPercent={minBasicPercent}
              onChangeMinBasicPercent={setMinBasicPercent}
              overrideReason={overrideReason}
              onChangeOverrideReason={setOverrideReason}
              onFixItem={handleChecklistFix}
              onProceed={() => setStep(2)}
              canProceed={checkGate.allowed}
              hasRed={checkGate.hasRed}
              isHrAdmin={permissions.isHrAdmin}
            />
          )}

          {step === 2 && (
            <PayrollCalculateStep
              monthLabel={monthLabel}
              year={year}
              run={activeRun}
              busy={busy}
              calcSummary={calcSummary}
              isHrAdmin={permissions.isHrAdmin}
              canCalculate={checkGate.allowed}
              onCalculate={() =>
                void runPayrollCalculation({
                  runType: "REGULAR",
                  override: checkGate.hasRed,
                })
              }
              onOpenOffCycle={() => setOffCycleOpen(true)}
              onGoReview={() => setStep(3)}
            />
          )}

          {step === 3 && activeRun && (
            <PayrollReviewStep
              workspace={workspace}
              run={activeRun}
              minBasicPercent={minBasicPercent}
              onSelectEmployeeItem={(it) => setSelectedItemId(it.id)}
            />
          )}

          {step === 4 && activeRun && (
            <PayrollApprovePayStep
              run={activeRun}
              pwModeExport={pwModeExport}
              permissions={permissions}
              busy={busy}
              onTransition={(action, extra) => void runTransition(activeRun.id, action, extra)}
              onOpenMarkPaid={() => setPaidModalOpen(true)}
              onInspectSkipped={() => void inspectBankSkipped(activeRun.id)}
              onNavigateReports={() => {
                if (onNavigate) {
                  onNavigate({ tab: "reports", subtab: "PAYROLL_COST" });
                } else {
                  window.location.href = "/hrm?tab=reports";
                }
              }}
            />
          )}
        </div>
      ) : (
        /* SCREEN 3: PAYSLIPS & HISTORY */
        <div className="space-y-4">
          <Card>
            <CardHeader className="pb-3 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-base">
                    Payslips &mdash; {monthLabel} {year}
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Download individual Joyous Industries PDF payslips or export a bulk ZIP archive.
                  </CardDescription>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setTopView("standard_rules")}
                  >
                    <BookOpenCheck className="h-3.5 w-3.5 text-blue-600" /> Standard Rules
                  </Button>
                  {activeRun && (
                    <>
                      <Select
                        value={pwModeExport}
                        onChange={(e) => setPwModeExport(e.target.value)}
                        className="w-40 h-8 text-xs"
                        aria-label="Payslip ZIP Password Mode"
                      >
                        <option value="NONE">Password: None</option>
                        <option value="DOB_DDMMYYYY">Password: DOB</option>
                        <option value="PAN_LAST4">Password: PAN Last 4</option>
                      </Select>
                      <a
                        href={`/api/hrm/payroll/export?type=payslips-zip&runId=${activeRun.id}&passwordMode=${pwModeExport}`}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
                      >
                        <Archive className="h-3.5 w-3.5" /> Bulk ZIP
                      </a>
                    </>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Select
                  value={String(month)}
                  onChange={(e) => setMonth(Number(e.target.value))}
                  className="w-36 h-8 text-xs"
                  aria-label="Payslips Month"
                >
                  {MONTH_OPTIONS.map((o) => (
                    <option key={o.m} value={o.m}>
                      {o.label}
                    </option>
                  ))}
                </Select>
                <Select
                  value={String(year)}
                  onChange={(e) => setYear(Number(e.target.value))}
                  className="w-24 h-8 text-xs"
                  aria-label="Payslips Year"
                >
                  {[2025, 2026, 2027].map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </Select>
                <div className="relative w-64">
                  <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <Input
                    value={payslipSearch}
                    onChange={(e) => setPayslipSearch(e.target.value)}
                    placeholder="Search employee name, code..."
                    className="pl-8 h-8 text-xs"
                  />
                </div>
              </div>
            </CardHeader>

            <CardContent className="p-0 overflow-x-auto">
              {!activeRun ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  No payroll run created for {monthLabel} {year} yet.
                </div>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Employee</TableHead>
                      <TableHead>Department</TableHead>
                      <TableHead>Paid / Leave</TableHead>
                      <TableHead>Gross</TableHead>
                      <TableHead>Take-home</TableHead>
                      <TableHead>Download</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredPayslipRows.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={6} className="text-center py-6 text-xs text-slate-500">
                          No matching employees found.
                        </TableCell>
                      </TableRow>
                    ) : (
                      filteredPayslipRows.map((it) => (
                        <TableRow key={it.id}>
                          <TableCell className="text-xs font-semibold">
                            {it.fullName} ({it.empCode})
                          </TableCell>
                          <TableCell className="text-xs">{it.departmentName}</TableCell>
                          <TableCell className="text-xs">
                            {it.presentDays}d paid / {Math.round((it.paidLeaveDays + it.lopDays) * 100) / 100}d leave
                          </TableCell>
                          <TableCell className="text-xs">{formatINR(it.grossEarnings)}</TableCell>
                          <TableCell className="text-xs font-bold text-emerald-700">
                            {formatINR(it.netPay)}
                          </TableCell>
                          <TableCell>
                            <a
                              href={`/api/hrm/payroll/export?type=payslip&itemId=${it.id}&passwordMode=${pwModeExport}`}
                              className="inline-flex items-center gap-1 rounded border border-slate-200 px-2.5 py-1 text-xs font-medium text-blue-600 hover:bg-slate-50"
                            >
                              <Download className="h-3.5 w-3.5" /> PDF
                            </a>
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base flex items-center gap-2">
                <History className="h-4 w-4 text-slate-700" />
                Past Payroll Runs
              </CardTitle>
              <CardDescription className="text-xs">
                History of monthly payroll runs, totals, and approved dates.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-0 overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Month</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Employees</TableHead>
                    <TableHead>Total Gross</TableHead>
                    <TableHead>Total Take-home</TableHead>
                    <TableHead>Approved Date</TableHead>
                    <TableHead>Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {allRuns.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={7} className="text-center py-6 text-xs text-slate-500">
                        No payroll runs found yet.
                      </TableCell>
                    </TableRow>
                  ) : (
                    allRuns.map((r) => {
                      const meta = getRunStatusMeta(r.status);
                      return (
                        <TableRow key={r.id}>
                          <TableCell className="text-xs font-semibold text-slate-900">
                            {r.label}{" "}
                            <span className="text-[11px] font-normal text-slate-500">
                              ({r.runType})
                            </span>
                          </TableCell>
                          <TableCell>
                            <Badge variant="outline" className={meta.badgeClass}>
                              {meta.label}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-xs">{r.totalEmployees}</TableCell>
                          <TableCell className="text-xs">{formatINR(r.totalGross)}</TableCell>
                          <TableCell className="text-xs font-bold text-emerald-700">
                            {formatINR(r.totalNetPay)}
                          </TableCell>
                          <TableCell className="text-xs text-slate-600">
                            {r.lockedAt ? formatDateIN(r.lockedAt) : "Not approved"}
                          </TableCell>
                          <TableCell className="space-x-1.5">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="h-7 px-2.5 text-xs"
                              onClick={() => {
                                setMonth(r.month);
                                setYear(r.year);
                                setSelectedRunId(r.id);
                                setStepSyncedRunKey(`${r.month}-${r.year}-${r.id}-${r.status}`);
                                setStep(getDefaultStepForRun(r));
                                setTopView("monthly");
                              }}
                            >
                              Open
                            </Button>
                            <a
                              href={`/api/hrm/payroll/export?type=excel&runId=${r.id}`}
                              className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-xs font-medium text-emerald-700 hover:bg-slate-50"
                            >
                              <FileSpreadsheet className="h-3 w-3" /> .xls
                            </a>
                          </TableCell>
                        </TableRow>
                      );
                    })
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Right-Side Employee Breakdown & Adjustment Drawer */}
      <PayrollEmployeeSidePanel
        key={activeSidePanelItem?.id ?? "closed"}
        item={activeSidePanelItem}
        runStatus={activeRun?.status ?? PayrollRunStatus.DRAFT}
        canEdit={permissions.isHrAdmin}
        pwMode={pwModeExport}
        busy={busy}
        onClose={() => setSelectedItemId(null)}
        onSaveAdjustment={saveSidePanelAdjustment}
      />

      {/* Per-month Loans & Additions Modals */}
      <MonthlyLoansDialog
        open={loansOpen}
        onOpenChange={setLoansOpen}
        workspace={workspace}
        onReload={loadWorkspace}
      />
      <MonthlyAdditionsDialog
        open={additionsOpen}
        onOpenChange={setAdditionsOpen}
        workspace={workspace}
        onReload={loadWorkspace}
      />

      {/* Off-Cycle Run Modal */}
      <Dialog open={offCycleOpen} onOpenChange={setOffCycleOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create Off-Cycle / Bonus / Arrears / F&amp;F Run</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 text-xs">
            <div>
              <Label>Run Type</Label>
              <Select
                value={offCycleType}
                onChange={(e) => setOffCycleType(e.target.value as typeof offCycleType)}
              >
                <option value="BONUS">Bonus Payout</option>
                <option value="ARREARS">Backdated Arrears Run</option>
                <option value="OFF_CYCLE">General Off-Cycle</option>
                <option value="FNF">Full &amp; Final Settlement</option>
              </Select>
            </div>
            <div>
              <Label>Run Label</Label>
              <Input
                value={offCycleLabel}
                onChange={(e) => setOffCycleLabel(e.target.value)}
                placeholder={`Diwali / Q3 Bonus ${year}`}
              />
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOffCycleOpen(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              disabled={busy}
              onClick={() =>
                void runPayrollCalculation({
                  runType: offCycleType,
                  label: offCycleLabel,
                  override: true,
                })
              }
            >
              Create Run
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Mark Paid Modal */}
      <Dialog open={paidModalOpen} onOpenChange={setPaidModalOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Mark Payroll as Paid</DialogTitle>
            <DialogDescription>
              Marks linked approved expenses as PAID, recovers loan EMIs, and notifies employees.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-xs">
            <div>
              <Label>Payment Date</Label>
              <Input
                type="date"
                value={paymentDate}
                onChange={(e) => setPaymentDate(e.target.value)}
              />
            </div>
            <div>
              <Label>Bank UTR / Batch Reference</Label>
              <Input
                value={paymentRef}
                onChange={(e) => setPaymentRef(e.target.value)}
                placeholder="HDFC-NEFT-20261205-001"
              />
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setPaidModalOpen(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              disabled={busy || !activeRun}
              onClick={() =>
                activeRun &&
                void runTransition(activeRun.id, "MARK_PAID", { paymentDate, paymentRef })
              }
              className="bg-emerald-600 hover:bg-emerald-700 text-white"
            >
              Confirm Paid
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Bank Transfer Skipped Employees Modal */}
      <Dialog open={Boolean(skippedPreview)} onOpenChange={(o) => !o && setSkippedPreview(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Employees Excluded from Bank Transfer CSV</DialogTitle>
            <DialogDescription>
              Employees on Hold, with missing bank account/IFSC, or non-positive Take-home are skipped.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 text-xs">
            {skippedPreview && skippedPreview.length === 0 ? (
              <p className="text-emerald-700 font-medium">
                All employees in this run have valid bank details and are included in the CSV.
              </p>
            ) : (
              skippedPreview?.map((s) => (
                <div
                  key={s.empCode}
                  className="flex items-center justify-between rounded border border-amber-200 bg-amber-50 p-2"
                >
                  <div>
                    <p className="font-semibold text-slate-900">
                      {s.fullName} ({s.empCode})
                    </p>
                    <p className="text-amber-800">{s.reason}</p>
                  </div>
                  <strong>{formatINR(s.netPay)}</strong>
                </div>
              ))
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
