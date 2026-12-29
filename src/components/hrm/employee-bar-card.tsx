"use client";

import Link from "next/link";
import {
  Building,
  CalendarPlus,
  Clock,
  Edit,
  Eye,
  MapPin,
  MoreVertical,
  UserCheck,
} from "lucide-react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import {
  AttendanceStatus,
  EmployeeGroup,
  EmployeeStatus,
  EmploymentType,
  FaceEnrollmentStatus,
} from "@prisma/client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FACE_STATUS_BADGE } from "@/components/hrm/face/face-enrollment-flow";

export interface EmployeeRowItem {
  id: string;
  empCode: string;
  branch?: string;
  verifiedDocs?: number;
  requiredDocs?: number;
  fullName: string;
  firstName: string;
  lastName: string;
  photoUrl: string | null;
  email: string;
  phone: string;
  designation: string;
  grade: string | null;
  empGroup: EmployeeGroup;
  employmentType: EmploymentType;
  status: EmployeeStatus;
  faceStatus: FaceEnrollmentStatus;
  joiningDate: string;
  department: { id: string; name: string; code: string } | null;
  workLocation: { id: string; name: string; type: string; selfieRequired: boolean } | null;
  shift: { id: string; name: string; type: string } | null;
  reportingManager: { id: string; fullName: string; empCode: string } | null;
  todayAttendance: {
    status: AttendanceStatus;
    checkInAt: string | null;
    outsideGeofence: boolean;
  };
}

export const EMP_STATUS_CONFIG: Record<
  EmployeeStatus,
  { label: string; variant: "success" | "warning" | "info" | "destructive" | "secondary" }
> = {
  ACTIVE: { label: "Active", variant: "success" },
  ON_PROBATION: { label: "On Probation", variant: "info" },
  ON_LEAVE: { label: "On Leave", variant: "warning" },
  NOTICE_PERIOD: { label: "Notice Period", variant: "warning" },
  EXITED: { label: "Exited", variant: "destructive" },
};

export const ATTENDANCE_CHIP_CONFIG: Record<
  AttendanceStatus,
  { label: string; variant: "success" | "warning" | "info" | "destructive" | "secondary" }
> = {
  PRESENT: { label: "Present", variant: "success" },
  LATE: { label: "Late", variant: "warning" },
  FIELD_VISIT: { label: "Field Visit", variant: "info" },
  HALF_DAY: { label: "Half Day", variant: "warning" },
  ON_LEAVE: { label: "On Leave", variant: "secondary" },
  ABSENT: { label: "Absent", variant: "destructive" },
  HOLIDAY: { label: "Holiday", variant: "secondary" },
  WEEKLY_OFF: { label: "Weekly Off", variant: "secondary" },
};

export function getInitials(name: string): string {
  return name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
}

