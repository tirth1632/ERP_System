"use client";

import { useCallback, useEffect, useRef, useMemo, useState } from "react";
import { useHrmLiveRefresh } from "@/lib/hrm-live-sync";
import { toast } from "sonner";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  FileText,
  Filter,
  Loader2,
  ShieldAlert,
  Table as TableIcon,
  BarChart3,
  XCircle,
} from "lucide-react";
import {
  ApprovalStatus,
  AttendanceStatus,
  RegularizationRequestType,
} from "@prisma/client";
import { REGULARIZATION_REQUEST_TYPES } from "@/modules/hrm/attendance/regularizations/rules";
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
import { Textarea } from "@/components/ui/textarea";

interface RegularizationPunch {
  id: string;
  punchType: string;
  serverTimestamp: string;
  selfieUrl: string | null;
  address: string | null;
  matchedLocationName: string | null;
  faceMatchScore: number | null;
  outsideGeofence: boolean;
  isFlagged: boolean;
}

export interface DetailedRegularizationRow {
  id: string;
  employeeId: string;
  date: string;
  requestType: RegularizationRequestType;
  requestedCheckIn: string | null;
  requestedCheckOut: string | null;
  requestedStatus: AttendanceStatus;
  originalStatus: AttendanceStatus | null;
  originalCheckIn: string | null;
  originalCheckOut: string | null;
  reason: string;
  attachmentUrl: string | null;
  linkedFlagId: string | null;
  linkedPunchId: string | null;
  status: ApprovalStatus;
  approvalStage: string;
  requiresHrApproval: boolean;
  isOverWindow: boolean;
  isOverCap: boolean;
  escalationReason: string | null;
  escalatedToHrAt: string | null;
  managerApprovedAt: string | null;
  managerComment: string | null;
  approverId: string | null;
  approverComment: string | null;
  rejectionReasonCode: string | null;
  reviewedAt: string | null;
  createdAt: string;
  canApproveThisRow: boolean;
  cannotApproveReason: string | null;
  employee: {
    id: string;
    empCode: string;
    fullName: string;
    designation: string;
    department: { id: string; name: string } | null;
    workLocation: { id: string; name: string } | null;
    reportingManager: { id: string; fullName: string } | null;
  };
  approver: { id: string; fullName: string } | null;
  linkedFlag: {
    id: string;
    code: string;
    severity: string;
    status: string;
  } | null;
  history90d: Array<{
    id: string;
    date: string;
    requestType: RegularizationRequestType;
    status: ApprovalStatus;
    createdAt: string;
  }>;
  attendance: {
    id: string;
    status: AttendanceStatus;
    workMinutes: number;
    overtimeMinutes: number;
    isRegularized: boolean;
    punches: RegularizationPunch[];
  } | null;
}

interface ReportBreakdown {
  total: number;
  byType: Array<{ requestType: string; total: number; pending: number; approved: number; rejected: number }>;
  byEmployee: Array<{
    employeeId: string;
    empCode: string;
    fullName: string;
    total: number;
    pending: number;
    approved: number;
    rejected: number;
  }>;
  byDepartment: Array<{ department: string; total: number; pending: number; approved: number; rejected: number }>;
  byLocation: Array<{ location: string; total: number; pending: number; approved: number; rejected: number }>;
}

interface RegularizationApiResponse {
  regularizations: DetailedRegularizationRow[];
  summary: {
    pendingCount: number;
    approvedThisMonth: number;
    rejectedThisMonth: number;
    avgApprovalHours: number;
  };
  policy: {
    windowDays: number;
    monthlyCap: number;
    autoEscalateDays: number;
  };
  canApprove: boolean;
  rejectionReasons: Array<{ code: string; label: string }>;
  report?: ReportBreakdown;
}

function fmtTimeIst(iso: string | null) {
  if (!iso) return "--";
  return new Date(iso).toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Kolkata",
  });
}

function typeLabel(val: string) {
  return REGULARIZATION_REQUEST_TYPES.find((t) => t.value === val)?.label ?? val;
}

