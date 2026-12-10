"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Check, CheckCircle2, Clock, RefreshCw, Search, Settings2, Timer, X } from "lucide-react";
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
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [requests, setRequests] = useState<OvertimeRequestRow[]>([]);
  const [summary, setSummary] = useState({
    pendingCount: 0,
    pendingMinutes: 0,
    approvedCount: 0,
    approvedMinutes: 0,
  });

  const loadOvertime = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(
        `/api/hrm/attendance/overtime?status=${encodeURIComponent(statusFilter)}`,
        { cache: "no-store" }
      );
      if (res.ok) {
        const data = await res.json();
        setRequests(data.requests ?? []);
        setSummary(
          data.summary ?? {
            pendingCount: 0,
            pendingMinutes: 0,
            approvedCount: 0,
            approvedMinutes: 0,
          }
        );
      }
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    void loadOvertime();
  }, [loadOvertime]);

  useHrmLiveRefresh(() => void loadOvertime(), { ignoreSource: "overtime" });

  async function decideOvertime(
    attendanceRecordId: string,
    decision: "APPROVE" | "REJECT"
  ) {
    setBusyId(attendanceRecordId);
    try {
      const res = await fetch("/api/hrm/attendance/overtime", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ attendanceRecordId, decision }),
      });
      const out = await res.json();
      if (!res.ok) {
        toast.error(out.error || "Failed to update overtime request");
        return;
      }
      toast.success(
        decision === "APPROVE"
          ? "Overtime approved for payroll"
          : "Overtime request rejected"
      );
      await loadOvertime();
      emitHrmLiveUpdate("overtime");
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
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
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
              Approve or reject extra hours worked by eligible Plant and Contract staff before payroll runs.
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <Input
                placeholder="Search employee..."
                className="pl-8 h-8 w-44 text-xs"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <Select
              className="w-36 h-8 text-xs"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="PENDING">Pending Approval</option>
              <option value="APPROVED">Approved</option>
              <option value="ALL">All Overtime</option>
            </Select>
            <Button variant="outline" size="sm" onClick={loadOvertime} title="Refresh overtime requests">
              <RefreshCw className="h-3.5 w-3.5" />
            </Button>
            <Link href="/settings?tab=hrm-attendance">
              <Button variant="outline" size="sm" className="h-8 text-xs gap-1.5">
                <Settings2 className="h-3.5 w-3.5" /> Work Hours Settings
              </Button>
            </Link>
          </div>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          {loading ? (
            <p className="text-sm text-slate-500 py-4">Loading overtime requests...</p>
          ) : filtered.length === 0 ? (
            <p className="text-sm text-slate-500 py-4">
              No overtime requests found for the selected filter.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Employee</TableHead>
                  <TableHead>Date</TableHead>
                  <TableHead>Shift</TableHead>
                  <TableHead>Starting Time</TableHead>
                  <TableHead>Ending Time</TableHead>
                  <TableHead>Worked / OT</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((r) => {
                  const otStartedAt =
                    r.checkOutAt && r.overtimeMinutes > 0
                      ? new Date(new Date(r.checkOutAt).getTime() - r.overtimeMinutes * 60_000)
                      : null;
                  return (
                    <TableRow key={r.id}>
                      <TableCell>
                        <p className="font-medium text-slate-900">{r.employee.fullName}</p>
                        <p className="text-xs text-slate-500">
                          {r.employee.empCode} &bull; {r.employee.empGroup} (
                          {r.employee.employmentType})
                        </p>
                      </TableCell>
                      <TableCell className="text-xs whitespace-nowrap">
                        <p className="font-medium text-slate-800">{formatDateIN(r.date)}</p>
                      </TableCell>
                      <TableCell className="text-xs whitespace-nowrap">
                        <p className="font-medium text-slate-900">
                          {r.shift?.name ?? "Plant Shift"}
                        </p>
                        {r.shift && (
                          <p className="text-slate-500">
                            {formatHHMM12h(r.shift.startTime)} &ndash; {formatHHMM12h(r.shift.endTime)}
                            {r.shift.fullDayHours ? ` • ${r.shift.fullDayHours}h` : ""}
                          </p>
                        )}
                      </TableCell>
                      <TableCell className="text-xs whitespace-nowrap">
                        <p className="font-semibold text-slate-900">
                          {formatTimeIN(r.checkInAt)}
                        </p>
                        {r.shift?.startTime && (
                          <p className="text-[11px] text-slate-500">
                            Shift: {formatHHMM12h(r.shift.startTime)}
                          </p>
                        )}
                      </TableCell>
                      <TableCell className="text-xs whitespace-nowrap">
                        <p className="font-semibold text-slate-900">
                          {formatTimeIN(r.checkOutAt)}
                        </p>
                        {otStartedAt ? (
                          <p className="text-[11px] text-amber-700">
                            OT from {formatTimeIN(otStartedAt)}
                          </p>
                        ) : r.shift?.endTime ? (
                          <p className="text-[11px] text-slate-500">
                            Shift end: {formatHHMM12h(r.shift.endTime)}
                          </p>
                        ) : null}
                      </TableCell>
                      <TableCell className="text-xs whitespace-nowrap">
                        <p>{(r.workMinutes / 60).toFixed(1)}h worked</p>
                        <Badge variant="warning" className="mt-0.5">
                          +{(r.overtimeMinutes / 60).toFixed(1)}h ({r.overtimeMinutes} min OT)
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <Badge variant={r.overtimeApproved ? "success" : "warning"}>
                          {r.overtimeApproved ? "APPROVED" : "PENDING"}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        {canApprove && !r.overtimeApproved ? (
                          <div className="flex gap-1.5">
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busyId === r.id}
                              onClick={() => void decideOvertime(r.id, "APPROVE")}
                            >
                              <Check className="h-3.5 w-3.5 text-emerald-600" /> Approve
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busyId === r.id}
                              onClick={() => void decideOvertime(r.id, "REJECT")}
                            >
                              <X className="h-3.5 w-3.5 text-red-600" /> Reject
                            </Button>
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400">
                            {r.overtimeApproved ? "Included in payroll" : "—"}
                          </span>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
