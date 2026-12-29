"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { ApprovalStatus, HrmRole } from "@prisma/client";
import {
  AlertTriangle,
  CalendarCheck2,
  CalendarClock,
  CheckCircle2,
  ClipboardList,
  Clock,
  Eye,
  FileText,
  Filter,
  Loader2,
  ShieldAlert,
  Users,
  XCircle,
} from "lucide-react";
import { emitHrmLiveUpdate, useHrmLiveRefresh } from "@/lib/hrm-live-sync";
import { formatDateIN, formatDateTimeIN } from "@/lib/utils";
import { LEAVE_REJECTION_REASONS } from "@/modules/hrm/leave/rules";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import type {
  LeaveWorkspacePayload,
  TeamLeaveRequestItem,
} from "@/components/hrm/leave/leave-types";
import { MyLeaveView } from "@/components/hrm/leave/my-leave-view";
import {
  BalancesSubtab,
  PoliciesSubtab,
  TeamCalendarSubtab,
} from "@/components/hrm/leave/company-leave-subtabs";

const STATUS_CHIP: Record<ApprovalStatus, string> = {
  PENDING: "bg-amber-50 text-amber-800 border-amber-200",
  APPROVED: "bg-emerald-50 text-emerald-800 border-emerald-200",
  REJECTED: "bg-red-50 text-red-700 border-red-200",
  CANCELLED: "bg-slate-100 text-slate-600 border-slate-200",
};