export function RegularizationsTab({
  employees,
  departments = [],
  onUpdated,
}: {
  employees: Array<{ id: string; fullName: string; empCode: string }>;
  departments?: Array<{ id: string; name: string }>;
  onUpdated?: () => void;
}) {
  const [viewMode, setViewMode] = useState<"queue" | "reports">("queue");
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<RegularizationApiResponse | null>(null);

  // Filters
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [fromDate, setFromDate] = useState<string>("");
  const [toDate, setToDate] = useState<string>("");
  const [employeeFilter, setEmployeeFilter] = useState<string>("ALL");
  const [departmentFilter, setDepartmentFilter] = useState<string>("ALL");
  const [typeFilter, setTypeFilter] = useState<string>("ALL");

  // Selection for bulk approve
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);

  // Detail & Reject dialog
  const [detailRow, setDetailRow] = useState<DetailedRegularizationRow | null>(null);
  const [rejectRow, setRejectRow] = useState<DetailedRegularizationRow | null>(null);
  const [rejectCode, setRejectCode] = useState<string>("NO_SUPPORTING_PROOF");
  const [rejectComment, setRejectComment] = useState<string>("");
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);

  const buildQueryString = useCallback(
    (includeReport: boolean) => {
      const sp = new URLSearchParams();
      if (statusFilter !== "ALL") sp.set("status", statusFilter);
      if (fromDate) sp.set("fromDate", fromDate);
      if (toDate) sp.set("toDate", toDate);
      if (employeeFilter !== "ALL") sp.set("employeeId", employeeFilter);
      if (departmentFilter !== "ALL") sp.set("departmentId", departmentFilter);
      if (typeFilter !== "ALL") sp.set("requestType", typeFilter);
      if (includeReport) sp.set("includeReport", "true");
      return sp.toString();
    },
    [statusFilter, fromDate, toDate, employeeFilter, departmentFilter, typeFilter]
  );

  const requestSeq = useRef(0);
  const loadRegularizations = useCallback(async (background = false) => {
    const seq = ++requestSeq.current;
    if (!background) setLoading(true);
    try {
      if (!background) setSelectedIds([]);
      if (fromDate && toDate && fromDate > toDate) {
        setData(null);
        setDetailRow(null);
        return;
      }
      const qs = buildQueryString(true);
      const res = await fetch(`/api/hrm/attendance/regularizations?${qs}`, {
        cache: "no-store",
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        if (seq !== requestSeq.current) return;
        setData(null); setDetailRow(null);
        toast.error(err.error || "Failed to load regularization requests");
        return;
      }
      const payload: RegularizationApiResponse = await res.json();
      if (seq !== requestSeq.current) return;
      setData(payload);
      setSelectedIds(ids => ids.filter(id => payload.regularizations.some(row =>
        row.id === id && row.status === "PENDING" && row.canApproveThisRow)));
      setDetailRow((prev) =>
        prev ? payload.regularizations.find((r) => r.id === prev.id) ?? null : null
      );
    } catch {
      if (seq !== requestSeq.current) return;
      setData(null); setDetailRow(null);
      toast.error("Unable to load attendance corrections");
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }, [buildQueryString, fromDate, toDate]);

  useEffect(() => {
    loadRegularizations();
  }, [loadRegularizations]);
  useHrmLiveRefresh(() => loadRegularizations(true));

  const rows = useMemo(() => data?.regularizations ?? [], [data]);
  const approvableRows = useMemo(
    () => rows.filter((r) => r.status === "PENDING" && r.canApproveThisRow),
    [rows]
  );

  const uniqueEmployees = useMemo(() => {
    const map = new Map<string, { id: string; label: string }>();
    for (const employee of employees) {
      map.set(employee.id, { id: employee.id, label: employee.fullName + " (" + employee.empCode + ")" });
    }
    for (const r of rows) {
      map.set(r.employee.id, {
        id: r.employee.id,
        label: `${r.employee.fullName} (${r.employee.empCode})`,
      });
    }
    return Array.from(map.values()).sort((a, b) => a.label.localeCompare(b.label));
  }, [rows, employees]);

  function toggleRow(id: string) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }

  function toggleSelectAll() {
    if (selectedIds.length === approvableRows.length && approvableRows.length > 0) {
      setSelectedIds([]);
    } else {
      setSelectedIds(approvableRows.map((r) => r.id));
    }
  }

  async function handleApprove(row: DetailedRegularizationRow) {
    setActionBusyId(row.id);
    try {
      const res = await fetch("/api/hrm/attendance/regularizations", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "REVIEW",
          id: row.id,
          decision: "APPROVE",
        }),
      });
      const out = await res.json();
      if (!res.ok) {
        toast.error(out.error || "Approval failed");
        return;
      }
      if (out.outcome === "ESCALATED_TO_HR") {
        toast.success("Manager L1 approved — escalated to HR for final approval.");
      } else {
        toast.success("Regularization approved and attendance updated.");
      }
      await loadRegularizations();
      onUpdated?.();
    } finally {
      setActionBusyId(null);
    }
  }

  async function handleConfirmReject(e: React.FormEvent) {
    e.preventDefault();
    if (!rejectRow) return;
    if (!rejectCode) {
      toast.error("Rejection reason code is required.");
      return;
    }
    setActionBusyId(rejectRow.id);
    try {
      const res = await fetch("/api/hrm/attendance/regularizations", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "REVIEW",
          id: rejectRow.id,
          decision: "REJECT",
          reasonCode: rejectCode,
          comment: rejectComment.trim() || undefined,
        }),
      });
      const out = await res.json();
      if (!res.ok) {
        toast.error(out.error || "Rejection failed");
        return;
      }
      toast.success("Regularization rejected and employee notified.");
      setRejectRow(null);
      setRejectComment("");
      await loadRegularizations();
      onUpdated?.();
    } finally {
      setActionBusyId(null);
    }
  }

  async function handleBulkApprove() {
    if (selectedIds.length === 0) return;
    setBulkBusy(true);
    try {
      const res = await fetch("/api/hrm/attendance/regularizations", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "BULK_APPROVE",
          ids: selectedIds,
        }),
      });
      const out = await res.json();
      if (!res.ok) {
        toast.error(out.error || "Bulk approve failed");
        return;
      }
      const msgParts: string[] = [];
      if (out.approvedCount > 0) msgParts.push(`${out.approvedCount} approved`);
      if (out.escalatedCount > 0) msgParts.push(`${out.escalatedCount} moved to HR`);
      if (out.skipped?.length > 0) {
        msgParts.push(`${out.skipped.length} skipped (${out.skipped[0].reason})`);
      }
      toast.success(msgParts.join(" • ") || "Bulk action processed");
      await loadRegularizations();
      onUpdated?.();
    } finally {
      setBulkBusy(false);
    }
  }

  function handleExportExcel() {
    const qs = buildQueryString(false);
    window.location.href = `/api/hrm/attendance/regularizations/export?${qs}`;
  }

  const summary = data?.summary;
  const policy = data?.policy;
  const report = data?.report;

  return (
    <div className="space-y-4">
      {/* 1. Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <Card className="border-amber-200/70">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-slate-500 font-medium">Pending Requests</p>
              <p className="text-2xl font-bold text-slate-900 mt-0.5">
                {summary?.pendingCount ?? 0}
              </p>
              <p className="text-[11px] text-amber-700 mt-0.5">
                Auto-escalates to HR after {policy?.autoEscalateDays ?? 3}d
              </p>
            </div>
            <div className="h-9 w-9 rounded-full bg-amber-100 flex items-center justify-center text-amber-700">
              <Clock className="h-4 w-4" />
            </div>
          </CardContent>
        </Card>

        <Card className="border-emerald-200/70">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-slate-500 font-medium">Approved This Month</p>
              <p className="text-2xl font-bold text-emerald-700 mt-0.5">
                {summary?.approvedThisMonth ?? 0}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Monthly cap: {policy?.monthlyCap ?? 3}/emp
              </p>
            </div>
            <div className="h-9 w-9 rounded-full bg-emerald-100 flex items-center justify-center text-emerald-700">
              <CheckCircle2 className="h-4 w-4" />
            </div>
          </CardContent>
        </Card>

        <Card className="border-red-200/70">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-slate-500 font-medium">Rejected This Month</p>
              <p className="text-2xl font-bold text-red-700 mt-0.5">
                {summary?.rejectedThisMonth ?? 0}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Window rule: {policy?.windowDays ?? 7} days
              </p>
            </div>
            <div className="h-9 w-9 rounded-full bg-red-100 flex items-center justify-center text-red-700">
              <XCircle className="h-4 w-4" />
            </div>
          </CardContent>
        </Card>

        <Card className="border-blue-200/70">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-slate-500 font-medium">Avg Approval Time</p>
              <p className="text-2xl font-bold text-blue-700 mt-0.5">
                {summary?.avgApprovalHours ?? 0}h
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Submission to final decision
              </p>
            </div>
            <div className="h-9 w-9 rounded-full bg-blue-100 flex items-center justify-center text-blue-700">
              <BarChart3 className="h-4 w-4" />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* 2. Filters & View Toggle */}
      <Card>
        <CardHeader className="pb-3 flex flex-col md:flex-row md:items-center md:justify-between gap-3 space-y-0">
          <div>
            <CardTitle className="text-base flex items-center gap-2">
              <Filter className="h-4 w-4 text-amber-600" />
              Attendance Regularizations
            </CardTitle>
            <CardDescription>
              Two-level approval (Reporting Manager &rarr; HR), payroll lock protection, and full audit history.
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-md border border-slate-200 p-0.5 bg-slate-50">
              <Button
                type="button"
                size="sm"
                variant={viewMode === "queue" ? "default" : "ghost"}
                onClick={() => setViewMode("queue")}
                className="h-7 px-2.5 text-xs gap-1.5"
              >
                <TableIcon className="h-3.5 w-3.5" />
                Requests ({rows.length})
              </Button>
              <Button
                type="button"
                size="sm"
                variant={viewMode === "reports" ? "default" : "ghost"}
                onClick={() => setViewMode("reports")}
                className="h-7 px-2.5 text-xs gap-1.5"
              >
                <BarChart3 className="h-3.5 w-3.5" />
                Reports
              </Button>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={handleExportExcel}
              className="h-8 gap-1.5 text-xs border-emerald-300 text-emerald-800 hover:bg-emerald-50"
            >
              <Download className="h-3.5 w-3.5" />
              Export Excel (.xls)
            </Button>
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-2.5">
            <div className="space-y-1">
              <Label className="text-[11px]">Status</Label>
              <Select
                aria-label="Correction status" value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
              >
                <option value="ALL">All Statuses</option>
                <option value="PENDING">Pending</option>
                <option value="APPROVED">Approved</option>
                <option value="REJECTED">Rejected</option>
                <option value="CANCELLED">Cancelled</option>
              </Select>
            </div>

            <div className="space-y-1">
              <Label className="text-[11px]">Request Type</Label>
              <Select
                aria-label="Correction type" value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value)}
              >
                <option value="ALL">All Types</option>
                {REGULARIZATION_REQUEST_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </Select>
            </div>

            <div className="space-y-1">
              <Label className="text-[11px]">Employee</Label>
              <Select
                aria-label="Correction employee" value={employeeFilter}
                onChange={(e) => setEmployeeFilter(e.target.value)}
              >
                <option value="ALL">All Employees</option>
                {uniqueEmployees.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.label}
                  </option>
                ))}
              </Select>
            </div>

            <div className="space-y-1">
              <Label className="text-[11px]">Department</Label>
              <Select
                aria-label="Correction department" value={departmentFilter}
                onChange={(e) => setDepartmentFilter(e.target.value)}
              >
                <option value="ALL">All Departments</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </Select>
            </div>

            <div className="space-y-1">
              <Label className="text-[11px]">From Date</Label>
              <Input
                type="date"
                aria-label="From date" value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
              />
            </div>

            <div className="space-y-1">
              <Label className="text-[11px]">To Date</Label>
              <Input
                type="date"
                aria-label="To date" value={toDate}
                onChange={(e) => setToDate(e.target.value)}
              />
            </div>
          </div>

          {fromDate && toDate && fromDate > toDate && <p role="alert" className="text-sm text-red-700">From date must be on or before the to date.</p>}
          {viewMode === "queue" ? (
            <>
              {/* Bulk Action Bar */}
              {selectedIds.length > 0 && (
                <div className="flex items-center justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs">
                  <span className="font-medium text-emerald-900">
                    {selectedIds.length} request(s) selected
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setSelectedIds([])}
                      className="h-7 text-xs"
                    >
                      Clear
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      disabled={bulkBusy}
                      onClick={handleBulkApprove}
                      className="h-7 text-xs bg-emerald-600 hover:bg-emerald-700 text-white"
                    >
                      {bulkBusy && <Loader2 className="h-3.5 w-3.5 animate-spin mr-1" />}
                      Bulk Approve Selected
                    </Button>
                  </div>
                </div>
              )}

              {loading ? (
                <div className="h-32 bg-slate-100 rounded-lg animate-pulse" />
              ) : rows.length === 0 ? (
                <p className="text-sm text-slate-500 py-8 text-center">
                  No attendance regularization requests match these filters.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <Table className="phone-records">
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-8">
                          <input
                            type="checkbox"
                            aria-label="Select all approvable requests"
                            checked={
                              approvableRows.length > 0 &&
                              selectedIds.length === approvableRows.length
                            }
                            onChange={toggleSelectAll}
                            disabled={approvableRows.length === 0}
                          />
                        </TableHead>
                        <TableHead>Employee</TableHead>
                        <TableHead>Date &amp; Type</TableHead>
                        <TableHead>Original vs Requested</TableHead>
                        <TableHead>Attachment / Flag</TableHead>
                        <TableHead>Submitted</TableHead>
                        <TableHead>Status &amp; Approver</TableHead>
                        <TableHead className="text-right">Actions</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {rows.map((r) => (
                        <TableRow key={r.id}>
                          <TableCell data-label="Select">
                            <input
                              type="checkbox"
                              aria-label={`Select ${r.employee.fullName}`}
                              checked={selectedIds.includes(r.id)}
                              onChange={() => toggleRow(r.id)}
                              disabled={!(r.status === "PENDING" && r.canApproveThisRow)}
                            />
                          </TableCell>
                          <TableCell data-label="Employee">
                            <p className="font-medium text-slate-900">{r.employee.fullName}</p>
                            <p className="text-[11px] text-slate-500">
                              {r.employee.empCode} &bull; {r.employee.department?.name ?? "Unassigned"}
                            </p>
                          </TableCell>
                          <TableCell data-label="Date & Type">
                            <p className="font-medium text-slate-900">{formatDateIN(r.date)}</p>
                            <Badge variant="outline" className="mt-0.5 text-[10px]">
                              {typeLabel(r.requestType)}
                            </Badge>
                            {(r.isOverWindow || r.isOverCap) && (
                              <div className="flex flex-wrap gap-1 mt-1">
                                {r.isOverWindow && (
                                  <Badge variant="outline" className="text-[10px] border-amber-300 text-amber-800 bg-amber-50">
                                    Over Window
                                  </Badge>
                                )}
                                {r.isOverCap && (
                                  <Badge variant="outline" className="text-[10px] border-purple-300 text-purple-800 bg-purple-50">
                                    Over Monthly Cap
                                  </Badge>
                                )}
                              </div>
                            )}
                          </TableCell>
                          <TableCell data-label="Original vs Requested" className="text-xs">
                            <div className="text-slate-500">
                              Orig: <strong>{r.originalStatus ?? "ABSENT"}</strong> (
                              {fmtTimeIst(r.originalCheckIn)}–{fmtTimeIst(r.originalCheckOut)})
                            </div>
                            <div className="text-slate-900">
                              Req: <strong>{r.requestedStatus}</strong> (
                              {fmtTimeIst(r.requestedCheckIn)}–{fmtTimeIst(r.requestedCheckOut)})
                            </div>
                            <p className="text-[11px] text-slate-500 truncate max-w-[200px]" title={r.reason}>
                              {r.reason}
                            </p>
                          </TableCell>
                          <TableCell data-label="Attachment / Flag" className="text-xs space-y-1">
                            {r.attachmentUrl ? (
                              <a
                                href={r.attachmentUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 text-blue-600 hover:underline"
                              >
                                <FileText className="h-3 w-3" />
                                Proof
                              </a>
                            ) : (
                              <span className="text-slate-400">No file</span>
                            )}
                            {r.linkedFlag && (
                              <div>
                                <Badge variant="outline" className="text-[10px] border-amber-300 text-amber-900 bg-amber-50">
                                  {r.linkedFlag.code} ({r.linkedFlag.status})
                                </Badge>
                              </div>
                            )}
                          </TableCell>
                          <TableCell data-label="Submitted" className="text-xs text-slate-600">
                            <p>{formatDateIN(r.createdAt)}</p>
                            {r.status === "PENDING" && (
                              <p className="text-[11px] text-amber-700 font-medium">
                                {r.approvalStage === "HR_PENDING" ? "Stage: HR" : "Stage: Manager"}
                              </p>
                            )}
                          </TableCell>
                          <TableCell data-label="Status & Approver" className="text-xs">
                            <Badge
                              variant={
                                r.status === "APPROVED"
                                  ? "default"
                                  : r.status === "REJECTED" || r.status === "CANCELLED"
                                  ? "destructive"
                                  : "outline"
                              }
                              className={
                                r.status === "APPROVED"
                                  ? "bg-emerald-100 text-emerald-800 border-emerald-200"
                                  : r.status === "REJECTED"
                                  ? "bg-red-100 text-red-800 border-red-200"
                                  : r.status === "CANCELLED"
                                  ? "bg-slate-100 text-slate-600 border-slate-200"
                                  : "bg-amber-50 text-amber-800 border-amber-200"
                              }
                            >
                              {r.status}
                            </Badge>
                            {r.approver && (
                              <p className="text-[11px] text-slate-500 mt-0.5">
                                By {r.approver.fullName}
                              </p>
                            )}
                            {r.rejectionReasonCode && (
                              <p className="text-[10px] text-red-700 mt-0.5">
                                {r.rejectionReasonCode}
                              </p>
                            )}
                          </TableCell>
                          <TableCell data-label="Actions" className="text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => setDetailRow(r)}
                                className="h-7 px-2 text-xs"
                              >
                                <Eye className="h-3.5 w-3.5" />
                              </Button>
                              {r.status === "PENDING" && (
                                <>
                                  <Button
                                    type="button"
                                    size="sm"
                                    disabled={!r.canApproveThisRow || actionBusyId === r.id}
                                    title={r.cannotApproveReason ?? "Approve regularization"}
                                    onClick={() => handleApprove(r)}
                                    className="h-7 px-2 text-xs bg-emerald-600 hover:bg-emerald-700 text-white"
                                  >
                                    {actionBusyId === r.id ? (
                                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                    ) : (
                                      "Approve"
                                    )}
                                  </Button>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    disabled={!r.canApproveThisRow || actionBusyId === r.id}
                                    title={r.cannotApproveReason ?? "Reject with reason code"}
                                    onClick={() => {
                                      setRejectRow(r);
                                      setRejectCode(
                                        data?.rejectionReasons?.[0]?.code ?? "NO_SUPPORTING_PROOF"
                                      );
                                      setRejectComment("");
                                    }}
                                    className="h-7 px-2 text-xs border-red-200 text-red-700 hover:bg-red-50"
                                  >
                                    Reject
                                  </Button>
                                </>
                              )}
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </>
          ) : (
            /* 3. Reports Breakdown Sub-view */
            <div className="space-y-4">
              {!report ? (
                <p className="text-sm text-slate-500 py-6 text-center">Loading report data...</p>
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <Card className="border-slate-200">
                    <CardHeader className="py-3">
                      <CardTitle className="text-sm">By Request Type</CardTitle>
                    </CardHeader>
                    <CardContent className="p-0">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Type</TableHead>
                            <TableHead className="text-right">Total</TableHead>
                            <TableHead className="text-right">Pend</TableHead>
                            <TableHead className="text-right">Appr</TableHead>
                            <TableHead className="text-right">Rej</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {report.byType.map((row) => (
                            <TableRow key={row.requestType}>
                              <TableCell className="text-xs font-medium">
                                {typeLabel(row.requestType)}
                              </TableCell>
                              <TableCell className="text-xs text-right">{row.total}</TableCell>
                              <TableCell className="text-xs text-right text-amber-700">{row.pending}</TableCell>
                              <TableCell className="text-xs text-right text-emerald-700">{row.approved}</TableCell>
                              <TableCell className="text-xs text-right text-red-700">{row.rejected}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </CardContent>
                  </Card>

                  <Card className="border-slate-200">
                    <CardHeader className="py-3">
                      <CardTitle className="text-sm">By Employee</CardTitle>
                    </CardHeader>
                    <CardContent className="p-0">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Employee</TableHead>
                            <TableHead className="text-right">Total</TableHead>
                            <TableHead className="text-right">Pend</TableHead>
                            <TableHead className="text-right">Appr</TableHead>
                            <TableHead className="text-right">Rej</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {report.byEmployee.map((row) => (
                            <TableRow key={row.employeeId}>
                              <TableCell className="text-xs font-medium">
                                {row.fullName} ({row.empCode})
                              </TableCell>
                              <TableCell className="text-xs text-right">{row.total}</TableCell>
                              <TableCell className="text-xs text-right text-amber-700">{row.pending}</TableCell>
                              <TableCell className="text-xs text-right text-emerald-700">{row.approved}</TableCell>
                              <TableCell className="text-xs text-right text-red-700">{row.rejected}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </CardContent>
                  </Card>

                  <Card className="border-slate-200">
                    <CardHeader className="py-3">
                      <CardTitle className="text-sm">By Department</CardTitle>
                    </CardHeader>
                    <CardContent className="p-0">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Department</TableHead>
                            <TableHead className="text-right">Total</TableHead>
                            <TableHead className="text-right">Pend</TableHead>
                            <TableHead className="text-right">Appr</TableHead>
                            <TableHead className="text-right">Rej</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {report.byDepartment.map((row) => (
                            <TableRow key={row.department}>
                              <TableCell className="text-xs font-medium">{row.department}</TableCell>
                              <TableCell className="text-xs text-right">{row.total}</TableCell>
                              <TableCell className="text-xs text-right text-amber-700">{row.pending}</TableCell>
                              <TableCell className="text-xs text-right text-emerald-700">{row.approved}</TableCell>
                              <TableCell className="text-xs text-right text-red-700">{row.rejected}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </CardContent>
                  </Card>

                  <Card className="border-slate-200">
                    <CardHeader className="py-3">
                      <CardTitle className="text-sm">By Location</CardTitle>
                    </CardHeader>
                    <CardContent className="p-0">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Location</TableHead>
                            <TableHead className="text-right">Total</TableHead>
                            <TableHead className="text-right">Pend</TableHead>
                            <TableHead className="text-right">Appr</TableHead>
                            <TableHead className="text-right">Rej</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {report.byLocation.map((row) => (
                            <TableRow key={row.location}>
                              <TableCell className="text-xs font-medium">{row.location}</TableCell>
                              <TableCell className="text-xs text-right">{row.total}</TableCell>
                              <TableCell className="text-xs text-right text-amber-700">{row.pending}</TableCell>
                              <TableCell className="text-xs text-right text-emerald-700">{row.approved}</TableCell>
                              <TableCell className="text-xs text-right text-red-700">{row.rejected}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </CardContent>
                  </Card>
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* 4. Detail Panel Modal */}
      <Dialog open={Boolean(detailRow)} onOpenChange={(open) => !open && setDetailRow(null)}>
        <DialogContent className="max-w-3xl max-h-[88vh] overflow-y-auto">
          {detailRow && (
            <>
              <DialogHeader>
                <DialogTitle className="flex flex-wrap items-center gap-2">
                  <span>
                    {detailRow.employee.fullName} ({detailRow.employee.empCode})
                  </span>
                  <Badge variant="outline">{typeLabel(detailRow.requestType)}</Badge>
                  <Badge
                    variant={detailRow.status === "APPROVED" ? "default" : "outline"}
                  >
                    {detailRow.status}
                  </Badge>
                </DialogTitle>
                <DialogDescription>
                  Attendance Date: {formatDateIN(detailRow.date)} &bull; Department:{" "}
                  {detailRow.employee.department?.name ?? "Unassigned"} &bull; Reporting Manager:{" "}
                  {detailRow.employee.reportingManager?.fullName ?? "None"}
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-4 text-xs">
                {/* Original vs Requested */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="rounded-lg border border-slate-200 p-3 bg-slate-50/70 space-y-1">
                    <p className="font-semibold text-slate-700">Original Attendance Snapshot</p>
                    <p>Status: <strong>{detailRow.originalStatus ?? "ABSENT"}</strong></p>
                    <p>Check-In: <strong>{fmtTimeIst(detailRow.originalCheckIn)}</strong></p>
                    <p>Check-Out: <strong>{fmtTimeIst(detailRow.originalCheckOut)}</strong></p>
                    <p className="text-[11px] text-slate-500">
                      Original punches are always preserved untouched.
                    </p>
                  </div>
                  <div className="rounded-lg border border-blue-200 p-3 bg-blue-50/50 space-y-1">
                    <p className="font-semibold text-blue-900">Requested Correction</p>
                    <p>Status: <strong>{detailRow.requestedStatus}</strong></p>
                    <p>Check-In: <strong>{fmtTimeIst(detailRow.requestedCheckIn)}</strong></p>
                    <p>Check-Out: <strong>{fmtTimeIst(detailRow.requestedCheckOut)}</strong></p>
                    <p className="text-slate-700 mt-1">Reason: {detailRow.reason}</p>
                    {detailRow.attachmentUrl && (
                      <a
                        href={detailRow.attachmentUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-blue-700 hover:underline pt-1"
                      >
                        <FileText className="h-3.5 w-3.5" />
                        Open Uploaded Attachment
                      </a>
                    )}
                  </div>
                </div>

                {/* Original Punches with Selfie, Location, Face Score */}
                <div className="space-y-2">
                  <p className="font-semibold text-slate-800">Original Punches on {formatDateIN(detailRow.date)}</p>
                  {!(detailRow.attendance?.punches?.length) ? (
                    <p className="text-slate-500 italic">No punches were recorded on this date.</p>
                  ) : (
                    <div className="space-y-2">
                      {detailRow.attendance.punches.map((p) => (
                        <div
                          key={p.id}
                          className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-md border border-slate-200 px-3 py-2"
                        >
                          <div className="space-y-0.5">
                            <p className="font-semibold text-slate-900">
                              {p.punchType} &bull; {formatDateTimeIN(p.serverTimestamp)}
                            </p>
                            <p className="text-slate-500">
                              Location: {p.matchedLocationName || p.address || "Not captured"}
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {p.faceMatchScore !== null && (
                              <Badge variant="outline">
                                Face {Math.round(p.faceMatchScore * 100)}%
                              </Badge>
                            )}
                            {p.outsideGeofence && (
                              <Badge variant="destructive">Outside Geofence</Badge>
                            )}
                            {p.selfieUrl && (
                              <a
                                href={p.selfieUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-0.5 text-[11px] text-blue-600 hover:bg-slate-50"
                              >
                                View Face Scan
                              </a>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Approval Timeline & Comments */}
                <div className="rounded-lg border border-slate-200 p-3 space-y-2">
                  <p className="font-semibold text-slate-800">Approval Timeline &amp; Policy Rules</p>
                  <div className="space-y-1.5 text-[11px]">
                    <div className="flex items-center gap-2">
                      <span className="h-2 w-2 rounded-full bg-emerald-500" />
                      <span>Submitted on {formatDateTimeIN(detailRow.createdAt)}</span>
                    </div>
                    {detailRow.managerApprovedAt && (
                      <div className="flex items-center gap-2">
                        <span className="h-2 w-2 rounded-full bg-emerald-500" />
                        <span>
                          Reporting Manager Approved on {formatDateTimeIN(detailRow.managerApprovedAt)}
                          {detailRow.managerComment ? ` — "${detailRow.managerComment}"` : ""}
                        </span>
                      </div>
                    )}
                    {detailRow.escalatedToHrAt && (
                      <div className="flex items-center gap-2">
                        <span className="h-2 w-2 rounded-full bg-amber-500" />
                        <span>
                          Escalated to HR on {formatDateTimeIN(detailRow.escalatedToHrAt)} (
                          {detailRow.escalationReason || "Policy rule"})
                        </span>
                      </div>
                    )}
                    {detailRow.reviewedAt && (
                      <div className="flex items-center gap-2">
                        <span
                          className={`h-2 w-2 rounded-full ${
                            detailRow.status === "APPROVED" ? "bg-emerald-600" : "bg-red-600"
                          }`}
                        />
                        <span>
                          {detailRow.status} by {detailRow.approver?.fullName ?? "Reviewer"} on{" "}
                          {formatDateTimeIN(detailRow.reviewedAt)}
                          {detailRow.rejectionReasonCode ? ` [${detailRow.rejectionReasonCode}]` : ""}
                          {detailRow.approverComment ? ` — "${detailRow.approverComment}"` : ""}
                        </span>
                      </div>
                    )}
                    {detailRow.status === "PENDING" && (
                      <div className="flex items-center gap-2 text-amber-700 font-medium">
                        <AlertTriangle className="h-3.5 w-3.5" />
                        <span>
                          Awaiting{" "}
                          {detailRow.approvalStage === "HR_PENDING"
                            ? "HR Final Approval"
                            : detailRow.requiresHrApproval
                            ? "L1 Reporting Manager (then HR Approval)"
                            : "Reporting Manager Approval"}
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                {/* 90-day Employee Regularization History */}
                <div className="space-y-1.5">
                  <p className="font-semibold text-slate-800">
                    Employee 90-Day Regularization History ({detailRow.history90d.length})
                  </p>
                  {detailRow.history90d.length === 0 ? (
                    <p className="text-slate-500">No prior requests in the last 90 days.</p>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-40 overflow-y-auto">
                      {detailRow.history90d.map((h) => (
                        <div
                          key={h.id}
                          className="flex items-center justify-between rounded border border-slate-200 px-2.5 py-1 text-[11px]"
                        >
                          <span>
                            {formatDateIN(h.date)} &bull; {typeLabel(h.requestType)}
                          </span>
                          <Badge variant="outline" className="text-[10px]">{h.status}</Badge>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {detailRow.status === "PENDING" && !detailRow.canApproveThisRow && detailRow.cannotApproveReason && (
                  <div className="flex items-center gap-2 rounded border border-red-200 bg-red-50 px-3 py-2 text-red-800">
                    <ShieldAlert className="h-4 w-4 shrink-0" />
                    <span>{detailRow.cannotApproveReason}</span>
                  </div>
                )}
              </div>

              <DialogFooter>
                {detailRow.status === "PENDING" && detailRow.canApproveThisRow && (
                  <>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        setRejectRow(detailRow);
                        setRejectCode(
                          data?.rejectionReasons?.[0]?.code ?? "NO_SUPPORTING_PROOF"
                        );
                        setRejectComment("");
                      }}
                      className="border-red-200 text-red-700 hover:bg-red-50"
                    >
                      Reject
                    </Button>
                    <Button
                      type="button"
                      disabled={actionBusyId === detailRow.id}
                      onClick={() => handleApprove(detailRow)}
                      className="bg-emerald-600 hover:bg-emerald-700 text-white"
                    >
                      Approve Request
                    </Button>
                  </>
                )}
                <Button type="button" variant="outline" onClick={() => setDetailRow(null)}>
                  Close
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* 5. Required Reason Code Rejection Dialog */}
      <Dialog open={Boolean(rejectRow)} onOpenChange={(open) => !open && setRejectRow(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Reject Regularization Request</DialogTitle>
            <DialogDescription>
              Select a required reason code for rejecting {rejectRow?.employee.fullName}&apos;s request on{" "}
              {rejectRow ? formatDateIN(rejectRow.date) : ""}.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleConfirmReject} className="space-y-3">
            <div className="space-y-1">
              <Label>Rejection Reason Code *</Label>
              <Select
                value={rejectCode}
                onChange={(e) => setRejectCode(e.target.value)}
                required
              >
                {(data?.rejectionReasons ?? []).map((rr) => (
                  <option key={rr.code} value={rr.code}>
                    {rr.code} — {rr.label}
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-1">
              <Label>Manager / HR Comment</Label>
              <Textarea
                rows={3}
                value={rejectComment}
                onChange={(e) => setRejectComment(e.target.value)}
                placeholder="Optional detailed feedback for employee..."
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setRejectRow(null)}>
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={Boolean(rejectRow && actionBusyId === rejectRow.id)}
                variant="destructive"
              >
                Confirm Rejection
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
