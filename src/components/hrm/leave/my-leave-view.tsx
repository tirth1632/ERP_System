"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ApprovalStatus } from "@prisma/client";
import {
  AlertTriangle,
  CalendarPlus,
  CheckCircle2,
  Clock,
  FileText,
  History,
  Info,
  Loader2,
  Sparkles,
  Upload,
  XCircle,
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
import { Textarea } from "@/components/ui/textarea";
import type {
  LeaveRequestItem,
  LeaveWorkspacePayload,
} from "@/components/hrm/leave/leave-types";

interface PreviewResponse {
  valid: boolean;
  errors: string[];
  warnings: string[];
  staffingWarning: string | null;
  breakdown: {
    calendarDays: number;
    workingDays: number;
    sandwichDays: number;
    totalDeductibleDays: number;
    isHalfDay: boolean;
    halfDaySession: string | null;
    days: Array<{
      date: string;
      dayPart: string;
      dayValue: number;
      isCounted: boolean;
      nonCountedReason: string | null;
      holidayName: string | null;
    }>;
  };
  balance: {
    before: number;
    paidDays: number;
    lopDays: number;
    after: number;
    autoConvertedToLop: boolean;
  };
  teamOverlaps: Array<{
    id: string;
    fullName: string;
    empCode: string;
    fromDate: string;
    toDate: string;
    status: string;
  }>;
  routing: {
    requiresHrApproval: boolean;
    escalationReasons: string[];
    initialStage: string;
  };
}

const STATUS_BADGE: Record<ApprovalStatus, string> = {
  PENDING: "bg-amber-50 text-amber-800 border-amber-200",
  APPROVED: "bg-emerald-50 text-emerald-800 border-emerald-200",
  REJECTED: "bg-red-50 text-red-700 border-red-200",
  CANCELLED: "bg-slate-100 text-slate-600 border-slate-200",
};

export function MyLeaveView({
  workspace,
  actorEmployeeId,
  onReload,
}: {
  workspace: LeaveWorkspacePayload;
  actorEmployeeId: string | null;
  onReload: () => Promise<void>;
}) {
  const todayIso = new Date().toISOString().slice(0, 10);
  const [applyOpen, setApplyOpen] = useState(false);
  const [policyCode, setPolicyCode] = useState("CASUAL");
  const [fromDate, setFromDate] = useState(todayIso);
  const [toDate, setToDate] = useState(todayIso);
  const [fromDayPart, setFromDayPart] = useState<"FULL" | "FIRST_HALF" | "SECOND_HALF">("FULL");
  const [toDayPart, setToDayPart] = useState<"FULL" | "FIRST_HALF" | "SECOND_HALF">("FULL");
  const [reason, setReason] = useState("");
  const [attachmentBase64, setAttachmentBase64] = useState<string | null>(null);
  const [attachmentName, setAttachmentName] = useState<string | null>(null);
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [cancelTarget, setCancelTarget] = useState<LeaveRequestItem | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);
  const [showLedger, setShowLedger] = useState(false);

  const activePolicies = workspace.policies.filter((p) => p.isActive);
  const selectedPolicy = activePolicies.find((p) => p.code === policyCode) ?? activePolicies[0];
  const isSingleDay = fromDate === toDate;

  // Live preview call whenever Apply Leave modal inputs change
  useEffect(() => {
    if (!applyOpen || !actorEmployeeId || !selectedPolicy) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      setPreviewLoading(true);
      try {
        const res = await fetch("/api/hrm/leave", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "PREVIEW",
            policyCode: selectedPolicy.code,
            fromDate,
            toDate,
            fromDayPart: selectedPolicy.allowHalfDay ? fromDayPart : "FULL",
            toDayPart: isSingleDay
              ? selectedPolicy.allowHalfDay
                ? fromDayPart
                : "FULL"
              : selectedPolicy.allowHalfDay
              ? toDayPart
              : "FULL",
            hasAttachment: Boolean(attachmentBase64 || attachmentName),
          }),
        });
        const data = await res.json();
        if (!cancelled && res.ok && data.preview) {
          setPreview(data.preview);
        }
      } finally {
        if (!cancelled) setPreviewLoading(false);
      }
    }, 220);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    applyOpen,
    actorEmployeeId,
    selectedPolicy,
    fromDate,
    toDate,
    fromDayPart,
    toDayPart,
    isSingleDay,
    attachmentBase64,
    attachmentName,
  ]);

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) {
      setAttachmentBase64(null);
      setAttachmentName(null);
      return;
    }
    if (file.size > 3 * 1024 * 1024) {
      toast.error("File size exceeds 3 MB limit");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setAttachmentBase64(String(reader.result || ""));
      setAttachmentName(file.name);
    };
    reader.readAsDataURL(file);
  }

  async function handleSubmitLeave(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedPolicy) return;
    if (reason.trim().length < 3) {
      toast.error("Please enter a valid leave reason.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch("/api/hrm/leave", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "APPLY",
          policyCode: selectedPolicy.code,
          fromDate,
          toDate,
          fromDayPart: selectedPolicy.allowHalfDay ? fromDayPart : "FULL",
          toDayPart: isSingleDay
            ? selectedPolicy.allowHalfDay
              ? fromDayPart
              : "FULL"
            : selectedPolicy.allowHalfDay
            ? toDayPart
            : "FULL",
          reason,
          attachmentBase64,
          attachmentName,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Failed to submit leave request");
        return;
      }
      toast.success("Leave request submitted successfully");
      setApplyOpen(false);
      setReason("");
      setAttachmentBase64(null);
      setAttachmentName(null);
      await onReload();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCancelPending(id: string) {
    setActionBusyId(id);
    try {
      const res = await fetch("/api/hrm/leave", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "CANCEL", id }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Unable to cancel leave");
        return;
      }
      toast.success("Pending leave cancelled and balance released");
      await onReload();
    } finally {
      setActionBusyId(null);
    }
  }

  async function handleRequestApprovedCancel(e: React.FormEvent) {
    e.preventDefault();
    if (!cancelTarget) return;
    setActionBusyId(cancelTarget.id);
    try {
      const res = await fetch("/api/hrm/leave", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "REQUEST_CANCEL",
          id: cancelTarget.id,
          reason: cancelReason,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Failed to request cancellation");
        return;
      }
      toast.success("Cancellation request sent to Manager / HR");
      setCancelTarget(null);
      setCancelReason("");
      await onReload();
    } finally {
      setActionBusyId(null);
    }
  }

  if (!actorEmployeeId) {
    return (
      <Card>
        <CardContent className="p-6 text-sm text-slate-600">
          Your user account is a Super Admin system account without a linked employee profile. Switch to the{" "}
          <strong>Company Leave</strong> view above to manage employee requests, calendar, balances, and policies.
        </CardContent>
      </Card>
    );
  }

  const totalYearlySummary = workspace.myBalances.reduce(
    (acc, b) => {
      acc.opening += b.opening;
      acc.accrued += b.accrued;
      acc.used += b.used;
      acc.pending += b.pending;
      acc.available += b.available;
      return acc;
    },
    { opening: 0, accrued: 0, used: 0, pending: 0, available: 0 }
  );

  return (
    <div className="space-y-4">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-slate-900">
            My Leave Balances &amp; Requests ({workspace.monthLabel ?? workspace.fyYear})
          </h3>
          <p className="text-xs text-slate-500">
            Monthly Leave Cycle ({workspace.fyYear}) &bull; All leave quotas refresh every month
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setShowLedger((s) => !s)}
          >
            <History className="h-3.5 w-3.5" />
            {showLedger ? "Hide Ledger" : "Balance Ledger"}
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => setApplyOpen(true)}
            className="bg-blue-600 hover:bg-blue-700 text-white"
          >
            <CalendarPlus className="h-3.5 w-3.5" />
            Apply Leave
          </Button>
        </div>
      </div>

      {/* Balance Cards per Leave Type */}
      <div className="phone-balances grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3">
        {workspace.myBalances.map((lb) => (
          <Card key={lb.id} className="border-slate-200 overflow-hidden">
            <div className="h-1.5 w-full" style={{ backgroundColor: lb.colorHex }} />
            <CardContent className="p-4 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-xs font-semibold text-slate-800">{lb.policyName}</p>
                  <p className="text-[11px] text-slate-400 font-mono">{lb.policyCode}</p>
                </div>
                <Badge variant="outline" className="text-[10px]">
                  {lb.isPaid ? "Paid" : "Unpaid"}
                </Badge>
              </div>
              <div className="flex items-baseline gap-1.5">
                <span className="text-2xl font-bold text-slate-900">
                  {lb.isPaid ? lb.available : lb.used}
                </span>
                <span className="text-xs text-slate-500">
                  {lb.isPaid ? "days left this month" : "LOP days this month"}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1 border-t border-slate-100 pt-2 text-[11px]">
                <div>
                  <p className="text-slate-400">Monthly</p>
                  <p className="font-semibold text-slate-700">
                    {lb.isPaid ? lb.accrued : "Unlimited"}
                  </p>
                </div>
                <div>
                  <p className="text-slate-400">Used</p>
                  <p className="font-semibold text-emerald-700">{lb.used}</p>
                </div>
                <div>
                  <p className="text-slate-400">Pending</p>
                  <p className="font-semibold text-amber-700">{lb.pending}</p>
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Active Comp-off Credits Expiry Strip */}
      {workspace.myCompOffs.length > 0 && (
        <Card className="border-amber-200 bg-amber-50/40">
          <CardContent className="p-3.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-900">
              <Sparkles className="h-4 w-4 text-amber-600" />
              Comp-Off Credits ({workspace.myCompOffs.length})
            </div>
            <div className="flex flex-wrap gap-2">
              {workspace.myCompOffs.map((c) => (
                <Badge
                  key={c.id}
                  variant="outline"
                  className={
                    c.status === "ACTIVE"
                      ? "bg-white border-amber-300 text-amber-900 text-[11px]"
                      : "bg-slate-100 text-slate-500 text-[11px]"
                  }
                >
                  +{c.remainingDays}/{c.days}d &bull; Worked {formatDateIN(c.workedDate)} &bull; Expires{" "}
                  {formatDateIN(c.expiresAt)} ({c.status})
                </Badge>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Optional Monthly Balance Ledger + Summary */}
      {showLedger && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold">
              {workspace.monthLabel ?? workspace.fyYear} Credit &amp; Debit Ledger
            </CardTitle>
            <CardDescription className="text-xs">
              Monthly Total &mdash; Opening/CF: {totalYearlySummary.opening}d &bull; Credited:{" "}
              {totalYearlySummary.accrued}d &bull; Used: {totalYearlySummary.used}d &bull; Pending:{" "}
              {totalYearlySummary.pending}d &bull; Available: {totalYearlySummary.available}d
            </CardDescription>
          </CardHeader>
          <CardContent>
            {workspace.myLedger.length === 0 ? (
              <p className="text-xs text-slate-500">No ledger entries recorded yet for {workspace.monthLabel ?? workspace.fyYear}.</p>
            ) : (
              <div className="space-y-2 max-h-64 overflow-y-auto">
                {workspace.myLedger.map((entry) => (
                  <div
                    key={entry.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-100 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <Badge variant="outline" className="text-[10px]">
                          {entry.entryType}
                        </Badge>
                        <span className="font-semibold text-slate-800">
                          {entry.policy?.name || entry.policyCode}
                        </span>
                        <span className="text-slate-400">{formatDateTimeIN(entry.createdAt)}</span>
                      </div>
                      <p className="text-slate-600 mt-0.5 truncate">{entry.reason}</p>
                    </div>
                    <div className="text-right shrink-0">
                      <span
                        className={`font-bold ${
                          entry.days >= 0 ? "text-emerald-700" : "text-red-600"
                        }`}
                      >
                        {entry.days >= 0 ? `+${entry.days}` : entry.days} d
                      </span>
                      <p className="text-[10px] text-slate-400">Bal: {entry.balanceAfter}d</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* My Requests & Timeline */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">My Leave Requests &amp; History</CardTitle>
          <CardDescription>
            Track manager/HR approval stages, half-day details, and cancellation requests.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {workspace.myRequests.length === 0 ? (
            <p className="text-sm text-slate-500 py-6 text-center">
              No leave requests submitted yet.
            </p>
          ) : (
            workspace.myRequests.map((req) => {
              const isFutureApproved =
                req.status === ApprovalStatus.APPROVED && req.fromDate >= todayIso;
              return (
                <div
                  key={req.id}
                  className="rounded-xl border border-slate-200 p-4 space-y-2.5 bg-white"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className="h-2.5 w-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: req.policy.colorHex }}
                        />
                        <span className="text-sm font-bold text-slate-900">
                          {req.policy.name}
                        </span>
                        <Badge variant="outline" className={STATUS_BADGE[req.status]}>
                          {req.status}
                        </Badge>
                        {req.isHalfDay && (
                          <Badge variant="info" className="text-[10px]">
                            0.5 Day ({req.halfDaySession === "FIRST_HALF" ? "1st Half" : "2nd Half"})
                          </Badge>
                        )}
                        {req.lopDays > 0 && (
                          <Badge variant="outline" className="bg-rose-50 text-rose-700 border-rose-200 text-[10px]">
                            {req.lopDays}d LOP
                          </Badge>
                        )}
                        {req.cancellationStatus === "PENDING_CANCELLATION" && (
                          <Badge variant="outline" className="bg-orange-50 text-orange-800 border-orange-200 text-[10px]">
                            Cancellation Pending
                          </Badge>
                        )}
                      </div>
                      <p className="text-xs text-slate-700">
                        <strong>
                          {formatDateIN(req.fromDate)}
                          {req.fromDate !== req.toDate ? ` → ${formatDateIN(req.toDate)}` : ""}
                        </strong>{" "}
                        &bull; {req.days} deductible day(s) ({req.calendarDays} calendar)
                      </p>
                      <p className="text-xs text-slate-600">{req.reason}</p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {req.attachmentUrl && (
                        <a
                          href={req.attachmentUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-blue-600 hover:bg-slate-50"
                        >
                          <FileText className="h-3.5 w-3.5" /> Attachment
                        </a>
                      )}
                      {req.status === ApprovalStatus.PENDING && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={actionBusyId === req.id}
                          onClick={() => handleCancelPending(req.id)}
                          className="text-xs text-red-600 border-red-200 hover:bg-red-50"
                        >
                          <XCircle className="h-3.5 w-3.5" />
                          Cancel Request
                        </Button>
                      )}
                      {isFutureApproved && req.cancellationStatus !== "PENDING_CANCELLATION" && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => setCancelTarget(req)}
                          className="text-xs"
                        >
                          Request Cancellation
                        </Button>
                      )}
                    </div>
                  </div>

                  {/* Approval Timeline */}
                  <div className="flex flex-wrap items-center gap-3 rounded-lg bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
                    <span className="inline-flex items-center gap-1 font-medium text-slate-800">
                      <Clock className="h-3 w-3 text-slate-500" />
                      Applied {formatDateTimeIN(req.createdAt)}
                    </span>
                    <span>&rarr;</span>
                    <span
                      className={
                        req.approvalStage === "MANAGER_PENDING"
                          ? "font-semibold text-amber-700"
                          : "font-medium text-slate-700"
                      }
                    >
                      {req.managerApprovedAt
                        ? `Manager Approved (${formatDateIN(req.managerApprovedAt)})`
                        : req.approvalStage === "MANAGER_PENDING"
                        ? "Awaiting Manager"
                        : "Escalated / Skipped"}
                    </span>
                    {req.requiresHrApproval && (
                      <>
                        <span>&rarr;</span>
                        <span
                          className={
                            req.approvalStage === "HR_PENDING"
                              ? "font-semibold text-blue-700"
                              : "font-medium text-slate-700"
                          }
                        >
                          {req.approvalStage === "HR_PENDING"
                            ? `Awaiting HR (${req.escalationReason || "Escalated"})`
                            : "HR Reviewed"}
                        </span>
                      </>
                    )}
                    {req.reviewedAt && (
                      <>
                        <span>&rarr;</span>
                        <span
                          className={`inline-flex items-center gap-1 font-semibold ${
                            req.status === ApprovalStatus.APPROVED
                              ? "text-emerald-700"
                              : "text-red-700"
                          }`}
                        >
                          <CheckCircle2 className="h-3 w-3" />
                          {req.status} by {req.approver?.fullName || "HR Admin"} (
                          {formatDateIN(req.reviewedAt)})
                          {req.approverComment ? ` — "${req.approverComment}"` : ""}
                        </span>
                      </>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </CardContent>
      </Card>

      {/* Apply Leave Modal */}
      <Dialog open={applyOpen} onOpenChange={setApplyOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Apply for Leave</DialogTitle>
            <DialogDescription>
              Live preview computes whole working days, holidays, weekly offs &amp; team overlaps.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSubmitLeave} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <Label>Leave Type</Label>
                <Select
                  value={policyCode}
                  onChange={(e) => {
                    setPolicyCode(e.target.value);
                    setFromDayPart("FULL");
                    setToDayPart("FULL");
                  }}
                >
                  {activePolicies.map((p) => (
                    <option key={p.id} value={p.code}>
                      {p.name} ({p.isPaid ? "Paid" : "Unpaid • Unlimited / Salary Cut"} &bull; Full Day)
                    </option>
                  ))}
                </Select>
              </div>

              <div>
                <Label>From Date</Label>
                <Input
                  type="date"
                  value={fromDate}
                  onChange={(e) => {
                    setFromDate(e.target.value);
                    if (e.target.value > toDate) setToDate(e.target.value);
                  }}
                  required
                />
              </div>
              <div>
                <Label>To Date</Label>
                <Input
                  type="date"
                  value={toDate}
                  min={fromDate}
                  onChange={(e) => setToDate(e.target.value)}
                  required
                />
              </div>

              {selectedPolicy?.allowHalfDay && (
                <>
                  <div>
                    <Label>{isSingleDay ? "Day Duration" : "Start Date Day Part"}</Label>
                    <Select
                      value={fromDayPart}
                      onChange={(e) =>
                        setFromDayPart(e.target.value as "FULL" | "FIRST_HALF" | "SECOND_HALF")
                      }
                    >
                      <option value="FULL">Full Day (1.0)</option>
                      {isSingleDay && <option value="FIRST_HALF">First Half (0.5)</option>}
                      <option value="SECOND_HALF">Second Half (0.5)</option>
                    </Select>
                  </div>
                  {!isSingleDay && (
                    <div>
                      <Label>End Date Day Part</Label>
                      <Select
                        value={toDayPart}
                        onChange={(e) =>
                          setToDayPart(e.target.value as "FULL" | "FIRST_HALF" | "SECOND_HALF")
                        }
                      >
                        <option value="FULL">Full Day (1.0)</option>
                        <option value="FIRST_HALF">First Half (0.5)</option>
                      </Select>
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Live Calculation Preview Card */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-800 flex items-center gap-1.5">
                  <Info className="h-3.5 w-3.5 text-blue-600" />
                  Live Deduction &amp; Eligibility Preview
                </span>
                {previewLoading && <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-600" />}
              </div>

              {preview && (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <div className="rounded-lg bg-white p-2 border border-slate-100">
                      <p className="text-[10px] text-slate-400">Deductible Days</p>
                      <p className="text-base font-bold text-slate-900">
                        {preview.breakdown.totalDeductibleDays} d
                      </p>
                      <p className="text-[10px] text-slate-500">
                        of {preview.breakdown.calendarDays} calendar
                      </p>
                    </div>
                    <div className="rounded-lg bg-white p-2 border border-slate-100">
                      <p className="text-[10px] text-slate-400">
                        {selectedPolicy?.isPaid ? "Balance Before" : "Monthly Limit"}
                      </p>
                      <p className="text-base font-bold text-slate-900">
                        {selectedPolicy?.isPaid ? `${preview.balance.before} d` : "Unlimited"}
                      </p>
                    </div>
                    <div className="rounded-lg bg-white p-2 border border-slate-100">
                      <p className="text-[10px] text-slate-400">
                        {selectedPolicy?.isPaid ? "After Approval" : "Payroll Impact"}
                      </p>
                      <p
                        className={`text-base font-bold ${
                          selectedPolicy?.isPaid ? "text-emerald-700" : "text-amber-700"
                        }`}
                      >
                        {selectedPolicy?.isPaid ? `${preview.balance.after} d` : "Salary Cut"}
                      </p>
                    </div>
                    <div className="rounded-lg bg-white p-2 border border-slate-100">
                      <p className="text-[10px] text-slate-400">Paid / LOP Split</p>
                      <p className="text-sm font-bold text-slate-900">
                        {preview.balance.paidDays}P / {preview.balance.lopDays}L
                      </p>
                    </div>
                  </div>

                  {/* Day-by-day chips */}
                  {preview.breakdown.days.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {preview.breakdown.days.map((d) => (
                        <Badge
                          key={d.date}
                          variant="outline"
                          className={
                            !d.isCounted
                              ? "bg-slate-100 text-slate-500 text-[10px]"
                              : d.nonCountedReason === "SANDWICH_COUNTED"
                              ? "bg-amber-50 text-amber-800 border-amber-200 text-[10px]"
                              : "bg-blue-50 text-blue-800 border-blue-200 text-[10px]"
                          }
                        >
                          {formatDateIN(d.date)}:{" "}
                          {!d.isCounted
                            ? `${d.nonCountedReason === "HOLIDAY" ? d.holidayName || "Holiday" : "Weekly Off"} (0d)`
                            : d.nonCountedReason === "SANDWICH_COUNTED"
                            ? "Sandwich (1d)"
                            : `${d.dayValue}d`}
                        </Badge>
                      ))}
                    </div>
                  )}

                  {preview.errors.map((err) => (
                    <div
                      key={err}
                      className="flex items-start gap-2 rounded-lg bg-red-50 border border-red-200 p-2 text-red-700"
                    >
                      <XCircle className="h-4 w-4 shrink-0 mt-0.5" />
                      <span>{err}</span>
                    </div>
                  ))}

                  {preview.warnings.map((warn) => (
                    <div
                      key={warn}
                      className="flex items-start gap-2 rounded-lg bg-amber-50 border border-amber-200 p-2 text-amber-800"
                    >
                      <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                      <span>{warn}</span>
                    </div>
                  ))}

                  {preview.teamOverlaps.length > 0 && (
                    <p className="text-[11px] text-slate-600">
                      Overlapping team members:{" "}
                      {preview.teamOverlaps
                        .map((o) => `${o.fullName} (${formatDateIN(o.fromDate)}–${formatDateIN(o.toDate)})`)
                        .join(", ")}
                    </p>
                  )}

                  {preview.routing.requiresHrApproval && (
                    <p className="text-[11px] text-blue-700 font-medium">
                      Approval route: Escalates to HR ({preview.routing.escalationReasons.join(", ")})
                    </p>
                  )}
                </>
              )}
            </div>

            <div>
              <Label>Reason</Label>
              <Textarea
                rows={3}
                placeholder="Explain your leave reason..."
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                required
              />
            </div>

            <div>
              <Label className="flex items-center gap-1.5">
                <Upload className="h-3.5 w-3.5" />
                Supporting Document (PDF / Image, max 3 MB)
                {selectedPolicy &&
                  (selectedPolicy.requiresDocument ||
                    (selectedPolicy.documentRequiredAfterDays > 0 &&
                      (preview?.breakdown.totalDeductibleDays ?? 0) >
                        selectedPolicy.documentRequiredAfterDays)) && (
                    <span className="text-red-600 font-semibold">* Required</span>
                  )}
              </Label>
              <Input
                type="file"
                accept=".pdf,.png,.jpg,.jpeg,.webp"
                onChange={handleFileChange}
              />
              {attachmentName && (
                <p className="text-[11px] text-emerald-700 mt-1">Attached: {attachmentName}</p>
              )}
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setApplyOpen(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={submitting || (preview !== null && !preview.valid)}
                className="bg-blue-600 hover:bg-blue-700 text-white"
              >
                {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Submit Leave Request
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Request Cancellation Dialog for Approved Future Leave */}
      <Dialog
        open={Boolean(cancelTarget)}
        onOpenChange={(o) => {
          if (!o) {
            setCancelTarget(null);
            setCancelReason("");
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Request Cancellation of Approved Leave</DialogTitle>
            <DialogDescription>
              Once approved by your manager or HR, your leave balance will be restored and attendance reverted.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleRequestApprovedCancel} className="space-y-3">
            <div>
              <Label>Cancellation Reason</Label>
              <Textarea
                rows={3}
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="Reason for cancelling approved future leave..."
                required
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCancelTarget(null)}>
                Close
              </Button>
              <Button type="submit" disabled={Boolean(actionBusyId)}>
                Submit Cancellation Request
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