export function LeaveManagementView({
  actorEmployeeId,
  actorHrmRole,
  isSuperAdmin,
  initialStatusFilter,
  navSeq,
}: {
  actorEmployeeId: string | null;
  actorHrmRole: HrmRole;
  isSuperAdmin: boolean;
  initialStatusFilter?: string;
  navSeq?: number;
}) {
  const isHr = actorHrmRole === HrmRole.HR_ADMIN || isSuperAdmin;
  const isManager = isHr || actorHrmRole === HrmRole.MANAGER;
  const isAccountant = actorHrmRole === HrmRole.ACCOUNTANT;

  const [mode, setMode] = useState<"company" | "my">(
    isManager || isAccountant ? "company" : "my"
  );
  const [subTab, setSubTab] = useState<string>(isAccountant ? "balances" : "requests");

  const now = new Date(Date.now() + 330 * 60000);
  const [calMonth, setCalMonth] = useState(now.getUTCMonth() + 1);
  const [calYear, setCalYear] = useState(now.getUTCFullYear());
  const [statusFilter, setStatusFilter] = useState<string>(initialStatusFilter || "ALL");

  useEffect(() => {
    if (initialStatusFilter) {
      setMode("company");
      setSubTab(isAccountant ? "balances" : "requests");
      setStatusFilter(initialStatusFilter);
    }
  }, [initialStatusFilter, navSeq, isAccountant]);
  const [policyFilter, setPolicyFilter] = useState<string>("ALL");
  const [deptFilter, setDeptFilter] = useState<string>("");
  const [fromFilter, setFromFilter] = useState<string>("");
  const [toFilter, setToFilter] = useState<string>("");
  const [empSearch, setEmpSearch] = useState<string>("");

  const [workspace, setWorkspace] = useState<LeaveWorkspacePayload | null>(null);
  const [loading, setLoading] = useState(true);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [detailRow, setDetailRow] = useState<TeamLeaveRequestItem | null>(null);
  const [reviewComment, setReviewComment] = useState("");
  const [rejectionCode, setRejectionCode] = useState<string>(LEAVE_REJECTION_REASONS[0].code);
  const [reviewing, setReviewing] = useState(false);

  const latestRequest = useRef(0);
  const [loadFailed, setLoadFailed] = useState(false);
  const invalidRange = subTab === "requests" && !!fromFilter && !!toFilter && fromFilter > toFilter;
  const loadWorkspace = useCallback(async (background = false) => {
    const seq = ++latestRequest.current;
    if (!background) setSelectedIds(new Set());
    setLoadFailed(false);
    if (invalidRange) { setLoading(false); return; }
    if (!background) setLoading(true);
    try {
      const sp = new URLSearchParams({
        month: String(calMonth),
        year: String(calYear),
      });
      if (subTab === "requests") {
        if (statusFilter !== "ALL") sp.set("status", statusFilter);
        if (policyFilter !== "ALL") sp.set("policyCode", policyFilter);
        if (deptFilter) sp.set("departmentId", deptFilter);
        if (fromFilter) sp.set("fromDate", fromFilter);
        if (toFilter) sp.set("toDate", toFilter);
      }

      const res = await fetch(`/api/hrm/leave?${sp.toString()}`, { cache: "no-store" });
      if (!res.ok) throw new Error();
      const data: LeaveWorkspacePayload = await res.json();
      if (seq !== latestRequest.current) return;
      setWorkspace(data);
    } catch {
      if (seq === latestRequest.current) setLoadFailed(true);
    } finally {
      if (seq === latestRequest.current) setLoading(false);
    }
  }, [calMonth, calYear, statusFilter, policyFilter, deptFilter, fromFilter, toFilter, subTab, invalidRange]);

  useEffect(() => {
    loadWorkspace();
  }, [loadWorkspace]);

  useHrmLiveRefresh(() => void loadWorkspace(true), { ignoreSource: "leave" });

  const filteredRequests = useMemo(() => {
    if (!workspace || invalidRange || loadFailed || loading) return [];
    const q = empSearch.trim().toLowerCase();
    return workspace.teamRequests.filter((r) => {
      if (!q) return true;
      return (
        r.employee.fullName.toLowerCase().includes(q) ||
        r.employee.empCode.toLowerCase().includes(q) ||
        r.policy.name.toLowerCase().includes(q)
      );
    });
  }, [workspace, empSearch, invalidRange, loadFailed, loading]);

  async function handleReviewDecision(
    row: TeamLeaveRequestItem,
    decision: "APPROVE" | "REJECT",
    commentOverride?: string
  ) {
    const comment = (commentOverride ?? reviewComment).trim();
    if (decision === "REJECT" && !comment && !rejectionCode) {
      toast.error("Please select a rejection reason or add a comment.");
      return;
    }
    setReviewing(true);
    try {
      const res = await fetch("/api/hrm/leave", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "REVIEW",
          id: row.id,
          decision,
          reasonCode: decision === "REJECT" ? rejectionCode : undefined,
          comment:
            comment ||
            (decision === "APPROVE"
              ? "Approved"
              : LEAVE_REJECTION_REASONS.find((x) => x.code === rejectionCode)?.label || "Rejected"),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Review failed");
        return;
      }
      toast.success(
        data.outcome === "ESCALATED_TO_HR"
          ? "Manager Stage Approved — Escalated to HR"
          : `Leave request ${decision === "APPROVE" ? "approved" : "rejected"}`
      );
      setDetailRow(null);
      setReviewComment("");
      await loadWorkspace();
      emitHrmLiveUpdate("leave");
    } finally {
      setReviewing(false);
    }
  }

  async function handleBulkApprove() {
    const visibleIds = filteredRequests.filter(row => row.canApprove && selectedIds.has(row.id)).map(row => row.id);
    if (!visibleIds.length || reviewing) return;
    setReviewing(true);
    try {
      const res = await fetch("/api/hrm/leave", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "BULK_APPROVE",
          ids: visibleIds,
          comment: "Bulk approved",
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Bulk approve failed");
        return;
      }
      const results = (data.results || []) as Array<{ outcome: string; error?: string }>;
      const okCount = results.filter((r) => r.outcome !== "FAILED").length;
      const failCount = results.length - okCount;
      toast.success(
        `Processed ${okCount} request(s)${failCount > 0 ? `, ${failCount} skipped` : ""}`
      );
      setSelectedIds(new Set());
      await loadWorkspace();
      emitHrmLiveUpdate("leave");
    } finally {
      setReviewing(false);
    }
  }

  async function handleCancelDecision(
    id: string,
    action: "APPROVE_CANCEL" | "REJECT_CANCEL"
  ) {
    setReviewing(true);
    try {
      const res = await fetch("/api/hrm/leave", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, id }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Cancellation update failed");
        return;
      }
      toast.success(
        action === "APPROVE_CANCEL"
          ? "Approved leave cancelled & balance restored"
          : "Cancellation request declined"
      );
      setDetailRow(null);
      await loadWorkspace();
      emitHrmLiveUpdate("leave");
    } finally {
      setReviewing(false);
    }
  }

  if (loading && !workspace) {
    return (
      <Card>
        <CardContent className="p-8 flex items-center justify-center gap-2 text-sm text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading Monthly Leave Management...
        </CardContent>
      </Card>
    );
  }

  if (!workspace || loadFailed) return <div role="alert" className="rounded-lg border p-4">
    Leave data unavailable. <Button variant="outline" onClick={() => void loadWorkspace()}>Retry</Button>
  </div>;

  const approvablePending = filteredRequests.filter((r) => r.canApprove);

  return (
    <div className="space-y-4">
      {(isManager || isAccountant) && actorEmployeeId && (
        <div className="flex items-center justify-end gap-1.5">
          <Button
            type="button"
            size="sm"
            variant={mode === "company" ? "default" : "outline"}
            onClick={() => setMode("company")}
          >
            {isAccountant ? "Payroll LOP & Encashment" : "Company / Team Leave"}
          </Button>
          <Button
            type="button"
            size="sm"
            variant={mode === "my" ? "default" : "outline"}
            onClick={() => setMode("my")}
          >
            My Leave
          </Button>
        </div>
      )}

      {mode === "my" || (!isManager && !isAccountant) ? (
        <MyLeaveView
          workspace={workspace}
          actorEmployeeId={actorEmployeeId}
          onReload={loadWorkspace}
        />
      ) : isAccountant ? (
        <div className="space-y-4">
          <Card className="border-blue-200 bg-blue-50/40">
            <CardContent className="p-4 flex items-center justify-between gap-3 text-xs text-blue-900">
              <span>
                <strong>Accountant Read-Only View:</strong> Inspect month-wise leaves taken, Loss of Pay (LOP) days, and balances.
              </span>
              <Badge variant="info">Read-Only</Badge>
            </CardContent>
          </Card>
          <BalancesSubtab
            workspace={workspace}
            month={calMonth}
            year={calYear}
            onChangeMonth={(m, y) => {
              setCalMonth(m);
              setCalYear(y);
            }}
          />
        </div>
      ) : (
        <div className="space-y-4">
          {/* Company-Wide Summary Cards */}
          <div className="phone-metrics grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <Card className="border-amber-200/80">
              <CardContent className="p-4 flex items-center justify-between">
                <div>
                  <p className="text-xs font-medium text-slate-500">Pending Approvals</p>
                  <p className="text-2xl font-bold text-amber-700 mt-0.5">
                    {workspace.summary.pendingApprovals}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-0.5">Awaiting manager/HR action</p>
                </div>
                <div className="h-9 w-9 rounded-full bg-amber-100 text-amber-700 flex items-center justify-center">
                  <Clock className="h-4 w-4" />
                </div>
              </CardContent>
            </Card>

            <Card className="border-rose-200/80">
              <CardContent className="p-4 flex items-center justify-between">
                <div>
                  <p className="text-xs font-medium text-slate-500">On Leave Today</p>
                  <p className="text-2xl font-bold text-rose-700 mt-0.5">
                    {workspace.summary.onLeaveToday}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-0.5">Approved leave active today</p>
                </div>
                <div className="h-9 w-9 rounded-full bg-rose-100 text-rose-700 flex items-center justify-center">
                  <Users className="h-4 w-4" />
                </div>
              </CardContent>
            </Card>

            <Card className="border-blue-200/80">
              <CardContent className="p-4 flex items-center justify-between">
                <div>
                  <p className="text-xs font-medium text-slate-500">Upcoming This Week</p>
                  <p className="text-2xl font-bold text-blue-700 mt-0.5">
                    {workspace.summary.upcomingThisWeek}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-0.5">Starts in the next 7 days</p>
                </div>
                <div className="h-9 w-9 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center">
                  <CalendarClock className="h-4 w-4" />
                </div>
              </CardContent>
            </Card>

            <Card className="border-emerald-200/80">
              <CardContent className="p-4 flex items-center justify-between">
                <div>
                  <p className="text-xs font-medium text-slate-500">Approved · {String(calMonth).padStart(2, "0")}/{calYear}</p>
                  <p className="text-2xl font-bold text-emerald-700 mt-0.5">
                    {workspace.summary.approvedThisMonth}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-0.5">Synced with attendance</p>
                </div>
                <div className="h-9 w-9 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center">
                  <CalendarCheck2 className="h-4 w-4" />
                </div>
              </CardContent>
            </Card>
          </div>

          {/* 4 Sub-Tabs: Requests | Team Calendar | Balances | Policies */}
          <Tabs value={subTab} onValueChange={setSubTab}>
            <TabsList className="w-full justify-start">
              <TabsTrigger value="requests">Requests</TabsTrigger>
              <TabsTrigger value="calendar">Team Calendar</TabsTrigger>
              <TabsTrigger value="balances">Balances</TabsTrigger>
              {isHr && <TabsTrigger value="policies">Policies</TabsTrigger>}
            </TabsList>

            <TabsContent value="requests" className="space-y-4">
              {/* Filter Bar */}
              <div className="phone-filters flex flex-wrap items-center gap-2.5 rounded-xl border border-slate-200 bg-white p-3.5">
                <Filter className="h-4 w-4 text-slate-400" />
                <Input
                  aria-label="Find employee" placeholder="Employee name / code..."
                  value={empSearch}
                  onChange={(e) => { setEmpSearch(e.target.value); setSelectedIds(new Set()); }}
                  className="w-44"
                />
                <Select
                  aria-label="Leave status" value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="w-36"
                >
                  <option value="ALL">All Statuses</option>
                  <option value="PENDING">Pending</option>
                  <option value="APPROVED">Approved</option>
                  <option value="REJECTED">Rejected</option>
                  <option value="CANCELLED">Cancelled</option>
                </Select>
                <Select
                  aria-label="Leave policy" value={policyFilter}
                  onChange={(e) => setPolicyFilter(e.target.value)}
                  className="w-40"
                >
                  <option value="ALL">All Types</option>
                  {workspace.policies.map((p) => (
                    <option key={p.id} value={p.code}>
                      {p.name}
                    </option>
                  ))}
                </Select>
                <Select
                  aria-label="Leave department" value={deptFilter}
                  onChange={(e) => setDeptFilter(e.target.value)}
                  className="w-44"
                >
                  <option value="">All Departments</option>
                  {workspace.departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </Select>
                <Input
                  type="date"
                  aria-label="Leave from" value={fromFilter}
                  onChange={(e) => setFromFilter(e.target.value)}
                  className="w-36"
                  title="From Date"
                />
                <Input
                  type="date"
                  aria-label="Leave to" value={toFilter}
                  onChange={(e) => setToFilter(e.target.value)}
                  className="w-36"
                  title="To Date"
                />
                {invalidRange && <span role="alert" className="text-sm text-red-700">From date must be on or before the to date.</span>}
                {loading && <span role="status">Updating leave requests…</span>}
                {selectedIds.size > 0 && !loading && !invalidRange && (
                  <Button
                    type="button"
                    size="sm"
                    disabled={reviewing}
                    onClick={handleBulkApprove}
                    className="ml-auto bg-emerald-600 hover:bg-emerald-700 text-white"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Bulk Approve ({selectedIds.size})
                  </Button>
                )}
              </div>

              <Card>
                <CardContent className="p-0 overflow-x-auto">
                  <Table className="phone-records">
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-10">
                          <input
                            type="checkbox" aria-label="Select all pending requests"
                            checked={
                              approvablePending.length > 0 &&
                              approvablePending.every((r) => selectedIds.has(r.id))
                            }
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedIds(new Set(approvablePending.map((r) => r.id)));
                              } else {
                                setSelectedIds(new Set());
                              }
                            }}
                          />
                        </TableHead>
                        <TableHead>Employee</TableHead>
                        <TableHead>Type &amp; Duration</TableHead>
                        <TableHead>Dates</TableHead>
                        <TableHead>Monthly Bal / Warnings</TableHead>
                        <TableHead>Stage &amp; Status</TableHead>
                        <TableHead>Actions</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredRequests.length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={7} className="text-center py-8 text-slate-500">
                            No leave requests match the selected filters.
                          </TableCell>
                        </TableRow>
                      ) : (
                        filteredRequests.map((r) => (
                          <TableRow key={r.id}>
                            <TableCell data-label="Select">
                              {r.canApprove && (
                                <input
                                  type="checkbox" aria-label={`Select request for ${r.employee.fullName}`}
                                  checked={selectedIds.has(r.id)}
                                  onChange={(e) => {
                                    const next = new Set(selectedIds);
                                    if (e.target.checked) next.add(r.id);
                                    else next.delete(r.id);
                                    setSelectedIds(next);
                                  }}
                                />
                              )}
                            </TableCell>
                            <TableCell data-label="Employee">
                              <p className="font-semibold text-slate-900">{r.employee.fullName}</p>
                              <p className="text-[11px] text-slate-500">
                                {r.employee.empCode} &bull; {r.employee.department?.name || "Unassigned"}
                              </p>
                            </TableCell>
                            <TableCell data-label="Type & duration" className="text-xs">
                              <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                                <span
                                  className="h-2.5 w-2.5 rounded-full"
                                  style={{ backgroundColor: r.policy.colorHex }}
                                />
                                {r.policy.name}
                              </div>
                              <p className="text-slate-500">
                                {r.days}d {r.isHalfDay ? `(${r.halfDaySession})` : ""}{" "}
                                {r.lopDays > 0 ? `• ${r.lopDays}d LOP` : ""}
                              </p>
                            </TableCell>
                            <TableCell data-label="Dates" className="text-xs">
                              {formatDateIN(r.fromDate)}
                              {r.fromDate !== r.toDate ? ` → ${formatDateIN(r.toDate)}` : ""}
                            </TableCell>
                            <TableCell data-label="Balance / warnings" className="text-xs space-y-1">
                              <p className="font-medium text-slate-800">
                                Monthly Bal: {r.currentAvailableBalance}d
                              </p>
                              {r.teamOverlaps.length > 0 && (
                                <Badge variant="outline" className="bg-amber-50 text-amber-800 border-amber-200 text-[10px]">
                                  {r.teamOverlaps.length} Team Overlap
                                </Badge>
                              )}
                              {r.isCriticalRole && (
                                <Badge variant="outline" className="bg-purple-50 text-purple-800 border-purple-200 text-[10px]">
                                  Critical Role
                                </Badge>
                              )}
                            </TableCell>
                            <TableCell data-label="Stage & status" className="space-y-1">
                              <Badge variant="outline" className={STATUS_CHIP[r.status]}>
                                {r.status}
                              </Badge>
                              <p className="text-[10px] text-slate-500">{r.approvalStage}</p>
                              {r.cancellationStatus === "PENDING_CANCELLATION" && (
                                <Badge variant="outline" className="bg-orange-50 text-orange-800 border-orange-200 text-[10px]">
                                  Cancel Req
                                </Badge>
                              )}
                            </TableCell>
                            <TableCell data-label="Actions">
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => {
                                  setDetailRow(r);
                                  setReviewComment("");
                                }}
                                className="h-7 px-2.5 text-xs"
                              >
                                <Eye className="h-3.5 w-3.5" /> Inspect
                              </Button>
                            </TableCell>
                          </TableRow>
                        ))
                      )}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="calendar">
              <TeamCalendarSubtab
                workspace={workspace}
                month={calMonth}
                year={calYear}
                onChangeMonth={(m, y) => {
                  setCalMonth(m);
                  setCalYear(y);
                }}
              />
            </TabsContent>

            <TabsContent value="balances">
              <BalancesSubtab
                workspace={workspace}
                month={calMonth}
                year={calYear}
                onChangeMonth={(m, y) => {
                  setCalMonth(m);
                  setCalYear(y);
                }}
              />
            </TabsContent>

            {isHr && (
              <TabsContent value="policies">
                <PoliciesSubtab workspace={workspace} onReload={loadWorkspace} />
              </TabsContent>
            )}
          </Tabs>
        </div>
      )}

      {/* Request Detail + Review Panel Dialog */}
      <Dialog open={Boolean(detailRow)} onOpenChange={(o) => !o && setDetailRow(null)}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          {detailRow && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <ClipboardList className="h-4 w-4 text-blue-600" />
                  {detailRow.employee.fullName} ({detailRow.employee.empCode}) &mdash;{" "}
                  {detailRow.policy.name}
                </DialogTitle>
                <DialogDescription>
                  {detailRow.employee.designation} &bull;{" "}
                  {detailRow.employee.department?.name || "Unassigned"} &bull; Applied{" "}
                  {formatDateTimeIN(detailRow.createdAt)}
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-3 text-xs">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <div className="rounded-lg border border-slate-200 p-2.5">
                    <p className="text-slate-400">Deductible Days</p>
                    <p className="text-base font-bold text-slate-900">{detailRow.days} d</p>
                  </div>
                  <div className="rounded-lg border border-slate-200 p-2.5">
                    <p className="text-slate-400">Current Balance</p>
                    <p className="text-base font-bold text-emerald-700">
                      {detailRow.currentAvailableBalance} d
                    </p>
                  </div>
                  <div className="rounded-lg border border-slate-200 p-2.5">
                    <p className="text-slate-400">Paid / LOP</p>
                    <p className="text-base font-bold text-slate-900">
                      {detailRow.paidDays}P / {detailRow.lopDays}L
                    </p>
                  </div>
                  <div className="rounded-lg border border-slate-200 p-2.5">
                    <p className="text-slate-400">Stage</p>
                    <p className="text-sm font-bold text-slate-900">{detailRow.approvalStage}</p>
                  </div>
                </div>

                <div className="rounded-lg bg-slate-50 border border-slate-200 p-3">
                  <p className="font-semibold text-slate-800">Reason</p>
                  <p className="text-slate-700 mt-0.5">{detailRow.reason}</p>
                  {detailRow.attachmentUrl && (
                    <a
                      href={detailRow.attachmentUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 mt-2 text-blue-600 font-medium hover:underline"
                    >
                      <FileText className="h-3.5 w-3.5" /> View Uploaded Supporting Document
                    </a>
                  )}
                </div>

                {/* Day breakdown */}
                {detailRow.daysBreakdown.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {detailRow.daysBreakdown.map((d) => (
                      <Badge key={d.date} variant="outline" className="text-[10px]">
                        {formatDateIN(d.date)}:{" "}
                        {d.isCounted ? `${d.dayPart} (${d.dayValue}d)` : `${d.nonCountedReason} (0d)`}
                      </Badge>
                    ))}
                  </div>
                )}

                {/* Team Overlaps & Critical-Role Warnings */}
                {detailRow.isCriticalRole && (
                  <div className="flex items-start gap-2 rounded-lg bg-purple-50 border border-purple-200 p-2.5 text-purple-900">
                    <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" />
                    <span>
                      <strong>Critical Role Warning:</strong> {detailRow.employee.fullName} holds role{" "}
                      <strong>{detailRow.employee.designation}</strong>. Verify shift/team coverage before approving.
                    </span>
                  </div>
                )}

                {detailRow.teamOverlaps.length > 0 && (
                  <div className="rounded-lg bg-amber-50 border border-amber-200 p-2.5 text-amber-900 space-y-1">
                    <p className="font-semibold flex items-center gap-1">
                      <AlertTriangle className="h-3.5 w-3.5" />
                      Overlapping Team Members ({detailRow.teamOverlaps.length})
                    </p>
                    {detailRow.teamOverlaps.map((o) => (
                      <p key={o.id}>
                        &bull; {o.fullName} ({o.empCode}): {formatDateIN(o.fromDate)} to{" "}
                        {formatDateIN(o.toDate)} ({o.status})
                      </p>
                    ))}
                  </div>
                )}

                {detailRow.cannotApproveReason && detailRow.status === ApprovalStatus.PENDING && (
                  <div className="rounded-lg bg-slate-100 border border-slate-200 p-2.5 text-slate-700">
                    {detailRow.cannotApproveReason}
                  </div>
                )}

                {/* Cancellation request action */}
                {detailRow.cancellationStatus === "PENDING_CANCELLATION" && (
                  <div className="rounded-lg bg-orange-50 border border-orange-200 p-3 space-y-2">
                    <p className="font-semibold text-orange-900">
                      Employee Requested Cancellation of Approved Leave
                    </p>
                    <p className="text-orange-800">
                      Reason: {detailRow.cancellationReason || "Not provided"}
                    </p>
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        size="sm"
                        disabled={reviewing}
                        onClick={() => handleCancelDecision(detailRow.id, "APPROVE_CANCEL")}
                        className="bg-emerald-600 hover:bg-emerald-700 text-white"
                      >
                        Approve Cancellation &amp; Restore Balance
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={reviewing}
                        onClick={() => handleCancelDecision(detailRow.id, "REJECT_CANCEL")}
                      >
                        Decline Cancellation
                      </Button>
                    </div>
                  </div>
                )}

                {/* Review Form when approvable */}
                {detailRow.canApprove && (
                  <div className="space-y-2.5 border-t border-slate-200 pt-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <Label>Rejection Reason Code (if rejecting)</Label>
                        <Select
                          value={rejectionCode}
                          onChange={(e) => setRejectionCode(e.target.value)}
                        >
                          {LEAVE_REJECTION_REASONS.map((rr) => (
                            <option key={rr.code} value={rr.code}>
                              {rr.label}
                            </option>
                          ))}
                        </Select>
                      </div>
                      <div>
                        <Label>Reviewer Comment (Required on Reject)</Label>
                        <Textarea
                          rows={2}
                          value={reviewComment}
                          onChange={(e) => setReviewComment(e.target.value)}
                          placeholder="Add approval note or rejection reason..."
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setDetailRow(null)}>
                  Close
                </Button>
                {detailRow.canApprove && (
                  <>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={reviewing}
                      onClick={() => handleReviewDecision(detailRow, "REJECT")}
                      className="text-red-600 border-red-200 hover:bg-red-50"
                    >
                      <XCircle className="h-3.5 w-3.5" /> Reject
                    </Button>
                    <Button
                      type="button"
                      disabled={reviewing}
                      onClick={() => handleReviewDecision(detailRow, "APPROVE")}
                      className="bg-emerald-600 hover:bg-emerald-700 text-white"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" /> Approve
                    </Button>
                  </>
                )}
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
