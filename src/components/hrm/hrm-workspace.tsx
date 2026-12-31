"use client";

import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import dynamic from "next/dynamic";
import { useHrmLiveRefresh, useHrmPolling } from "@/lib/hrm-live-sync";
import {
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  Users,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import Link from "next/link";
import { EmployeesDirectory, type DirectoryPage } from "@/components/hrm/employees-directory";
import type { HrmMastersData } from "@/components/hrm/add-employee-wizard";
import type { HrmNavigationTarget } from "@/components/hrm/payroll/payroll-workspace-view";
import type { ReportTabKey } from "@/modules/hrm/reports/calculations";
import { FaceEnrollmentStatus, HrmRole } from "@prisma/client";

function TabLoading() {
  return <div role="status" className="p-6 text-sm text-slate-500">Loading section…</div>;
}

const EmployeeTrackingView = dynamic(
  () => import("@/components/hrm/attendance/employee-tracking-view").then(mod => mod.EmployeeTrackingView),
  { loading: TabLoading }
);
const CompanyAttendanceView = dynamic(
  () => import("@/components/hrm/attendance/company-attendance-view").then(mod => mod.CompanyAttendanceView),
  // Mount the browser-loaded attendance tabs together so their ARIA IDs match.
  { loading: TabLoading, ssr: false }
);
const OvertimeRequestsView = dynamic(
  () => import("@/components/hrm/attendance/overtime-requests-view").then(mod => mod.OvertimeRequestsView),
  { loading: TabLoading }
);
const LeaveManagementView = dynamic(
  () => import("@/components/hrm/leave/leave-management-view").then(mod => mod.LeaveManagementView),
  { loading: TabLoading }
);
const PayrollSection = dynamic(
  () => import("@/components/account/account-workspace").then(mod => mod.PayrollSection),
  { loading: TabLoading }
);
const ReportsWorkspaceView = dynamic(
  () => import("./reports/final-report").then(mod => mod.FinalReport),
  { loading: TabLoading }
);

export interface HrmSummaryData {
  totalEmployees: number;
  activeEmployees: number;
  presentToday: number;
  onLeaveToday: number;
  lateToday: number;
  fieldVisitsToday: number;
  pendingApprovals: number;
  pendingBreakdown: {
    leaves: number;
    regularizations: number;
  };
}

export function HrmWorkspace({
  initialTab,
  initialDirectory,
  initialSummary,
  masters,
  canReport,
  payrollAccess,
  canCreateEmployee,
  canEditEmployee,
  canApproveAttendance,
  actorEmployeeId,
  actorEmployeeName,
  actorFaceStatus,
  actorHrmRole,
  isSuperAdmin,
}: {
  initialTab: string;
  initialDirectory?: DirectoryPage;
  initialSummary: HrmSummaryData;
  masters: HrmMastersData;
  canReport: boolean;
  payrollAccess: boolean;
  canCreateEmployee: boolean;
  canEditEmployee: boolean;
  canApproveAttendance: boolean;
  actorEmployeeId: string | null;
  actorEmployeeName: string;
  actorFaceStatus: FaceEnrollmentStatus;
  actorHrmRole: HrmRole;
  isSuperAdmin: boolean;
}) {
  const [summary, setSummary] = useState<HrmSummaryData>(initialSummary);
  const params = useSearchParams();
  const requested = params.get("subtab") === "tracking" ? "tracking" : params.get("tab");
  const activeTab = requested && (["employees","attendance","overtime","leave","payroll"].includes(requested)
    || (requested === "reports" && canReport) || (requested === "tracking" && isSuperAdmin))
    ? requested : initialTab;
  function setActiveTab(tab: string) {
    const next = "?tab=" + encodeURIComponent(tab);
    // Focus and click can both fire before the search params update.
    if (window.location.search !== next) window.history.pushState(null, "", "/hrm" + next);
  }
  const [directory, setDirectory] = useState(initialDirectory);
  const [navTarget, setNavTarget] = useState<(HrmNavigationTarget & { seq: number }) | null>(null);

  useEffect(() => {
    setSummary(initialSummary);
  }, [initialSummary]);

  const refreshSummary = useCallback(async () => {
    try {
      const res = await fetch("/api/hrm/summary", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        if (data.summary) setSummary(data.summary);
      }
    } catch {
      // Ignore transient network errors during background KPI sync
    }
  }, []);

  useHrmLiveRefresh(refreshSummary);
  useHrmPolling(["attendance", "leave", "overtime"].includes(activeTab));

  useEffect(() => {
    // The server snapshot is valid only on the first visit to Employees.
    if (activeTab !== "employees") setDirectory(undefined);
  }, [activeTab]);

  useEffect(() => {
    const subtab = params.get("subtab") || undefined;
    const statusFilter = params.get("statusFilter") || undefined;
    setNavTarget(previous => subtab || statusFilter
      ? { tab: activeTab, subtab, statusFilter, seq: (previous?.seq ?? 0) + 1 }
      : null);
  }, [params, activeTab]);

  const selfOnly = actorHrmRole === HrmRole.EMPLOYEE && !canApproveAttendance;
  const kpis = [
    {
      label: "Total Employees",
      value: String(summary.totalEmployees),
      sub: `${summary.activeEmployees} Active`,
      icon: Users,
      tone: "text-slate-900",
      badge: "bg-slate-100 text-slate-700",
    },
    {
      label: "Present Today",
      value: String(summary.presentToday),
      sub: `${summary.lateToday} Late • ${summary.fieldVisitsToday} Field Visits`,
      icon: CheckCircle2,
      tone: "text-emerald-700",
      badge: "bg-emerald-50 text-emerald-700",
    },
    {
      label: "On Leave Today",
      value: String(summary.onLeaveToday),
      sub: "Approved leave today",
      icon: CalendarClock,
      tone: "text-amber-700",
      badge: "bg-amber-50 text-amber-700",
    },
    {
      label: "Pending Approvals",
      value: String(summary.pendingApprovals),
      sub: `${summary.pendingBreakdown.leaves} Leave • ${summary.pendingBreakdown.regularizations} Regularization`,
      icon: ClipboardCheck,
      tone: "text-blue-700",
      badge: "bg-blue-50 text-blue-700",
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            People, attendance & payroll
          </h1>
          <p className="text-sm text-slate-500">
            Manage work hours, leave, pay and expenses
          </p>
        </div>
      </div>

      {/* Summary Cards Row */}
      {!selfOnly && activeTab !== "payroll" && <div className="joy-metrics joy-kpi grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        {kpis.map((kpi,index) => {
          const Icon = kpi.icon;
          return (
            <Card data-tone={["sky","mint","lilac","honey","sky"][index]} key={kpi.label} className="border-slate-200">
              <CardContent className="p-4 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-slate-500">{kpi.label}</p>
                  <p className={`text-2xl font-bold mt-1 ${kpi.tone}`}>{kpi.value}</p>
                  <p className="text-[11px] text-slate-500 mt-1 truncate">{kpi.sub}</p>
                </div>
                <div className={`rounded-lg p-2 shrink-0 ${kpi.badge}`}>
                  <Icon className="h-4 w-4" />
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>}

      {/* Top Tab Bar */}
      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="joy-hrm-tabs h-auto w-full flex-wrap justify-start">
          <TabsTrigger value="employees">Employees</TabsTrigger>
          <TabsTrigger value="attendance">Attendance</TabsTrigger>
          {isSuperAdmin && <TabsTrigger value="tracking">Live Tracking</TabsTrigger>}
          <TabsTrigger value="overtime">Overtime</TabsTrigger>
          <TabsTrigger value="leave">Leave</TabsTrigger>
          <TabsTrigger value="payroll">Payroll</TabsTrigger>
          {canReport && (
            <TabsTrigger value="reports">Reports</TabsTrigger>
          )}
        </TabsList>

        <TabsContent value="employees">
          {selfOnly ? <Card>
            <CardContent className="flex items-center justify-between gap-4 p-5">
              <div><strong>{actorEmployeeName}</strong><p className="text-sm text-slate-500">Personal details, branch and required documents</p></div>
              {actorEmployeeId ? <Link className="rounded-md bg-slate-900 px-4 py-2 text-sm text-white" href={"/hrm/employees/" + actorEmployeeId}>My profile</Link> : <span>Contact HR to link your profile.</span>}
            </CardContent>
          </Card> : <EmployeesDirectory
            initialData={directory}
            masters={masters}
            canCreate={canCreateEmployee}
            canEdit={canEditEmployee}
            onNavigateTab={setActiveTab}
          />}
        </TabsContent>

        <TabsContent value="attendance">
          <CompanyAttendanceView
            actorEmployeeId={actorEmployeeId}
            actorEmployeeName={actorEmployeeName}
            actorFaceStatus={actorFaceStatus}
            isHrAdmin={canEditEmployee}
            canApprove={canApproveAttendance}
            isSuperAdmin={isSuperAdmin}
            masters={masters}
            initialSubtab={navTarget?.tab === "attendance" ? navTarget.subtab : undefined}
            navSeq={navTarget?.seq}
          />
        </TabsContent>

        {isSuperAdmin && <TabsContent value="tracking"><EmployeeTrackingView /></TabsContent>}
        <TabsContent value="overtime">
          <OvertimeRequestsView canApprove={canApproveAttendance} />
        </TabsContent>

        <TabsContent value="leave">
          <LeaveManagementView
            actorEmployeeId={actorEmployeeId}
            actorHrmRole={actorHrmRole}
            isSuperAdmin={isSuperAdmin}
            initialStatusFilter={navTarget?.tab === "leave" ? navTarget.statusFilter : undefined}
            navSeq={navTarget?.seq}
          />
        </TabsContent>

        <TabsContent value="payroll">
          <PayrollSection actorEmployeeId={actorEmployeeId} payrollAccess={payrollAccess} finance={isSuperAdmin} />
        </TabsContent>

        {canReport && <TabsContent value="reports">
          <ReportsWorkspaceView
            masters={masters}
            initialSubtab={
              navTarget?.tab === "reports"
                ? (navTarget.subtab as ReportTabKey | undefined)
                : undefined
            }
            navSeq={navTarget?.seq}
          />
        </TabsContent>}
      </Tabs>
    </div>
  );
}
