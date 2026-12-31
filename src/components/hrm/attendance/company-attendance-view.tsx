"use client";

import { istInput, punchInstant } from "@/modules/hrm/attendance/admin-fields";
import { useCallback, useEffect, useRef, useState } from "react";
import { useHrmLiveRefresh } from "@/lib/hrm-live-sync";
import Link from "next/link";
import { toast } from "sonner";
import {
  AlertTriangle,
  Building2,
  CalendarCheck,
  ChevronDown,
  Clock,
  Edit,
  Factory,
  Loader2,
  MapPin,
  Navigation,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  UserCheck,
  Users,
  Warehouse,
  X,
} from "lucide-react";
import { AttendanceStatus, FaceEnrollmentStatus, FlagStatus, WorkLocationType } from "@prisma/client";
import { formatDateIN, formatDateTimeIN } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ATTENDANCE_CHIP_CONFIG } from "@/components/hrm/employee-bar-card";
import { FACE_STATUS_BADGE } from "@/components/hrm/face/face-enrollment-flow";
import {
  AttendanceMap,
  LocationPickerMap,
  MapLocationCircle,
  MapPunchPoint,
} from "@/components/hrm/attendance/attendance-map";
import { MyAttendanceView } from "@/components/hrm/attendance/my-attendance-view";
import { RegularizationsTab } from "@/components/hrm/attendance/regularizations-tab";

import { FlagQueuePanel } from "@/components/hrm/attendance/flag-queue-panel";
import { HrmMastersData } from "@/components/hrm/add-employee-wizard";

interface CompanyRecordRow {
  id: string;
  employeeId: string;
  date: string;
  status: AttendanceStatus;
  checkInAt: string | null;
  checkOutAt: string | null;
  updatedAt: string;
  checkInAddress: string | null;
  checkOutAddress: string | null;
  checkOutOutsideGeofence: boolean;
  checkInLat: number | null;
  checkInLng: number | null;
  checkOutLat: number | null;
  checkOutLng: number | null;
  overtimeApproved: boolean;
  overtimeRejectedAt: string | null;
  checkInSelfieUrl: string | null;
  checkInOutsideGeofence: boolean;
  checkInDistanceMeters: number | null;
  workMinutes: number;
  overtimeMinutes: number;
  needsRegularization?: boolean;
  payrollBlocked?: boolean;
  remarks: string | null;
  flags?: Array<{
    id: string;
    code: string;
    severity: "HIGH" | "MEDIUM" | "LOW";
    status: string;
    evidence?: { summary?: string };
  }>;
  employee: {
    id: string;
    empCode: string;
    fullName: string;
    designation: string;
    empGroup: string;
    faceStatus: FaceEnrollmentStatus;
    department: { id: string; name: string } | null;
    workLocation: { id: string; name: string } | null;
  };
  punches: Array<{
    id: string;
    punchType: string;
    serverTimestamp: string;
    latitude: number | null;
    longitude: number | null;
    gpsAccuracyMeters: number | null;
    address: string | null;
    matchedLocationName: string | null;
    matchedDistanceMeters: number | null;
    outsideGeofence: boolean;
    faceMatchScore: number | null;
    livenessPassed: boolean;
    selfieUrl: string | null;
    isFlagged: boolean;
    flagReasons: string[] | null;
    flagStatus: FlagStatus | null;
  }>;
}

interface ReenrollReqRow {
  id: string;
  employeeId: string;
  reason: string;
  status: string;
  createdAt: string;
  employee: { id: string; empCode: string; fullName: string; designation: string };
}

interface FieldVisitRow {
  id: string;
  visitDate: string;
  checkInAt: string;
  customerName: string;
  purpose: string | null;
  notes: string | null;
  address: string | null;
  faceMatchScore: number | null;
  employee: { id: string; empCode: string; fullName: string };
  customer: { id: string; companyName: string } | null;
  workLocation?: {
    id: string;
    name: string;
    visitStartAt: string | null;
    visitDurationMins: number | null;
  } | null;
}

interface ScheduledFieldVisitRow {
  id: string;
  name: string;
  address: string | null;
  city: string;
  latitude: number | null;
  longitude: number | null;
  radiusMeters: number;
  isGlobal: boolean;
  visitStartAt: string | null;
  visitDurationMins: number;
  assignedEmployees: Array<{ id: string; fullName: string; empCode: string }>;
  markedVisits: Array<{
    id: string;
    employeeId: string;
    employeeName: string;
    empCode: string;
    checkInAt: string;
  }>;
}

function toLocalDateAndTime(iso: string | null | undefined): {
  visitDate: string;
  visitTime: string;
} {
  const value = istInput(iso || new Date().toISOString());
  return { visitDate: value.slice(0,10), visitTime: value.slice(11) };
}

function locationText(address: string | null, lat: number | null, lng: number | null) {
  return address || (lat != null && lng != null ? lat.toFixed(5) + ", " + lng.toFixed(5) : "—");
}

function duration(minutes: number) {
  return Math.floor(minutes / 60) + "h " + String(minutes % 60).padStart(2,"0") + "m";
}

