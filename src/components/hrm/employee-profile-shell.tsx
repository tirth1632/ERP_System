"use client";

import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  Ban,
  Building,
  CalendarCheck2,
  CalendarClock,
  CheckCircle2,
  ChevronRight,
  Clock,
  Edit2,
  FileText,
  Hourglass,
  Loader2,
  Mail,
  MapPin,
  Phone,
  Plus,
  Receipt,
  Send,
  UserCheck,
  Wallet,
  XCircle,
} from "lucide-react";
import { FaceEnrollmentStatus } from "@prisma/client";
import { formatDateIN, formatINR } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { EMP_STATUS_CONFIG, getInitials } from "@/components/hrm/employee-bar-card";
import { FACE_STATUS_BADGE } from "@/components/hrm/face/face-enrollment-flow";
import { MyAttendanceView } from "@/components/hrm/attendance/my-attendance-view";
import { HrmMastersData } from "@/components/hrm/add-employee-wizard";
import {
  EmployeeProfileData,
  ProfilePermissions,
  RecordsTab,
} from "@/components/hrm/tabs/records-tab";
import type { ExpenseWorkspacePayload } from "@/components/hrm/expenses/expense-types";
import {
  emptyDraftLine,
  mapClaimToDraftLines,
  type DraftExpenseLine,
} from "@/components/hrm/expenses/expense-form-helpers";
import { ExpenseClaimFormDialog } from "@/components/hrm/expenses/expense-claim-form-dialog";

export interface ExtendedEmployeeProfile extends EmployeeProfileData {
  faceStatus: FaceEnrollmentStatus;
  orgBranch?: { name: string } | null;
  salaryStructures: Array<{
    id: string;
    effectiveFrom: string;
    isCurrent: boolean;
    basic: number;
    hra: number;
    conveyanceAllowance: number;
    medicalAllowance: number;
    specialAllowance: number;
    otherAllowances: number;
    grossMonthly: number;
    pfApplicable: boolean;
    pfOnFullBasic: boolean;
    esiApplicable: boolean;
    ptApplicable: boolean;
    taxRegime: string;
    tdsMonthly: number;
    otherDeductions: number;
    ctcMonthly: number;
  }>;
  leaveBalances: Array<{
    id: string;
    leaveType: string;
    policyCode?: string;
    fyYear: string;
    monthKey?: string;
    monthlyQuota?: number;
    annualTotal?: number;
    opening?: number;
    accrued?: number;
    allocated: number;
    used: number;
    pending?: number;
    available: number;
    monthAvailable?: number;
    monthUsed?: number;
    monthPending?: number;
    isUnlimited?: boolean;
    policy?: { name: string; colorHex: string; isPaid: boolean } | null;
  }>;
  leaveRequests?: Array<{
    id: string;
    policyCode: string;
    leaveType: string;
    fyYear: string;
    fromDate: string;
    toDate: string;
    fromDayPart: string;
    toDayPart: string;
    calendarDays: number;
    days: number;
    paidDays: number;
    lopDays: number;
    isHalfDay: boolean;
    halfDaySession: string | null;
    reason: string;
    status: "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED";
    approverComment: string | null;
    reviewedAt: string | null;
    createdAt: string;
    policy?: { name: string; colorHex: string; isPaid: boolean; code: string } | null;
    approver?: { fullName: string } | null;
  }>;
  payrollItems?: Array<{
    id: string;
    month: number;
    year: number;
    status: string;
    runType: string;
    grossEarnings: number;
    totalDeductions: number;
    netPay: number;
  }>;
  loansAdvances?: Array<{
    id: string;
    type: string;
    amount: number;
    monthlyEmi: number;
    remainingAmount: number;
    status: string;
  }>;
  attendanceRecords: Array<{
    id: string;
    date: string;
    status: string;
    checkInOutsideGeofence: boolean;
  }>;
  expenseClaims: Array<{
    id: string;
    claimNumber: string;
    title?: string | null;
    category: string;
    amount: number;
    status: string;
    expenseDate: string;
  }>;
}

