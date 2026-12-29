"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { toast } from "sonner";
import {
  BatteryCharging,
  BatteryFull,
  BatteryLow,
  BatteryMedium,
  ChevronDown,
  Clock,
  ExternalLink,
  Laptop,
  LogIn,
  MapPin,
  Radio,
  Route,
  Search,
  ShieldCheck,
  Smartphone,
  Users,
} from "lucide-react";
import { formatDateTimeIN } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import type {
  TrackingMapEmployeePoint,
  TrackingTrailPoint,
} from "@/components/hrm/attendance/attendance-map";

const DynamicTrackingMap = dynamic(
  () =>
    import("@/components/hrm/attendance/attendance-map").then(
      (m) => m.TrackingMap
    ),
  {
    ssr: false,
    loading: () => (
      <div className="h-[430px] w-full rounded-xl border border-slate-200 bg-slate-100 animate-pulse flex items-center justify-center text-xs text-slate-500">
        Loading Live Tracking Map...
      </div>
    ),
  }
);

interface TelemetryFields {
  deviceType?: string | null;
  batteryLevel?: number | null;
  isCharging?: boolean | null;
  networkType?: string | null;
  signalBars?: number | null;
}

interface EmployeeTrackItem extends TrackingMapEmployeePoint {
  userId: string | null;
  empGroup: string;
  phone: string | null;
  department: { id: string; name: string } | null;
  workLocation: { id: string; name: string } | null;
  checkInAt?: string;
  checkOutAt?: string;
  minutes: number | null;
  pingCountToday: number;
  lastPing: (TrackingMapEmployeePoint["lastPing"] &
    TelemetryFields & {
      id: string;
      deviceInfo: string | null;
    }) | null;
  loginPing: (TelemetryFields & {
    id: string;
    latitude: number;
    longitude: number;
    accuracyMeters: number | null;
    address: string | null;
    capturedAt: string;
  }) | null;
  trail: Array<
    TrackingTrailPoint & TelemetryFields & { deviceInfo: string | null }
  >;
}

interface TrackingApiResponse {
  date: string;
  summary: {
    totalEmployees: number;
    trackedTodayCount: number;
    liveNowCount: number;
    loginCapturesToday: number;
    totalPingsToday: number;
  };
  employees: EmployeeTrackItem[];
}

const LIVE_BADGE_STYLE: Record<
  EmployeeTrackItem["liveStatus"],
  { label: string; badgeClass: string; dotClass: string }
> = {
  LIVE: {
    label: "LIVE NOW",
    badgeClass: "bg-emerald-100 text-emerald-800 border-emerald-300",
    dotClass: "bg-emerald-500 animate-pulse",
  },
  RECENT: {
    label: "ACTIVE RECENTLY",
    badgeClass: "bg-blue-100 text-blue-800 border-blue-300",
    dotClass: "bg-blue-500",
  },
  IDLE: {
    label: "TRACKED",
    badgeClass: "bg-amber-100 text-amber-800 border-amber-300",
    dotClass: "bg-amber-500",
  },
  OFFLINE: {
    label: "NOT LIVE",
    badgeClass: "bg-slate-100 text-slate-500 border-slate-200",
    dotClass: "bg-slate-400",
  },
};

function fmtTime(iso: string | null | undefined) {
  if (!iso) return "--";
  return new Date(iso).toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Kolkata",
  });
}

