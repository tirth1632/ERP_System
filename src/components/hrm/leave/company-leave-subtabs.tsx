"use client";

import { useMemo, useState } from "react";
import { toast } from "sonner";
import { EmploymentType } from "@prisma/client";
import {
  AlertTriangle,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  History,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import { formatDateIN, formatDateTimeIN } from "@/lib/utils";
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
import type {
  LeaveLedgerEntry,
  LeavePolicyItem,
  LeaveWorkspacePayload,
} from "@/components/hrm/leave/leave-types";

const MONTH_NAMES = [
  "",
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function isWeekendOffDay(
  year: number,
  month1Based: number,
  day: number,
  weeklyOffDays: number[],
  secondFourthSatOff: boolean
) {
  const dow = new Date(Date.UTC(year, month1Based - 1, day)).getUTCDay();
  if (weeklyOffDays.includes(dow)) return true;
  if (secondFourthSatOff && dow === 6) {
    const occ = Math.ceil(day / 7);
    if (occ === 2 || occ === 4) return true;
  }
  return false;
}

export function TeamCalendarSubtab({
  workspace,
  month,
  year,
  onChangeMonth,
}: {
  workspace: LeaveWorkspacePayload;
  month: number;
  year: number;
  onChangeMonth: (month: number, year: number) => void;
}) {
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const firstDow = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();

  const dayDataMap = useMemo(
    () => new Map(workspace.teamCalendarDays.map((d) => [d.date, d])),
    [workspace.teamCalendarDays]
  );
  const holidayMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const h of workspace.holidays) {
      if (!h.isOptional) m.set(h.date, h.name);
    }
    return m;
  }, [workspace.holidays]);

  const staffingWarningsCount = workspace.teamCalendarDays.reduce(
    (s, d) => s + d.staffingAlerts.length,
    0
  );

  function stepMonth(delta: number) {
    let nextM = month + delta;
    let nextY = year;
    if (nextM < 1) {
      nextM = 12;
      nextY -= 1;
    } else if (nextM > 12) {
      nextM = 1;
      nextY += 1;
    }
    onChangeMonth(nextM, nextY);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3.5">
        <div className="flex items-center gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => stepMonth(-1)}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="text-sm font-bold text-slate-900 min-w-[140px] text-center">
            {MONTH_NAMES[month]} {year}
          </span>
          <Button type="button" variant="outline" size="sm" onClick={() => stepMonth(1)}>
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {staffingWarningsCount > 0 && (
            <Badge variant="outline" className="bg-amber-50 text-amber-800 border-amber-300 gap-1">
              <AlertTriangle className="h-3.5 w-3.5" />
              {staffingWarningsCount} Minimum Staffing Alert(s)
            </Badge>
          )}
        </div>
      </div>

      {/* Legend */}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {workspace.policies
          .filter((p) => p.isActive)
          .map((p) => (
            <Badge key={p.id} variant="outline" className="gap-1.5 bg-white">
              <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: p.colorHex }} />
              {p.name}
            </Badge>
          ))}
        <Badge variant="outline" className="bg-rose-50 text-rose-700 border-rose-200">
          Holiday
        </Badge>
        <Badge variant="outline" className="bg-slate-100 text-slate-600">
          Weekly Off
        </Badge>
      </div>

      {/* Month Grid */}
      <div className="grid grid-cols-7 gap-1.5 rounded-xl border border-slate-200 bg-slate-100 p-2">
        {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((dow) => (
          <div key={dow} className="text-center text-[11px] font-semibold text-slate-500 py-1">
            {dow}
          </div>
        ))}
        {Array.from({ length: firstDow }).map((_, idx) => (
          <div key={`pad-${idx}`} className="min-h-[96px] rounded-lg bg-slate-50/50" />
        ))}
        {Array.from({ length: daysInMonth }).map((_, idx) => {
          const day = idx + 1;
          const iso = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
          const info = dayDataMap.get(iso);
          const holName = holidayMap.get(iso);
          const isOff = isWeekendOffDay(
            year,
            month,
            day,
            workspace.settings.weeklyOffDays,
            workspace.settings.secondFourthSatOff
          );
          const hasAlert = (info?.staffingAlerts.length ?? 0) > 0;

          return (
            <div
              key={iso}
              className={`min-h-[96px] rounded-lg border p-1.5 text-[11px] flex flex-col gap-1 ${
                hasAlert
                  ? "border-amber-300 bg-amber-50/60"
                  : holName
                  ? "border-rose-200 bg-rose-50/40"
                  : isOff
                  ? "border-slate-200 bg-slate-50"
                  : "border-slate-200 bg-white"
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-800">{day}</span>
                {holName && (
                  <span className="truncate text-[9px] font-semibold text-rose-700" title={holName}>
                    {holName}
                  </span>
                )}
                {!holName && isOff && (
                  <span className="text-[9px] font-medium text-slate-400">Off</span>
                )}
              </div>

              {hasAlert && (
                <div
                  className="rounded bg-amber-200/70 px-1 py-0.5 text-[9px] font-bold text-amber-950 flex items-center gap-1"
                  title={info!.staffingAlerts
                    .map(
                      (a) =>
                        `${a.departmentName}: ${a.remainingStaff}/${a.totalStaff} left (${a.staffingPercent}%)`
                    )
                    .join("; ")}
                >
                  <AlertTriangle className="h-2.5 w-2.5 shrink-0" />
                  Low Staff
                </div>
              )}

              <div className="space-y-0.5 overflow-y-auto max-h-16">
                {info?.entries.map((e, i) => (
                  <div
                    key={`${e.requestId}-${i}`}
                    className="flex items-center gap-1 rounded px-1 py-0.5 text-[10px] text-white truncate"
                    style={{
                      backgroundColor: e.colorHex,
                      opacity: e.status === "PENDING" ? 0.72 : 1,
                    }}
                    title={`${e.fullName} (${e.departmentName}) — ${e.policyName} [${e.dayPart}] (${e.status})`}
                  >
                    <span className="truncate font-medium">
                      {e.fullName.split(" ")[0]}
                      {e.dayPart !== "FULL" ? " ½" : ""}
                      {e.status === "PENDING" ? "?" : ""}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function BalancesSubtab({
  workspace,
  month,
  year,
  onChangeMonth,
}: {
  workspace: LeaveWorkspacePayload;
  month: number;
  year: number;
  onChangeMonth: (month: number, year: number) => void;
}) {
  const [search, setSearch] = useState("");

  const [ledgerEmp, setLedgerEmp] = useState<{ id: string; name: string } | null>(null);
  const [ledgerRows, setLedgerRows] = useState<LeaveLedgerEntry[]>([]);
  const [ledgerLoading, setLedgerLoading] = useState(false);

  function stepMonth(delta: number) {
    let nextM = month + delta;
    let nextY = year;
    if (nextM < 1) {
      nextM = 12;
      nextY -= 1;
    } else if (nextM > 12) {
      nextM = 1;
      nextY += 1;
    }
    onChangeMonth(nextM, nextY);
  }

  // Group balances & leaves taken per employee for the selected month
  const groupedEmployees = useMemo(() => {
    const map = new Map<
      string,
      {
        employeeId: string;
        empCode: string;
        fullName: string;
        designation: string;
        departmentName: string;
        totalTaken: number;
        totalPending: number;
        balances: Record<string, { allocated: number; used: number; pending: number; available: number }>;
      }
    >();
    for (const row of workspace.employeeBalances) {
      if (!map.has(row.employeeId)) {
        map.set(row.employeeId, {
          employeeId: row.employeeId,
          empCode: row.empCode,
          fullName: row.fullName,
          designation: row.designation,
          departmentName: row.departmentName,
          totalTaken: 0,
          totalPending: 0,
          balances: {},
        });
      }
      const empEntry = map.get(row.employeeId)!;
      const used = Math.round(row.used);
      const pending = Math.round(row.pending);
      empEntry.totalTaken += used;
      empEntry.totalPending += pending;
      empEntry.balances[row.policyCode] = {
        allocated: Math.round(row.allocated),
        used,
        pending,
        available: Math.round(row.available),
      };
    }
    const q = search.trim().toLowerCase();
    return Array.from(map.values()).filter(
      (e) =>
        !q ||
        e.fullName.toLowerCase().includes(q) ||
        e.empCode.toLowerCase().includes(q) ||
        e.departmentName.toLowerCase().includes(q)
    );
  }, [workspace.employeeBalances, search]);

  const paidPolicies = workspace.policies.filter((p) => p.isActive && p.isPaid && p.code !== "MATERNITY_PATERNITY");

  async function openLedger(empId: string, name: string) {
    setLedgerEmp({ id: empId, name });
    setLedgerLoading(true);
    try {
      const res = await fetch(`/api/hrm/leave/balances?employeeId=${empId}&fyYear=${workspace.fyYear}`);
      const data = await res.json();
      if (res.ok) setLedgerRows(data.ledger || []);
    } finally {
      setLedgerLoading(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-72">
          <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <Input
            placeholder="Search employee name, code, dept..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-8"
          />
        </div>

        <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5">
          <Button type="button" variant="outline" size="sm" onClick={() => stepMonth(-1)} className="h-7 px-2">
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="text-xs font-bold text-slate-900 min-w-[130px] text-center">
            {MONTH_NAMES[month]} {year}
          </span>
          <Button type="button" variant="outline" size="sm" onClick={() => stepMonth(1)} className="h-7 px-2">
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <Card>
        <CardContent className="p-0 overflow-x-auto">
          <Table className="phone-records">
            <TableHeader>
              <TableRow>
                <TableHead>Employee</TableHead>
                <TableHead>Department</TableHead>
                <TableHead>Total Taken</TableHead>
                {paidPolicies.map((p) => (
                  <TableHead key={p.id}>{p.code}</TableHead>
                ))}
                <TableHead>UNPAID (LOP)</TableHead>
                <TableHead>Ledger</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {groupedEmployees.map((emp) => (
                <TableRow key={emp.employeeId}>
                  <TableCell data-label="Employee">
                    <p className="font-semibold text-slate-900">{emp.fullName}</p>
                    <p className="text-[11px] text-slate-500">
                      {emp.empCode} &bull; {emp.designation}
                    </p>
                  </TableCell>
                  <TableCell data-label="Department" className="text-xs text-slate-600">{emp.departmentName}</TableCell>
                  <TableCell data-label="Total Taken" className="text-xs">
                    <span className="font-bold text-slate-900">{emp.totalTaken}d</span>
                    {emp.totalPending > 0 && (
                      <span className="ml-1 text-[11px] text-amber-700 font-medium">
                        (+{emp.totalPending}d P)
                      </span>
                    )}
                  </TableCell>
                  {paidPolicies.map((p) => {
                    const b = emp.balances[p.code];
                    return (
                      <TableCell data-label={p.code} key={p.id} className="text-xs">
                        {b ? (
                          <div>
                            <span className="font-bold text-slate-900">{b.used}d</span>{" "}
                            <span className="text-slate-400">
                              (Bal:{b.available} / P:{b.pending})
                            </span>
                          </div>
                        ) : (
                          <span className="text-slate-300">&mdash;</span>
                        )}
                      </TableCell>
                    );
                  })}
                  <TableCell data-label="UNPAID (LOP)" className="text-xs font-medium text-rose-700">
                    {emp.balances.UNPAID?.used ?? 0}d
                  </TableCell>
                  <TableCell data-label="Ledger">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => openLedger(emp.employeeId, emp.fullName)}
                      className="text-xs h-7 px-2"
                    >
                      <History className="h-3 w-3" /> Ledger
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Employee Credit & Debit Ledger Modal */}
      <Dialog open={Boolean(ledgerEmp)} onOpenChange={(o) => !o && setLedgerEmp(null)}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Leave Ledger &mdash; {ledgerEmp?.name}</DialogTitle>
            <DialogDescription>
              Complete credit &amp; debit history for {workspace.monthLabel ?? workspace.fyYear}
            </DialogDescription>
          </DialogHeader>
          {ledgerLoading ? (
            <p className="text-xs text-slate-500 py-4">Loading ledger...</p>
          ) : ledgerRows.length === 0 ? (
            <p className="text-xs text-slate-500 py-4">No ledger transactions found.</p>
          ) : (
            <div className="space-y-2">
              {ledgerRows.map((entry) => (
                <div
                  key={entry.id}
                  className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <Badge variant="outline" className="text-[10px]">
                        {entry.entryType}
                      </Badge>
                      <span className="font-semibold text-slate-900">
                        {entry.policy?.name || entry.policyCode}
                      </span>
                      <span className="text-slate-400">{formatDateTimeIN(entry.createdAt)}</span>
                    </div>
                    <p className="text-slate-600 mt-0.5">{entry.reason}</p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className={`font-bold ${entry.days >= 0 ? "text-emerald-700" : "text-red-600"}`}>
                      {entry.days >= 0 ? `+${entry.days}` : entry.days} d
                    </p>
                    <p className="text-[10px] text-slate-400">Bal: {entry.balanceAfter}d</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function PoliciesSubtab({
  workspace,
  onReload,
}: {
  workspace: LeaveWorkspacePayload;
  onReload: () => Promise<void>;
}) {
  const [policyModalOpen, setPolicyModalOpen] = useState(false);
  const [editingPolicy, setEditingPolicy] = useState<LeavePolicyItem | null>(null);
  const [form, setForm] = useState({
    code: "",
    name: "",
    description: "",
    colorHex: "#6366f1",
    accrualPerMonth: "1",
    allowHalfDay: false,
    isPaid: true,
    requiresDocument: false,
    documentRequiredAfterDays: "0",
    countSandwichDays: false,
    allowProbation: true,
    applicableGender: "ALL" as "ALL" | "FEMALE" | "MALE",
    proRataEnabled: true,
    effectiveFrom: new Date().toISOString().slice(0, 10),
    isActive: true,
  });

  const [holName, setHolName] = useState("");
  const [holDate, setHolDate] = useState("");
  const [holOptional, setHolOptional] = useState(false);

  const [busy, setBusy] = useState(false);

  function openPolicyEdit(p: LeavePolicyItem | null) {
    setEditingPolicy(p);
    if (p) {
      setForm({
        code: p.code,
        name: p.name,
        description: p.description || "",
        colorHex: p.colorHex,
        accrualPerMonth: String(Math.round(p.accrualPerMonth)),
        allowHalfDay: false,
        isPaid: p.isPaid,
        requiresDocument: p.requiresDocument,
        documentRequiredAfterDays: String(p.documentRequiredAfterDays),
        countSandwichDays: false,
        allowProbation: p.allowProbation,
        applicableGender: p.applicableGender,
        proRataEnabled: p.proRataEnabled,
        effectiveFrom: p.effectiveFrom,
        isActive: p.isActive,
      });
    } else {
      setForm({
        code: "",
        name: "",
        description: "",
        colorHex: "#8b5cf6",
        accrualPerMonth: "1",
        allowHalfDay: false,
        isPaid: true,
        requiresDocument: false,
        documentRequiredAfterDays: "0",
        countSandwichDays: false,
        allowProbation: true,
        applicableGender: "ALL",
        proRataEnabled: true,
        effectiveFrom: new Date().toISOString().slice(0, 10),
        isActive: true,
      });
    }
    setPolicyModalOpen(true);
  }

  async function savePolicy(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const monthlyQuota = Math.round(Math.max(0, Number(form.accrualPerMonth) || 0));
      const res = await fetch("/api/hrm/leave/policies", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "UPSERT_POLICY",
          policy: {
            id: editingPolicy?.id,
            ...form,
            accrualMode: "MONTHLY",
            accrualPerMonth: monthlyQuota,
            yearlyQuota: monthlyQuota * 12,
            carryForwardMax: 0,
            encashmentAllowed: false,
            encashmentMax: 0,
            maxConsecutiveDays: 0,
            minNoticeDays: 0,
            documentRequiredAfterDays: Number(form.documentRequiredAfterDays),
            applicableEmploymentTypes: [
              EmploymentType.PERMANENT,
              EmploymentType.CONTRACT,
              EmploymentType.TRAINEE,
            ],
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Failed to save leave policy");
        return;
      }
      toast.success("Leave policy saved with audit log");
      setPolicyModalOpen(false);
      await onReload();
    } finally {
      setBusy(false);
    }
  }

  async function handleDeletePolicy(id: string) {
    const res = await fetch(`/api/hrm/leave/policies?id=${id}`, { method: "DELETE" });
    const data = await res.json();
    if (!res.ok) {
      toast.error(data.error || "Unable to remove policy");
      return;
    }
    toast.success("Leave policy removed");
    await onReload();
  }

  async function addHoliday(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/hrm/leave/holidays", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: holName, date: holDate, isOptional: holOptional }),
    });
    const data = await res.json();
    if (!res.ok) {
      toast.error(data.error || "Failed to add holiday");
      return;
    }
    toast.success("Holiday added to leave calendar");
    setHolName("");
    setHolDate("");
    await onReload();
  }

  async function removeHoliday(id: string) {
    const res = await fetch(`/api/hrm/leave/holidays?id=${id}`, { method: "DELETE" });
    if (res.ok) {
      toast.success("Holiday removed");
      await onReload();
    }
  }

  return (
    <div className="space-y-4">
      {/* Policies Table */}
      <Card>
        <CardHeader className="pb-3 flex flex-row items-center justify-between gap-2">
          <div>
            <CardTitle className="text-base">Leave Types &amp; Policy Rules</CardTitle>
            <CardDescription>
              Configure monthly whole-day quotas (refreshed every month), document thresholds &amp; custom types.
            </CardDescription>
          </div>
          <Button type="button" size="sm" onClick={() => openPolicyEdit(null)}>
            <Plus className="h-3.5 w-3.5" /> Add Custom Type
          </Button>
        </CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          <Table className="phone-records">
            <TableHeader>
              <TableRow>
                <TableHead>Leave Type</TableHead>
                <TableHead>Monthly Quota</TableHead>
                <TableHead>Policy Rules</TableHead>
                <TableHead>Effective</TableHead>
                <TableHead>Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {workspace.policies.map((p) => (
                <TableRow key={p.id}>
                  <TableCell data-label="Leave Type">
                    <div className="flex items-center gap-2">
                      <span
                        className="h-3 w-3 rounded-full shrink-0"
                        style={{ backgroundColor: p.colorHex }}
                      />
                      <div>
                        <p className="font-semibold text-slate-900">
                          {p.name}{" "}
                          {!p.isActive && (
                            <Badge variant="outline" className="text-[10px]">
                              Inactive
                            </Badge>
                          )}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {p.code} &bull; {p.isPaid ? "Paid" : "Unpaid"}
                          {p.isCustom ? " • Custom" : ""}
                        </p>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell data-label="Monthly Quota" className="text-xs">
                    <p className="font-semibold">
                      {p.isPaid ? `${Math.round(p.accrualPerMonth)}d / mo` : "Unlimited (LOP)"}
                    </p>
                    <p className="text-slate-500">
                      {p.isPaid ? "MONTHLY • Whole Days" : "Salary Cut per Day"}
                    </p>
                  </TableCell>
                  <TableCell data-label="Policy Rules" className="text-xs space-x-1">
                    {(p.requiresDocument || p.documentRequiredAfterDays > 0) ? (
                      <Badge variant="outline">
                        Doc {p.documentRequiredAfterDays > 0 ? `>${Math.round(p.documentRequiredAfterDays)}d` : "Req"}
                      </Badge>
                    ) : (
                      <Badge variant="outline" className="text-slate-600">
                        Full Day Only
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell data-label="Effective" className="text-xs">{formatDateIN(p.effectiveFrom)}</TableCell>
                  <TableCell data-label="Actions">
                    <div className="flex items-center gap-1.5">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => openPolicyEdit(p)}
                        className="h-7 px-2.5 text-xs inline-flex items-center justify-center"
                      >
                        Edit
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => handleDeletePolicy(p.id)}
                        className="h-7 w-7 p-0 text-xs text-red-600 hover:text-red-700 hover:bg-red-50 inline-flex items-center justify-center shrink-0"
                        title="Delete leave policy"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Holiday Calendar Management */}
      <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base flex items-center gap-2">
                <CalendarDays className="h-4 w-4 text-rose-600" />
                {workspace.calendarYear} Holiday Calendar ({workspace.holidays.length})
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <form onSubmit={addHoliday} className="flex flex-wrap items-center gap-2">
                <Input
                  placeholder="Holiday name (e.g. Uttarayan)"
                  value={holName}
                  onChange={(e) => setHolName(e.target.value)}
                  className="flex-1 min-w-[150px]"
                  required
                />
                <Input
                  type="date"
                  value={holDate}
                  onChange={(e) => setHolDate(e.target.value)}
                  className="w-36"
                  required
                />
                <label className="flex items-center gap-1 text-xs">
                  <input
                    type="checkbox"
                    checked={holOptional}
                    onChange={(e) => setHolOptional(e.target.checked)}
                  />
                  Optional
                </label>
                <Button type="submit" size="sm">
                  Add
                </Button>
              </form>
              <div className="max-h-44 overflow-y-auto space-y-1.5">
                {workspace.holidays.map((h) => (
                  <div
                    key={h.id}
                    className="flex items-center justify-between rounded-lg border border-slate-100 px-3 py-1.5 text-xs"
                  >
                    <div>
                      <span className="font-semibold text-slate-900">{h.name}</span>{" "}
                      <span className="text-slate-500">({formatDateIN(h.date)})</span>
                      {h.isOptional && (
                        <Badge variant="outline" className="ml-2 text-[10px]">
                          Optional
                        </Badge>
                      )}
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => removeHoliday(h.id)}
                      className="h-6 px-2 text-red-600"
                    >
                      <Trash2 className="h-3 w-3" />
                    </Button>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

      {/* Add / Edit Policy Dialog */}
      <Dialog open={policyModalOpen} onOpenChange={setPolicyModalOpen}>
        <DialogContent
          className="max-w-xl max-h-[90vh] overflow-y-auto"
          onOpenAutoFocus={(e) => e.preventDefault()}
        >
          <DialogHeader>
            <DialogTitle>
              {editingPolicy ? `Edit Policy: ${editingPolicy.name}` : "Add Custom Leave Type"}
            </DialogTitle>
          </DialogHeader>
          <form onSubmit={savePolicy} className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Policy Code</Label>
                <Input
                  value={form.code}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      code: e.target.value.toUpperCase().replace(/[^A-Z0-9_]+/g, "_"),
                    })
                  }
                  placeholder="MARRIAGE / BEREAVEMENT"
                  required
                />
              </div>
              <div>
                <Label>Display Name</Label>
                <Input
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  required
                />
              </div>
              <div>
                <Label>Monthly Quota (Days)</Label>
                <Input
                  type="number"
                  step="1"
                  min="0"
                  value={form.accrualPerMonth}
                  onChange={(e) => setForm({ ...form, accrualPerMonth: e.target.value })}
                />
              </div>
              <div>
                <Label>Accrual / Reset Cycle</Label>
                <Input value="Monthly Accrual (Refreshes Every Month)" disabled />
              </div>
              <div>
                <Label>Document Required After (Days)</Label>
                <Input
                  type="number"
                  step="1"
                  min="0"
                  value={form.documentRequiredAfterDays}
                  onChange={(e) => setForm({ ...form, documentRequiredAfterDays: e.target.value })}
                />
              </div>
              <div>
                <Label>Effective From</Label>
                <Input
                  type="date"
                  value={form.effectiveFrom}
                  onChange={(e) => setForm({ ...form, effectiveFrom: e.target.value })}
                />
              </div>
              <div>
                <Label>Calendar Badge Color</Label>
                <Input
                  type="color"
                  value={form.colorHex}
                  onChange={(e) => setForm({ ...form, colorHex: e.target.value })}
                  className="h-9 p-1"
                />
              </div>
              <div>
                <Label>Applicable Gender</Label>
                <Select
                  value={form.applicableGender}
                  onChange={(e) =>
                    setForm({ ...form, applicableGender: e.target.value as "ALL" | "FEMALE" | "MALE" })
                  }
                >
                  <option value="ALL">All Employees</option>
                  <option value="FEMALE">Female Only</option>
                  <option value="MALE">Male Only</option>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={form.isPaid}
                  onChange={(e) => setForm({ ...form, isPaid: e.target.checked })}
                />
                Paid Leave
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={form.allowProbation}
                  onChange={(e) => setForm({ ...form, allowProbation: e.target.checked })}
                />
                Eligible During Probation
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={form.proRataEnabled}
                  onChange={(e) => setForm({ ...form, proRataEnabled: e.target.checked })}
                />
                Pro-rata Mid-Month Joiners
              </label>
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setPolicyModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy}>
                Save Leave Policy
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