export function EmployeeProfileShell({
  account,
  canViewAccount,
  initialEmployee,
  initialPermissions,
  masters,
}: {
  initialEmployee: ExtendedEmployeeProfile;
  initialPermissions: ProfilePermissions;
  masters?: HrmMastersData;
  account: boolean;
  canViewAccount: boolean;
}) {
  const [employee, setEmployee] = useState<ExtendedEmployeeProfile>(initialEmployee);
  const [permissions, setPermissions] = useState<ProfilePermissions>(initialPermissions);
  const [activeTab, setActiveTab] = useState(account ? "payroll" : "records");
  const [leaveFilter, setLeaveFilter] = useState<"ALL" | "APPROVED" | "PENDING" | "OTHER">("ALL");

  // Direct Expense Submission state
  const [expWorkspace, setExpWorkspace] = useState<ExpenseWorkspacePayload | null>(null);
  const [loadingExpWs, setLoadingExpWs] = useState(false);
  const [expModalOpen, setExpModalOpen] = useState(false);
  const [expEditingId, setExpEditingId] = useState<string | null>(null);
  const [expTitle, setExpTitle] = useState("");
  const [expPeriodFrom, setExpPeriodFrom] = useState(new Date().toISOString().slice(0, 10));
  const [expPeriodTo, setExpPeriodTo] = useState(new Date().toISOString().slice(0, 10));
  const [expLines, setExpLines] = useState<DraftExpenseLine[]>([emptyDraftLine()]);
  const [expActionId, setExpActionId] = useState<string | null>(null);

  async function refreshProfile(reveal = false) {
    const res = await fetch(`/api/hrm/employees/${employee.id}${reveal ? "?reveal=1" : ""}`, {
      cache: "no-store",
    });
    if (!res.ok) return;
    const data = await res.json();
    if (data.employee) {
      setEmployee(data.employee);
      setPermissions(data.permissions);
    }
  }

  async function ensureExpenseWorkspace(): Promise<ExpenseWorkspacePayload | null> {
    if (expWorkspace) return expWorkspace;
    setLoadingExpWs(true);
    try {
      const res = await fetch(`/api/hrm/expenses?employeeId=${employee.id}`, { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Unable to load expense form data");
      setExpWorkspace(json as ExpenseWorkspacePayload);
      return json as ExpenseWorkspacePayload;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to load expenses form");
      return null;
    } finally {
      setLoadingExpWs(false);
    }
  }

  async function openDirectNewExpense() {
    const ws = await ensureExpenseWorkspace();
    if (!ws) return;
    const d = new Date().toISOString().slice(0, 10);
    setExpEditingId(null);
    setExpTitle("");
    setExpPeriodFrom(d);
    setExpPeriodTo(d);
    setExpLines([emptyDraftLine({ lineDate: d })]);
    setExpModalOpen(true);
  }

  async function openDirectEditExpense(claimId: string) {
    const ws = await ensureExpenseWorkspace();
    if (!ws) return;
    const found = ws.claims.find((c) => c.id === claimId);
    if (!found) {
      toast.error("Claim details could not be loaded for editing.");
      return;
    }
    setExpEditingId(found.id);
    setExpTitle(found.title);
    setExpPeriodFrom(found.periodFrom || found.expenseDate);
    setExpPeriodTo(found.periodTo || found.expenseDate);
    setExpLines(mapClaimToDraftLines(found));
    setExpModalOpen(true);
  }

  async function submitDirectDraft(claimId: string, claimNumber: string) {
    setExpActionId(claimId);
    try {
      const res = await fetch("/api/hrm/expenses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "SUBMIT_DRAFT", claimId }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to submit draft");
      toast.success(`${claimNumber} submitted for approval.`);
      setExpWorkspace(null);
      await refreshProfile();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not submit draft");
    } finally {
      setExpActionId(null);
    }
  }

  async function withdrawDirectClaim(claimId: string, claimNumber: string) {
    setExpActionId(claimId);
    try {
      const res = await fetch("/api/hrm/expenses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "REVIEW_CLAIM", claimId, decision: "WITHDRAW" }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Cannot withdraw claim");
      toast.success(`${claimNumber} withdrawn. You can now edit and resubmit.`);
      setExpWorkspace(null);
      await refreshProfile();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Withdraw failed");
    } finally {
      setExpActionId(null);
    }
  }

  const statusInfo = EMP_STATUS_CONFIG[employee.status];
  const faceInfo = FACE_STATUS_BADGE[employee.faceStatus ?? "NOT_ENROLLED"];
  const currentSalary = employee.salaryStructures.find((s) => s.isCurrent) ?? employee.salaryStructures[0];

  return (
    <div className="space-y-6">
      {/* Breadcrumbs */}
      <nav className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
        <Link href={account ? "/hrm?tab=payroll" : "/hrm"} className="hover:text-amber-700">
          {account ? "Payroll" : "HRM"}
        </Link>
        <ChevronRight className="h-3.5 w-3.5" />
        <span className="text-slate-900 font-semibold">{employee.fullName}</span>
      </nav>

      {/* Profile Hero Card */}
      <Card className="border-slate-200 overflow-hidden">
        <div className="bg-slate-900 px-6 py-5 text-white">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-amber-600 text-xl font-bold text-white shadow-md">
                {getInitials(employee.fullName)}
              </div>
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h1 className="text-xl sm:text-2xl font-bold">{employee.fullName}</h1>
                  <span className="rounded-md bg-slate-800 px-2 py-0.5 font-mono text-xs text-amber-400">
                    {employee.empCode}
                  </span>
                  <Badge variant={statusInfo.variant}>{statusInfo.label}</Badge>
                  <Badge variant={faceInfo.variant}>Face: {faceInfo.label}</Badge>
                </div>
                <p className="text-sm text-slate-300">
                  {employee.designation} &bull; {employee.department?.name ?? "No Department"} · {employee.orgBranch?.name ?? "No branch"}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-2 text-xs">
              <span className="rounded-lg bg-slate-800 px-3 py-1.5 text-slate-200">
                Group: <strong>{employee.empGroup}</strong>
              </span>
              <span className="rounded-lg bg-slate-800 px-3 py-1.5 text-slate-200">
                Type: <strong>{employee.employmentType}</strong>
              </span>
            </div>
          </div>
        </div>

        <CardContent className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 py-4 bg-white text-xs">
          <div className="flex items-center gap-2 text-slate-600">
            <Phone className="h-4 w-4 text-slate-400 shrink-0" />
            <span>{employee.phone}</span>
          </div>
          <div className="flex items-center gap-2 text-slate-600">
            <Mail className="h-4 w-4 text-slate-400 shrink-0" />
            <span className="truncate">{employee.email}</span>
          </div>
          <div className="flex items-center gap-2 text-slate-600">
            <MapPin className="h-4 w-4 text-slate-400 shrink-0" />
            <span>{employee.workLocation?.name ?? "—"}</span>
          </div>
          <div className="flex items-center gap-2 text-slate-600">
            <UserCheck className="h-4 w-4 text-slate-400 shrink-0" />
            <span>Mgr: {employee.reportingManager?.fullName ?? "Top Management"}</span>
          </div>
          <div className="flex items-center gap-2 text-slate-600">
            <Building className="h-4 w-4 text-slate-400 shrink-0" />
            <span>Joined {formatDateIN(employee.joiningDate)}</span>
          </div>
        </CardContent>
      </Card>

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <TabsList>
            {account ? (
              <>
                <TabsTrigger value="payroll" className="gap-1.5">
                  <Wallet className="size-3.5" /> Payroll &amp; Compensation
                </TabsTrigger>
                <TabsTrigger value="expenses" className="gap-1.5">
                  <Receipt className="size-3.5" /> Expenses &amp; Bills
                </TabsTrigger>
              </>
            ) : (
              <>
                <TabsTrigger value="records" className="gap-1.5">
                  <FileText className="size-3.5" /> Employee Records
                </TabsTrigger>
                <TabsTrigger value="attendance" className="gap-1.5">
                  <Clock className="size-3.5" /> Attendance &amp; Location
                </TabsTrigger>
                <TabsTrigger value="leave" className="gap-1.5">
                  <CalendarClock className="size-3.5" /> Leave
                </TabsTrigger>
              </>
            )}
          </TabsList>
          {canViewAccount && (
            <Link className="text-sm font-medium text-amber-800 hover:underline"
              href={`/hrm/employees/${employee.id}${account ? "" : "?view=payroll"}`}>
              {account ? "View HRM profile" : "View payroll and expenses"}
            </Link>
          )}
        </div>

        <TabsContent value="records">
          {masters && <RecordsTab
            employee={employee}
            permissions={permissions}
            masters={masters}
            onReload={() => refreshProfile(false)}
            onRevealSensitive={(reveal) => refreshProfile(reveal)}
          />}
        </TabsContent>

        <TabsContent value="attendance">
          {employee.hrmRole === "HR_ADMIN" ? (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Super Admin Attendance Exemption</CardTitle>
                <CardDescription>
                  Biometric face enrollment and daily GPS check-in are configured for staff employees, not Super Admin. Open a staff profile to manage face attendance.
                </CardDescription>
              </CardHeader>
            </Card>
          ) : (
            <MyAttendanceView
              employeeId={employee.id}
              employeeName={employee.fullName}
              faceStatus={employee.faceStatus ?? "NOT_ENROLLED"}
              isHrAdmin={permissions.canEdit}
              onProfileChange={() => refreshProfile(false)}
            />
          )}
        </TabsContent>

        <TabsContent value="leave" className="space-y-6">
          {(() => {
            const requests = employee.leaveRequests ?? [];
            const limitedBalances = employee.leaveBalances.filter(
              (lb) => !lb.isUnlimited && lb.leaveType !== "UNPAID"
            );
            const totalAnnualAvailable = limitedBalances.reduce(
              (sum, lb) => sum + Number(lb.available || 0),
              0
            );
            const totalAnnualQuota = limitedBalances.reduce(
              (sum, lb) => sum + Number(lb.annualTotal ?? lb.allocated ?? 0),
              0
            );
            const approvedRequests = requests.filter((r) => r.status === "APPROVED");
            const pendingRequests = requests.filter((r) => r.status === "PENDING");
            const totalTakenDays = approvedRequests.reduce((sum, r) => sum + Number(r.days || 0), 0);
            const paidTakenDays = approvedRequests.reduce(
              (sum, r) => sum + Number(r.paidDays || 0),
              0
            );
            const lopTakenDays = approvedRequests.reduce(
              (sum, r) => sum + Number(r.lopDays || 0),
              0
            );
            const pendingDays = pendingRequests.reduce((sum, r) => sum + Number(r.days || 0), 0);

            // Group taken (approved) leaves by calendar month for the aesthetic breakdown bar
            const monthlyMap = new Map<
              string,
              { label: string; days: number; paidDays: number; lopDays: number; count: number }
            >();
            for (const req of approvedRequests) {
              const dt = new Date(req.fromDate);
              if (Number.isNaN(dt.getTime())) continue;
              const sortKey = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(
                2,
                "0"
              )}`;
              const label = dt.toLocaleDateString("en-IN", {
                month: "short",
                year: "numeric",
                timeZone: "UTC",
              });
              const cur = monthlyMap.get(sortKey) ?? {
                label,
                days: 0,
                paidDays: 0,
                lopDays: 0,
                count: 0,
              };
              cur.days = Math.round((cur.days + Number(req.days || 0)) * 100) / 100;
              cur.paidDays = Math.round((cur.paidDays + Number(req.paidDays || 0)) * 100) / 100;
              cur.lopDays = Math.round((cur.lopDays + Number(req.lopDays || 0)) * 100) / 100;
              cur.count += 1;
              monthlyMap.set(sortKey, cur);
            }
            const monthlyBreakdown = Array.from(monthlyMap.entries()).sort((a, b) =>
              b[0].localeCompare(a[0])
            );

            const filteredRequests = requests.filter((r) => {
              if (leaveFilter === "APPROVED") return r.status === "APPROVED";
              if (leaveFilter === "PENDING") return r.status === "PENDING";
              if (leaveFilter === "OTHER") {
                return r.status === "REJECTED" || r.status === "CANCELLED";
              }
              return true;
            });

            const statusBadgeConfig = (status: string) => {
              switch (status) {
                case "APPROVED":
                  return {
                    label: "Approved",
                    classes: "bg-emerald-50 text-emerald-700 border-emerald-200",
                    Icon: CheckCircle2,
                  };
                case "PENDING":
                  return {
                    label: "Pending",
                    classes: "bg-amber-50 text-amber-700 border-amber-200",
                    Icon: Hourglass,
                  };
                case "REJECTED":
                  return {
                    label: "Rejected",
                    classes: "bg-rose-50 text-rose-700 border-rose-200",
                    Icon: XCircle,
                  };
                default:
                  return {
                    label: "Cancelled",
                    classes: "bg-slate-100 text-slate-600 border-slate-200",
                    Icon: Ban,
                  };
              }
            };

            return (
              <>
                <Card className="border-slate-200 shadow-xs">
                  <CardHeader className="pb-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <CardTitle className="text-base flex items-center gap-2">
                        <CalendarCheck2 className="h-4 w-4 text-amber-600" />
                        Leave Balances &amp; Annual Quota (FY Apr&ndash;Mar)
                      </CardTitle>
                      <div className="inline-flex items-center gap-2 rounded-full border border-amber-200 bg-amber-50/80 px-3 py-1 text-xs font-medium text-amber-800">
                        <span>Available Now:</span>
                        <span className="font-bold text-amber-950">
                          {Math.round(totalAnnualAvailable * 100) / 100} d
                        </span>
                        <span className="text-amber-600">/ {Math.round(totalAnnualQuota * 100) / 100} d</span>
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                    {employee.leaveBalances.map((lb) => {
                      const accentColor = lb.policy?.colorHex || "#64748b";
                      const annual = Number(lb.annualTotal ?? lb.allocated ?? 0);
                      const monthly = Number(lb.monthlyQuota ?? 0);
                      const used = Number(lb.used || 0);
                      const pending = Number(lb.pending || 0);
                      const available = Number(lb.available || 0);
                      const isUnpaid = Boolean(lb.isUnlimited) || lb.leaveType === "UNPAID";
                      const pctUsed =
                        annual > 0 ? Math.min(100, Math.round(((used + pending) / annual) * 100)) : 0;

                      return (
                        <div
                          key={lb.id}
                          className="group relative overflow-hidden rounded-xl border border-slate-200 bg-white p-4 shadow-2xs transition-all hover:border-slate-300 hover:shadow-sm"
                        >
                          <div
                            className="absolute inset-x-0 top-0 h-1"
                            style={{ backgroundColor: accentColor }}
                          />
                          <div className="flex items-start justify-between gap-2 pt-0.5">
                            <p className="text-xs font-semibold text-slate-700 leading-snug">
                              {lb.policy?.name || lb.leaveType}
                            </p>
                            <span
                              className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium border ${
                                isUnpaid
                                  ? "border-slate-200 bg-slate-50 text-slate-600"
                                  : "border-emerald-200 bg-emerald-50 text-emerald-700"
                              }`}
                            >
                              {isUnpaid ? "Unpaid" : lb.leaveType === "COMP_OFF" ? "Earned" : "Paid"}
                            </span>
                          </div>

                          <div className="mt-2.5 flex items-baseline justify-between gap-2">
                            <div>
                              <span className="text-2xl font-bold tracking-tight text-slate-900">
                                {isUnpaid ? used : available} d
                              </span>
                              <span className="ml-1.5 text-[11px] font-medium text-slate-500">
                                {isUnpaid ? "taken" : "available"}
                              </span>
                            </div>
                            {monthly > 0 && (
                              <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                                {monthly}/mo &times; 12
                              </span>
                            )}
                          </div>

                          {!isUnpaid && (
                            <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                              <div
                                className="h-full rounded-full transition-all"
                                style={{
                                  width: `${Math.max(pctUsed, used + pending > 0 ? 6 : 0)}%`,
                                  backgroundColor: accentColor,
                                }}
                              />
                            </div>
                          )}

                          <div className="mt-2.5 flex items-center justify-between text-[11px] text-slate-500">
                            <span>
                              Used <strong className="text-slate-700">{used}</strong> &bull; Pending{" "}
                              <strong className="text-slate-700">{pending}</strong>
                            </span>
                            <span className="font-medium text-slate-600">
                              {isUnpaid ? "Unlimited" : `/ ${annual} d`}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </CardContent>
                </Card>

                {/* Aesthetic Leaves Taken & History Section */}
                <Card className="border-slate-200 shadow-xs overflow-hidden">
                  <CardHeader className="border-b border-slate-100 bg-slate-50/70 pb-4">
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                      <div>
                        <CardTitle className="text-base">Leaves Taken &amp; Activity</CardTitle>
                        <CardDescription>
                          Chronological breakdown of approved leaves taken, LOP days, and pending requests.
                        </CardDescription>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {(
                          [
                            { id: "ALL", label: `All (${requests.length})` },
                            { id: "APPROVED", label: `Taken (${approvedRequests.length})` },
                            { id: "PENDING", label: `Pending (${pendingRequests.length})` },
                            {
                              id: "OTHER",
                              label: `Rejected / Cancelled (${
                                requests.length - approvedRequests.length - pendingRequests.length
                              })`,
                            },
                          ] as const
                        ).map((tab) => (
                          <button
                            key={tab.id}
                            type="button"
                            onClick={() => setLeaveFilter(tab.id)}
                            className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                              leaveFilter === tab.id
                                ? "bg-slate-900 text-white shadow-2xs"
                                : "bg-white text-slate-600 border border-slate-200 hover:bg-slate-100"
                            }`}
                          >
                            {tab.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* KPI Summary Strip */}
                    <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                      <div className="rounded-lg border border-slate-200 bg-white px-3.5 py-2.5">
                        <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                          Total Taken
                        </p>
                        <p className="mt-0.5 text-lg font-bold text-slate-900">
                          {Math.round(totalTakenDays * 100) / 100} d
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Across {approvedRequests.length}{" "}
                          {approvedRequests.length === 1 ? "request" : "requests"}
                        </p>
                      </div>
                      <div className="rounded-lg border border-emerald-200/80 bg-emerald-50/40 px-3.5 py-2.5">
                        <p className="text-[11px] font-medium uppercase tracking-wide text-emerald-700">
                          Paid Leave Taken
                        </p>
                        <p className="mt-0.5 text-lg font-bold text-emerald-900">
                          {Math.round(paidTakenDays * 100) / 100} d
                        </p>
                        <p className="text-[11px] text-emerald-700/80">Covered by quota</p>
                      </div>
                      <div className="rounded-lg border border-rose-200/80 bg-rose-50/40 px-3.5 py-2.5">
                        <p className="text-[11px] font-medium uppercase tracking-wide text-rose-700">
                          Unpaid / LOP Taken
                        </p>
                        <p className="mt-0.5 text-lg font-bold text-rose-900">
                          {Math.round(lopTakenDays * 100) / 100} d
                        </p>
                        <p className="text-[11px] text-rose-700/80">Deducted in payroll</p>
                      </div>
                      <div className="rounded-lg border border-amber-200/80 bg-amber-50/40 px-3.5 py-2.5">
                        <p className="text-[11px] font-medium uppercase tracking-wide text-amber-700">
                          Pending Approval
                        </p>
                        <p className="mt-0.5 text-lg font-bold text-amber-900">
                          {Math.round(pendingDays * 100) / 100} d
                        </p>
                        <p className="text-[11px] text-amber-700/80">
                          {pendingRequests.length} awaiting review
                        </p>
                      </div>
                    </div>

                    {/* Month-wise Breakdown Strip when leaves have been taken */}
                    {monthlyBreakdown.length > 0 && (
                      <div className="mt-3 flex flex-wrap items-center gap-2 pt-1">
                        <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                          By Month:
                        </span>
                        {monthlyBreakdown.map(([key, m]) => (
                          <div
                            key={key}
                            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs shadow-2xs"
                          >
                            <span className="font-semibold text-slate-800">{m.label}</span>
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-900">
                              {m.days} d
                            </span>
                            {m.lopDays > 0 && (
                              <span className="text-[10px] font-medium text-rose-600">
                                ({m.lopDays}d LOP)
                              </span>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </CardHeader>

                  <CardContent className="p-5">
                    {filteredRequests.length === 0 ? (
                      <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50/50 py-10 px-4 text-center">
                        <div className="flex h-11 w-11 items-center justify-center rounded-full bg-slate-100 text-slate-400">
                          <CalendarClock className="h-5 w-5" />
                        </div>
                        <p className="mt-3 text-sm font-semibold text-slate-800">
                          {requests.length === 0
                            ? "No leaves taken or applied yet"
                            : "No leave requests match this filter"}
                        </p>
                        <p className="mt-1 max-w-md text-xs text-slate-500">
                          {requests.length === 0
                            ? "Once this employee applies for leave or gets leave approved, the monthly summary, paid/LOP split, and request cards will appear here."
                            : "Switch the filter pills above to view all approved, pending, or rejected leave entries."}
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {filteredRequests.map((req) => {
                          const policyColor = req.policy?.colorHex || "#64748b";
                          const policyName = req.policy?.name || req.leaveType;
                          const badge = statusBadgeConfig(req.status);
                          const StatusIcon = badge.Icon;
                          const sameDay = req.fromDate.slice(0, 10) === req.toDate.slice(0, 10);

                          return (
                            <div
                              key={req.id}
                              className="relative flex flex-col sm:flex-row sm:items-center justify-between gap-4 overflow-hidden rounded-xl border border-slate-200 bg-white p-4 pl-5 shadow-2xs transition-colors hover:border-slate-300"
                            >
                              <div
                                className="absolute inset-y-0 left-0 w-1.5"
                                style={{ backgroundColor: policyColor }}
                              />

                              <div className="space-y-1.5 min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                                    <span
                                      className="h-2 w-2 rounded-full"
                                      style={{ backgroundColor: policyColor }}
                                    />
                                    {policyName}
                                  </span>

                                  <span
                                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${badge.classes}`}
                                  >
                                    <StatusIcon className="h-3 w-3" />
                                    {badge.label}
                                  </span>

                                  {req.isHalfDay && (
                                    <span className="rounded-md bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700 border border-indigo-200">
                                      {req.halfDaySession === "SECOND_HALF"
                                        ? "Second Half"
                                        : "First Half"}
                                    </span>
                                  )}
                                </div>

                                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                                  <span className="inline-flex items-center gap-1 font-medium text-slate-800">
                                    <CalendarClock className="h-3.5 w-3.5 text-slate-400" />
                                    {sameDay
                                      ? formatDateIN(req.fromDate)
                                      : `${formatDateIN(req.fromDate)} — ${formatDateIN(req.toDate)}`}
                                  </span>
                                  <span className="text-slate-300">&bull;</span>
                                  <span>Applied {formatDateIN(req.createdAt)}</span>
                                  {req.approver?.fullName && (
                                    <>
                                      <span className="text-slate-300">&bull;</span>
                                      <span>Reviewed by {req.approver.fullName}</span>
                                    </>
                                  )}
                                </div>

                                {req.reason && (
                                  <p className="text-xs text-slate-600 line-clamp-2 pt-0.5">
                                    &ldquo;{req.reason}&rdquo;
                                  </p>
                                )}
                                {req.approverComment && (
                                  <p className="text-[11px] text-slate-500">
                                    Note: {req.approverComment}
                                  </p>
                                )}
                              </div>

                              <div className="flex sm:flex-col items-center sm:items-end justify-between sm:justify-center gap-1.5 shrink-0 border-t sm:border-t-0 pt-2.5 sm:pt-0 border-slate-100">
                                <div className="rounded-lg bg-slate-900 px-3 py-1 text-center text-white">
                                  <span className="text-sm font-bold">{req.days} d</span>
                                </div>
                                <div className="flex flex-wrap items-center gap-1 text-[11px]">
                                  {req.paidDays > 0 && (
                                    <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-medium text-emerald-700 border border-emerald-200/70">
                                      {req.paidDays}d Paid
                                    </span>
                                  )}
                                  {req.lopDays > 0 && (
                                    <span className="rounded bg-rose-50 px-1.5 py-0.5 font-medium text-rose-700 border border-rose-200/70">
                                      {req.lopDays}d LOP
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </CardContent>
                </Card>
              </>
            );
          })()}
        </TabsContent>

        <TabsContent value="payroll" className="space-y-4">
          <Card>
            <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
              <div>
                <CardTitle className="text-base">Payroll &amp; Compensation</CardTitle>
                <CardDescription className="mt-1">
                  Current monthly salary structure &amp; downloadable payslips (masked by role).
                </CardDescription>
              </div>
              {currentSalary && (
                <a
                  href={`/api/hrm/payroll/export?type=salary-structure&employeeId=${employee.id}`}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-blue-600 shadow-2xs hover:bg-slate-50 shrink-0"
                >
                  <FileText className="h-3.5 w-3.5" />
                  PDF
                </a>
              )}
            </CardHeader>
            <CardContent className="space-y-5">
              {currentSalary ? (
                (() => {
                  const empEmployerDiff = Math.max(
                    0,
                    Math.round((currentSalary.ctcMonthly - currentSalary.grossMonthly) * 100) / 100
                  );
                  const employerEsi =
                    currentSalary.esiApplicable && currentSalary.grossMonthly <= 21000
                      ? Math.round(currentSalary.grossMonthly * 0.0325)
                      : 0;
                  const employerPf = Math.max(
                    0,
                    Math.round((empEmployerDiff - employerEsi) * 100) / 100
                  );
                  const employeePf = currentSalary.pfApplicable ? employerPf : 0;
                  const employeeEsi =
                    currentSalary.esiApplicable && currentSalary.grossMonthly <= 21000
                      ? Math.round(currentSalary.grossMonthly * 0.0075)
                      : 0;
                  const ptDeduction = currentSalary.ptApplicable
                    ? currentSalary.grossMonthly > 12000
                      ? 200
                      : 0
                    : 0;
                  const totalEstDeductions =
                    employeePf +
                    employeeEsi +
                    ptDeduction +
                    (currentSalary.tdsMonthly ?? 0) +
                    (currentSalary.otherDeductions ?? 0);
                  const estNetTakeHome = Math.max(
                    0,
                    currentSalary.grossMonthly - totalEstDeductions
                  );

                  return (
                    <div className="space-y-4">
                      {/* Monthly Earnings Breakdown */}
                      <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-3.5 space-y-2.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold uppercase tracking-wider text-slate-500">
                            Monthly Earnings Components
                          </span>
                          <span className="text-[11px] text-slate-500">
                            Effective {formatDateIN(currentSalary.effectiveFrom)}
                          </span>
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-sm">
                          <div>
                            <p className="text-xs text-slate-500">Basic</p>
                            <p className="font-semibold text-slate-900">
                              {formatINR(currentSalary.basic)}
                            </p>
                          </div>
                          <div>
                            <p className="text-xs text-slate-500">HRA</p>
                            <p className="font-semibold text-slate-900">
                              {formatINR(currentSalary.hra)}
                            </p>
                          </div>
                          <div>
                            <p className="text-xs text-slate-500">Conveyance</p>
                            <p className="font-semibold text-slate-900">
                              {formatINR(currentSalary.conveyanceAllowance)}
                            </p>
                          </div>
                          <div>
                            <p className="text-xs text-slate-500">Medical</p>
                            <p className="font-semibold text-slate-900">
                              {formatINR(currentSalary.medicalAllowance)}
                            </p>
                          </div>
                          <div>
                            <p className="text-xs text-slate-500">Special Allowance</p>
                            <p className="font-semibold text-slate-900">
                              {formatINR(currentSalary.specialAllowance)}
                            </p>
                          </div>
                          {currentSalary.otherAllowances > 0 && (
                            <div>
                              <p className="text-xs text-slate-500">Other Allowances</p>
                              <p className="font-semibold text-slate-900">
                                {formatINR(currentSalary.otherAllowances)}
                              </p>
                            </div>
                          )}
                          <div>
                            <p className="text-xs text-slate-500">Gross Monthly</p>
                            <p className="font-bold text-emerald-700">
                              {formatINR(currentSalary.grossMonthly)}
                            </p>
                          </div>
                        </div>
                      </div>

                      {/* Deductions & Employer Contributions (CTC) */}
                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                        <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2.5">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-semibold uppercase tracking-wider text-slate-500">
                              Statutory &amp; Deductions (Est.)
                            </span>
                            <Badge variant="outline" className="text-[10px]">
                              {currentSalary.taxRegime === "OLD" ? "Old Tax Regime" : "New Tax Regime"}
                            </Badge>
                          </div>
                          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-sm">
                            <div>
                              <p className="text-xs text-slate-500">Employee PF</p>
                              <p className="font-semibold text-slate-900">
                                {formatINR(employeePf)}
                              </p>
                            </div>
                            <div>
                              <p className="text-xs text-slate-500">Employee ESI</p>
                              <p className="font-semibold text-slate-900">
                                {formatINR(employeeEsi)}
                              </p>
                            </div>
                            <div>
                              <p className="text-xs text-slate-500">Prof. Tax (PT)</p>
                              <p className="font-semibold text-slate-900">
                                {formatINR(ptDeduction)}
                              </p>
                            </div>
                            <div>
                              <p className="text-xs text-slate-500">TDS Monthly</p>
                              <p className="font-semibold text-slate-900">
                                {formatINR(currentSalary.tdsMonthly)}
                              </p>
                            </div>
                            {currentSalary.otherDeductions > 0 && (
                              <div>
                                <p className="text-xs text-slate-500">Other Deductions</p>
                                <p className="font-semibold text-slate-900">
                                  {formatINR(currentSalary.otherDeductions)}
                                </p>
                              </div>
                            )}
                            <div>
                              <p className="text-xs text-slate-500">Est. Take-Home</p>
                              <p className="font-bold text-slate-900">
                                {formatINR(estNetTakeHome)}
                              </p>
                            </div>
                          </div>
                        </div>

                        <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2.5">
                          <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                            Employer Contributions &amp; CTC
                          </p>
                          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-sm">
                            <div>
                              <p className="text-xs text-slate-500">Employer PF</p>
                              <p className="font-semibold text-slate-900">
                                {formatINR(employerPf)}
                              </p>
                            </div>
                            <div>
                              <p className="text-xs text-slate-500">Employer ESI</p>
                              <p className="font-semibold text-slate-900">
                                {formatINR(employerEsi)}
                              </p>
                            </div>
                            <div>
                              <p className="text-xs text-slate-500">Monthly CTC</p>
                              <p className="font-bold text-slate-900">
                                {formatINR(currentSalary.ctcMonthly)}
                              </p>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })()
              ) : (
                <p className="text-sm text-slate-500">
                  Salary details are hidden for your role or not yet configured.
                </p>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="expenses">
          <Card>
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="text-base">Expenses &amp; Reimbursements</CardTitle>
                <CardDescription>
                  Submit expense claims, attach receipts, track approvals &amp; payout status.
                </CardDescription>
              </div>
              {permissions.canEditPersonal && (
                <Button
                  size="sm"
                  disabled={loadingExpWs}
                  onClick={() => void openDirectNewExpense()}
                >
                  {loadingExpWs ? (
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Plus className="mr-1.5 h-3.5 w-3.5" />
                  )}
                  New Expense
                </Button>
              )}
            </CardHeader>
            <CardContent>
              {employee.expenseClaims.length === 0 ? (
                <p className="text-sm text-slate-500">No expense claims yet.</p>
              ) : (
                <div className="space-y-2">
                  {employee.expenseClaims.map((ex) => {
                    const canSubmitDraft = permissions.canEditPersonal && ex.status === "DRAFT";
                    const canEdit =
                      permissions.canEditPersonal &&
                      (ex.status === "DRAFT" ||
                        ex.status === "SENT_BACK" ||
                        ex.status === "WITHDRAWN");
                    const canWithdraw =
                      permissions.canEditPersonal && ex.status === "PENDING_MANAGER";

                    return (
                      <div
                        key={ex.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm"
                      >
                        <div>
                          <span className="font-mono font-semibold text-xs mr-2">
                            {ex.claimNumber}
                          </span>
                          <span className="font-medium text-slate-900">
                            {ex.title || ex.category}
                          </span>
                          <span className="text-xs text-slate-500 ml-2">
                            ({formatDateIN(ex.expenseDate)})
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold">{formatINR(ex.amount)}</span>
                          <Badge variant="outline">{ex.status}</Badge>
                          {canSubmitDraft && (
                            <Button
                              size="sm"
                              disabled={expActionId === ex.id}
                              onClick={() => void submitDirectDraft(ex.id, ex.claimNumber)}
                            >
                              <Send className="mr-1 h-3 w-3" /> Submit
                            </Button>
                          )}
                          {canEdit && (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={loadingExpWs}
                              onClick={() => void openDirectEditExpense(ex.id)}
                            >
                              <Edit2 className="h-3.5 w-3.5" />
                            </Button>
                          )}
                          {canWithdraw && (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={expActionId === ex.id}
                              onClick={() => void withdrawDirectClaim(ex.id, ex.claimNumber)}
                            >
                              <XCircle className="mr-1 h-3.5 w-3.5 text-rose-600" />
                              Withdraw
                            </Button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>

          {expWorkspace && (
            <ExpenseClaimFormDialog
              open={expModalOpen}
              onOpenChange={setExpModalOpen}
              data={expWorkspace}
              editingClaimId={expEditingId}
              targetEmployeeId={employee.id}
              title={expTitle}
              setTitle={setExpTitle}
              periodFrom={expPeriodFrom}
              setPeriodFrom={setExpPeriodFrom}
              periodTo={expPeriodTo}
              setPeriodTo={setExpPeriodTo}
              lines={expLines}
              setLines={setExpLines}
              onSaved={() => {
                setExpEditingId(null);
                setExpWorkspace(null);
                void refreshProfile();
              }}
            />
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