function BatteryPill({
  level,
  charging,
}: {
  level?: number | null;
  charging?: boolean | null;
}) {
  if (level === null || level === undefined) return null;
  const tone =
    level >= 50
      ? "bg-emerald-50 text-emerald-800 border-emerald-200"
      : level > 20
      ? "bg-amber-50 text-amber-800 border-amber-200"
      : "bg-red-50 text-red-700 border-red-200";
  const Icon = charging
    ? BatteryCharging
    : level >= 70
    ? BatteryFull
    : level >= 30
    ? BatteryMedium
    : BatteryLow;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${tone}`}
      title={charging ? `Battery ${level}% (Charging)` : `Battery ${level}%`}
    >
      <Icon className="h-3 w-3 shrink-0" />
      {level}%{charging ? " ⚡" : ""}
    </span>
  );
}

function NetworkQuality({
  bars,
  networkType,
  deviceType,
}: {
  bars?: number | null;
  networkType?: string | null;
  deviceType?: string | null;
}) {
  if (bars === null && !networkType && !deviceType) return null;
  const activeBars = typeof bars === "number" ? Math.max(0, Math.min(4, bars)) : 0;
  const barColor =
    activeBars >= 3
      ? "bg-emerald-600"
      : activeBars === 2
      ? "bg-amber-500"
      : activeBars === 1
      ? "bg-red-500"
      : "bg-slate-300";
  const isMobile = deviceType?.toLowerCase().includes("mobile");
  const DeviceIcon = isMobile ? Smartphone : Laptop;
  const netLabel = networkType || (activeBars > 0 ? "Signal" : "Unavailable");
  const devLabel = deviceType || "Device";

  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-medium text-slate-700"
      title={`Estimated network quality: ${activeBars}/4 • ${netLabel} on ${devLabel}`}
    >
      <DeviceIcon className="h-3 w-3 text-slate-500 shrink-0" />
      <span className="inline-flex items-end gap-[1.5px] h-3" aria-label={`Signal ${activeBars} of 4`}>
        {[1, 2, 3, 4].map((lvl) => (
          <span
            key={lvl}
            style={{ height: `${lvl * 25}%` }}
            className={`w-[2.5px] rounded-[0.5px] ${
              lvl <= activeBars ? barColor : "bg-slate-200"
            }`}
          />
        ))}
      </span>
      <span>
        {netLabel} &bull; {devLabel}
      </span>
    </span>
  );
}

export function EmployeeTrackingView() {
  const [date, setDate] = useState(() => new Date(Date.now()+19800000).toISOString().slice(0, 10));
  const [search, setSearch] = useState("");
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<TrackingApiResponse | null>(null);
  const [selectedEmpId, setSelectedEmpId] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);

  const currentRequest = useRef(0);
  const loadTracking = useCallback(
    async (silent = false) => {
      const seq = ++currentRequest.current;
      if (!silent) setLoading(true);
      try {
        const sp = new URLSearchParams({ date });
        const res = await fetch(`/api/hrm/attendance/tracking?${sp.toString()}`, {
          cache: "no-store",
        });
        if (!res.ok) {
          throw new Error("Tracking data unavailable");
        }
        const payload: TrackingApiResponse = await res.json();
        if (seq !== currentRequest.current) return;
        setFailed(false);
        setData(payload);
        setSelectedEmpId((prev) => {
          if (prev && payload.employees.some((e) => e.employeeId === prev)) {
            return prev;
          }
          const firstTracked = payload.employees.find((e) => e.lastPing !== null);
          return firstTracked?.employeeId ?? payload.employees[0]?.employeeId ?? null;
        });
      } catch {
        if (seq === currentRequest.current) {
          setFailed(true);
          setData(null);
          toast.error("Tracking data unavailable");
        }
      } finally {
        if (seq === currentRequest.current) setLoading(false);
      }
    },
    [date]
  );

  useEffect(() => {
    loadTracking(false);
  }, [loadTracking]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!document.hidden && date === new Date(Date.now()+19800000).toISOString().slice(0,10)) void loadTracking(true);
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [loadTracking, date]);

  const filteredEmployees = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data?.employees ?? []).filter((emp) => {
      if (!q) return true;
      return (
        emp.fullName.toLowerCase().includes(q) ||
        emp.empCode.toLowerCase().includes(q) ||
        (emp.department?.name ?? "").toLowerCase().includes(q) ||
        (emp.lastPing?.address ?? "").toLowerCase().includes(q)
      );
    });
  }, [data, search]);

  const selectedEmployee = useMemo(() => {
    return (
      filteredEmployees.find((e) => e.employeeId === selectedEmpId) ??
      filteredEmployees[0] ??
      null
    );
  }, [selectedEmpId, filteredEmployees]);

  const summary = data?.summary;
  const trail = selectedEmployee?.trail ?? [];
  const km = trail.slice(1).reduce((sum, b, index) => {
    const a = trail[index];
    const rad = Math.PI / 180;
    const h = Math.sin((b.latitude-a.latitude)*rad/2)**2 +
      Math.cos(a.latitude*rad)*Math.cos(b.latitude*rad)*Math.sin((b.longitude-a.longitude)*rad/2)**2;
    return sum + 12742 * Math.asin(Math.sqrt(Math.min(h, 1)));
  }, 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-4 text-sm">
        <label>Work date <input className="rounded border p-2" type="date" value={date} onChange={e=>{if(e.target.value && e.target.value!==date){setData(null);setDate(e.target.value)}}} /></label>
        {selectedEmployee && <span>{selectedEmployee.fullName} · {trail.length > 1 ? km.toFixed(2) + " km estimated from GPS samples" : "Insufficient route data"}</span>}
        <span className="text-slate-500">Network quality is estimated. Gaps may occur when the browser is closed or hidden.</span>
      </div>
      {failed && <p role="alert" className="text-red-700">Tracking data unavailable. <button className="underline" onClick={() => void loadTracking()}>Retry</button></p>}
      {/* 4 Summary KPI Cards */}
      <div className={failed ? "hidden" : "phone-metrics grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3"}>
        <Card className="border-emerald-200/80">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs font-medium text-slate-500">Live now (≤3 min)</p>
              <p className="text-2xl font-bold text-emerald-700 mt-0.5">
                {summary?.liveNowCount ?? 0}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">Active sessions on this date</p>
            </div>
            <div className="h-9 w-9 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center">
              <Radio className="h-4 w-4" />
            </div>
          </CardContent>
        </Card>

        <Card className="border-blue-200/80">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs font-medium text-slate-500">Employees tracked</p>
              <p className="text-2xl font-bold text-blue-700 mt-0.5">
                {summary?.trackedTodayCount ?? 0}{" "}
                <span className="text-sm font-normal text-slate-400">
                  / {summary?.totalEmployees ?? 0}
                </span>
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">With GPS trail recorded</p>
            </div>
            <div className="h-9 w-9 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center">
              <Users className="h-4 w-4" />
            </div>
          </CardContent>
        </Card>

        <Card className="border-purple-200/80">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs font-medium text-slate-500">Employees who started sharing</p>
              <p className="text-2xl font-bold text-purple-700 mt-0.5">
                {summary?.loginCapturesToday ?? 0}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">First GPS sample received</p>
            </div>
            <div className="h-9 w-9 rounded-full bg-purple-100 text-purple-700 flex items-center justify-center">
              <LogIn className="h-4 w-4" />
            </div>
          </CardContent>
        </Card>

        <Card className="border-amber-200/80">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs font-medium text-slate-500">Total Route Pings</p>
              <p className="text-2xl font-bold text-amber-700 mt-0.5">
                {summary?.totalPingsToday ?? 0}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">Recorded GPS samples</p>
            </div>
            <div className="h-9 w-9 rounded-full bg-amber-100 text-amber-700 flex items-center justify-center">
              <Route className="h-4 w-4" />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Main Split View: Employee Directory (Left) + Map & Per-Employee Trail (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left: According to Employee Selector List */}
        <Card className="lg:col-span-5">
          <CardHeader className="pb-3 space-y-2.5">
            <div className="flex items-center justify-between">
              <CardTitle className="text-base flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-emerald-600" />
                Employees ({filteredEmployees.length})
              </CardTitle>
            </div>
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <Input
                placeholder="Search name, code, department or area"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-8 text-xs"
              />
            </div>
          </CardHeader>

          <CardContent className="p-0">
            {loading ? (
              <div className="p-6 text-center text-xs text-slate-500">
                Loading employee tracking feed...
              </div>
            ) : filteredEmployees.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                No employees match the selected filter.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 max-h-[680px] overflow-y-auto">
                {filteredEmployees.map((emp) => {
                  const style = LIVE_BADGE_STYLE[emp.liveStatus];
                  const isSelected = selectedEmployee?.employeeId === emp.employeeId;
                  return (
                    <button
                      key={emp.employeeId}
                      type="button"
                      onClick={() => setSelectedEmpId(emp.employeeId)}
                      className={`w-full text-left px-4 py-3 transition-colors cursor-pointer ${
                        isSelected
                          ? "bg-blue-50/80 border-l-4 border-l-blue-600"
                          : "hover:bg-slate-50"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className={`h-2 w-2 rounded-full shrink-0 ${style.dotClass}`} />
                            <p className="text-sm font-semibold text-slate-900 truncate">
                              {emp.fullName}
                            </p>
                            <span className="text-[11px] text-slate-400 font-mono">
                              {emp.empCode}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                            {emp.designation} &bull; {emp.department?.name ?? "Unassigned"}
                          </p>
                        </div>
                        <Badge
                          variant="outline"
                          className={`text-[10px] shrink-0 ${style.badgeClass}`}
                        >
                          {emp.liveStatus !== "OFFLINE" ? style.label :
                            emp.checkOutAt ? "CHECKED OUT" : emp.lastPing ? "HISTORY" : "NO GPS DATA"}
                        </Badge>
                      </div>

                      {emp.lastPing ? (
                        <div className="mt-2 space-y-1 text-xs">
                          <p className="text-slate-700 flex items-start gap-1.5">
                            <MapPin className="h-3.5 w-3.5 text-emerald-600 shrink-0 mt-0.5" />
                            <span className="line-clamp-2">
                              {emp.lastPing.address ||
                                `${emp.lastPing.latitude.toFixed(5)}, ${emp.lastPing.longitude.toFixed(5)}`}
                            </span>
                          </p>
                          <div className="flex flex-wrap items-center justify-between text-[11px] text-slate-500 pl-5">
                            <span>
                              In {fmtTime(emp.checkInAt)} · Out {fmtTime(emp.checkOutAt)} · {emp.minutes == null ? "Duration unavailable" : Math.floor(emp.minutes / 60) + "h " + (emp.minutes % 60) + "m"} &bull;
                              Last: <strong>{fmtTime(emp.lastPing.capturedAt)}</strong>
                            </span>
                            <span className="font-medium text-blue-700">
                              {emp.pingCountToday} ping(s)
                            </span>
                          </div>
                          {(emp.lastPing.batteryLevel !== null ||
                            emp.lastPing.signalBars !== null ||
                            emp.lastPing.deviceType) && (
                            <div className="flex flex-wrap items-center gap-1.5 pl-5 pt-0.5">
                              <BatteryPill
                                level={emp.lastPing.batteryLevel}
                                charging={emp.lastPing.isCharging}
                              />
                              <NetworkQuality
                                bars={emp.lastPing.signalBars}
                                networkType={emp.lastPing.networkType}
                                deviceType={emp.lastPing.deviceType}
                              />
                            </div>
                          )}
                        </div>
                      ) : (
                        <p className="mt-1.5 text-[11px] text-slate-400 pl-3.5">
                          No GPS location captured on {date} yet.
                        </p>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Right: Live Map + Selected Employee Timeline */}
        <div className="lg:col-span-7 space-y-4">
          <Card>
            <CardHeader className="pb-2.5 flex flex-row items-center justify-between space-y-0">
              <div>
                <CardTitle className="text-base flex items-center gap-2">
                  <MapPin className="h-4 w-4 text-blue-600" />
                  {selectedEmployee
                    ? `${selectedEmployee.fullName} — Live Map & Route Trail`
                    : "Company Live Tracking Map"}
                </CardTitle>
                <CardDescription>
                  Click any map pin or employee row to inspect work session movement trail.
                </CardDescription>
              </div>
              {selectedEmployee?.lastPing && (
                <a
                  href={`https://maps.google.com/?q=${selectedEmployee.lastPing.latitude},${selectedEmployee.lastPing.longitude}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:underline"
                >
                  Open in Google Maps <ExternalLink className="h-3.5 w-3.5" />
                </a>
              )}
            </CardHeader>
            <CardContent>
              <DynamicTrackingMap
                employees={filteredEmployees}
                selectedEmployeeId={selectedEmployee?.employeeId ?? null}
                selectedTrail={selectedEmployee?.trail ?? []}
                onSelectEmployee={(empId) => setSelectedEmpId(empId)}
              />
            </CardContent>
          </Card>

          {/* Dropdown Menu Card for Work Session Location History + Battery & Tower Telemetry */}
          <Card className="overflow-hidden">
            <button
              type="button"
              onClick={() => setHistoryOpen((o) => !o)}
              className="w-full text-left px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 bg-white hover:bg-slate-50/80 transition-colors cursor-pointer"
              aria-expanded={historyOpen}
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <Clock className="h-4 w-4 text-amber-600 shrink-0" />
                  <span className="text-sm font-semibold text-slate-900">
                    Work Session Location History
                    {selectedEmployee
                      ? ` — ${selectedEmployee.fullName} (${selectedEmployee.empCode})`
                      : ""}
                  </span>
                  <Badge variant="outline" className="text-[10px] bg-slate-50">
                    {selectedEmployee?.trail.length ?? 0} location(s)
                  </Badge>
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  Click to {historyOpen ? "collapse" : "expand"} work session coordinates, newest first, battery percentage, and device estimated network quality.
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <span className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-slate-50 text-slate-600">
                  <ChevronDown
                    className={`h-4 w-4 transition-transform duration-200 ${
                      historyOpen ? "rotate-180" : ""
                    }`}
                  />
                </span>
              </div>
            </button>

            {historyOpen && (
              <CardContent className="border-t border-slate-100 pt-3 bg-slate-50/40">
                {!selectedEmployee ? (
                  <p className="text-xs text-slate-500 py-4 text-center">
                    Select an employee on the left to inspect their tracked locations.
                  </p>
                ) : selectedEmployee.trail.length === 0 ? (
                  <p className="text-xs text-slate-500 py-4 text-center">
                    No location pings captured for {selectedEmployee.fullName} on {date}. Locations are logged automatically only during an enabled, consented attendance session.
                  </p>
                ) : (
                  <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
                    {[...selectedEmployee.trail].reverse().map((pt, idx) => (
                      <div
                        key={pt.id}
                        className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2.5 text-xs bg-white shadow-2xs"
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge
                              variant="outline"
                              className={
                                pt.eventType === "LOGIN"
                                  ? "bg-purple-100 text-purple-800 border-purple-300 text-[10px]"
                                  : idx === 0
                                  ? "bg-emerald-100 text-emerald-800 border-emerald-300 text-[10px]"
                                  : "bg-blue-50 text-blue-800 border-blue-200 text-[10px]"
                              }
                            >
                              {pt.eventType === "LOGIN"
                                ? "SESSION START"
                                : idx === 0
                                ? "LATEST LOCATION"
                                : pt.eventType}
                            </Badge>
                            <span className="font-semibold text-slate-900">
                              {formatDateTimeIN(pt.capturedAt)}
                            </span>
                            <BatteryPill level={pt.batteryLevel} charging={pt.isCharging} />
                            <NetworkQuality
                              bars={pt.signalBars}
                              networkType={pt.networkType}
                              deviceType={pt.deviceType}
                            />
                          </div>
                          <p className="text-slate-700 truncate">
                            {pt.address || "Address lookup pending"}
                          </p>
                          <p className="text-[11px] text-slate-400 font-mono">
                            {pt.latitude.toFixed(6)}, {pt.longitude.toFixed(6)}
                            {pt.accuracyMeters !== null
                              ? ` • ±${Math.round(pt.accuracyMeters)}m GPS`
                              : ""}
                          </p>
                        </div>
                        <a
                          href={`https://maps.google.com/?q=${pt.latitude},${pt.longitude}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-blue-600 hover:bg-slate-100 shrink-0"
                        >
                          Map Pin <ExternalLink className="h-3 w-3" />
                        </a>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            )}
          </Card>

          {/* Device Battery & Network Quality Card — right BELOW Work Session Location History */}
          {selectedEmployee && (
            <Card>
              <CardHeader className="pb-2.5">
                <CardTitle className="text-sm font-semibold flex items-center justify-between gap-2">
                  <span>
                    Device Battery &amp; Network Quality &mdash; {selectedEmployee.fullName}
                  </span>
                  {selectedEmployee.lastPing && (
                    <span className="text-[11px] font-normal text-slate-500">
                      Last synced {formatDateTimeIN(selectedEmployee.lastPing.capturedAt)}
                    </span>
                  )}
                </CardTitle>
              </CardHeader>
              <CardContent>
                {!selectedEmployee.lastPing ? (
                  <p className="text-xs text-slate-500">
                    No live session telemetry recorded for {selectedEmployee.fullName} on {date}.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {/* Battery Percentage Box */}
                    <div className="rounded-lg border border-slate-200 p-3 bg-slate-50/60 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-medium text-slate-600">
                          Battery Percentage
                        </span>
                        {selectedEmployee.lastPing.batteryLevel !== null &&
                        selectedEmployee.lastPing.batteryLevel !== undefined ? (
                          <BatteryPill
                            level={selectedEmployee.lastPing.batteryLevel}
                            charging={selectedEmployee.lastPing.isCharging}
                          />
                        ) : (
                          <Badge variant="outline" className="text-[10px] text-slate-500">
                            Not Exposed / AC
                          </Badge>
                        )}
                      </div>
                      {selectedEmployee.lastPing.batteryLevel !== null &&
                      selectedEmployee.lastPing.batteryLevel !== undefined ? (
                        <>
                          <div className="h-2 w-full rounded-full bg-slate-200 overflow-hidden">
                            <div
                              style={{
                                width: `${selectedEmployee.lastPing.batteryLevel}%`,
                              }}
                              className={`h-full rounded-full transition-all ${
                                selectedEmployee.lastPing.batteryLevel >= 50
                                  ? "bg-emerald-500"
                                  : selectedEmployee.lastPing.batteryLevel > 20
                                  ? "bg-amber-500"
                                  : "bg-red-500"
                              }`}
                            />
                          </div>
                          <p className="text-[11px] text-slate-500">
                            {selectedEmployee.lastPing.isCharging
                              ? "Plugged in & charging"
                              : "Running on battery"}{" "}
                            ({selectedEmployee.lastPing.deviceType || "Device"})
                          </p>
                        </>
                      ) : (
                        <p className="text-[11px] text-slate-500">
                          Browser/OS did not expose battery sensor (Desktop AC or restricted browser).
                        </p>
                      )}
                    </div>

                    {/* Mobile / Laptop Network Quality Box */}
                    <div className="rounded-lg border border-slate-200 p-3 bg-slate-50/60 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-medium text-slate-600">
                          Estimated network quality
                        </span>
                        <NetworkQuality
                          bars={selectedEmployee.lastPing.signalBars}
                          networkType={selectedEmployee.lastPing.networkType}
                          deviceType={selectedEmployee.lastPing.deviceType}
                        />
                      </div>
                      <p className="text-xs font-semibold text-slate-900">
                        {selectedEmployee.lastPing.networkType || "Network status not reported"}
                      </p>
                      {selectedEmployee.lastPing.deviceType === "Android" && (
                        <p className="break-words text-xs text-slate-600">
                          Serving cell · {selectedEmployee.lastPing.deviceInfo || "Unavailable"}
                        </p>
                      )}
                      <p className="text-[11px] text-slate-500">
                        Device: <strong>{selectedEmployee.lastPing.deviceType || "Unknown"}</strong>{" "}
                        &bull; Signal Strength:{" "}
                        <strong>
                          {selectedEmployee.lastPing.signalBars !== null &&
                          selectedEmployee.lastPing.signalBars !== undefined
                            ? `${selectedEmployee.lastPing.signalBars}/4 bars`
                            : "N/A"}
                        </strong>
                      </p>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