export function EmployeeBarCard({
  employee,
  canEdit,
  onQuickAction,
}: {
  employee: EmployeeRowItem;
  canEdit: boolean;
  onQuickAction: (action: "attendance" | "leave", employee: EmployeeRowItem) => void;
}) {
  const statusInfo = EMP_STATUS_CONFIG[employee.status];
  const attInfo = ATTENDANCE_CHIP_CONFIG[employee.todayAttendance.status];
  const faceInfo = FACE_STATUS_BADGE[employee.faceStatus ?? "NOT_ENROLLED"];

  return (
    <div className="group flex flex-col lg:flex-row lg:items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white px-4 py-3.5 shadow-2xs transition-all hover:border-amber-400 hover:shadow-md">
      {/* Left identity + org info */}
      <Link
        href={`/hrm/employees/${employee.id}`}
        className="flex flex-1 items-start sm:items-center gap-3.5 min-w-0"
      >
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-slate-900 text-sm font-semibold text-amber-400">
          {getInitials(employee.fullName)}
        </div>
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-slate-900 group-hover:text-amber-700 truncate">
              {employee.fullName}
            </span>
            <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-medium text-slate-600">
              {employee.empCode}
            </span>
            <span className="text-xs text-slate-400 hidden sm:inline">&bull;</span>
            <span className="text-xs font-medium text-slate-600 truncate">
              {employee.designation}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
            <span className="inline-flex items-center gap-1">
              <Building className="h-3.5 w-3.5 text-slate-400" />
              {employee.department?.name ?? "Unassigned"}
            </span>
            {employee.branch && <span>{employee.branch}</span>}
            {!!employee.requiredDocs && <span className={employee.requiredDocs===employee.verifiedDocs?"text-emerald-700":"text-amber-700"}>
              {employee.verifiedDocs}/{employee.requiredDocs} documents verified ({Math.round(100*(employee.verifiedDocs??0)/employee.requiredDocs)}%)
            </span>}
            {employee.workLocation && (
              <span className="inline-flex items-center gap-1">
                <MapPin className="h-3.5 w-3.5 text-slate-400" />
                {employee.workLocation.name}
              </span>
            )}
            <span className="inline-flex items-center gap-1">
              <UserCheck className="h-3.5 w-3.5 text-slate-400" />
              Mgr: {employee.reportingManager?.fullName ?? "Top Management"}
            </span>
          </div>
        </div>
      </Link>

      {/* Right status chips + quick actions */}
      <div className="flex flex-wrap items-center justify-between lg:justify-end gap-2.5 shrink-0 border-t lg:border-t-0 border-slate-100 pt-2.5 lg:pt-0">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={statusInfo.variant}>{statusInfo.label}</Badge>
          <Badge variant={faceInfo.variant}>{faceInfo.label}</Badge>
          <Badge variant={attInfo.variant} className="gap-1">
            <Clock className="h-3 w-3" />
            Today: {attInfo.label}
          </Badge>
          {employee.todayAttendance.outsideGeofence && (
            <Badge variant="destructive">Outside Geofence</Badge>
          )}
        </div>

        <div className="flex items-center gap-1">
          <Button asChild size="sm" variant="outline">
            <Link href={`/hrm/employees/${employee.id}`}>
              <Eye className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">View</span>
            </Link>
          </Button>

          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <Button variant="ghost" size="icon" aria-label="Quick actions">
                <MoreVertical className="h-4 w-4 text-slate-500" />
              </Button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                align="end"
                sideOffset={6}
                className="z-50 min-w-44 rounded-lg border border-slate-200 bg-white p-1 shadow-lg text-sm"
              >
                <DropdownMenu.Item asChild>
                  <Link
                    href={`/hrm/employees/${employee.id}`}
                    className="flex items-center gap-2 rounded-md px-2.5 py-2 text-slate-700 hover:bg-slate-100 outline-none cursor-pointer"
                  >
                    <Eye className="h-4 w-4 text-slate-500" />
                    View Profile
                  </Link>
                </DropdownMenu.Item>
                {canEdit && (
                  <DropdownMenu.Item asChild>
                    <Link
                      href={`/hrm/employees/${employee.id}?edit=1`}
                      className="flex items-center gap-2 rounded-md px-2.5 py-2 text-slate-700 hover:bg-slate-100 outline-none cursor-pointer"
                    >
                      <Edit className="h-4 w-4 text-slate-500" />
                      Edit Employee
                    </Link>
                  </DropdownMenu.Item>
                )}
                <DropdownMenu.Item
                  onSelect={() => onQuickAction("attendance", employee)}
                  className="flex items-center gap-2 rounded-md px-2.5 py-2 text-slate-700 hover:bg-slate-100 outline-none cursor-pointer"
                >
                  <Clock className="h-4 w-4 text-slate-500" />
                  Mark Attendance
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  onSelect={() => onQuickAction("leave", employee)}
                  className="flex items-center gap-2 rounded-md px-2.5 py-2 text-slate-700 hover:bg-slate-100 outline-none cursor-pointer"
                >
                  <CalendarPlus className="h-4 w-4 text-slate-500" />
                  Apply Leave
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </div>
      </div>
    </div>
  );
}
