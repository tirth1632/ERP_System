"use client";

import { useRef, useCallback, useEffect, useState } from "react";
import { OvertimePlans } from "./overtime-plans";
import { toast } from "sonner";
import { Check, CheckCircle2, Clock, RefreshCw, Search, Timer, X } from "lucide-react";
import { emitHrmLiveUpdate, useHrmLiveRefresh } from "@/lib/hrm-live-sync";
import { formatDateIN, formatHHMM12h, formatTimeIN } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

interface OvertimeRequestRow {
  id: string;
  employeeId: string;
  date: string;
  status: string;
  checkInAt: string | null;
  checkOutAt: string | null;
  workMinutes: number;
  overtimeMinutes: number;
  overtimeApproved: boolean;
  updatedAt: string;
  rejected: boolean;
  canReview: boolean;
  remarks: string | null;
  employee: {
    id: string;
    empCode: string;
    fullName: string;
    designation: string;
    empGroup: string;
    employmentType: string;
    department?: { name: string } | null;
    workLocation?: { name: string } | null;
  };
  shift: {
    name: string;
    startTime: string;
    endTime: string;
    fullDayHours?: number;
    overtimeEligible: boolean;
    overtimeMultiplier: number;
  } | null;
}

export function OvertimeRequestsView({ canApprove }: { canApprove: boolean }) {
  const [statusFilter, setStatusFilter] = useState("PENDING");
  const [search, setSearch] = useState("");
  const [visibleCount, setVisibleCount] = useState(10);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [requests, setRequests] = useState<OvertimeRequestRow[]>([]);
  const [summary, setSummary] = useState({
    pendingCount: 0,
    pendingMinutes: 0,
    approvedCount: 0,
    approvedMinutes: 0,
  });

  const requestSeq = useRef(0);
  const [failed, setFailed] = useState(false);
  const loadOvertime = useCallback(async (background = false) => {
    const seq = ++requestSeq.current;
    setFailed(false);
    if (!background) setLoading(true);
    try {
      const res = await fetch(
        `/api/hrm/attendance/overtime?status=${encodeURIComponent(statusFilter)}`,
        { cache: "no-store" }
      );
      if (!res.ok) throw new Error();
      const data = await res.json();
      if (seq !== requestSeq.current) return;
      setRequests(data.requests);
      setSummary(data.summary);
    } catch {
      if (seq === requestSeq.current) {
        setFailed(true);
        setRequests([]);
      }
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    void loadOvertime();
  }, [loadOvertime]);

  useHrmLiveRefresh(() => void loadOvertime(true), { ignoreSource: "overtime" });

  async function decideOvertime(
    row: OvertimeRequestRow,
    decision: "APPROVE" | "REJECT"
  ) {
    if (busyId) return;
    setBusyId(row.id);
    try {
      const res = await fetch("/api/hrm/attendance/overtime", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ attendanceRecordId: row.id, updatedAt: row.updatedAt, decision }),
      });
      const out = await res.json();
      if (!res.ok) {
        toast.error(out.error || "Failed to update overtime request");
        if (res.status === 409) await loadOvertime();
        return;
      }
      toast.success(
        decision === "APPROVE"
          ? "Overtime approved for payroll"
          : "Overtime request rejected"
      );
      await loadOvertime();
      emitHrmLiveUpdate("overtime");
    } catch {
      toast.error("Could not confirm the decision. Refresh before retrying.");
    } finally {
      setBusyId(null);
    }
  }

  const q = search.trim().toLowerCase();
  const filtered = q
    ? requests.filter((r) =>
        `${r.employee.fullName} ${r.employee.empCode} ${r.employee.department?.name ?? ""}`
          .toLowerCase()
          .includes(q)
      )
    : requests;

  return (
    <div className="space-y-4">
      <OvertimePlans />
      <div hidden={failed} className={failed ? "hidden" : "phone-metrics grid grid-cols-1 sm:grid-cols-3 gap-3.5"}>
        <Card>
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs font-medium text-slate-500">Pending Overtime Requests</p>
              <p className="text-2xl font-bold text-amber-700 mt-1">
                {summary.pendingCount}
              </p>
            </div>
            <div className="rounded-lg bg-amber-50 p-2 text-amber-700">
              <Timer className="h-4 w-4" />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs font-medium text-slate-500">Pending Overtime Hours</p>
              <p className="text-2xl font-bold text-slate-900 mt-1">
                {(summary.pendingMinutes / 60).toFixed(1)}h
              </p>
            </div>
            <div className="rounded-lg bg-slate-100 p-2 text-slate-700">
              <Clock className="h-4 w-4" />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs font-medium text-slate-500">Approved Overtime Hours</p>
              <p className="text-2xl font-bold text-emerald-700 mt-1">
                {(summary.approvedMinutes / 60).toFixed(1)}h ({summary.approvedCount})
              </p>
            </div>
            <div className="rounded-lg bg-emerald-50 p-2 text-emerald-700">
              <CheckCircle2 className="h-4 w-4" />
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <CardTitle className="text-base">Overtime Requests</CardTitle>
            <CardDescription>
              {canApprove ? "Review recorded overtime before payroll runs." : "Review your recorded overtime and decisions."}
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <Input
                placeholder="Search employee..."
                className="pl-8 h-8 w-44 text-xs"
                value={search}
                onChange={(e) => { setSearch(e.target.value); setVisibleCount(10); }}
              />
            </div>
            <Select
              className="w-36 h-8 text-xs"
              aria-label="Overtime status" value={statusFilter}
              disabled={!!busyId} onChange={(e) => { setStatusFilter(e.target.value); setVisibleCount(10); }}
            >
              <option value="PENDING">Pending Approval</option>
              <option value="APPROVED">Approved</option>
              <option value="REJECTED">Rejected</option>
              <option value="ALL">All Overtime</option>
            </Select>
            <Button variant="outline" size="sm" onClick={() => loadOvertime()} aria-label="Refresh overtime requests" disabled={!!busyId || loading} title="Refresh overtime requests">
              <RefreshCw className="h-3.5 w-3.5" />
            </Button>

          </div>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          {loading ? (
            <p className="text-sm text-slate-500 py-4">Loading overtime requests...</p>
          ) : failed ? <p role="alert">Overtime data unavailable. Use Refresh to retry.</p> : filtered.length === 0 ? (
            <p className="text-sm text-slate-500 py-4">
              No overtime requests found for the selected filter.
            </p>
          ) : (
            <Table className="phone-records">
              <TableHeader>
                <TableRow>
                  <TableHead>Employee</TableHead>
                  <TableHead>Date</TableHead>
                  <TableHead>Shift</TableHead>
                  <TableHead>Estimated OT start</TableHead>
                  <TableHead>Check-out</TableHead>
                  <TableHead>Worked / OT</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.slice(0, visibleCount).map((r) => {
                  const otStartedAt =
                    r.checkOutAt && r.overtimeMinutes > 0
                      ? new Date(new Date(r.checkOutAt).getTime() - r.overtimeMinutes * 60_000)
                      : null;
                  return (
                    <TableRow key={r.id}>
                      <TableCell data-label="Employee">
                        <p className="font-medium text-slate-900">{r.employee.fullName}</p>
                        <p className="text-xs text-slate-500">
                          {r.employee.empCode} &bull; {r.employee.empGroup} (
                          {r.employee.employmentType})
                        </p>
                      </TableCell>
                      <TableCell data-label="Date" className="text-xs whitespace-nowrap">
                        <p className="font-medium text-slate-800">{formatDateIN(r.date)}</p>
                      </TableCell>
                      <TableCell data-label="Shift" className="text-xs whitespace-nowrap">
                        <p className="font-medium text-slate-900">
                          {r.shift?.name ?? "No shift assigned"}
                        </p>
                        {r.shift && (
                          <p className="text-slate-500">
                            {formatHHMM12h(r.shift.startTime)} &ndash; {formatHHMM12h(r.shift.endTime)}
                            {r.shift.fullDayHours ? ` • ${r.shift.fullDayHours}h` : ""}
                          </p>
                        )}
                      </TableCell>
                      <TableCell data-label="Estimated OT start" className="text-xs whitespace-nowrap">
                        <p className="font-semibold text-amber-700">
                          {otStartedAt ? formatTimeIN(otStartedAt) : "—"}
                        </p>
                        <p className="text-[11px] text-slate-500">Estimated OT start</p>
                      </TableCell>
                      <TableCell data-label="Check-out" className="text-xs whitespace-nowrap">
                        <p className="font-semibold text-slate-900">
                          {formatTimeIN(r.checkOutAt)}
                        </p>
                        <p className="text-[11px] text-slate-500">Check-out</p>
                      </TableCell>
                      <TableCell data-label="Worked / OT" className="text-xs whitespace-nowrap">
                        <p>
                          {(r.workMinutes / 60).toFixed(1)}h worked
                          {r.checkInAt ? ` (${formatTimeIN(r.checkInAt)})` : ""}
                        </p>
                        <Badge variant="warning" className="mt-0.5">
                          +{(r.overtimeMinutes / 60).toFixed(1)}h ({r.overtimeMinutes} min OT)
                        </Badge>
                      </TableCell>
                      <TableCell data-label="Status">
                        <Badge variant={r.overtimeApproved ? "success" : "warning"}>
                          {r.rejected ? "REJECTED" : r.overtimeApproved ? "APPROVED" : "PENDING"}
                        </Badge>
                      </TableCell>
                      <TableCell data-label="Action">
                        {canApprove && r.canReview && !r.overtimeApproved && !r.rejected ? (
                          <div className="flex gap-1.5">
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busyId !== null}
                              onClick={() => void decideOvertime(r, "APPROVE")}
                            >
                              <Check className="h-3.5 w-3.5 text-emerald-600" /> Approve
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busyId !== null}
                              onClick={() => void decideOvertime(r, "REJECT")}
                            >
                              <X className="h-3.5 w-3.5 text-red-600" /> Reject
                            </Button>
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400">
                            {r.overtimeApproved ? "Approved for payroll" : "—"}
                          </span>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
          {!loading && !failed && filtered.length > visibleCount && (
            <Button variant="outline" className="mt-3 w-full" onClick={() => setVisibleCount(count => count + 10)}>
              Show more ({visibleCount} of {filtered.length})
            </Button>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
