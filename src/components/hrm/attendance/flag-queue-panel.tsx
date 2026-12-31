"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useHrmLiveRefresh } from "@/lib/hrm-live-sync";
import { toast } from "sonner";
import {
  BarChart3,
  Check,
  ChevronDown,
  Filter,
  Info,
  Play,
  ShieldAlert,
  ShieldCheck,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDateTimeIN } from "@/lib/utils";

interface FlagItem {
  id: string;
  punchId: string | null;
  attendanceRecordId: string | null;
  employeeId: string;
  code: string;
  group: "FACE" | "LOCATION" | "TIME_SHIFT" | "POLICY" | "DEVICE";
  severity: "HIGH" | "MEDIUM" | "LOW";
  status: "OPEN" | "APPROVED" | "REJECTED" | "AUTO_RESOLVED" | "INFO";
  evidence: {
    summary?: string;
    advisoryLabel?: string;
    measured?: Record<string, string | number | boolean | null>;
    thresholds?: Record<string, string | number | boolean | null>;
  };
  reasonCode: string | null;
  comment: string | null;
  createdAt: string;
  resolvedAt: string | null;
  employee: {
    id: string;
    empCode: string;
    fullName: string;
    designation: string;
    department?: { name: string } | null;
    workLocation?: { name: string } | null;
  };
  punch: {
    id: string;
    punchType: string;
    serverTimestamp: string;
    gpsAccuracyMeters: number | null;
    address: string | null;
    matchedLocationName: string | null;
    matchedDistanceMeters: number | null;
    faceMatchScore: number | null;
    selfieUrl: string | null;
    deviceId: string | null;
    deviceTrusted: boolean;
    isOfflineSynced: boolean;
  } | null;
  attendanceRecord: {
    id: string;
    date: string;
    status: string;
    needsRegularization: boolean;
    payrollBlocked: boolean;
    overtimeApproved: boolean;
  } | null;
  resolvedBy: { id: string; fullName: string } | null;
}

interface WeeklyReportData {
  days: number;
  totalFlags: number;
  byType: Array<{
    code: string;
    group: string;
    total: number;
    open: number;
    approved: number;
    rejected: number;
    infoOrAuto: number;
    approveRate: number | null;
    rejectRate: number | null;
    tuningSuggestion: string | null;
  }>;
  byEmployee: Array<{
    employeeId: string;
    fullName: string;
    empCode: string;
    total: number;
    high: number;
    medium: number;
    low: number;
  }>;
  byLocation: Array<{
    location: string;
    total: number;
    open: number;
  }>;
}

