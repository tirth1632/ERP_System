"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Clock, Sliders, Trash2, UserCheck, Users } from "lucide-react";
import { emitHrmLiveUpdate, useHrmLiveRefresh } from "@/lib/hrm-live-sync";
import { formatHHMM12h, formatINR } from "@/lib/utils";
import { calculateShiftDurationHours } from "@/modules/hrm/services/shift-attendance.service";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import {
  FlagRuleRow,
  FlagRulesSettings,
  SharedKioskRow,
} from "@/components/hrm/attendance/flag-rules-settings";

interface AttendanceSettingsPayload {
  payrollWorkHours?: number;
  settings: {
    faceMatchThreshold: number;
    maxFaceRetries: number;
    selfieRetentionDays: number;
    maxGpsAccuracyMeters: number;
    maxTravelSpeedKmh: number;
    patternAlertThreshold30d?: number;
    random1nSampleRate?: number;
    regularizationWindowDays?: number;
    regularizationMonthlyCap?: number;
    regularizationAutoEscalateDays?: number;
    dpdpPolicyVersion: string;
    dpdpPolicyText: string;
  };
  locations: Array<{
    id: string;
    name: string;
    type: string;
    latitude: number;
    longitude: number;
    radiusMeters: number;
    selfieRequired: boolean;
  }>;
  shifts: Array<{
    id: string;
    name: string;
    code?: string;
    startTime: string;
    endTime: string;
    graceMinutes: number;
    fullDayHours: number;
    halfDayHours: number;
    secondFourthSatOff: boolean;
    overtimeEligible: boolean;
    overtimeMultiplier: number;
    hourlyRateDivisorDays: number;
    hourlyRateDivisorHours: number;
  }>;
  flagRules?: FlagRuleRow[];
  sharedKiosks?: SharedKioskRow[];
  employees?: Array<{
    id: string;
    empCode: string;
    fullName: string;
    departmentName: string;
    hasStructure: boolean;
    grossMonthly: number;
    overtimeConfig: {
      overtimeEligible: boolean | null;
      hourlyRateOverride: number;
      multiplierOverride: number;
      extraOtAllowance: number;
    };
  }>;
}

