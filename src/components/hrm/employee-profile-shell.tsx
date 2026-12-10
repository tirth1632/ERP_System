"use client";

import { useState } from "react";
import Link from "next/link";
import {
  Building,
  CalendarClock,
  ChevronRight,
  Clock,
  FileText,
  Mail,
  MapPin,
  Phone,
  Receipt,
  UserCheck,
  Wallet,
} from "lucide-react";
import { FaceEnrollmentStatus } from "@prisma/client";
import { formatDateIN, formatINR } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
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

export interface ExtendedEmployeeProfile extends EmployeeProfileData {
  faceStatus: FaceEnrollmentStatus;
  salaryStructures: Array<{
    id: string;
    effectiveFrom: string;
    isCurrent: boolean;
    basic: number;
    hra: number;
    grossMonthly: number;
    ctcMonthly: number;
  }>;
  leaveBalances: Array<{
    id: string;
    leaveType: string;
    policyCode?: string;
    fyYear: string;
    opening?: number;
    accrued?: number;
    allocated: number;
    used: number;
    pending?: number;
    available: number;
    policy?: { name: string; colorHex: string; isPaid: boolean } | null;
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
    category: string;
    amount: number;
    status: string;
    expenseDate: string;
  }>;
}

export function EmployeeProfileShell({
  initialEmployee,
  initialPermissions,
  masters,
}: {
  initialEmployee: ExtendedEmployeeProfile;
  initialPermissions: ProfilePermissions;
  masters: HrmMastersData;
}) {
  const [employee, setEmployee] = useState<ExtendedEmployeeProfile>(initialEmployee);
  const [permissions, setPermissions] = useState<ProfilePermissions>(initialPermissions);
  const [activeTab, setActiveTab] = useState("records");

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

  const statusInfo = EMP_STATUS_CONFIG[employee.status];
  const faceInfo = FACE_STATUS_BADGE[employee.faceStatus ?? "NOT_ENROLLED"];
  const currentSalary = employee.salaryStructures.find((s) => s.isCurrent) ?? employee.salaryStructures[0];

  return (
    <div className="space-y-6">
      {/* Breadcrumbs */}
      <nav className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
        <Link href="/hrm" className="hover:text-amber-700">
          HRM
        </Link>
        <ChevronRight className="h-3.5 w-3.5" />
        <Link href="/hrm" className="hover:text-amber-700">
          Employees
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
                  {employee.designation} &bull; {employee.department?.name ?? "No Department"}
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

      {/* 8 Profile Section Tabs */}
      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="w-full justify-start">
          <TabsTrigger value="records" className="gap-1.5">
            <FileText className="h-3.5 w-3.5" /> Employee Records
          </TabsTrigger>
          <TabsTrigger value="attendance" className="gap-1.5">
            <Clock className="h-3.5 w-3.5" /> Attendance &amp; Location
          </TabsTrigger>
          <TabsTrigger value="leave" className="gap-1.5">
            <CalendarClock className="h-3.5 w-3.5" /> Leave
          </TabsTrigger>
          <TabsTrigger value="payroll" className="gap-1.5">
            <Wallet className="h-3.5 w-3.5" /> Payroll &amp; Comp
          </TabsTrigger>
          <TabsTrigger value="expenses" className="gap-1.5">
            <Receipt className="h-3.5 w-3.5" /> Expenses
          </TabsTrigger>
        </TabsList>

        <TabsContent value="records">
          <RecordsTab
            employee={employee}
            permissions={permissions}
            masters={masters}
            onReload={() => refreshProfile(false)}
            onRevealSensitive={(reveal) => refreshProfile(reveal)}
          />
        </TabsContent>

        <TabsContent value="attendance">
          {employee.empCode === "JI-EMP-001" ? (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Super Admin Attendance Exemption</CardTitle>
                <CardDescription>
                  Biometric face enrollment and daily GPS check-in are configured for staff employees, not Super Admin. Open any staff employee profile (e.g. Karan Shah, Kishor Parmar, Harshad Barot) to manage their Attendance &amp; Face.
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

        <TabsContent value="leave">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Leave Balances (FY Apr&ndash;Mar)</CardTitle>
              <CardDescription>
                Current financial year quotas, accrued balances, pending holds, and days used.
              </CardDescription>
            </CardHeader>
            <CardContent className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              {employee.leaveBalances.map((lb) => (
                <div key={lb.id} className="rounded-lg border border-slate-200 p-3">
                  <p className="text-xs font-medium text-slate-600">
                    {lb.policy?.name || lb.leaveType}
                  </p>
                  <p className="text-xl font-bold text-slate-900 mt-1">{lb.available} d</p>
                  <p className="text-[11px] text-slate-500">
                    Used {lb.used} &bull; Pending {lb.pending ?? 0} / {lb.allocated}
                  </p>
                </div>
              ))}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="payroll" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Payroll &amp; Compensation</CardTitle>
              <CardDescription>
                Current monthly salary structure &amp; downloadable payslips (masked by role).
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {currentSalary ? (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-sm">
                  <div>
                    <p className="text-xs text-slate-500">Basic</p>
                    <p className="font-semibold">{formatINR(currentSalary.basic)}</p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">HRA</p>
                    <p className="font-semibold">{formatINR(currentSalary.hra)}</p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Gross Monthly</p>
                    <p className="font-semibold text-emerald-700">
                      {formatINR(currentSalary.grossMonthly)}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Monthly CTC</p>
                    <p className="font-semibold">{formatINR(currentSalary.ctcMonthly)}</p>
                  </div>
                </div>
              ) : (
                <p className="text-sm text-slate-500">
                  Salary details are hidden for your role or not yet configured.
                </p>
              )}

              {employee.payrollItems && employee.payrollItems.length > 0 && (
                <div className="border-t border-slate-100 pt-3 space-y-2">
                  <p className="text-xs font-semibold text-slate-700">Released Payslips</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {employee.payrollItems.map((pi) => (
                      <div
                        key={pi.id}
                        className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-xs"
                      >
                        <div>
                          <p className="font-semibold text-slate-900">
                            {String(pi.month).padStart(2, "0")}/{pi.year} ({pi.runType})
                          </p>
                          <p className="text-slate-500">
                            Net {formatINR(pi.netPay)} &bull; {pi.status}
                          </p>
                        </div>
                        <a
                          href={`/api/hrm/payroll/export?type=payslip&itemId=${pi.id}`}
                          className="rounded border border-slate-200 px-2 py-1 font-medium text-blue-600 hover:bg-slate-50"
                        >
                          PDF
                        </a>
                      </div>
                    ))}
                  </div>
                </div>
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
                  Multi-line expense claims, field-visit mileage, travel advances &amp; payout statements.
                </CardDescription>
              </div>
              <Link
                href="/hrm?tab=expenses"
                className="inline-flex items-center rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Receipt className="mr-1.5 h-3.5 w-3.5 text-amber-600" /> Open Expenses Tab
              </Link>
            </CardHeader>
            <CardContent>
              {employee.expenseClaims.length === 0 ? (
                <p className="text-sm text-slate-500">No expense claims yet.</p>
              ) : (
                <div className="space-y-2">
                  {employee.expenseClaims.map((ex) => (
                    <div
                      key={ex.id}
                      className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-sm"
                    >
                      <span>
                        {ex.claimNumber} &bull; {ex.category} ({formatDateIN(ex.expenseDate)})
                      </span>
                      <div className="flex items-center gap-2">
                        <span className="font-semibold">{formatINR(ex.amount)}</span>
                        <Badge variant="outline">{ex.status}</Badge>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