export function FlagQueuePanel({
  canApprove,
  isHrAdmin,
  onMutate,
}: {
  canApprove: boolean;
  isHrAdmin: boolean;
  onMutate?: () => void;
}) {
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState("OPEN");
  const [groupFilter, setGroupFilter] = useState("ALL");
  const [severityFilter, setSeverityFilter] = useState("ALL");
  const [codeFilter, setCodeFilter] = useState("ALL");
  const [includeLow, setIncludeLow] = useState(false);

  const [flags, setFlags] = useState<FlagItem[]>([]);
  const [lowInfoFlags, setLowInfoFlags] = useState<
    Array<{
      id: string;
      code: string;
      status: string;
      createdAt: string;
      evidence: { summary?: string; advisoryLabel?: string };
      employee: { fullName: string; empCode: string };
    }>
  >([]);
  const [reasonCodes, setReasonCodes] = useState<Array<{ code: string; label: string }>>([]);
  const [availableCodes, setAvailableCodes] = useState<
    Array<{ code: string; name: string; group: string }>
  >([]);

  // Resolution modal state
  const [resolvingFlag, setResolvingFlag] = useState<FlagItem | null>(null);
  const [decision, setDecision] = useState<"APPROVE" | "REJECT">("APPROVE");
  const [reasonCode, setReasonCode] = useState("VERIFIED_IN_PERSON");
  const [comment, setComment] = useState("");
  const [submittingResolve, setSubmittingResolve] = useState(false);
  const [approvingId, setApprovingId] = useState<string | null>(null);

  // Weekly report state
  const [reportDays, setReportDays] = useState(7);
  const [report, setReport] = useState<WeeklyReportData | null>(null);
  const [runningJobs, setRunningJobs] = useState(false);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);

  const requestSeq = useRef(0);
  const loadQueueAndReport = useCallback(async (background = false) => {
    const seq = ++requestSeq.current;
    if (!background) setLoading(true);
    try {
      const qParams = new URLSearchParams({
        status: statusFilter,
        group: groupFilter,
        severity: severityFilter,
        code: codeFilter,
        includeLow: String(includeLow),
      });
      const [qRes, rRes] = await Promise.all([
        fetch(`/api/hrm/attendance/flags?${qParams.toString()}`, { cache: "no-store" }),
        fetch(`/api/hrm/attendance/flags/report?days=${reportDays}`, {
          cache: "no-store",
        }),
      ]);
      if (seq !== requestSeq.current) return;
      if (!qRes.ok) throw new Error();
      if (qRes.ok) {
        const d = await qRes.json();
        if (seq !== requestSeq.current) return;
        setFlags(d.flags ?? []);
        setLowInfoFlags(d.lowInfoFlags ?? []);
        setReasonCodes(d.reasonCodes ?? []);
        setAvailableCodes(d.availableCodes ?? []);
      }
      if (rRes.ok) {
        const result = await rRes.json();
        if (seq === requestSeq.current) setReport(result);
      } else {
        setReport(null);
        toast.error("Exception report unavailable");
      }
    } catch {
      if (seq !== requestSeq.current) return;
      setFlags([]); setLowInfoFlags([]); setReport(null);
      toast.error("Unable to load attendance exceptions");
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }, [statusFilter, groupFilter, severityFilter, codeFilter, includeLow, reportDays]);

  useEffect(() => {
    void loadQueueAndReport();
  }, [loadQueueAndReport]);
  useHrmLiveRefresh(() => loadQueueAndReport(true));

  function openResolveModal(flag: FlagItem, nextDecision: "APPROVE" | "REJECT") {
    setResolvingFlag(flag);
    setDecision(nextDecision);
    setReasonCode(
      nextDecision === "APPROVE" ? "VERIFIED_IN_PERSON" : "POLICY_VIOLATION"
    );
    setComment("");
  }

  async function quickApproveFlag(flag: FlagItem) {
    setApprovingId(flag.id);
    const defaultReason =
      flag.code === "OUTSIDE_GEOFENCE" || flag.code === "BORDERLINE_GEOFENCE"
        ? "GPS_DRIFT_CONFIRMED"
        : flag.code === "ODD_HOURS_PUNCH" || flag.code === "OVERTIME_PENDING_APPROVAL"
        ? "APPROVED_SHIFT_CHANGE"
        : flag.code === "SAME_DEVICE_MULTIPLE_EMPLOYEES" || flag.code === "NEW_DEVICE"
        ? "COMPANY_APPROVED_DEVICE"
        : "VERIFIED_IN_PERSON";
    try {
      const res = await fetch("/api/hrm/attendance/flags", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          flagId: flag.id,
          decision: "APPROVE",
          reasonCode: defaultReason,
          comment: "Approved directly from Attendance Flag Queue",
        }),
      });
      const out = await res.json();
      if (!res.ok) {
        toast.error(out.error || "Failed to approve flag");
        return;
      }
      toast.success(`Approved ${flag.code}`);
      await loadQueueAndReport();
      onMutate?.();
    } finally {
      setApprovingId(null);
    }
  }

  async function submitResolution(e: React.FormEvent) {
    e.preventDefault();
    if (!resolvingFlag) return;
    setSubmittingResolve(true);
    try {
      const res = await fetch("/api/hrm/attendance/flags", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          flagId: resolvingFlag.id,
          decision,
          reasonCode,
          comment: comment.trim() || `${decision} (${reasonCode})`,
        }),
      });
      const out = await res.json();
      if (!res.ok) {
        toast.error(out.error || "Failed to resolve flag");
        return;
      }
      toast.success(`Flag ${resolvingFlag.code} ${decision.toLowerCase()}d`);
      setResolvingFlag(null);
      await loadQueueAndReport();
      onMutate?.();
    } finally {
      setSubmittingResolve(false);
    }
  }

  async function trustEmployeeDevice(employeeId: string, deviceId: string) {
    const res = await fetch("/api/hrm/attendance/flags", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "TRUST_DEVICE", employeeId, deviceId }),
    });
    if (!res.ok) {
      toast.error("Failed to trust device");
      return;
    }
    toast.success("Device marked as trusted for employee");
    await loadQueueAndReport();
  }

  async function runShiftEndCheck() {
    setRunningJobs(true);
    try {
      const res = await fetch("/api/hrm/attendance/jobs", { method: "POST" });
      const out = await res.json();
      if (!res.ok) {
        toast.error(out.error || "Failed to run shift-end job");
        return;
      }
      toast.success(
        `End-of-shift scan complete: checked ${out.checkedRecords} open records, flagged ${out.flaggedMissingCheckout} missing check-out(s).`
      );
      await loadQueueAndReport();
      onMutate?.();
    } finally {
      setRunningJobs(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* Main Configurable Flag Queue */}
      <Card>
        <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <CardTitle className="text-base flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-red-600" />
              Attendance Flag Queue
            </CardTitle>
          </div>
          {canApprove && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={runningJobs}
              onClick={runShiftEndCheck}
            >
              <Play className="h-3.5 w-3.5" />
              {runningJobs ? "Scanning..." : "Run End-of-Shift Check"}
            </Button>
          )}
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Filters */}
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2.5">
            <Filter className="h-3.5 w-3.5 text-slate-500 ml-1" />
            <Select
              className="w-36 h-8 text-xs bg-white"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="OPEN">Open Queue</option>
              <option value="APPROVED">Approved</option>
              <option value="REJECTED">Rejected</option>
              <option value="AUTO_RESOLVED">Auto-Resolved</option>
              <option value="INFO">Informational</option>
              <option value="ALL">All Statuses</option>
            </Select>
            <Select
              className="w-36 h-8 text-xs bg-white"
              value={groupFilter}
              onChange={(e) => setGroupFilter(e.target.value)}
            >
              <option value="ALL">All Groups</option>
              <option value="FACE">Face &amp; Identity</option>
              <option value="LOCATION">Location</option>
              <option value="TIME_SHIFT">Time &amp; Shift</option>
              <option value="POLICY">Policy</option>
              <option value="DEVICE">Device &amp; Security</option>
            </Select>
            <Select
              className="w-32 h-8 text-xs bg-white"
              value={severityFilter}
              onChange={(e) => setSeverityFilter(e.target.value)}
            >
              <option value="ALL">All Severities</option>
              <option value="HIGH">High</option>
              <option value="MEDIUM">Medium</option>
              <option value="LOW">Low</option>
            </Select>
            <Select
              className="w-52 h-8 text-xs bg-white"
              value={codeFilter}
              onChange={(e) => setCodeFilter(e.target.value)}
            >
              <option value="ALL">All Flag Codes</option>
              {availableCodes.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.code}
                </option>
              ))}
            </Select>
            <label className="flex items-center gap-1.5 text-xs text-slate-600 ml-auto pr-1 cursor-pointer">
              <input
                type="checkbox"
                checked={includeLow}
                onChange={(e) => setIncludeLow(e.target.checked)}
              />
              Include Low in Open
            </label>
          </div>

          {loading ? (
            <p className="text-sm text-slate-500 py-4">Loading flagged attendance queue...</p>
          ) : flags.length === 0 ? (
            <p className="text-sm text-slate-500 py-4">No flags match the selected filters.</p>
          ) : (
            <Table className="phone-records">
              <TableHeader>
                <TableRow>
                  <TableHead>Employee</TableHead>
                  <TableHead>Rule &amp; Group</TableHead>
                  <TableHead>Severity</TableHead>
                  <TableHead>Evidence (Measured vs Threshold)</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {flags.map((f) => (
                  <TableRow key={f.id}>
                    <TableCell data-label="Employee">
                      <p className="font-medium text-slate-900">{f.employee.fullName}</p>
                      <p className="text-xs text-slate-500">
                        {f.employee.empCode} &bull;{" "}
                        {formatDateTimeIN(f.punch?.serverTimestamp || f.createdAt)}
                      </p>
                      {f.attendanceRecord?.payrollBlocked && (
                        <Badge variant="destructive" className="mt-1">
                          Payroll Blocked
                        </Badge>
                      )}
                      {f.attendanceRecord?.needsRegularization && (
                        <Badge variant="warning" className="mt-1 ml-1">
                          Needs Regularization
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell data-label="Rule & Group">
                      <p className="font-mono text-xs font-semibold text-slate-900">
                        {f.code}
                      </p>
                      <p className="text-[11px] text-slate-500">{f.group}</p>
                    </TableCell>
                    <TableCell data-label="Severity">
                      <Badge
                        variant={
                          f.severity === "HIGH"
                            ? "destructive"
                            : f.severity === "MEDIUM"
                            ? "warning"
                            : "outline"
                        }
                      >
                        {f.severity}
                      </Badge>
                    </TableCell>
                    <TableCell data-label="Evidence" className="text-xs max-w-sm">
                      {f.evidence?.advisoryLabel && (
                        <Badge variant="outline" className="mb-1 mr-1">
                          {f.evidence.advisoryLabel}
                        </Badge>
                      )}
                      <p className="text-slate-800">{f.evidence?.summary || "—"}</p>
                      {f.punch?.selfieUrl && (
                        <a
                          href={f.punch.selfieUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="text-amber-700 underline text-[11px]"
                        >
                          View Selfie
                        </a>
                      )}
                    </TableCell>
                    <TableCell data-label="Status">
                      <Badge
                        variant={
                          f.status === "APPROVED"
                            ? "success"
                            : f.status === "REJECTED"
                            ? "destructive"
                            : f.status === "OPEN"
                            ? "warning"
                            : "outline"
                        }
                      >
                        {f.status}
                      </Badge>
                      {f.reasonCode && (
                        <p className="text-[11px] text-slate-500 mt-0.5">{f.reasonCode}</p>
                      )}
                    </TableCell>
                    <TableCell data-label="Action">
                      <div className="flex flex-wrap gap-1.5">
                        {canApprove && f.status === "OPEN" && (
                          <>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={approvingId === f.id}
                              onClick={() => void quickApproveFlag(f)}
                            >
                              <Check className="h-3.5 w-3.5 text-emerald-600" />
                              {approvingId === f.id ? "Approving..." : "Approve"}
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => openResolveModal(f, "REJECT")}
                            >
                              <X className="h-3.5 w-3.5 text-red-600" /> Reject
                            </Button>
                          </>
                        )}
                        {isHrAdmin &&
                          f.code === "NEW_DEVICE" &&
                          f.punch?.deviceId &&
                          !f.punch.deviceTrusted && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                trustEmployeeDevice(f.employeeId, f.punch!.deviceId!)
                              }
                            >
                              <ShieldCheck className="h-3.5 w-3.5 text-indigo-600" /> Trust
                              Device
                            </Button>
                          )}
                        {f.status !== "OPEN" && f.comment && (
                          <span className="text-xs text-slate-400">{f.comment}</span>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* 1. Weekly / Monthly Flag Summary Report & Threshold Tuning Dropdown */}
      <Card className="overflow-hidden">
        <div
          role="button"
          tabIndex={0}
          aria-expanded={summaryOpen}
          onClick={() => setSummaryOpen((o) => !o)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              setSummaryOpen((o) => !o);
            }
          }}
          className="w-full px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 bg-white hover:bg-slate-50/80 transition-colors cursor-pointer"
        >
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <BarChart3 className="h-4 w-4 text-amber-600 shrink-0" />
              <span className="text-base font-semibold text-slate-900">
                {reportDays === 30 ? "Monthly" : "Weekly"} Flag Summary &amp; Threshold Tuning
              </span>
              <Badge variant="outline" className="text-[10px] bg-slate-50">
                {report?.totalFlags ?? 0} flag(s)
              </Badge>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Flags by type, approve/reject ratio, employee &amp; location distribution.
            </p>
          </div>
          <div
            className="flex items-center gap-2 shrink-0"
            onClick={(e) => e.stopPropagation()}
          >
            <Select
              className="w-32 h-8 text-xs bg-white"
              value={String(reportDays)}
              onChange={(e) => setReportDays(Number(e.target.value))}
            >
              <option value="7">Last 7 Days</option>
              <option value="30">Last 30 Days</option>
            </Select>
            <button
              type="button"
              aria-label="Toggle flag summary"
              onClick={() => setSummaryOpen((o) => !o)}
              className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 cursor-pointer"
            >
              <ChevronDown
                className={`h-4 w-4 transition-transform duration-200 ${
                  summaryOpen ? "rotate-180" : ""
                }`}
              />
            </button>
          </div>
        </div>
        {summaryOpen && (
          <CardContent className="space-y-4 border-t border-slate-100 pt-4">
            {!report || report.byType.length === 0 ? (
              <p className="text-sm text-slate-500">No flags recorded in this period.</p>
            ) : (
              <>
                <Table className="phone-records">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Flag Code</TableHead>
                      <TableHead>Total</TableHead>
                      <TableHead>Open</TableHead>
                      <TableHead>Approved / Rejected</TableHead>
                      <TableHead>Tuning Suggestion</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {report.byType.map((row) => (
                      <TableRow key={row.code}>
                        <TableCell data-label="Flag Code" className="font-mono text-xs font-semibold">
                          {row.code}
                        </TableCell>
                        <TableCell data-label="Total" className="text-xs font-medium">{row.total}</TableCell>
                        <TableCell data-label="Open" className="text-xs">{row.open}</TableCell>
                        <TableCell data-label="Approved / Rejected" className="text-xs">
                          {row.approved} / {row.rejected}
                          {row.approveRate !== null && ` (${row.approveRate}% approved)`}
                        </TableCell>
                        <TableCell data-label="Tuning Suggestion" className="text-xs text-slate-600">
                          {row.tuningSuggestion || "Thresholds balanced"}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  <div className="rounded-lg border border-slate-200 p-3 space-y-1.5">
                    <p className="font-semibold text-slate-700">Top Flagged Employees</p>
                    {report.byEmployee.slice(0, 5).map((e) => (
                      <div key={e.employeeId} className="flex justify-between">
                        <span>
                          {e.fullName} ({e.empCode})
                        </span>
                        <span className="font-mono">
                          {e.total} (H:{e.high} M:{e.medium} L:{e.low})
                        </span>
                      </div>
                    ))}
                  </div>
                  <div className="rounded-lg border border-slate-200 p-3 space-y-1.5">
                    <p className="font-semibold text-slate-700">Flags by Location</p>
                    {report.byLocation.slice(0, 5).map((l) => (
                      <div key={l.location} className="flex justify-between">
                        <span>{l.location}</span>
                        <span className="font-mono">
                          {l.total} total ({l.open} open)
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}
          </CardContent>
        )}
      </Card>

      {/* 2. Recent Informational Badges Dropdown (Placed Last) */}
      <Card className="overflow-hidden">
        <button
          type="button"
          aria-expanded={infoOpen}
          onClick={() => setInfoOpen((o) => !o)}
          className="w-full text-left px-5 py-3.5 flex items-center justify-between gap-2.5 bg-white hover:bg-slate-50/80 transition-colors cursor-pointer"
        >
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <Info className="h-4 w-4 text-slate-500 shrink-0" />
            <span className="text-sm font-semibold text-slate-900">
              Recent Informational &amp; Auto-Resolved Flags (Low Severity — Non-Blocking)
            </span>
            <Badge variant="outline" className="text-[10px] bg-slate-50">
              {lowInfoFlags.length} item(s)
            </Badge>
          </div>
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-slate-200 bg-slate-50 text-slate-600 shrink-0">
            <ChevronDown
              className={`h-4 w-4 transition-transform duration-200 ${
                infoOpen ? "rotate-180" : ""
              }`}
            />
          </span>
        </button>
        {infoOpen && (
          <CardContent className="border-t border-slate-100 pt-3">
            {lowInfoFlags.length === 0 ? (
              <p className="text-xs text-slate-500">No recent informational flags.</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {lowInfoFlags.map((lf) => (
                  <div
                    key={lf.id}
                    className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs flex items-center gap-2"
                    title={lf.evidence?.summary || lf.code}
                  >
                    <Badge variant="outline">{lf.code}</Badge>
                    <span className="font-medium text-slate-800">{lf.employee.fullName}</span>
                    <span className="text-slate-500 max-w-xs truncate">
                      {lf.evidence?.summary}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        )}
      </Card>

      {/* Approve / Reject Modal with Required Reason Code */}
      <Dialog
        open={Boolean(resolvingFlag)}
        onOpenChange={(o) => !o && setResolvingFlag(null)}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {decision === "APPROVE" ? "Approve" : "Reject"} Flag:{" "}
              {resolvingFlag?.code}
            </DialogTitle>
            <DialogDescription>
              {resolvingFlag?.employee.fullName} &bull;{" "}
              {resolvingFlag?.evidence?.summary}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={submitResolution} className="space-y-3">
            <div className="space-y-1">
              <Label>Reason Code *</Label>
              <Select
                value={reasonCode}
                onChange={(e) => setReasonCode(e.target.value)}
                required
              >
                {reasonCodes.map((rc) => (
                  <option key={rc.code} value={rc.code}>
                    {rc.code} — {rc.label}
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-1">
              <Label>Audit Comment *</Label>
              <Input
                required
                minLength={2}
                placeholder="Explain why this flag is approved or rejected..."
                value={comment}
                onChange={(e) => setComment(e.target.value)}
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setResolvingFlag(null)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant={decision === "APPROVE" ? "accent" : "destructive"}
                disabled={submittingResolve}
              >
                {submittingResolve
                  ? "Saving..."
                  : decision === "APPROVE"
                  ? "Confirm Approve"
                  : "Confirm Reject"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