export function AttendanceSettingsPanel() {
  const [settingsData, setSettingsData] =
    useState<AttendanceSettingsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);

  // User-friendly Daily Work Hours & Standard Schedule controls
  const [targetShiftId, setTargetShiftId] = useState("");
  const [wsStartTime, setWsStartTime] = useState("09:30");
  const [wsEndTime, setWsEndTime] = useState("18:30");
  const [wsDailyHours, setWsDailyHours] = useState(8.5);
  const [wsHalfDayHours, setWsHalfDayHours] = useState(4.5);
  const [wsGraceMinutes, setWsGraceMinutes] = useState(15);
  const [syncAllShiftsHours, setSyncAllShiftsHours] = useState(true);
  const [savingSchedule, setSavingSchedule] = useState(false);

  // Overtime Payment Adjustment (Single & Multiple Employees)
  const [otAdjMode, setOtAdjMode] = useState<"SINGLE" | "MULTIPLE">("SINGLE");
  const [otSingleEmpId, setOtSingleEmpId] = useState("");
  const [otDeptFilter, setOtDeptFilter] = useState("ALL");
  const [otSearch, setOtSearch] = useState("");
  const [otSelectedIds, setOtSelectedIds] = useState<string[]>([]);
  const [otEligibleChoice, setOtEligibleChoice] = useState<"KEEP" | "YES" | "NO">("KEEP");
  const [otCustomRate, setOtCustomRate] = useState("0");
  const [otMultiplier, setOtMultiplier] = useState("0");
  const [otExtraPay, setOtExtraPay] = useState("0");
  const [savingOtAdj, setSavingOtAdj] = useState(false);

  function hydrateOtEmployee(emp?: NonNullable<AttendanceSettingsPayload["employees"]>[number]) {
    if (!emp) return;
    setOtSingleEmpId(emp.id);
    setOtCustomRate(String(emp.overtimeConfig.hourlyRateOverride ?? 0));
    setOtMultiplier(String(emp.overtimeConfig.multiplierOverride ?? 0));
    setOtExtraPay(String(emp.overtimeConfig.extraOtAllowance ?? 0));
    setOtEligibleChoice(
      emp.overtimeConfig.overtimeEligible === true
        ? "YES"
        : emp.overtimeConfig.overtimeEligible === false
        ? "NO"
        : "KEEP"
    );
  }

  function hydrateScheduleFromShift(
    shift?: AttendanceSettingsPayload["shifts"][number]
  ) {
    if (!shift) return;
    setTargetShiftId(shift.id);
    setWsStartTime(shift.startTime);
    setWsEndTime(shift.endTime);
    setWsDailyHours(shift.fullDayHours ?? shift.hourlyRateDivisorHours ?? 8.5);
    setWsHalfDayHours(shift.halfDayHours ?? 4.5);
    setWsGraceMinutes(shift.graceMinutes ?? 15);
  }

  const loadSettings = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/hrm/attendance/settings", {
        cache: "no-store",
      });
      if (res.status === 403) {
        setForbidden(true);
        return;
      }
      if (res.ok) {
        const data: AttendanceSettingsPayload = await res.json();
        setSettingsData(data);
        const preferred =
          data.shifts.find((s) => s.code === "GEN") ?? data.shifts[0];
        hydrateScheduleFromShift(preferred);
        if (data.employees && data.employees.length > 0) {
          const withStruct = data.employees.find((e) => e.hasStructure) ?? data.employees[0];
          hydrateOtEmployee(withStruct);
        }
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  useHrmLiveRefresh(() => void loadSettings(), { ignoreSource: "attendance-settings" });

  async function saveAttendanceConfig(payload: Record<string, unknown>) {
    const res = await fetch("/api/hrm/attendance/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      toast.error(err.error || "Failed to save attendance settings");
      return;
    }
    toast.success("Attendance settings saved");
    await loadSettings();
    emitHrmLiveUpdate("attendance-settings");
  }

  async function purgeExpiredSelfies() {
    const res = await fetch("/api/hrm/attendance/settings", { method: "POST" });
    const out = await res.json();
    if (res.ok) {
      toast.success(`Purged ${out.purgedCount} expired selfie snapshot(s).`);
    } else {
      toast.error(out.error || "Failed to purge expired selfies");
    }
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-44 rounded-xl bg-slate-100 animate-pulse" />
        <div className="h-44 rounded-xl bg-slate-100 animate-pulse" />
      </div>
    );
  }

  if (forbidden || !settingsData) {
    return (
      <Card>
        <CardContent className="py-8 text-center text-sm text-slate-500">
          Attendance, Geofence, Shift &amp; Face Recognition policy controls are managed by Super Admin / HR Admin.
        </CardContent>
      </Card>
    );
  }

  async function saveDefaultSchedule(e: React.FormEvent) {
    e.preventDefault();
    setSavingSchedule(true);
    try {
      await saveAttendanceConfig({
        defaultWorkSchedule: {
          targetShiftId: targetShiftId || undefined,
          startTime: wsStartTime,
          endTime: wsEndTime,
          dailyWorkHours: wsDailyHours,
          halfDayHours: wsHalfDayHours,
          graceMinutes: wsGraceMinutes,
          syncDailyHoursToAllShifts: syncAllShiftsHours,
        },
      });
    } finally {
      setSavingSchedule(false);
    }
  }

  const allEmployees = settingsData.employees ?? [];
  const otDepartments = Array.from(new Set(allEmployees.map((e) => e.departmentName))).sort();
  const filteredOtEmployees = allEmployees.filter((e) => {
    if (otDeptFilter !== "ALL" && e.departmentName !== otDeptFilter) return false;
    const q = otSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      e.fullName.toLowerCase().includes(q) ||
      e.empCode.toLowerCase().includes(q) ||
      e.departmentName.toLowerCase().includes(q)
    );
  });
  const configuredOtEmployees = allEmployees.filter(
    (e) =>
      e.overtimeConfig.hourlyRateOverride > 0 ||
      e.overtimeConfig.multiplierOverride > 0 ||
      e.overtimeConfig.extraOtAllowance > 0 ||
      e.overtimeConfig.overtimeEligible !== null
  );

  async function saveOvertimePaymentAdjustment(e: React.FormEvent) {
    e.preventDefault();
    const overtimeConfig = {
      ...(otEligibleChoice === "YES"
        ? { overtimeEligible: true }
        : otEligibleChoice === "NO"
        ? { overtimeEligible: false }
        : {}),
      hourlyRateOverride: Number(otCustomRate) || 0,
      multiplierOverride: Number(otMultiplier) || 0,
      extraOtAllowance: Number(otExtraPay) || 0,
    };

    if (otAdjMode === "SINGLE") {
      const empId = otSingleEmpId || allEmployees.find((em) => em.hasStructure)?.id;
      if (!empId) {
        toast.error("Select an employee with an active salary structure.");
        return;
      }
      setSavingOtAdj(true);
      try {
        const res = await fetch("/api/hrm/payroll/structures", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "UPDATE_OVERTIME_CONFIG",
            employeeId: empId,
            overtimeConfig,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          toast.error(data.error || "Failed to save overtime payment adjustment");
          return;
        }
        toast.success("Overtime payment adjustment saved for employee");
        await loadSettings();
        emitHrmLiveUpdate("attendance-settings");
      } finally {
        setSavingOtAdj(false);
      }
      return;
    }

    if (otSelectedIds.length === 0) {
      toast.error("Select at least one employee in Multiple Employees mode.");
      return;
    }
    setSavingOtAdj(true);
    try {
      const res = await fetch("/api/hrm/payroll/structures", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "BULK_UPDATE_OVERTIME_CONFIG",
          employeeIds: otSelectedIds,
          overtimeConfig,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Failed to apply bulk overtime payment adjustment");
        return;
      }
      toast.success(
        `Applied overtime payment adjustment to ${data.updatedCount} employee(s)${
          data.skippedCount > 0 ? ` (${data.skippedCount} skipped without salary structure)` : ""
        }`
      );
      await loadSettings();
      emitHrmLiveUpdate("attendance-settings");
    } finally {
      setSavingOtAdj(false);
    }
  }

  async function resetEmployeeOtAdjustment(employeeId: string) {
    setSavingOtAdj(true);
    try {
      const res = await fetch("/api/hrm/payroll/structures", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "UPDATE_OVERTIME_CONFIG",
          employeeId,
          overtimeConfig: {
            overtimeEligible: null,
            hourlyRateOverride: 0,
            multiplierOverride: 0,
            extraOtAllowance: 0,
          },
        }),
      });
      if (res.ok) {
        toast.success("Reset overtime adjustment to company defaults");
        await loadSettings();
        emitHrmLiveUpdate("attendance-settings");
      } else {
        toast.error("Failed to reset overtime adjustment");
      }
    } finally {
      setSavingOtAdj(false);
    }
  }

  return (
    <div className="space-y-4">
      <Card className="border-blue-200/80 bg-gradient-to-br from-blue-50/40 via-white to-white">
        <CardHeader className="pb-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <CardTitle className="text-base flex items-center gap-2">
              <Clock className="h-4 w-4 text-blue-600" />
              Daily Work Hours &amp; Standard Timing
            </CardTitle>
            <CardDescription className="text-xs mt-0.5">
              Set daily working hours and start/end timing used across Attendance marking, Late/Half-day rules, Overtime detection, and Payroll OT rate.
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { label: "8h (9:30–5:30)", start: "09:30", end: "17:30", hrs: 8 },
              { label: "8.5h (9:30–6:00)", start: "09:30", end: "18:00", hrs: 8.5 },
              { label: "9h (9:30–6:30)", start: "09:30", end: "18:30", hrs: 9 },
            ].map((preset) => (
              <Button
                key={preset.label}
                type="button"
                variant="outline"
                size="sm"
                className="h-7 px-2.5 text-[11px] bg-white"
                onClick={() => {
                  setWsStartTime(preset.start);
                  setWsEndTime(preset.end);
                  setWsDailyHours(preset.hrs);
                  setWsHalfDayHours(Math.round((preset.hrs / 2) * 2) / 2);
                }}
              >
                {preset.label}
              </Button>
            ))}
          </div>
        </CardHeader>
        <CardContent>
          <form onSubmit={saveDefaultSchedule} className="space-y-3.5 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-start">
              <div className="space-y-1">
                <Label className="block">Schedule / Shift</Label>
                <Select
                  value={targetShiftId}
                  onChange={(e) => {
                    const found = settingsData.shifts.find(
                      (s) => s.id === e.target.value
                    );
                    hydrateScheduleFromShift(found);
                  }}
                >
                  {settingsData.shifts.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </Select>
                <p className="text-[11px] text-slate-500">
                  Primary shift timing to update.
                </p>
              </div>
              <div className="space-y-1">
                <Label className="block">Start Time</Label>
                <Input
                  type="time"
                  value={wsStartTime}
                  onChange={(e) => {
                    const nextStart = e.target.value;
                    setWsStartTime(nextStart);
                    const hrs = calculateShiftDurationHours(nextStart, wsEndTime);
                    setWsDailyHours(hrs);
                    setWsHalfDayHours(Math.max(0.5, Math.round((hrs / 2) * 2) / 2));
                  }}
                  required
                />
                <p className="text-[11px] text-slate-500">
                  {formatHHMM12h(wsStartTime)} check-in time
                </p>
              </div>
              <div className="space-y-1">
                <Label className="block">End Time</Label>
                <Input
                  type="time"
                  value={wsEndTime}
                  onChange={(e) => {
                    const nextEnd = e.target.value;
                    setWsEndTime(nextEnd);
                    const hrs = calculateShiftDurationHours(wsStartTime, nextEnd);
                    setWsDailyHours(hrs);
                    setWsHalfDayHours(Math.max(0.5, Math.round((hrs / 2) * 2) / 2));
                  }}
                  required
                />
                <p className="text-[11px] text-slate-500">
                  {formatHHMM12h(wsEndTime)} check-out time
                </p>
              </div>
              <div className="space-y-1">
                <Label className="block">Daily Work Hours</Label>
                <Input
                  type="number"
                  step="0.25"
                  min="1"
                  max="16"
                  value={wsDailyHours}
                  onChange={(e) => {
                    const hrs = Math.max(1, Number(e.target.value) || 8);
                    setWsDailyHours(hrs);
                    setWsHalfDayHours(Math.max(0.5, Math.round((hrs / 2) * 2) / 2));
                  }}
                  required
                />
                <p className="text-[11px] text-slate-500">
                  Span: {calculateShiftDurationHours(wsStartTime, wsEndTime)}h (OT starts after {wsDailyHours}h)
                </p>
              </div>
              <div className="space-y-1">
                <Label className="block">Half-Day Threshold (hrs)</Label>
                <Input
                  type="number"
                  step="0.5"
                  min="0.5"
                  max="12"
                  value={wsHalfDayHours}
                  onChange={(e) => setWsHalfDayHours(Number(e.target.value) || 4)}
                  required
                />
                <p className="text-[11px] text-slate-500">
                  Less than {wsHalfDayHours}h = Half Day
                </p>
              </div>
              <div className="space-y-1">
                <Label className="block">Late Grace (mins)</Label>
                <Input
                  type="number"
                  min="0"
                  max="120"
                  value={wsGraceMinutes}
                  onChange={(e) => setWsGraceMinutes(Number(e.target.value) || 0)}
                  required
                />
                <p className="text-[11px] text-slate-500">
                  Allowed delay after {formatHHMM12h(wsStartTime)}
                </p>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-3.5 py-2.5">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline" className="bg-blue-50 text-blue-800 border-blue-200">
                    {formatHHMM12h(wsStartTime)} &ndash; {formatHHMM12h(wsEndTime)}
                  </Badge>
                  <span className="font-semibold text-slate-800">
                    {wsDailyHours} hrs/day full shift
                  </span>
                  <span className="text-slate-500">
                    &bull; Half-day &lt; {wsHalfDayHours} hrs &bull; OT after {wsDailyHours} hrs
                  </span>
                </div>
                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer pt-0.5">
                  <input
                    type="checkbox"
                    checked={syncAllShiftsHours}
                    onChange={(e) => setSyncAllShiftsHours(e.target.checked)}
                  />
                  Apply Daily Work Hours ({wsDailyHours}h full day, {wsHalfDayHours}h half-day) to all active shifts &amp; Payroll OT divisor
                </label>
              </div>
              <Button type="submit" disabled={savingSchedule} className="shrink-0">
                {savingSchedule ? "Saving..." : "Save Work Hours"}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* Overtime Payment Adjustment (Single & Multiple Employees) */}
      <Card className="border-indigo-200/80 bg-gradient-to-br from-indigo-50/35 via-white to-white">
        <CardHeader className="pb-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <CardTitle className="text-base flex items-center gap-2">
              <Sliders className="h-4 w-4 text-indigo-600" />
              Overtime Payment Adjustment
            </CardTitle>
            <CardDescription className="text-xs mt-0.5">
              Adjust custom hourly OT rate, OT multiplier, or extra OT allowance for a single employee or multiple employees at once. Applied automatically in months with approved overtime.
            </CardDescription>
          </div>
          <div className="inline-flex rounded-lg bg-slate-100 p-1 gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setOtAdjMode("SINGLE")}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold transition-colors ${
                otAdjMode === "SINGLE"
                  ? "bg-white text-slate-900 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <UserCheck className="h-3.5 w-3.5" /> Single Person
            </button>
            <button
              type="button"
              onClick={() => setOtAdjMode("MULTIPLE")}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold transition-colors ${
                otAdjMode === "MULTIPLE"
                  ? "bg-white text-slate-900 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <Users className="h-3.5 w-3.5" /> Multiple Persons ({otSelectedIds.length})
            </button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4 text-xs">
          <form onSubmit={saveOvertimePaymentAdjustment} className="space-y-3.5">
            {otAdjMode === "SINGLE" ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label>Select Employee</Label>
                  <Select
                    value={otSingleEmpId}
                    onChange={(e) => {
                      const found = allEmployees.find((em) => em.id === e.target.value);
                      hydrateOtEmployee(found);
                    }}
                  >
                    {allEmployees.map((em) => (
                      <option key={em.id} value={em.id} disabled={!em.hasStructure}>
                        {em.fullName} ({em.empCode}) &mdash; {em.departmentName}
                        {!em.hasStructure ? " [No Salary Set]" : ""}
                      </option>
                    ))}
                  </Select>
                  <p className="text-[11px] text-slate-500">
                    Choose an employee to set or update their overtime pay rate.
                  </p>
                </div>
                <div className="space-y-1">
                  <Label>Overtime Eligibility</Label>
                  <Select
                    value={otEligibleChoice}
                    onChange={(e) => setOtEligibleChoice(e.target.value as "KEEP" | "YES" | "NO")}
                  >
                    <option value="KEEP">Keep Current / Standard Policy</option>
                    <option value="YES">Yes &mdash; Overtime Eligible</option>
                    <option value="NO">No &mdash; Not Eligible</option>
                  </Select>
                  <p className="text-[11px] text-slate-500">
                    Controls whether approved OT hours are paid in payroll.
                  </p>
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Select
                      value={otDeptFilter}
                      onChange={(e) => setOtDeptFilter(e.target.value)}
                      className="w-48 h-8 text-xs"
                      aria-label="Filter employees by department"
                    >
                      <option value="ALL">All Departments</option>
                      {otDepartments.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </Select>
                    <Input
                      value={otSearch}
                      onChange={(e) => setOtSearch(e.target.value)}
                      placeholder="Search name or code..."
                      className="w-48 h-8 text-xs"
                    />
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 px-2.5 text-xs"
                      onClick={() =>
                        setOtSelectedIds(
                          filteredOtEmployees.filter((e) => e.hasStructure).map((e) => e.id)
                        )
                      }
                    >
                      Select All ({filteredOtEmployees.filter((e) => e.hasStructure).length})
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2.5 text-xs"
                      onClick={() => setOtSelectedIds([])}
                    >
                      Clear
                    </Button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5 max-h-44 overflow-y-auto pr-1">
                  {filteredOtEmployees.map((em) => {
                    const checked = otSelectedIds.includes(em.id);
                    return (
                      <label
                        key={em.id}
                        className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 cursor-pointer ${
                          checked
                            ? "border-indigo-400 bg-indigo-50/50"
                            : "border-slate-200 bg-slate-50/40 hover:bg-slate-50"
                        } ${!em.hasStructure ? "opacity-50 cursor-not-allowed" : ""}`}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <input
                            type="checkbox"
                            disabled={!em.hasStructure}
                            checked={checked}
                            onChange={(e) => {
                              setOtSelectedIds((prev) =>
                                e.target.checked
                                  ? [...prev, em.id]
                                  : prev.filter((id) => id !== em.id)
                              );
                            }}
                          />
                          <span className="truncate">
                            <strong className="text-slate-900">{em.fullName}</strong>
                            <span className="block text-[10px] text-slate-500">
                              {em.empCode} &bull; {em.departmentName}
                            </span>
                          </span>
                        </span>
                        {(em.overtimeConfig.hourlyRateOverride > 0 ||
                          em.overtimeConfig.multiplierOverride > 0 ||
                          em.overtimeConfig.extraOtAllowance > 0) && (
                          <Badge variant="outline" className="text-[10px] shrink-0">
                            Custom
                          </Badge>
                        )}
                      </label>
                    );
                  })}
                </div>

                <div className="pt-1">
                  <Label>Overtime Eligibility (for Selected)</Label>
                  <Select
                    value={otEligibleChoice}
                    onChange={(e) => setOtEligibleChoice(e.target.value as "KEEP" | "YES" | "NO")}
                    className="max-w-xs mt-1"
                  >
                    <option value="KEEP">Keep Each Employee&apos;s Existing Setting</option>
                    <option value="YES">Set Yes (Overtime Eligible)</option>
                    <option value="NO">Set No (Not Eligible)</option>
                  </Select>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1">
                <Label>Custom OT Hourly Rate (INR/hr)</Label>
                <Input
                  type="number"
                  min="0"
                  step="1"
                  value={otCustomRate}
                  onChange={(e) => setOtCustomRate(e.target.value)}
                />
                <p className="text-[11px] text-slate-500">
                  Leave 0 to auto-calculate from Gross / 26 / {settingsData.payrollWorkHours ?? wsDailyHours}.
                </p>
              </div>
              <div className="space-y-1">
                <Label>OT Multiplier (e.g. 1.5, 2)</Label>
                <Input
                  type="number"
                  min="0"
                  max="10"
                  step="0.25"
                  value={otMultiplier}
                  onChange={(e) => setOtMultiplier(e.target.value)}
                />
                <p className="text-[11px] text-slate-500">
                  Leave 0 for default (2x for overtime-eligible staff).
                </p>
              </div>
              <div className="space-y-1">
                <Label>Extra Overtime Pay (INR)</Label>
                <Input
                  type="number"
                  min="0"
                  step="10"
                  value={otExtraPay}
                  onChange={(e) => setOtExtraPay(e.target.value)}
                />
                <p className="text-[11px] text-slate-500">
                  Flat extra allowance added only in months with OT &gt; 0h.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <p className="text-[11px] text-slate-500">
                Leave numeric fields at 0 to rely on company defaults. Changes apply on next payroll calculation.
              </p>
              <Button type="submit" size="sm" disabled={savingOtAdj}>
                {savingOtAdj
                  ? "Saving..."
                  : otAdjMode === "SINGLE"
                  ? "Save Employee OT Adjustment"
                  : `Apply to ${otSelectedIds.length} Employee(s)`}
              </Button>
            </div>
          </form>

          {configuredOtEmployees.length > 0 && (
            <div className="border-t border-slate-200 pt-3 space-y-2">
              <p className="font-semibold text-slate-800">
                Active Overtime Payment Overrides ({configuredOtEmployees.length})
              </p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-48 overflow-y-auto pr-1">
                {configuredOtEmployees.map((em) => (
                  <div
                    key={em.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-900 truncate">
                        {em.fullName} ({em.empCode})
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Rate:{" "}
                        {em.overtimeConfig.hourlyRateOverride > 0
                          ? `${formatINR(em.overtimeConfig.hourlyRateOverride)}/hr`
                          : "Auto"}{" "}
                        &bull; Mult:{" "}
                        {em.overtimeConfig.multiplierOverride > 0
                          ? `${em.overtimeConfig.multiplierOverride}x`
                          : "Default"}{" "}
                        &bull; Extra: {formatINR(em.overtimeConfig.extraOtAllowance)}
                        {em.overtimeConfig.overtimeEligible !== null
                          ? ` • Eligible: ${em.overtimeConfig.overtimeEligible ? "Yes" : "No"}`
                          : ""}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 px-2 text-xs"
                        onClick={() => {
                          setOtAdjMode("SINGLE");
                          hydrateOtEmployee(em);
                        }}
                      >
                        Edit
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-xs text-slate-500"
                        onClick={() => void resetEmployeeOtAdjustment(em.id)}
                      >
                        Reset
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle className="text-base">
              Face Recognition, Anti-Spoofing, Retention &amp; Regularization Policy
            </CardTitle>
          </div>
          <Button variant="outline" size="sm" onClick={purgeExpiredSelfies}>
            <Trash2 className="h-3.5 w-3.5" /> Purge Expired Selfies
          </Button>
        </CardHeader>
        <CardContent className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          <div className="space-y-1">
            <Label>Face Match Threshold</Label>
            <Input
              type="number"
              step="0.01"
              value={settingsData.settings.faceMatchThreshold}
              onChange={(e) =>
                setSettingsData({
                  ...settingsData,
                  settings: {
                    ...settingsData.settings,
                    faceMatchThreshold: Number(e.target.value),
                  },
                })
              }
            />
          </div>
          <div className="space-y-1">
            <Label>Max Face Retries</Label>
            <Input
              type="number"
              value={settingsData.settings.maxFaceRetries}
              onChange={(e) =>
                setSettingsData({
                  ...settingsData,
                  settings: {
                    ...settingsData.settings,
                    maxFaceRetries: Number(e.target.value),
                  },
                })
              }
            />
          </div>
          <div className="space-y-1">
            <Label>Selfie Retention (Days)</Label>
            <Input
              type="number"
              value={settingsData.settings.selfieRetentionDays}
              onChange={(e) =>
                setSettingsData({
                  ...settingsData,
                  settings: {
                    ...settingsData.settings,
                    selfieRetentionDays: Number(e.target.value),
                  },
                })
              }
            />
          </div>
          <div className="space-y-1">
            <Label>Max GPS Accuracy (m)</Label>
            <Input
              type="number"
              value={settingsData.settings.maxGpsAccuracyMeters}
              onChange={(e) =>
                setSettingsData({
                  ...settingsData,
                  settings: {
                    ...settingsData.settings,
                    maxGpsAccuracyMeters: Number(e.target.value),
                  },
                })
              }
            />
          </div>
          <div className="space-y-1">
            <Label>Pattern Alert (Med / 30d)</Label>
            <Input
              type="number"
              min={2}
              max={20}
              value={settingsData.settings.patternAlertThreshold30d ?? 3}
              onChange={(e) =>
                setSettingsData({
                  ...settingsData,
                  settings: {
                    ...settingsData.settings,
                    patternAlertThreshold30d: Number(e.target.value),
                  },
                })
              }
            />
          </div>
          <div className="space-y-1">
            <Label>1:N Random Sample (%)</Label>
            <Input
              type="number"
              min={0}
              max={100}
              value={Math.round(
                (settingsData.settings.random1nSampleRate ?? 0.05) * 100
              )}
              onChange={(e) =>
                setSettingsData({
                  ...settingsData,
                  settings: {
                    ...settingsData.settings,
                    random1nSampleRate: Number(e.target.value) / 100,
                  },
                })
              }
            />
          </div>
          <div className="space-y-1">
            <Label>Regularization Window (Days)</Label>
            <Input
              type="number"
              min={1}
              max={90}
              value={settingsData.settings.regularizationWindowDays ?? 7}
              onChange={(e) =>
                setSettingsData({
                  ...settingsData,
                  settings: {
                    ...settingsData.settings,
                    regularizationWindowDays: Number(e.target.value),
                  },
                })
              }
            />
          </div>
          <div className="space-y-1">
            <Label>Monthly Cap (Per Emp)</Label>
            <Input
              type="number"
              min={1}
              max={31}
              value={settingsData.settings.regularizationMonthlyCap ?? 3}
              onChange={(e) =>
                setSettingsData({
                  ...settingsData,
                  settings: {
                    ...settingsData.settings,
                    regularizationMonthlyCap: Number(e.target.value),
                  },
                })
              }
            />
          </div>
          <div className="space-y-1">
            <Label>Auto-Escalate Pending (Days)</Label>
            <Input
              type="number"
              min={1}
              max={30}
              value={settingsData.settings.regularizationAutoEscalateDays ?? 3}
              onChange={(e) =>
                setSettingsData({
                  ...settingsData,
                  settings: {
                    ...settingsData.settings,
                    regularizationAutoEscalateDays: Number(e.target.value),
                  },
                })
              }
            />
          </div>
          <div className="flex items-end">
            <Button
              variant="accent"
              onClick={() =>
                saveAttendanceConfig({ settings: settingsData.settings })
              }
            >
              Save Policy
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Work Locations &amp; Geofences</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {settingsData.locations.map((loc, idx) => (
            <div
              key={loc.id}
              className="grid grid-cols-2 sm:grid-cols-6 gap-2.5 items-end border border-slate-200 rounded-lg p-3"
            >
              <div className="col-span-2">
                <p className="text-sm font-semibold text-slate-900">{loc.name}</p>
                <p className="text-[11px] text-slate-500">{loc.type}</p>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Lat</Label>
                <Input
                  type="number"
                  step="0.0001"
                  value={loc.latitude}
                  onChange={(e) => {
                    const next = [...settingsData.locations];
                    next[idx] = { ...loc, latitude: Number(e.target.value) };
                    setSettingsData({ ...settingsData, locations: next });
                  }}
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Lng</Label>
                <Input
                  type="number"
                  step="0.0001"
                  value={loc.longitude}
                  onChange={(e) => {
                    const next = [...settingsData.locations];
                    next[idx] = { ...loc, longitude: Number(e.target.value) };
                    setSettingsData({ ...settingsData, locations: next });
                  }}
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Radius (m)</Label>
                <Input
                  type="number"
                  value={loc.radiusMeters}
                  onChange={(e) => {
                    const next = [...settingsData.locations];
                    next[idx] = { ...loc, radiusMeters: Number(e.target.value) };
                    setSettingsData({ ...settingsData, locations: next });
                  }}
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-1.5 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={loc.selfieRequired}
                    onChange={(e) => {
                      const next = [...settingsData.locations];
                      next[idx] = { ...loc, selfieRequired: e.target.checked };
                      setSettingsData({ ...settingsData, locations: next });
                    }}
                  />
                  Face Scan
                </label>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => saveAttendanceConfig({ location: loc })}
                >
                  Save
                </Button>
              </div>
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            Shifts, Weekly Off &amp; Overtime Configuration
          </CardTitle>
          <CardDescription className="text-xs">
            Fine-tune individual shift start/end times, daily work hours, grace period, and overtime eligibility.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {settingsData.shifts.map((sh, idx) => (
            <div
              key={sh.id}
              className="grid grid-cols-2 sm:grid-cols-8 gap-2.5 items-end border border-slate-200 rounded-lg p-3"
            >
              <div className="col-span-2 sm:col-span-1">
                <p className="text-sm font-semibold text-slate-900">{sh.name}</p>
                <p className="text-[11px] text-slate-500">
                  {formatHHMM12h(sh.startTime)} &ndash; {formatHHMM12h(sh.endTime)}
                </p>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Start Time</Label>
                <Input
                  type="time"
                  value={sh.startTime}
                  onChange={(e) => {
                    const nextStart = e.target.value;
                    const hrs = calculateShiftDurationHours(nextStart, sh.endTime);
                    const next = [...settingsData.shifts];
                    next[idx] = {
                      ...sh,
                      startTime: nextStart,
                      fullDayHours: hrs,
                      halfDayHours: Math.max(0.5, Math.round((hrs / 2) * 2) / 2),
                    };
                    setSettingsData({ ...settingsData, shifts: next });
                  }}
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">End Time</Label>
                <Input
                  type="time"
                  value={sh.endTime}
                  onChange={(e) => {
                    const nextEnd = e.target.value;
                    const hrs = calculateShiftDurationHours(sh.startTime, nextEnd);
                    const next = [...settingsData.shifts];
                    next[idx] = {
                      ...sh,
                      endTime: nextEnd,
                      fullDayHours: hrs,
                      halfDayHours: Math.max(0.5, Math.round((hrs / 2) * 2) / 2),
                    };
                    setSettingsData({ ...settingsData, shifts: next });
                  }}
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Daily Hours</Label>
                <Input
                  type="number"
                  step="0.25"
                  min="1"
                  max="16"
                  value={sh.fullDayHours}
                  onChange={(e) => {
                    const hrs = Math.max(1, Number(e.target.value) || 8);
                    const next = [...settingsData.shifts];
                    next[idx] = {
                      ...sh,
                      fullDayHours: hrs,
                      halfDayHours: Math.max(0.5, Math.round((hrs / 2) * 2) / 2),
                      hourlyRateDivisorHours: Math.max(1, Math.min(24, Math.round(hrs))),
                    };
                    setSettingsData({ ...settingsData, shifts: next });
                  }}
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Grace (min)</Label>
                <Input
                  type="number"
                  min="0"
                  max="120"
                  value={sh.graceMinutes}
                  onChange={(e) => {
                    const next = [...settingsData.shifts];
                    next[idx] = {
                      ...sh,
                      graceMinutes: Number(e.target.value) || 0,
                    };
                    setSettingsData({ ...settingsData, shifts: next });
                  }}
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">OT Multiplier</Label>
                <Input
                  type="number"
                  step="0.5"
                  value={sh.overtimeMultiplier}
                  onChange={(e) => {
                    const next = [...settingsData.shifts];
                    next[idx] = {
                      ...sh,
                      overtimeMultiplier: Number(e.target.value),
                    };
                    setSettingsData({ ...settingsData, shifts: next });
                  }}
                />
              </div>
              <div className="flex flex-col gap-1 text-xs">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={sh.secondFourthSatOff}
                    onChange={(e) => {
                      const next = [...settingsData.shifts];
                      next[idx] = {
                        ...sh,
                        secondFourthSatOff: e.target.checked,
                      };
                      setSettingsData({ ...settingsData, shifts: next });
                    }}
                  />
                  2nd/4th Sat Off
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={sh.overtimeEligible}
                    onChange={(e) => {
                      const next = [...settingsData.shifts];
                      next[idx] = {
                        ...sh,
                        overtimeEligible: e.target.checked,
                      };
                      setSettingsData({ ...settingsData, shifts: next });
                    }}
                  />
                  OT Eligible
                </label>
              </div>
              <div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => saveAttendanceConfig({ shift: sh })}
                >
                  Save Shift
                </Button>
              </div>
            </div>
          ))}
        </CardContent>
      </Card>

      {settingsData.flagRules && (
        <FlagRulesSettings
          rules={settingsData.flagRules}
          sharedKiosks={settingsData.sharedKiosks ?? []}
          locations={settingsData.locations}
          shifts={settingsData.shifts}
          onReload={loadSettings}
        />
      )}
    </div>
  );
}