export function CompanyAttendanceView({
  actorEmployeeId,
  actorEmployeeName,
  actorFaceStatus,
  isHrAdmin,
  canApprove,
  isSuperAdmin,
  masters,
  initialSubtab,
  navSeq,
}: {
  actorEmployeeId: string | null;
  actorEmployeeName: string;
  actorFaceStatus: FaceEnrollmentStatus;
  isHrAdmin: boolean;
  canApprove: boolean;
  isSuperAdmin: boolean;
  masters: HrmMastersData;
  initialSubtab?: string;
  navSeq?: number;
}) {
  const selfOnly = !canApprove && !!actorEmployeeId;
  const target = initialSubtab && ["today","my","map","flagged","regularizations","field"].includes(initialSubtab)
    && !(selfOnly && ["today","map","flagged"].includes(initialSubtab))
    && !(initialSubtab === "my" && (!actorEmployeeId || isSuperAdmin))
    ? initialSubtab : selfOnly ? "my" : "today";
  const [subTab, setSubTab] = useState(target);
  useEffect(() => {
    setSubTab(target);
  }, [target, navSeq]);
  const [date, setDate] = useState(new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10));
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [departmentId, setDepartmentId] = useState("");
  const [loading, setLoading] = useState(true);

  const [allRecords, setRecords] = useState<CompanyRecordRow[]>([]);
  const [search, setSearch] = useState("");
  const [loadError, setLoadError] = useState("");
  const latest = useRef(0);
  const records = allRecords.filter(r =>
    (!departmentId || r.employee.department?.id === departmentId) &&
    (statusFilter === "ALL" || r.status === statusFilter ||
      (statusFilter === "OUTSIDE_GEOFENCE" && (r.checkInOutsideGeofence || r.checkOutOutsideGeofence))) &&
    [r.employee.fullName, r.employee.empCode, r.employee.designation].some(v => v?.toLowerCase().includes(search.trim().toLowerCase()))
  );
  const [mapPunches, setMapPunches] = useState<MapPunchPoint[]>([]);
  const [locations, setLocations] = useState<MapLocationCircle[]>([]);
  const [fieldVisits, setFieldVisits] = useState<FieldVisitRow[]>([]);
  const [scheduledFieldVisits, setScheduledFieldVisits] = useState<ScheduledFieldVisitRow[]>([]);
  const [reenrollReqs, setReenrollReqs] = useState<ReenrollReqRow[]>([]);

  const [selectedRow, setSelectedRow] = useState<CompanyRecordRow | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [visitNow, setVisitNow] = useState(Date.now);
  useEffect(() => {
    if (subTab !== "field") return;
    setVisitNow(Date.now());
    const timer = window.setInterval(() => setVisitNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [subTab]);
  const [savingEdit, setSavingEdit] = useState(false);
  const [editForm, setEditForm] = useState({
    checkInAt: "", checkOutAt: "",
    status: "PRESENT" as AttendanceStatus,
    workMinutes: 480,
    overtimeMinutes: 0,
    remarks: "",
    editReason: "",
  });

  // Add / Edit Location from Map View state
  const [addLocOpen, setAddLocOpen] = useState(false);
  const [editingLocId, setEditingLocId] = useState<string | null>(null);
  const [locEmpSearch, setLocEmpSearch] = useState("");
  const [placeQuery, setPlaceQuery] = useState("");
  const [searchingPlace, setSearchingPlace] = useState(false);
  const [resolvingPlaceId, setResolvingPlaceId] = useState<string | null>(null);
  const [placeProvider, setPlaceProvider] = useState<"google_places" | "nominatim" | null>(null);
  const [placeResults, setPlaceResults] = useState<
    Array<{
      id: string;
      placeId: string;
      shortName: string;
      secondaryText: string;
      displayName: string;
      latitude: number | null;
      longitude: number | null;
      city: string;
      state: string;
      provider: "google_places" | "nominatim";
    }>
  >([]);
  const placeSessionTokenRef = useRef<string | null>(null);
  const lastAutoPlaceNameRef = useRef<string>("");
  const [newLoc, setNewLoc] = useState({
    name: "",
    type: "OFFICE" as WorkLocationType,
    address: "",
    city: "Ahmedabad",
    state: "Gujarat",
    latitude: 23.0468,
    longitude: 72.6427,
    radiusMeters: 200,
    selfieRequired: false,
    isGlobal: true,
    employeeIds: [] as string[],
    visitDate: new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10),
    visitTime: "10:00",
    visitDurationMins: 120,
  });
  const locCoordsRef = useRef({ lat: 23.0468, lng: 72.6427 });
  locCoordsRef.current = { lat: newLoc.latitude, lng: newLoc.longitude };
  const [savingLoc, setSavingLoc] = useState(false);
  const [togglingLocId, setTogglingLocId] = useState<string | null>(null);
  const [expandedLocUsersId, setExpandedLocUsersId] = useState<string | null>(null);

  const loadOverview = useCallback(async (background = false) => {
    const seq = ++latest.current;
    if (!background) setLoading(true);
    setLoadError("");
    try {
      if (!date) throw new Error("Choose an attendance date.");
      const response = await fetch("/api/hrm/attendance?date=" + encodeURIComponent(date), { cache: "no-store" });
      if (!response.ok) throw new Error("Could not load attendance. Refresh to retry.");
      const d = await response.json();
      if (seq !== latest.current) return;
      setRecords(d.records ?? []);
      setMapPunches(d.mapPunches ?? []);
      setLocations(d.locations ?? []);
      setFieldVisits(d.fieldVisits ?? []);
      setScheduledFieldVisits(d.scheduledFieldVisits ?? []);
    } catch (err) {
      if (seq !== latest.current) return;
      setRecords([]); setMapPunches([]); setLocations([]); setFieldVisits([]); setScheduledFieldVisits([]);
      setLoadError(err instanceof Error ? err.message : "Unable to load attendance.");
    } finally {
      if (seq === latest.current) setLoading(false);
    }
  }, [date]);

  useEffect(() => { void loadOverview(); }, [loadOverview]);
  useHrmLiveRefresh(() => loadOverview(true));
  const loadReenroll = useCallback(async () => {
    try {
      const res = await fetch("/api/hrm/face/reenroll", { cache: "no-store" });
      if (!res.ok) throw new Error();
      setReenrollReqs((await res.json()).requests ?? []);
    } catch { toast.error("Unable to load face re-enrollment requests"); }
  }, []);
  useEffect(() => { if (subTab === "flagged") void loadReenroll(); }, [subTab, loadReenroll]);

  async function reviewReenroll(requestId: string, action: "APPROVE" | "REJECT") {
    const res = await fetch("/api/hrm/face/reenroll", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ requestId, action }),
    });
    if (!res.ok) {
      toast.error("Failed to update re-enroll request");
      return;
    }
    toast.success(`Re-enrollment ${action.toLowerCase()}d`);
    loadReenroll();
  }

  async function saveAdminEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedRow || savingEdit) return;
    setSavingEdit(true);
    try {
    const res = await fetch("/api/hrm/attendance", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        attendanceRecordId: selectedRow.id,
        ...editForm,
        updatedAt: selectedRow.updatedAt,
        checkInAt: punchInstant(editForm.checkInAt, selectedRow.checkInAt),
        checkOutAt: punchInstant(editForm.checkOutAt, selectedRow.checkOutAt),
      }),
    });
    const out = await res.json();
    if (!res.ok) {
      toast.error(out.error || "Edit failed");
      return;
    }
    toast.success("Attendance updated & logged in audit trail");
    setEditOpen(false);
    setSelectedRow(null);
    await loadOverview();
    } catch { toast.error("Could not confirm the edit. Refresh attendance before retrying."); }
    finally { setSavingEdit(false); }
  }

  useEffect(() => {
    const q = placeQuery.trim();
    if (!addLocOpen || q.length < 2) {
      setPlaceResults([]);
      setSearchingPlace(false);
      return;
    }

    if (!placeSessionTokenRef.current) {
      placeSessionTokenRef.current =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    }

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setSearchingPlace(true);
      try {
        const { lat, lng } = locCoordsRef.current;
        const params = new URLSearchParams({
          q,
          sessionToken: placeSessionTokenRef.current || "",
          lat: String(lat),
          lng: String(lng),
        });
        const res = await fetch(
          `/api/hrm/attendance/geocode-search?${params.toString()}`,
          { signal: controller.signal }
        );
        if (res.ok) {
          const data = await res.json();
          setPlaceProvider(data.provider || null);
          setPlaceResults(data.results || []);
        }
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          setPlaceResults([]);
        }
      } finally {
        setSearchingPlace(false);
      }
    }, 250);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [addLocOpen, placeQuery]);

  function resetLocationModal() {
    setAddLocOpen(false);
    setEditingLocId(null);
    setLocEmpSearch("");
    setPlaceQuery("");
    setPlaceResults([]);
    setResolvingPlaceId(null);
    placeSessionTokenRef.current = null;
    lastAutoPlaceNameRef.current = "";
    setNewLoc({
      name: "",
      type: "OFFICE",
      address: "",
      city: "Ahmedabad",
      state: "Gujarat",
      latitude: 23.0468,
      longitude: 72.6427,
      radiusMeters: 200,
      selfieRequired: false,
      isGlobal: true,
      employeeIds: [],
      visitDate: new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10),
      visitTime: "10:00",
      visitDurationMins: 120,
    });
  }

  function openAddLocation(
    lat?: number,
    lng?: number,
    presetType: WorkLocationType = "OFFICE"
  ) {
    setEditingLocId(null);
    setLocEmpSearch("");
    setPlaceQuery("");
    setPlaceResults([]);
    setResolvingPlaceId(null);
    placeSessionTokenRef.current = null;
    lastAutoPlaceNameRef.current = "";
    const nowDt = toLocalDateAndTime(null);
    setNewLoc({
      name: "",
      type: presetType,
      address: "",
      city: "Ahmedabad",
      state: "Gujarat",
      latitude: lat ?? 23.0468,
      longitude: lng ?? 72.6427,
      radiusMeters: presetType === "FIELD_VISIT" ? 300 : 200,
      selfieRequired: presetType === "FIELD_VISIT",
      isGlobal: presetType !== "FIELD_VISIT",
      employeeIds: [],
      visitDate: nowDt.visitDate,
      visitTime: nowDt.visitTime,
      visitDurationMins: 120,
    });
    setAddLocOpen(true);
  }

  function openEditLocation(loc: MapLocationCircle) {
    setEditingLocId(loc.id);
    setLocEmpSearch("");
    setPlaceQuery("");
    setPlaceResults([]);
    setResolvingPlaceId(null);
    placeSessionTokenRef.current = null;
    lastAutoPlaceNameRef.current = "";
    const sched = toLocalDateAndTime(loc.visitStartAt);
    setNewLoc({
      name: loc.name,
      type: (loc.type as WorkLocationType) || "OFFICE",
      address: loc.address ?? "",
      city: loc.city || "Ahmedabad",
      state: loc.state || "Gujarat",
      latitude: loc.latitude ?? 23.0468,
      longitude: loc.longitude ?? 72.6427,
      radiusMeters: loc.radiusMeters ?? 200,
      selfieRequired: loc.selfieRequired ?? false,
      isGlobal: loc.isGlobal !== false,
      employeeIds: (loc.assignedEmployees ?? []).map((e) => e.id),
      visitDate: sched.visitDate,
      visitTime: sched.visitTime,
      visitDurationMins: loc.visitDurationMins ?? 120,
    });
    setAddLocOpen(true);
  }

  function handleMapClick(lat: number, lng: number) {
    if (!isHrAdmin) return;
    openAddLocation(lat, lng);
  }

  async function applyPlaceSuggestion(item: {
    id: string;
    placeId: string;
    shortName: string;
    secondaryText: string;
    displayName: string;
    latitude: number | null;
    longitude: number | null;
    city: string;
    state: string;
    provider: "google_places" | "nominatim";
  }) {
    let resolved = item;
    if (item.latitude === null || item.longitude === null) {
      setResolvingPlaceId(item.id);
      try {
        const params = new URLSearchParams({ placeId: item.placeId });
        if (placeSessionTokenRef.current) {
          params.set("sessionToken", placeSessionTokenRef.current);
        }
        const res = await fetch(
          `/api/hrm/attendance/geocode-search?${params.toString()}`
        );
        const out = await res.json();
        if (!res.ok || !out.place) {
          toast.error(out.error || "Could not load coordinates for this place");
          return;
        }
        resolved = out.place;
      } catch {
        toast.error("Failed to fetch place coordinates");
        return;
      } finally {
        setResolvingPlaceId(null);
      }
    }

    if (resolved.latitude === null || resolved.longitude === null) return;

    const prevAuto = lastAutoPlaceNameRef.current;
    lastAutoPlaceNameRef.current = resolved.shortName;

    setNewLoc((prev) => ({
      ...prev,
      name:
        !prev.name.trim() || prev.name === prevAuto
          ? resolved.shortName
          : prev.name,
      address: resolved.displayName,
      city: resolved.city || prev.city,
      state: resolved.state || prev.state,
      latitude: resolved.latitude!,
      longitude: resolved.longitude!,
    }));
    setPlaceQuery("");
    setPlaceResults([]);
    placeSessionTokenRef.current = null;
    toast.success(`Pinned ${resolved.shortName} on map`);
  }

  function useCurrentGpsForLocation() {
    if (!navigator.geolocation) {
      toast.error("Geolocation not supported in this browser");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setNewLoc((prev) => ({
          ...prev,
          latitude: Number(pos.coords.latitude.toFixed(6)),
          longitude: Number(pos.coords.longitude.toFixed(6)),
        }));
        toast.success("Coordinates updated from current GPS");
      },
      () => toast.error("Unable to access GPS location"),
      { enableHighAccuracy: true, timeout: 10000 }
    );
  }

  function toggleLocEmployee(empId: string) {
    setNewLoc((prev) => ({
      ...prev,
      employeeIds: prev.employeeIds.includes(empId)
        ? prev.employeeIds.filter((id) => id !== empId)
        : [...prev.employeeIds, empId],
    }));
  }

  const duplicateLocationWarning = (() => {
    const cleanName = newLoc.name.trim().toLowerCase();
    const targetEmpKey = newLoc.isGlobal
      ? "GLOBAL"
      : [...newLoc.employeeIds].sort().join(",");
    for (const loc of locations) {
      if (editingLocId && loc.id === editingLocId) continue;
      if (cleanName && loc.name.trim().toLowerCase() === cleanName) {
        return `Location "${loc.name}" already exists. Use a distinct name or edit the existing site.`;
      }
      if (loc.latitude === null || loc.longitude === null) continue;
      const dLat = ((loc.latitude - newLoc.latitude) * Math.PI) / 180;
      const dLng = ((loc.longitude - newLoc.longitude) * Math.PI) / 180;
      const a =
        Math.sin(dLat / 2) ** 2 +
        Math.cos((newLoc.latitude * Math.PI) / 180) *
          Math.cos((loc.latitude * Math.PI) / 180) *
          Math.sin(dLng / 2) ** 2;
      const dist = 6_371_000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
      const locEmpKey = loc.isGlobal
        ? "GLOBAL"
        : (loc.assignedEmployees ?? []).map((e) => e.id).sort().join(",");
      const visitMs =
        newLoc.type === "FIELD_VISIT" && newLoc.visitDate && newLoc.visitTime
          ? new Date(`${newLoc.visitDate}T${newLoc.visitTime}:00+05:30`).getTime()
          : null;
      const locVisitMs = loc.visitStartAt ? new Date(loc.visitStartAt).getTime() : null;
      const sameVisitWindow =
        newLoc.type !== "FIELD_VISIT" ||
        (visitMs === locVisitMs &&
          (loc.visitDurationMins ?? 120) === newLoc.visitDurationMins);

      if (
        dist <= 120 &&
        loc.type === newLoc.type &&
        loc.radiusMeters === newLoc.radiusMeters &&
        locEmpKey === targetEmpKey &&
        Boolean(loc.selfieRequired) === newLoc.selfieRequired &&
        sameVisitWindow
      ) {
        return `This location with this specific configuration already exists as "${loc.name}" (${loc.type}, ${loc.radiusMeters}m radius, within ${Math.round(dist)}m).`;
      }
    }
    return null;
  })();

  async function handleSaveLocation(e: React.FormEvent) {
    e.preventDefault();
    if (duplicateLocationWarning) {
      toast.error(duplicateLocationWarning);
      return;
    }
    if (!newLoc.isGlobal && newLoc.employeeIds.length === 0) {
      toast.error("Select at least one employee or switch scope to All Employees.");
      return;
    }
    let visitStartAtIso: string | null = null;
    if (newLoc.type === "FIELD_VISIT") {
      if (!newLoc.visitDate || !newLoc.visitTime) {
        toast.error("Set Field Visit date and start time.");
        return;
      }
      const localDt = new Date(`${newLoc.visitDate}T${newLoc.visitTime}:00+05:30`);
      if (Number.isNaN(localDt.getTime())) {
        toast.error("Invalid Field Visit date or time.");
        return;
      }
      visitStartAtIso = localDt.toISOString();
    }

    const payload = {
      name: newLoc.name,
      type: newLoc.type,
      address: newLoc.address,
      city: newLoc.city,
      state: newLoc.state,
      latitude: newLoc.latitude,
      longitude: newLoc.longitude,
      radiusMeters: newLoc.radiusMeters,
      selfieRequired: newLoc.selfieRequired,
      isGlobal: newLoc.isGlobal,
      employeeIds: newLoc.employeeIds,
      visitStartAt: visitStartAtIso,
      visitDurationMins:
        newLoc.type === "FIELD_VISIT" ? newLoc.visitDurationMins : null,
    };

    setSavingLoc(true);
    try {
      const isEdit = Boolean(editingLocId);
      const res = await fetch("/api/hrm/attendance/locations", {
        method: isEdit ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          isEdit ? { id: editingLocId, ...payload } : payload
        ),
      });
      const out = await res.json();
      if (!res.ok) {
        toast.error(out.error || `Failed to ${isEdit ? "update" : "add"} location`);
        return;
      }
      toast.success(
        `${isEdit ? "Updated" : "Added"} ${out.location.name} (${
          out.location.isGlobal
            ? "All Employees"
            : `${out.location.assignedEmployees.length} employee(s)`
        })`
      );
      resetLocationModal();
      await loadOverview();
    } finally {
      setSavingLoc(false);
    }
  }

  async function handleDisableLocation(id: string, name: string) {
    const res = await fetch(`/api/hrm/attendance/locations?id=${id}`, {
      method: "DELETE",
    });
    if (!res.ok) {
      toast.error("Failed to remove location");
      return;
    }
    toast.success(`Removed location "${name}"`);
    await loadOverview();
  }

  async function handleToggleLocation(loc: MapLocationCircle) {
    const nextActive = !(loc.isActive !== false);
    setTogglingLocId(loc.id);
    try {
      const res = await fetch("/api/hrm/attendance/locations", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: loc.id, isActive: nextActive }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        toast.error(err.error || "Failed to update location status");
        return;
      }
      toast.success(
        `${loc.name} turned ${nextActive ? "ON (Active on map)" : "OFF (Paused)"}`
      );
      await loadOverview();
    } finally {
      setTogglingLocId(null);
    }
  }

  return (
    <div className="space-y-4">
      <Tabs value={subTab} onValueChange={tab => {
        setSubTab(tab);
        if (location.pathname === "/hrm") history.replaceState(null, "", "/hrm?tab=attendance&subtab=" + encodeURIComponent(tab));
      }}>
        <TabsList className="w-full justify-start">
          {!selfOnly && <TabsTrigger value="today" className="gap-1.5">
            <Clock className="h-3.5 w-3.5" /> Today&apos;s Attendance
          </TabsTrigger>}
          {!isSuperAdmin && actorEmployeeId && (
            <TabsTrigger value="my" className="gap-1.5">
              <UserCheck className="h-3.5 w-3.5" /> My Attendance &amp; Face
            </TabsTrigger>
          )}
          {!selfOnly && <TabsTrigger value="map" className="gap-1.5">
            <MapPin className="h-3.5 w-3.5" /> Worksites & punch map
          </TabsTrigger>}
          {!selfOnly && <TabsTrigger value="flagged" className="gap-1.5">
            <AlertTriangle className="h-3.5 w-3.5" /> Exceptions
          </TabsTrigger>}
          <TabsTrigger value="regularizations" className="gap-1.5">
            <CalendarCheck className="h-3.5 w-3.5" /> Attendance Corrections
          </TabsTrigger>
          <TabsTrigger value="field" className="gap-1.5">
            <Navigation className="h-3.5 w-3.5" /> Field Visits
          </TabsTrigger>
        </TabsList>

        {loadError && <p role="alert" className="text-sm text-red-700">{loadError}</p>}
        {/* 1. Today's Attendance List */}
        <TabsContent value="today" className="space-y-4">
          <div className="phone-filters flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white p-3.5">
            <Input
              type="date"
              className="w-40"
              aria-label="Attendance date" required value={date}
              onChange={(e) => { setMapPunches([]); setDate(e.target.value); }}
            />
            <Select
              className="w-48"
              aria-label="Attendance status" value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="ALL">All Statuses</option>
              <option value="PRESENT">Present</option>
              <option value="LATE">Late</option>
              <option value="ABSENT">Absent</option>
              <option value="ON_LEAVE">On Leave</option>
              <option value="FIELD_VISIT">Field Visit</option>
              <option value="HALF_DAY">Half Day</option>
              <option value="HOLIDAY">Holiday</option>
              <option value="WEEKLY_OFF">Weekly Off</option>
              <option value="OUTSIDE_GEOFENCE">Outside Geofence</option>
            </Select>
            <Select
              className="w-52"
              aria-label="Department" value={departmentId}
              onChange={(e) => setDepartmentId(e.target.value)}
            >
              <option value="">All Departments</option>
              {masters.departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </Select>
            <Input className="w-56" aria-label="Find employee" placeholder="Employee, code or job title" value={search} onChange={e=>setSearch(e.target.value)} />
            <Button variant="outline" size="sm" disabled={loading} onClick={() => loadOverview()}>
              <RefreshCw className="h-3.5 w-3.5" /> Refresh
            </Button>
          </div>

          <Card>
            <CardContent className="p-0">
              {loading ? (
                <div className="p-8 text-center text-sm text-slate-500">Loading attendance...</div>
              ) : (
                <Table className="phone-records">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Employee</TableHead>
                      <TableHead>Department</TableHead>
                      <TableHead>Face enrollment</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Check In</TableHead>
                      <TableHead>Check Out</TableHead>
                      <TableHead>Hours / OT</TableHead>
                      <TableHead>Location</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {records.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={8} className="text-center py-8 text-slate-500">
                          No attendance records for this date/filter.
                        </TableCell>
                      </TableRow>
                    ) : (
                      records.map((rec) => {
                        const attChip = ATTENDANCE_CHIP_CONFIG[rec.status];
                        const faceChip = FACE_STATUS_BADGE[rec.employee.faceStatus];
                        return (
                          <TableRow
                            key={rec.id}
                            className="cursor-pointer" tabIndex={0}
                            onKeyDown={e => { if (e.key === "Enter") setSelectedRow(rec); }}
                            onClick={() => setSelectedRow(rec)}
                          >
                            <TableCell data-label="Employee">
                              <p className="font-medium text-slate-900">{rec.employee.fullName}</p>
                              <p className="text-xs text-slate-500">
                                {rec.employee.empCode} &bull; {rec.employee.designation}
                              </p>
                            </TableCell>
                            <TableCell data-label="Department" className="text-xs">
                              {rec.employee.department?.name ?? "—"}
                            </TableCell>
                            <TableCell data-label="Face enrollment">
                              <Badge variant={faceChip.variant}>{faceChip.label}</Badge>
                            </TableCell>
                            <TableCell data-label="Status">
                              <div className="flex flex-wrap gap-1">
                                <Badge variant={attChip.variant}>{attChip.label}</Badge>
                                {(rec.checkInOutsideGeofence || rec.checkOutOutsideGeofence) && (
                                  <Badge variant="destructive">Outside Geofence · {rec.checkInOutsideGeofence ? rec.checkOutOutsideGeofence ? "In & out" : "In" : "Out"}</Badge>
                                )}
                                {rec.payrollBlocked && (
                                  <Badge variant="destructive">Payroll Blocked</Badge>
                                )}
                                {rec.needsRegularization && (
                                  <Badge variant="warning">Needs Regularization</Badge>
                                )}
                                {(rec.flags ?? [])
                                  .filter((f) => f.severity === "LOW")
                                  .map((lf) => (
                                    <Badge
                                      key={lf.id}
                                      variant="outline"
                                      title={lf.evidence?.summary || lf.code}
                                    >
                                      {lf.code}
                                    </Badge>
                                  ))}
                              </div>
                            </TableCell>
                            <TableCell data-label="Check in" className="text-xs whitespace-nowrap">
                              {rec.checkInAt ? formatDateTimeIN(rec.checkInAt) : "—"}
                            </TableCell>
                            <TableCell data-label="Check out" className="text-xs whitespace-nowrap">
                              {rec.checkOutAt ? formatDateTimeIN(rec.checkOutAt) : "—"}
                            </TableCell>
                            <TableCell data-label="Hours / OT" className="text-xs">
                              {duration(rec.workMinutes)}
                              {rec.overtimeMinutes > 0 && (
                                <span className="ml-1 text-amber-700 font-semibold">
                                  {duration(rec.overtimeMinutes)} OT · {rec.overtimeApproved ? "Approved" : rec.overtimeRejectedAt ? "Rejected" : "Pending"}
                                </span>
                              )}
                            </TableCell>
                            <TableCell data-label="Location" className="text-xs max-w-[200px] truncate">
                              {locationText(rec.checkInAddress, rec.checkInLat, rec.checkInLng)}
                              {(rec.checkOutAddress || rec.checkOutLat != null) && <div className="text-slate-500">Out · {locationText(rec.checkOutAddress,rec.checkOutLat,rec.checkOutLng)}</div>}
                            </TableCell>
                          </TableRow>
                        );
                      })
                    )}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* 2. My Attendance & Face (for all non-Super-Admin employees) */}
        {!isSuperAdmin && actorEmployeeId && (
          <TabsContent value="my">
            <MyAttendanceView
              employeeId={actorEmployeeId}
              employeeName={actorEmployeeName}
              faceStatus={actorFaceStatus}
              isHrAdmin={isHrAdmin}
              onProfileChange={loadOverview}
            />
          </TabsContent>
        )}

        {/* 3. Leaflet OpenStreetMap View */}
        <TabsContent value="map" className="space-y-4">
          <Card>
            <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <CardTitle className="text-base">Map View</CardTitle>
              <Input type="date" className="w-44" aria-label="Punch map date" value={date} onChange={e=>{setMapPunches([]);setDate(e.target.value)}} />
              {isHrAdmin && (
                <Button
                  type="button"
                  variant="accent"
                  onClick={() => openAddLocation()}
                >
                  <Plus className="h-4 w-4" /> Add Location
                </Button>
              )}
            </CardHeader>
            <CardContent className="space-y-4">
              <AttendanceMap
                punches={mapPunches}
                locations={locations.filter((l) => l.isActive !== false)}
                heightClass="h-[460px]"
                onMapClick={isHrAdmin ? handleMapClick : undefined}
                onEditLocation={isHrAdmin ? openEditLocation : undefined}
                draftPin={
                  addLocOpen
                    ? {
                        lat: newLoc.latitude,
                        lng: newLoc.longitude,
                        radiusMeters: newLoc.radiusMeters,
                      }
                    : null
                }
              />

              {/* Geofence Zones Legend & Management */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <p className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                      Geofence Locations
                    </p>
                    <Badge
                      variant="outline"
                      className="text-[10px] bg-emerald-50 text-emerald-700 border-emerald-200"
                    >
                      {locations.filter((l) => l.isActive !== false).length} ON
                    </Badge>
                    {locations.some((l) => l.isActive === false) && (
                      <Badge
                        variant="outline"
                        className="text-[10px] bg-slate-100 text-slate-600 border-slate-200"
                      >
                        {locations.filter((l) => l.isActive === false).length} OFF
                      </Badge>
                    )}
                  </div>
                </div>
                <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,21rem),1fr))]">
                  {locations.map((loc) => {
                    const assigned = loc.assignedEmployees ?? [];
                    const isExpanded = expandedLocUsersId === loc.id;
                    const isActive = loc.isActive !== false;
                    const typeKey = loc.type || "OFFICE";
                    const SiteIcon =
                      typeKey === "FIELD_VISIT"
                        ? Navigation
                        : typeKey === "PLANT"
                        ? Factory
                        : typeKey === "GODOWN"
                        ? Warehouse
                        : Building2;

                    const theme = !isActive
                      ? {
                          card: "border-slate-200 bg-slate-50",
                          iconBox: "bg-slate-200 text-slate-500",
                        }
                      : typeKey === "FIELD_VISIT"
                      ? {
                          card: "border-teal-200 bg-teal-50/40 hover:border-teal-400",
                          iconBox: "bg-teal-100 text-teal-700",
                        }
                      : typeKey === "PLANT"
                      ? {
                          card: "border-indigo-200 bg-indigo-50/40 hover:border-indigo-400",
                          iconBox: "bg-indigo-100 text-indigo-700",
                        }
                      : typeKey === "GODOWN"
                      ? {
                          card: "border-sky-200 bg-sky-50/40 hover:border-sky-400",
                          iconBox: "bg-sky-100 text-sky-700",
                        }
                      : {
                          card: "border-amber-200 bg-amber-50/40 hover:border-amber-400",
                          iconBox: "bg-amber-100 text-amber-700",
                        };

                    return (
                      <div
                        key={loc.id}
                        className={`flex min-w-0 flex-col gap-3 rounded-xl border p-4 text-xs transition-colors ${theme.card} ${isExpanded ? "self-start" : ""}`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-2.5">
                            <div className={`grid size-9 shrink-0 place-items-center rounded-xl ${theme.iconBox}`}>
                              <SiteIcon className="size-4" />
                            </div>
                            <div className="min-w-0">
                              <h4 className="text-sm font-semibold text-slate-900 [overflow-wrap:anywhere]">{loc.name}</h4>
                              <p className="mt-0.5 text-xs text-slate-600">
                                {typeKey === "FIELD_VISIT" ? "Field visit" : typeKey.charAt(0) + typeKey.slice(1).toLowerCase()}
                              </p>
                            </div>
                          </div>

                          {isHrAdmin && (
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                role="switch"
                                aria-checked={isActive}
                                aria-label={`Turn ${loc.name} ${isActive ? "off" : "on"}`}
                                disabled={togglingLocId === loc.id}
                                onClick={() => handleToggleLocation(loc)}
                                title={
                                  isActive
                                    ? "Geofence is ON — click to pause"
                                    : "Geofence is OFF — click to turn on"
                                }
                                className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors focus:outline-none disabled:opacity-50 ${
                                  isActive ? "bg-emerald-500" : "bg-slate-300"
                                }`}
                              >
                                <span
                                  className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-[#fff] shadow-sm ring-0 transition-transform ${
                                    isActive ? "translate-x-4" : "translate-x-0"
                                  }`}
                                />
                              </button>
                              <Button
                                type="button"
                                size="icon"
                                variant="ghost"
                                className="size-8"
                                aria-label={"Edit " + loc.name}
                                title="Edit location"
                                onClick={() => openEditLocation(loc)}
                              >
                                <Edit className="h-3.5 w-3.5 text-slate-600" />
                              </Button>
                              <Button
                                type="button"
                                size="icon"
                                variant="ghost"
                                className="size-8"
                                aria-label={"Remove " + loc.name}
                                title="Remove location"
                                onClick={() => handleDisableLocation(loc.id, loc.name)}
                              >
                                <Trash2 className="h-3.5 w-3.5 text-red-500" />
                              </Button>
                            </div>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 text-slate-600">
                          <span className="font-medium text-slate-700">Radius {loc.radiusMeters} m</span>
                          <span className="font-mono text-[11px]">{loc.latitude?.toFixed(4)}, {loc.longitude?.toFixed(4)}</span>
                          <Badge variant={isActive ? "success" : "secondary"} className="ml-auto">
                            {isActive ? "On" : "Off"}
                          </Badge>
                        </div>

                        {loc.type === "FIELD_VISIT" && loc.visitStartAt && (
                          <div className="rounded-lg border border-teal-200/80 bg-teal-50/70 px-2.5 py-1.5 text-[11px] text-teal-900 font-medium flex items-center gap-1.5">
                            <Clock className="h-3.5 w-3.5 text-teal-600 shrink-0" />
                            <span>
                              {formatDateTimeIN(loc.visitStartAt)} ({loc.visitDurationMins ?? 120} min)
                            </span>
                          </div>
                        )}

                        {loc.address && (
                          <p
                            className="text-xs leading-5 text-slate-600 flex items-start gap-1.5"
                            title={loc.address}
                          >
                            <MapPin className="h-3 w-3 text-slate-400 shrink-0 mt-0.5" />
                            <span className="min-w-0 [overflow-wrap:anywhere]">{loc.address}</span>
                          </p>
                        )}

                        {loc.isGlobal !== false || !assigned.length ? (
                          <div className="mt-auto flex items-center gap-2 border-t border-slate-200 pt-3 font-medium text-slate-600">
                            <Users className="size-4" />
                            {loc.isGlobal !== false ? "All employees" : "No employees assigned"}
                          </div>
                        ) : (
                          <div className="mt-auto space-y-1.5">

                            <button
                              type="button"
                              onClick={() =>
                                setExpandedLocUsersId(isExpanded ? null : loc.id)
                              }
                              aria-expanded={isExpanded}
                              className="w-full flex items-center justify-between gap-2 rounded-lg border border-indigo-200/90 bg-indigo-50/80 hover:bg-indigo-100/75 px-2.5 py-1.5 text-left transition-colors cursor-pointer"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <div className="flex -space-x-1.5 shrink-0">
                                  {assigned.slice(0, 3).map((emp) => {
                                    const initials = emp.fullName
                                      .split(" ")
                                      .filter(Boolean)
                                      .slice(0, 2)
                                      .map((p) => p[0]?.toUpperCase() ?? "")
                                      .join("");
                                    return (
                                      <span
                                        key={emp.id}
                                        className="h-5 w-5 rounded-full bg-indigo-600 text-white border border-white text-[9px] font-bold flex items-center justify-center shadow-xs"
                                      >
                                        {initials}
                                      </span>
                                    );
                                  })}
                                  {assigned.length > 3 && (
                                    <span className="h-5 w-5 rounded-full bg-indigo-100 text-indigo-800 border border-white text-[9px] font-bold flex items-center justify-center">
                                      +{assigned.length - 3}
                                    </span>
                                  )}
                                </div>
                                <span className="text-indigo-900 font-medium truncate">
                                  {assigned[0].fullName}
                                  {assigned.length > 1
                                    ? ` + ${assigned.length - 1} more`
                                    : ""}
                                </span>
                              </div>
                              <ChevronDown
                                className={`h-3.5 w-3.5 text-indigo-600 shrink-0 transition-transform duration-200 ${
                                  isExpanded ? "rotate-180" : ""
                                }`}
                              />
                            </button>

                            {isExpanded && (
                              <div className="rounded-lg border border-indigo-200 bg-white shadow-md overflow-hidden">
                                <div className="bg-indigo-50/60 px-2.5 py-1.5 border-b border-indigo-100 flex items-center justify-between">
                                  <span className="text-[10px] font-semibold uppercase tracking-wider text-indigo-700">
                                    Assigned employees ({assigned.length})
                                  </span>
                                </div>
                                <div className="max-h-48 overflow-y-auto divide-y divide-slate-100">
                                  {assigned.map((emp) => {
                                    const initials = emp.fullName
                                      .split(" ")
                                      .filter(Boolean)
                                      .slice(0, 2)
                                      .map((p) => p[0]?.toUpperCase() ?? "")
                                      .join("");
                                    return (
                                      <Link
                                        key={emp.id}
                                        href={`/hrm/employees/${emp.id}`}
                                        className="flex items-center justify-between gap-2 px-2.5 py-2 hover:bg-indigo-50/50 transition-colors"
                                      >
                                        <div className="flex items-center gap-2 min-w-0">
                                          <span className="h-6 w-6 rounded-full bg-indigo-100 text-indigo-700 font-semibold text-[10px] flex items-center justify-center shrink-0">
                                            {initials}
                                          </span>
                                          <span className="font-medium text-slate-800 truncate">
                                            {emp.fullName}
                                          </span>
                                        </div>
                                        <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 shrink-0">
                                          {emp.empCode}
                                        </span>
                                      </Link>
                                    );
                                  })}
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* 4. Configurable Attendance Flag Queue, Weekly Tuning Report & Re-enrollment Requests */}
        <TabsContent value="flagged" className="space-y-4">
          <FlagQueuePanel
            canApprove={canApprove}
            isHrAdmin={isHrAdmin}
            onMutate={loadOverview}
          />

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Face Re-enrollment Requests</CardTitle>
            </CardHeader>
            <CardContent>
              {reenrollReqs.length === 0 ? (
                <p className="text-sm text-slate-500">No re-enrollment requests.</p>
              ) : (
                <div className="space-y-2.5">
                  {reenrollReqs.map((r) => (
                    <div
                      key={r.id}
                      className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2.5 text-sm"
                    >
                      <div>
                        <p className="font-medium">
                          {r.employee.fullName} ({r.employee.empCode})
                        </p>
                        <p className="text-xs text-slate-500">{r.reason}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        <Badge variant="outline">{r.status}</Badge>
                        {isHrAdmin && r.status === "PENDING" && (
                          <>
                            <Button
                              size="sm"
                              variant="accent"
                              onClick={() => reviewReenroll(r.id, "APPROVE")}
                            >
                              Approve Reset
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => reviewReenroll(r.id, "REJECT")}
                            >
                              Reject
                            </Button>
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* 5. Regularizations */}
        <TabsContent value="regularizations">
          <RegularizationsTab
            employees={masters.managers}
            departments={masters.departments}
            onUpdated={loadOverview}
          />
        </TabsContent>

        {/* 6. Field Visits */}
        <TabsContent value="field" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                Scheduled Field Visit Locations
              </CardTitle>
              <CardDescription>
                Field Visit geofences with scheduled time, duration, and assigned employees required to mark attendance there.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {scheduledFieldVisits.length === 0 ? (
                <p className="text-sm text-slate-500">
                  No scheduled Field Visit locations configured yet. Use Map View &rarr; Add Location (Site Type: Field Visit).
                </p>
              ) : (
                <div className="space-y-5">
                  {scheduledFieldVisits.map((sfv, locIdx) => {
                    const startMs = sfv.visitStartAt
                      ? new Date(sfv.visitStartAt).getTime()
                      : null;
                    const endMs =
                      startMs !== null
                        ? startMs + sfv.visitDurationMins * 60_000
                        : null;
                    const nowMs = visitNow;
                    const windowState =
                      startMs === null || endMs === null
                        ? "ACTIVE"
                        : nowMs < startMs
                        ? "UPCOMING"
                        : nowMs <= endMs
                        ? "ACTIVE"
                        : "CLOSED";

                    const markedVisits = sfv.markedVisits.filter(visit => {
                      const time = Date.parse(visit.checkInAt);
                      return startMs === null || endMs === null || (time >= startMs && time <= endMs);
                    });
                    const markedCount = sfv.isGlobal
                      ? new Set(markedVisits.map(visit => visit.employeeId)).size
                      : sfv.assignedEmployees.filter((emp) =>
                          markedVisits.some((mv) => mv.employeeId === emp.id)
                        ).length;
                    const totalAssigned = sfv.assignedEmployees.length;

                    return (
                      <div
                        key={sfv.id}
                        className={`rounded-xl border-2 overflow-hidden bg-white shadow-xs ${
                          windowState === "ACTIVE"
                            ? "border-emerald-300/80"
                            : windowState === "UPCOMING"
                            ? "border-blue-200/90"
                            : "border-slate-200"
                        }`}
                      >
                        {/* Distinct Location Header Bar */}
                        <div className="flex flex-wrap items-start justify-between gap-3 bg-slate-50/90 px-4 py-3 border-b border-slate-200">
                          <div className="space-y-1 min-w-[220px]">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-slate-900 px-1.5 text-[11px] font-bold text-white">
                                #{locIdx + 1}
                              </span>
                              <h4 className="text-sm font-bold text-slate-900">{sfv.name}</h4>
                              <span className="inline-block rounded bg-white border border-slate-200 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">
                                Geofence: {sfv.radiusMeters}m
                              </span>
                            </div>
                            <p className="text-xs text-slate-500">
                              {sfv.address || sfv.city}
                            </p>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            {sfv.visitStartAt && (
                              <span className="font-semibold text-slate-800 tabular-nums bg-white border border-slate-200 rounded-md px-2.5 py-1">
                                {formatDateTimeIN(sfv.visitStartAt)} &ndash;{" "}
                                {endMs
                                  ? new Date(endMs).toLocaleTimeString("en-IN", {
                                      hour: "2-digit",
                                      minute: "2-digit",
                                      timeZone: "Asia/Kolkata",
                                    })
                                  : ""}
                              </span>
                            )}
                            <Badge variant="outline" className="text-[11px] bg-white">
                              {sfv.visitDurationMins >= 60
                                ? `${(sfv.visitDurationMins / 60).toFixed(
                                    sfv.visitDurationMins % 60 === 0 ? 0 : 1
                                  )} hr`
                                : `${sfv.visitDurationMins} min`}
                            </Badge>
                            <Badge
                              variant="outline"
                              className={`text-[11px] font-semibold ${
                                windowState === "ACTIVE"
                                  ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                  : windowState === "UPCOMING"
                                  ? "bg-blue-50 text-blue-700 border-blue-200"
                                  : "bg-slate-100 text-slate-600 border-slate-200"
                              }`}
                            >
                              {windowState === "ACTIVE"
                                ? "Active Window"
                                : windowState === "UPCOMING"
                                ? "Upcoming"
                                : "Window Ended"}
                            </Badge>
                            <Badge variant="secondary" className="text-[11px] tabular-nums">
                              {sfv.isGlobal
                                ? `All Employees (${markedCount} marked)`
                                : `${markedCount} / ${totalAssigned} Marked`}
                            </Badge>
                          </div>
                        </div>

                        {/* Clean Assigned Employees Table for This Site */}
                        <div className="overflow-x-auto">
                          <Table className="phone-records">
                            <TableHeader className="bg-white border-b border-slate-200">
                              <TableRow>
                                <TableHead className="font-semibold text-slate-600 text-xs w-[8%]">#</TableHead>
                                <TableHead className="font-semibold text-slate-600 text-xs w-[38%]">Assigned Employee</TableHead>
                                <TableHead className="font-semibold text-slate-600 text-xs w-[20%]">Emp Code</TableHead>
                                <TableHead className="font-semibold text-slate-600 text-xs w-[18%]">Check-In Time</TableHead>
                                <TableHead className="font-semibold text-slate-600 text-xs text-right w-[16%]">Status</TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody className="divide-y divide-slate-100">
                              {sfv.isGlobal || sfv.assignedEmployees.length === 0 ? (
                                <TableRow>
                                  <TableCell data-label="#" className="text-xs text-slate-400">1</TableCell>
                                  <TableCell data-label="Assigned Employee" className="text-xs text-slate-700 font-medium">
                                    {sfv.isGlobal ? "All Active Employees" : "No specific employee assigned"}
                                  </TableCell>
                                  <TableCell data-label="Emp Code" className="text-xs text-slate-400">—</TableCell>
                                  <TableCell data-label="Check-In Time" className="text-xs text-slate-500">
                                    {sfv.isGlobal ? `${markedCount} marked` : "—"}
                                  </TableCell>
                                  <TableCell data-label="Status" className="text-right">
                                    <Badge variant="outline" className="text-[11px]">
                                      {sfv.isGlobal ? "Global" : "Unassigned"}
                                    </Badge>
                                  </TableCell>
                                </TableRow>
                              ) : (
                                sfv.assignedEmployees.map((emp, empIdx) => {
                                  const marked = markedVisits.find((mv) => mv.employeeId === emp.id);
                                  const statusLabel = marked
                                    ? "Marked"
                                    : windowState === "CLOSED"
                                    ? "Missed"
                                    : "Pending";
                                  return (
                                    <TableRow
                                      key={emp.id}
                                      className={`hover:bg-slate-50/70 ${empIdx % 2 === 1 ? "bg-slate-50/35" : ""}`}
                                    >
                                      <TableCell data-label="#" className="text-xs text-slate-400 tabular-nums">
                                        {empIdx + 1}
                                      </TableCell>
                                      <TableCell data-label="Assigned Employee" className="text-xs font-medium text-slate-900">
                                        {emp.fullName}
                                      </TableCell>
                                      <TableCell data-label="Emp Code">
                                        <span className="inline-block rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-700">
                                          {emp.empCode}
                                        </span>
                                      </TableCell>
                                      <TableCell data-label="Check-In Time" className="text-xs tabular-nums text-slate-600">
                                        {marked
                                          ? new Date(marked.checkInAt).toLocaleTimeString("en-IN", {
                                              hour: "2-digit",
                                              minute: "2-digit",
                                              timeZone: "Asia/Kolkata",
                                            })
                                          : "—"}
                                      </TableCell>
                                      <TableCell data-label="Status" className="text-right">
                                        <Badge
                                          variant="outline"
                                          className={`text-[11px] font-medium ${
                                            marked
                                              ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                                              : windowState === "CLOSED"
                                              ? "bg-rose-50 text-rose-700 border-rose-200"
                                              : "bg-amber-50 text-amber-800 border-amber-200"
                                          }`}
                                        >
                                          {statusLabel}
                                        </Badge>
                                      </TableCell>
                                    </TableRow>
                                  );
                                })
                              )}
                            </TableBody>
                          </Table>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Verified Field Visits</CardTitle>
              <CardDescription>
                Sales &amp; Field team customer visits and scheduled Field Visit geofence check-ins verified via Face + GPS.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {fieldVisits.length === 0 ? (
                <p className="text-sm text-slate-500">No field visits logged yet.</p>
              ) : (
                <div className="rounded-lg border border-slate-200 overflow-x-auto">
                  <Table className="phone-records">
                    <TableHeader className="bg-slate-50/90">
                      <TableRow className="border-b border-slate-200">
                        <TableHead className="font-semibold text-slate-700 w-[5%]">#</TableHead>
                        <TableHead className="font-semibold text-slate-700 w-[18%]">Employee</TableHead>
                        <TableHead className="font-semibold text-slate-700 w-[14%]">Check-In Time</TableHead>
                        <TableHead className="font-semibold text-slate-700 w-[20%]">Customer / Site</TableHead>
                        <TableHead className="font-semibold text-slate-700 w-[25%]">Purpose &amp; Notes</TableHead>
                        <TableHead className="font-semibold text-slate-700 w-[18%]">Location</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody className="divide-y divide-slate-200">
                      {fieldVisits.map((fv, idx) => (
                        <TableRow key={fv.id} className="hover:bg-slate-50/70">
                          <TableCell data-label="#" className="text-xs text-slate-400 tabular-nums">
                            {idx + 1}
                          </TableCell>
                          <TableCell data-label="Employee">
                            <div className="space-y-0.5">
                              <p className="text-xs font-semibold text-slate-900">{fv.employee.fullName}</p>
                              <span className="inline-block rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
                                {fv.employee.empCode}
                              </span>
                            </div>
                          </TableCell>
                          <TableCell data-label="Check-In Time" className="text-xs tabular-nums text-slate-700">
                            {formatDateTimeIN(fv.checkInAt)}
                          </TableCell>
                          <TableCell data-label="Customer / Site">
                            <div className="space-y-1">
                              <p className="text-xs font-semibold text-slate-900">
                                {fv.customer?.companyName || fv.customerName}
                              </p>
                              {fv.workLocation && (
                                <Badge
                                  variant="outline"
                                  className="text-[10px] bg-teal-50 text-teal-800 border-teal-200"
                                >
                                  Assigned Field Visit
                                </Badge>
                              )}
                            </div>
                          </TableCell>
                          <TableCell data-label="Purpose & Notes" className="text-xs text-slate-700">
                            <p className="font-medium text-slate-900">{fv.purpose || "—"}</p>
                            {fv.notes && (
                              <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">{fv.notes}</p>
                            )}
                          </TableCell>
                          <TableCell data-label="Location" className="text-xs text-slate-600 leading-relaxed">
                            {fv.address || "—"}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

      </Tabs>

      {/* Add / Edit Geofence Location Modal (All vs Specific Person + Place Search + Map Picker) */}
      <Dialog
        open={addLocOpen}
        onOpenChange={(o) => {
          if (o) setAddLocOpen(true);
          else resetLocationModal();
        }}
      >
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {editingLocId ? "Edit Geofence Location" : "Add Geofence Location"}
            </DialogTitle>
            <DialogDescription className="sr-only">
              Configure geofence location
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveLocation} className="space-y-4">
            {/* Google Maps-style Place Autocomplete Search */}
            <div className="space-y-1.5 relative">
              <Label className="text-xs font-semibold text-slate-700">
                Search on Google Maps (Business, Area, GIDC, Landmark)
              </Label>
              <div className="relative">
                <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <Input
                  placeholder="Search like Google Maps (e.g. Naroda GIDC, Sanand, Joyous Industries)..."
                  className="pl-9 pr-14"
                  value={placeQuery}
                  onChange={(e) => setPlaceQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      if (placeResults.length > 0 && !resolvingPlaceId) {
                        void applyPlaceSuggestion(placeResults[0]);
                      }
                    }
                  }}
                />
                <div className="absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center gap-1">
                  {searchingPlace && (
                    <Loader2 className="h-4 w-4 text-amber-600 animate-spin" />
                  )}
                  {placeQuery && (
                    <button
                      type="button"
                      onClick={() => {
                        setPlaceQuery("");
                        setPlaceResults([]);
                      }}
                      className="text-slate-400 hover:text-slate-600 p-0.5 cursor-pointer"
                      title="Clear search"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
              {placeQuery.trim().length > 0 && placeQuery.trim().length < 2 && (
                <p className="text-[11px] text-slate-400">
                  Type at least 2 characters to search Google Maps places.
                </p>
              )}
              {placeResults.length > 0 && (
                <div className="rounded-lg border border-slate-200 bg-white shadow-lg divide-y divide-slate-100 max-h-56 overflow-y-auto">
                  {placeResults.map((item) => {
                    const isLoading = resolvingPlaceId === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        disabled={Boolean(resolvingPlaceId)}
                        onClick={() => void applyPlaceSuggestion(item)}
                        className="w-full text-left px-3 py-2.5 hover:bg-amber-50/70 transition-colors cursor-pointer flex items-start justify-between gap-2 disabled:opacity-60"
                      >
                        <div className="flex items-start gap-2.5 min-w-0">
                          {isLoading ? (
                            <Loader2 className="h-4 w-4 text-amber-600 animate-spin shrink-0 mt-0.5" />
                          ) : (
                            <MapPin className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                          )}
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-slate-900 truncate">
                              {item.shortName}
                            </p>
                            <p className="text-[11px] text-slate-500 line-clamp-1">
                              {item.secondaryText || item.displayName}
                            </p>
                          </div>
                        </div>
                        <span className="text-[10px] text-slate-400 shrink-0 mt-0.5">
                          Select
                        </span>
                      </button>
                    );
                  })}
                  {placeProvider === "google_places" && (
                    <div className="px-3 py-1 bg-slate-50 text-[10px] text-slate-400 flex justify-end">
                      Powered by Google
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label>Location Name *</Label>
                <Input
                  required
                  placeholder="e.g. Sanand Client Site"
                  aria-label="Worksite name" value={newLoc.name}
                  onChange={(e) => setNewLoc({ ...newLoc, name: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label>Site Type</Label>
                <Select
                  aria-label="Worksite type" value={newLoc.type}
                  onChange={(e) => {
                    const nextType = e.target.value as WorkLocationType;
                    setNewLoc((prev) => ({
                      ...prev,
                      type: nextType,
                      isGlobal: nextType === "FIELD_VISIT" ? false : prev.isGlobal,
                      radiusMeters:
                        nextType === "FIELD_VISIT" && prev.radiusMeters === 200
                          ? 300
                          : prev.radiusMeters,
                      selfieRequired:
                        nextType === "FIELD_VISIT" ? true : prev.selfieRequired,
                    }));
                  }}
                >
                  <option value="OFFICE">Office</option>
                  <option value="PLANT">Plant</option>
                  <option value="GODOWN">Godown</option>
                  <option value="FIELD_VISIT">Field Visit</option>
                </Select>
              </div>
            </div>

            {newLoc.type === "FIELD_VISIT" && (
              <div className="rounded-lg border border-teal-200 bg-teal-50/60 p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Label className="text-xs font-semibold text-teal-950">
                    Field Visit Schedule &amp; Duration *
                  </Label>
                  <div className="flex items-center gap-1">
                    {[60, 120, 240, 480].map((mins) => (
                      <button
                        key={mins}
                        type="button"
                        onClick={() =>
                          setNewLoc((prev) => ({ ...prev, visitDurationMins: mins }))
                        }
                        className={`px-2 py-0.5 rounded text-[11px] font-medium border cursor-pointer ${
                          newLoc.visitDurationMins === mins
                            ? "bg-teal-600 text-white border-teal-600"
                            : "bg-white text-teal-800 border-teal-200 hover:bg-teal-100"
                        }`}
                      >
                        {mins / 60}h
                      </button>
                    ))}
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div className="space-y-1">
                    <Label className="text-xs">Visit Date *</Label>
                    <Input
                      type="date"
                      required
                      aria-label="Visit date" value={newLoc.visitDate}
                      onChange={(e) =>
                        setNewLoc({ ...newLoc, visitDate: e.target.value })
                      }
                      className="bg-white"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Start Time (IST) *</Label>
                    <Input
                      type="time"
                      required
                      aria-label="Visit start time IST" value={newLoc.visitTime}
                      onChange={(e) =>
                        setNewLoc({ ...newLoc, visitTime: e.target.value })
                      }
                      className="bg-white"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Duration (Minutes) *</Label>
                    <Input
                      type="number"
                      min={15}
                      max={1440}
                      required
                      aria-label="Visit duration in minutes" value={newLoc.visitDurationMins}
                      onChange={(e) =>
                        setNewLoc({
                          ...newLoc,
                          visitDurationMins: Number(e.target.value),
                        })
                      }
                      className="bg-white"
                    />
                  </div>
                </div>
                <p className="text-[11px] text-teal-800">
                  Selected person(s) must mark their attendance at this Field Visit geofence during the scheduled time window. Once marked, it automatically appears in Verified Field Visits.
                </p>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div className="sm:col-span-2 space-y-1">
                <Label className="text-xs">Address (optional)</Label>
                <Input
                  placeholder="Street / GIDC / Landmark"
                  value={newLoc.address}
                  onChange={(e) => setNewLoc({ ...newLoc, address: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">City</Label>
                <Input
                  placeholder="Ahmedabad"
                  value={newLoc.city}
                  onChange={(e) => setNewLoc({ ...newLoc, city: e.target.value })}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label>Applies To</Label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setNewLoc({ ...newLoc, isGlobal: true })}
                  className={`rounded-lg border px-3 py-2 text-xs font-medium text-left transition-colors cursor-pointer ${
                    newLoc.isGlobal
                      ? "border-amber-500 bg-amber-50 text-amber-900"
                      : "border-slate-200 bg-white text-slate-600"
                  }`}
                >
                  All Employees (Company-wide)
                </button>
                <button
                  type="button"
                  onClick={() => setNewLoc({ ...newLoc, isGlobal: false })}
                  className={`rounded-lg border px-3 py-2 text-xs font-medium text-left transition-colors cursor-pointer ${
                    !newLoc.isGlobal
                      ? "border-indigo-500 bg-indigo-50 text-indigo-900"
                      : "border-slate-200 bg-white text-slate-600"
                  }`}
                >
                  Specific Person(s) Only
                </button>
              </div>
            </div>

            {!newLoc.isGlobal && (
              <div className="space-y-2 rounded-lg border border-indigo-200 bg-indigo-50/40 p-3">
                <div className="flex items-center justify-between gap-2">
                  <Label className="text-xs text-indigo-950">
                    Select Employees ({newLoc.employeeIds.length} selected)
                  </Label>
                  <Input
                    placeholder="Filter employee..."
                    className="h-7 w-44 text-xs bg-white"
                    value={locEmpSearch}
                    onChange={(e) => setLocEmpSearch(e.target.value)}
                  />
                </div>
                <div className="max-h-36 overflow-y-auto space-y-1 pr-1">
                  {masters.managers
                    .filter((m) =>
                      `${m.fullName} ${m.empCode}`
                        .toLowerCase()
                        .includes(locEmpSearch.trim().toLowerCase())
                    )
                    .map((m) => (
                      <label
                        key={m.id}
                        className="flex items-center gap-2 rounded bg-white px-2.5 py-1.5 text-xs border border-slate-100 cursor-pointer hover:bg-slate-50"
                      >
                        <input
                          type="checkbox"
                          checked={newLoc.employeeIds.includes(m.id)}
                          onChange={() => toggleLocEmployee(m.id)}
                        />
                        <span className="font-medium text-slate-800">{m.fullName}</span>
                        <span className="text-slate-400 font-mono">{m.empCode}</span>
                      </label>
                    ))}
                </div>
              </div>
            )}

            {/* Interactive Pin Picker Map */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label className="text-xs font-semibold text-slate-700">
                  Interactive Pin Picker (click map or drag pin to fine-tune)
                </Label>
                <span className="text-[11px] font-mono text-slate-500">
                  {newLoc.latitude.toFixed(5)}, {newLoc.longitude.toFixed(5)} &bull; {newLoc.radiusMeters}m
                </span>
              </div>
              <LocationPickerMap
                latitude={newLoc.latitude}
                longitude={newLoc.longitude}
                radiusMeters={newLoc.radiusMeters}
                isGlobal={newLoc.isGlobal}
                onPick={(lat, lng) =>
                  setNewLoc((prev) => ({ ...prev, latitude: lat, longitude: lng }))
                }
              />
            </div>

            <div className="grid grid-cols-3 gap-2.5 items-end">
              <div className="space-y-1">
                <Label className="text-xs">Latitude *</Label>
                <Input
                  type="number"
                  step="any" min={-90} max={90} aria-label="Latitude"
                  required
                  value={newLoc.latitude}
                  onChange={(e) =>
                    setNewLoc({ ...newLoc, latitude: Number(e.target.value) })
                  }
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Longitude *</Label>
                <Input
                  type="number"
                  step="any" min={-180} max={180} aria-label="Longitude"
                  required
                  value={newLoc.longitude}
                  onChange={(e) =>
                    setNewLoc({ ...newLoc, longitude: Number(e.target.value) })
                  }
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Radius (m) *</Label>
                <Input
                  type="number"
                  min={30}
                  max={10000}
                  required
                  aria-label="Radius in metres" value={newLoc.radiusMeters}
                  onChange={(e) =>
                    setNewLoc({ ...newLoc, radiusMeters: Number(e.target.value) })
                  }
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={useCurrentGpsForLocation}
              >
                <MapPin className="h-3.5 w-3.5" /> Use My Current GPS
              </Button>
              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={newLoc.selfieRequired}
                  onChange={(e) =>
                    setNewLoc({ ...newLoc, selfieRequired: e.target.checked })
                  }
                />
                Require Face Scan at this location
              </label>
            </div>

            {duplicateLocationWarning && (
              <div className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2.5 text-xs text-rose-800 flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold">Duplicate Location Configuration Detected</p>
                  <p>{duplicateLocationWarning}</p>
                </div>
              </div>
            )}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={resetLocationModal}>
                Cancel
              </Button>
              <Button type="submit" variant="accent" disabled={savingLoc || Boolean(duplicateLocationWarning)}>
                {savingLoc
                  ? "Saving..."
                  : editingLocId
                  ? "Update Location"
                  : "Save Location"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Punch Details & Admin Edit Modal */}
      <Dialog
        open={!!selectedRow}
        onOpenChange={(o) => {
          if (!o) {
            setSelectedRow(null);
            setEditOpen(false);
          }
        }}
      >
        <DialogContent className="max-w-2xl">
          {selectedRow && (
            <>
              <DialogHeader>
                <DialogTitle>
                  {selectedRow.employee.fullName} ({selectedRow.employee.empCode})
                </DialogTitle>
                <DialogDescription>
                  Attendance on {formatDateIN(selectedRow.date)} &bull;{" "}
                  <Link
                    href={`/hrm/employees/${selectedRow.employeeId}`}
                    className="text-amber-700 hover:underline"
                  >
                    Open Full Profile &rarr;
                  </Link>
                </DialogDescription>
              </DialogHeader>

              {!editOpen ? (
                <div className="space-y-4">
                  <div className="space-y-1 text-sm">
                    <p>{ATTENDANCE_CHIP_CONFIG[selectedRow.status].label} · {duration(selectedRow.workMinutes)} worked · {duration(selectedRow.overtimeMinutes)} OT</p>
                    <p>In · {formatDateTimeIN(selectedRow.checkInAt)} · {locationText(selectedRow.checkInAddress,selectedRow.checkInLat,selectedRow.checkInLng)}</p>
                    <p>Out · {formatDateTimeIN(selectedRow.checkOutAt)} · {locationText(selectedRow.checkOutAddress,selectedRow.checkOutLat,selectedRow.checkOutLng)}</p>
                    {selectedRow.remarks && <p>{selectedRow.remarks}</p>}
                  </div>
                  {selectedRow.punches.length === 0 ? (
                    <p className="text-sm text-slate-500">
                      No biometric punches recorded for this record.
                    </p>
                  ) : (
                    <div className="space-y-3">
                      {selectedRow.punches.map((p) => (
                        <div
                          key={p.id}
                          className="flex flex-col sm:flex-row gap-3 rounded-lg border border-slate-200 p-3 text-xs"
                        >
                          {p.selfieUrl && (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={p.selfieUrl}
                              alt="Punch selfie"
                              className="h-20 w-20 rounded-lg object-cover border border-slate-200 shrink-0"
                            />
                          )}
                          <div className="space-y-1 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-semibold text-sm text-slate-900">
                                {p.punchType.replace("_", " ")}
                              </span>
                              <span>{formatDateTimeIN(p.serverTimestamp)}</span>
                              {p.faceMatchScore !== null && (
                                <Badge variant="outline">
                                  Face {Math.round(p.faceMatchScore * 100)}%
                                </Badge>
                              )}
                              {p.livenessPassed && (
                                <Badge variant="success">Liveness OK</Badge>
                              )}
                            </div>
                            <p className="text-slate-600">{p.address || "—"}</p>
                            <p className="text-slate-500">
                              Site: {p.matchedLocationName || "—"} ({p.matchedDistanceMeters ?? "—"}m)
                              &bull; GPS &plusmn;{p.gpsAccuracyMeters ? Math.round(p.gpsAccuracyMeters) : "—"}m
                            </p>
                          </div>
                        </div>
                      ))}

                      {selectedRow.punches.some((p) => p.latitude !== null && p.longitude !== null) && (
                        <AttendanceMap
                          punches={selectedRow.punches
                            .filter((p) => p.latitude !== null && p.longitude !== null)
                            .map((p) => ({
                              id: p.id,
                              employeeName: selectedRow.employee.fullName,
                              empCode: selectedRow.employee.empCode,
                              punchType: p.punchType,
                              serverTimestamp: p.serverTimestamp,
                              latitude: p.latitude!,
                              longitude: p.longitude!,
                              address: p.address,
                              outsideGeofence: p.outsideGeofence,
                              faceMatchScore: p.faceMatchScore,
                              isFlagged: p.isFlagged,
                            }))}
                          locations={locations}
                          heightClass="h-[220px]"
                        />
                      )}
                    </div>
                  )}

                  {isHrAdmin && (
                    <DialogFooter>
                      <Button
                        variant="outline"
                        onClick={() => {
                          setEditForm({
                            checkInAt: istInput(selectedRow.checkInAt), checkOutAt: istInput(selectedRow.checkOutAt),
                            status: selectedRow.status,
                            workMinutes: selectedRow.workMinutes,
                            overtimeMinutes: selectedRow.overtimeMinutes,
                            remarks: selectedRow.remarks ?? "",
                            editReason: "",
                          });
                          setEditOpen(true);
                        }}
                      >
                        <Edit className="h-3.5 w-3.5" /> Admin Edit (Audited)
                      </Button>
                    </DialogFooter>
                  )}
                </div>
              ) : (
                <form onSubmit={saveAdminEdit} className="space-y-3">
                  <div className="grid grid-cols-3 gap-3">
                    <div className="space-y-1">
                      <Label>Status</Label>
                      <Select
                        aria-label="Edit status" value={editForm.status}
                        onChange={(e) =>
                          setEditForm({ ...editForm, status: e.target.value as AttendanceStatus })
                        }
                      >
                        <option value="PRESENT">Present</option>
                        <option value="LATE">Late</option>
                        <option value="HALF_DAY">Half Day</option>
                        <option value="ABSENT">Absent</option>
                        <option value="ON_LEAVE">On Leave</option>
                        <option value="FIELD_VISIT">Field Visit</option>
                        <option value="HOLIDAY">Holiday</option>
                        <option value="WEEKLY_OFF">Weekly Off</option>
                      </Select>
                    </div>
                    <div className="space-y-1">
                      <Label>Work Minutes</Label>
                      <Input
                        type="number"
                        min={0} max={1440} required aria-label="Work minutes" value={editForm.workMinutes}
                        onChange={(e) =>
                          setEditForm({ ...editForm, workMinutes: Number(e.target.value) })
                        }
                      />
                    </div>
                    <div className="space-y-1">
                      <Label>OT Minutes</Label>
                      <Input
                        type="number"
                        min={0} max={1440} required aria-label="Overtime minutes" value={editForm.overtimeMinutes}
                        onChange={(e) =>
                          setEditForm({ ...editForm, overtimeMinutes: Number(e.target.value) })
                        }
                      />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <label>Check-in (IST)<Input type="datetime-local" value={editForm.checkInAt} onChange={e=>setEditForm({...editForm,checkInAt:e.target.value})}/></label>
                      <label>Check-out (IST)<Input type="datetime-local" value={editForm.checkOutAt} onChange={e=>setEditForm({...editForm,checkOutAt:e.target.value})}/></label>
                    </div>
                    <p className="text-xs text-slate-500">Enter net work minutes after breaks, including OT. Changing OT minutes requires a new approval. Original punch evidence is preserved.</p>
                    <label>Remarks<Input maxLength={500} value={editForm.remarks} onChange={e=>setEditForm({...editForm,remarks:e.target.value})}/></label>
                    <Label>Audit Edit Reason *</Label>
                    <Input
                      required
                      minLength={3} maxLength={500} placeholder="Explain why attendance was edited..."
                      value={editForm.editReason}
                      onChange={(e) => setEditForm({ ...editForm, editReason: e.target.value })}
                    />
                  </div>
                  <DialogFooter>
                    <Button type="button" variant="outline" onClick={() => setEditOpen(false)}>
                      Cancel
                    </Button>
                    <Button type="submit" variant="accent" disabled={savingEdit}>
                      Save Edit
                    </Button>
                  </DialogFooter>
                </form>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
