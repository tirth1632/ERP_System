"use client";

import { useCallback, useEffect, useState } from "react";
import { emitHrmLiveUpdate, useHrmLiveRefresh } from "@/lib/hrm-live-sync";
import {
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  Users,
  Wallet,
} from "lucide-react";
import { formatINR } from "@/lib/utils";
import { Card, CardContent } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { EmployeesDirectory } from "@/components/hrm/employees-directory";
import { HrmMastersData } from "@/components/hrm/add-employee-wizard";
import { CompanyAttendanceView } from "@/components/hrm/attendance/company-attendance-view";
import { OvertimeRequestsView } from "@/components/hrm/attendance/overtime-requests-view";
import { LeaveManagementView } from "@/components/hrm/leave/leave-management-view";
import { PayrollWorkspaceView, type HrmNavigationTarget } from "@/components/hrm/payroll/payroll-workspace-view";
import { ExpensesWorkspaceView } from "@/components/hrm/expenses/expense-workspace-view";
import { ReportsWorkspaceView } from "@/components/hrm/reports/reports-workspace-view";
import type { ReportTabKey } from "@/modules/hrm/reports/calculations";
import { FaceEnrollmentStatus, HrmRole } from "@prisma/client";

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
    expenses: number;
  };
  payrollStatus: {
    status: string;
    lastRunStatus?: string;
    month: number;
    year: number;
    lastRunMonth?: number;
    lastRunYear?: number;
    totalNetPay: number;
  };
}

const MONTH_NAMES = [
  "",
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

export function HrmWorkspace({
  initialSummary,
  masters,
  canCreateEmployee,
  canEditEmployee,
  canApproveAttendance,
  actorEmployeeId,
  actorEmployeeName,
  actorFaceStatus,
  actorHrmRole,
  isSuperAdmin,
}: {
  initialSummary: HrmSummaryData;
  masters: HrmMastersData;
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
  const [activeTab, setActiveTab] = useState("employees");
  const [preselectedVisitId, setPreselectedVisitId] = useState<string | undefined>(undefined);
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

  useEffect(() => {
    void refreshSummary();
    emitHrmLiveUpdate("tab-change");
  }, [activeTab, refreshSummary]);

  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    const t = sp.get("tab");
    const sub = sp.get("subtab") || undefined;
    const statusFilter = sp.get("statusFilter") || undefined;
    const fvId = sp.get("fieldVisitId");
    if (fvId) setPreselectedVisitId(fvId);
    if (
      t &&
      ["employees", "attendance", "overtime", "leave", "payroll", "expenses", "reports"].includes(t)
    ) {
      setActiveTab(t);
      if (sub || statusFilter) {
        setNavTarget({ tab: t, subtab: sub, statusFilter, seq: 1 });
      }
    }
  }, []);

  function handleNavigateFromPayroll(target: HrmNavigationTarget) {
    setActiveTab(target.tab);
    setNavTarget((prev) => ({
      ...target,
      seq: (prev?.seq ?? 0) + 1,
    }));
  }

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
      sub: `${summary.pendingBreakdown.leaves} Leave • ${summary.pendingBreakdown.expenses} Expense`,
      icon: ClipboardCheck,
      tone: "text-blue-700",
      badge: "bg-blue-50 text-blue-700",
    },
    {
      label: "Payroll Status",
      value:
        summary.payrollStatus.status === "NOT_RUN"
          ? "Pending Run"
          : summary.payrollStatus.status,
      sub:
        summary.payrollStatus.lastRunMonth && summary.payrollStatus.status === "NOT_RUN"
          ? `Last (${MONTH_NAMES[summary.payrollStatus.lastRunMonth]}): ${formatINR(
              summary.payrollStatus.totalNetPay
            )}`
          : `${MONTH_NAMES[summary.payrollStatus.month]} ${summary.payrollStatus.year}`,
      icon: Wallet,
      tone: "text-slate-900",
      badge: "bg-amber-50 text-amber-800",
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Human Resource Management
          </h1>
          <p className="text-sm text-slate-500">
            Joyous Industries workforce directory, attendance, leave &amp; payroll operations
          </p>
        </div>
      </div>

      {/* Summary Cards Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
        {kpis.map((kpi) => {
          const Icon = kpi.icon;
          return (
            <Card key={kpi.label} className="border-slate-200">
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
      </div>

      {/* Top Tab Bar */}
      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="w-full justify-start">
          <TabsTrigger value="employees">Employees</TabsTrigger>
          <TabsTrigger value="attendance">Attendance</TabsTrigger>
          <TabsTrigger value="overtime">Overtime Requests</TabsTrigger>
          <TabsTrigger value="leave">Leave</TabsTrigger>
          <TabsTrigger value="payroll">Payroll</TabsTrigger>
          <TabsTrigger value="expenses">Expenses</TabsTrigger>
          {(actorHrmRole !== HrmRole.EMPLOYEE || isSuperAdmin) && (
            <TabsTrigger value="reports">Reports</TabsTrigger>
          )}
        </TabsList>

        <TabsContent value="employees">
          <EmployeesDirectory
            masters={masters}
            canCreate={canCreateEmployee}
            canEdit={canEditEmployee}
            onNavigateTab={setActiveTab}
          />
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
          <PayrollWorkspaceView
            actorEmployeeId={actorEmployeeId}
            onNavigate={handleNavigateFromPayroll}
          />
        </TabsContent>

        <TabsContent value="expenses">
          <ExpensesWorkspaceView
            initialFieldVisitId={preselectedVisitId}
            onClearFieldVisitId={() => setPreselectedVisitId(undefined)}
            initialSubtab={navTarget?.tab === "expenses" ? navTarget.subtab : undefined}
            navSeq={navTarget?.seq}
          />
        </TabsContent>

        <TabsContent value="reports">
          <ReportsWorkspaceView
            initialSubtab={
              navTarget?.tab === "reports"
                ? (navTarget.subtab as ReportTabKey | undefined)
                : undefined
            }
            navSeq={navTarget?.seq}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}
