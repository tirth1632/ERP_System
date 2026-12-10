"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  Calendar,
  Clock,
  FileText,
  Loader2,
  MapPin,
  Navigation,
  Paperclip,
  Send,
  XCircle,
} from "lucide-react";
import {
  AttendanceStatus,
  FaceEnrollmentStatus,
  PunchType,
  RegularizationRequestType,
} from "@prisma/client";
import { REGULARIZATION_REQUEST_TYPES } from "@/modules/hrm/attendance/regularizations/rules";
import { formatDateIN, formatDateTimeIN } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { FaceEnrollmentFlow } from "@/components/hrm/face/face-enrollment-flow";
import { PunchKiosk } from "@/components/hrm/attendance/punch-kiosk";

const CALENDAR_STATUS_CLASS: Record<AttendanceStatus, string> = {
  PRESENT: "bg-emerald-100 text-emerald-900 border-emerald-200",
  LATE: "bg-amber-100 text-amber-900 border-amber-200",
  FIELD_VISIT: "bg-blue-100 text-blue-900 border-blue-200",
  HALF_DAY: "bg-orange-100 text-orange-900 border-orange-200",
  ON_LEAVE: "bg-purple-100 text-purple-900 border-purple-200",
  ABSENT: "bg-red-100 text-red-900 border-red-200",
  HOLIDAY: "bg-teal-100 text-teal-900 border-teal-200",
  WEEKLY_OFF: "bg-slate-100 text-slate-500 border-slate-200",
};

interface AttendanceOverviewPayload {
  date: string;
  records: Array<{
    id: string;
    date: string;
    status: AttendanceStatus;
    checkInAt: string | null;
    checkOutAt: string | null;
    workMinutes: number;
    overtimeMinutes: number;
    punches: Array<{
      id: string;
      punchType: PunchType;
      serverTimestamp: string;
      address: string | null;
      matchedLocationName: string | null;
      outsideGeofence: boolean;
      faceMatchScore: number | null;
      isFlagged: boolean;
    }>;
  }>;
  monthlyRecords: Array<{
    id: string;
    date: string;
    status: AttendanceStatus;
    workMinutes: number;
    overtimeMinutes: number;
  }>;
  openFlags?: Array<{
    id: string;
    code: string;
    severity: string;
    title: string;
    description: string;
    date: string;
    status: string;
    punchId: string | null;
    attendanceRecordId: string | null;
  }>;
  regularizations: Array<{
    id: string;
    date: string;
    requestType: RegularizationRequestType;
    requestedStatus: AttendanceStatus;
    requestedCheckIn: string | null;
    requestedCheckOut: string | null;
    reason: string;
    status: string;
    approvalStage: string;
    requiresHrApproval: boolean;
    isOverWindow: boolean;
    isOverCap: boolean;
    escalationReason: string | null;
    attachmentUrl: string | null;
    rejectionReasonCode: string | null;
    approverComment: string | null;
    linkedFlag?: { id: string; code: string; title: string } | null;
  }>;
  fieldVisits: Array<{
    id: string;
    visitDate: string;
    checkInAt: string;
    customerName: string;
    address: string | null;
    purpose: string | null;
    faceMatchScore: number | null;
  }>;
  scheduledFieldVisits?: Array<{
    id: string;
    name: string;
    address: string | null;
    city: string;
    radiusMeters: number;
    visitStartAt: string | null;
    visitDurationMins: number;
    markedVisits: Array<{
      id: string;
      employeeId: string;
      checkInAt: string;
    }>;
  }>;
}

export function MyAttendanceView({
  employeeId,
  employeeName,
  faceStatus: initialFaceStatus,
  isHrAdmin,
  onProfileChange,
}: {
  employeeId: string;
  employeeName: string;
  faceStatus: FaceEnrollmentStatus;
  isHrAdmin: boolean;
  onProfileChange?: () => void;
}) {
  const [faceStatus, setFaceStatus] = useState<FaceEnrollmentStatus>(initialFaceStatus);
  const [data, setData] = useState<AttendanceOverviewPayload | null>(null);
  const [customers, setCustomers] = useState<Array<{ id: string; companyName: string }>>([]);
  const [loading, setLoading] = useState(true);

  const now = new Date();
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [year, setYear] = useState(now.getFullYear());

  // Regularization form
  const regFormRef = useRef<HTMLDivElement | null>(null);
  const kioskRef = useRef<HTMLDivElement | null>(null);
  const [regDate, setRegDate] = useState(now.toISOString().slice(0, 10));
  const [regType, setRegType] = useState<RegularizationRequestType>("MISSED_CHECK_IN");
  const [regStatus, setRegStatus] = useState<AttendanceStatus>("PRESENT");
  const [regIn, setRegIn] = useState("09:30");
  const [regOut, setRegOut] = useState("18:30");
  const [regReason, setRegReason] = useState("");
  const [linkedFlagId, setLinkedFlagId] = useState<string | null>(null);
  const [linkedPunchId, setLinkedPunchId] = useState<string | null>(null);
  const [linkedLabel, setLinkedLabel] = useState<string | null>(null);
  const [regAttachmentBase64, setRegAttachmentBase64] = useState<string | null>(null);
  const [regAttachmentName, setRegAttachmentName] = useState<string | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [submittingReg, setSubmittingReg] = useState(false);

  // Field visit form
  const [fvCustomerId, setFvCustomerId] = useState("");
  const [fvCustomerName, setFvCustomerName] = useState("");
  const [fvPurpose, setFvPurpose] = useState("");
  const [fvNotes, setFvNotes] = useState("");
  const [submittingFv, setSubmittingFv] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [attRes, fvRes, consentRes] = await Promise.all([
        fetch(
          `/api/hrm/attendance?employeeId=${employeeId}&month=${month}&year=${year}`,
          { cache: "no-store" }
        ),
        fetch("/api/hrm/attendance/field-visits", { cache: "no-store" }),
        fetch(`/api/hrm/face/consent?employeeId=${employeeId}`, { cache: "no-store" }),
      ]);
      if (attRes.ok) {
        setData(await attRes.json());
      }
      if (fvRes.ok) {
        const fvData = await fvRes.json();
        setCustomers(fvData.customers ?? []);
      }
      if (consentRes.ok) {
        const cData = await consentRes.json();
        setFaceStatus(cData.employee.faceStatus);
      }
    } finally {
      setLoading(false);
    }
  }, [employeeId, month, year]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  function mapFlagCodeToRegType(code: string): RegularizationRequestType {
    if (code === "MISSING_CHECKOUT") return "MISSED_CHECK_OUT";
    if (code.includes("FACE") || code.includes("LIVENESS") || code.includes("SELFIE")) {
      return "FACE_RECOGNITION_FAILED";
    }
    if (code.includes("GEOFENCE") || code.includes("GPS") || code.includes("LOCATION")) {
      return "GPS_NETWORK_ISSUE";
    }
    if (code.includes("LATE") || code.includes("EARLY")) return "LATE_EARLY_CORRECTION";
    return "WRONG_STATUS";
  }

  function startRegularizationFromFlag(flag: {
    id: string;
    code: string;
    title: string;
    date: string;
    punchId: string | null;
  }) {
    const mappedType = mapFlagCodeToRegType(flag.code);
    setRegDate(flag.date.slice(0, 10));
    setRegType(mappedType);
    setRegStatus(mappedType === "FIELD_CLIENT_VISIT" ? "FIELD_VISIT" : "PRESENT");
    setLinkedFlagId(flag.id);
    setLinkedPunchId(flag.punchId ?? null);
    setLinkedLabel(`Flag: ${flag.code} — ${flag.title}`);
    if (!regReason.trim()) {
      setRegReason(`Requesting regularization for ${flag.code}: `);
    }
    regFormRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  function startRegularizationFromPunch(punch: {
    id: string;
    punchType: PunchType;
    serverTimestamp: string;
    outsideGeofence: boolean;
    faceMatchScore: number | null;
  }) {
    const dateStr = new Date(punch.serverTimestamp).toISOString().slice(0, 10);
    const mappedType: RegularizationRequestType = punch.outsideGeofence
      ? "GPS_NETWORK_ISSUE"
      : punch.faceMatchScore !== null && punch.faceMatchScore < 0.7
      ? "FACE_RECOGNITION_FAILED"
      : "WRONG_STATUS";
    setRegDate(dateStr);
    setRegType(mappedType);
    setRegStatus("PRESENT");
    setLinkedPunchId(punch.id);
    setLinkedFlagId(null);
    setLinkedLabel(
      `Flagged ${punch.punchType.replace("_", " ")} punch (${formatDateTimeIN(punch.serverTimestamp)})`
    );
    regFormRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  function handleAttachmentChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) {
      setRegAttachmentBase64(null);
      setRegAttachmentName(null);
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      toast.error("Attachment must be under 4 MB.");
      e.target.value = "";
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setRegAttachmentBase64(typeof reader.result === "string" ? reader.result : null);
      setRegAttachmentName(file.name);
    };
    reader.readAsDataURL(file);
  }

  async function cancelRegularization(id: string) {
    setCancellingId(id);
    try {
      const res = await fetch("/api/hrm/attendance/regularizations", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "CANCEL", id }),
      });
      const out = await res.json();
      if (!res.ok) {
        toast.error(out.error || "Failed to cancel request");
        return;
      }
      toast.success("Regularization request cancelled.");
      loadData();
    } finally {
      setCancellingId(null);
    }
  }

  async function submitRegularization(e: React.FormEvent) {
    e.preventDefault();
    setSubmittingReg(true);
    try {
      const res = await fetch("/api/hrm/attendance/regularizations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          employeeId,
          date: regDate,
          requestType: regType,
          requestedStatus: regStatus,
          requestedCheckIn: regIn || null,
          requestedCheckOut: regOut || null,
          reason: regReason,
          linkedFlagId,
          linkedPunchId,
          attachmentBase64: regAttachmentBase64,
          attachmentName: regAttachmentName,
        }),
      });
      const out = await res.json();
      if (!res.ok) {
        toast.error(out.error || "Failed to request regularization");
        return;
      }
      const created = out.regularization;
      if (created?.requiresHrApproval) {
        toast.success("Submitted — requires Reporting Manager + HR approval.");
      } else {
        toast.success("Regularization request sent to Reporting Manager.");
      }
      setRegReason("");
      setLinkedFlagId(null);
      setLinkedPunchId(null);
      setLinkedLabel(null);
      setRegAttachmentBase64(null);
      setRegAttachmentName(null);
      loadData();
    } finally {
      setSubmittingReg(false);
    }
  }

  async function logFieldVisit(e: React.FormEvent) {
    e.preventDefault();
    if (!fvCustomerName.trim()) {
      toast.error("Enter customer or site name.");
      return;
    }
    setSubmittingFv(true);
    try {
      if (!navigator.mediaDevices?.getUserMedia || !navigator.geolocation) {
        toast.error("Camera and GPS are required for field visit verification (use HTTPS).");
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user" },
        audio: false,
      });
      const video = document.createElement("video");
      video.srcObject = stream;
      await video.play();
      await new Promise((r) => setTimeout(r, 400));
      const snap = () => {
        const c = document.createElement("canvas");
        c.width = video.videoWidth || 640;
        c.height = video.videoHeight || 480;
        c.getContext("2d")?.drawImage(video, 0, 0, c.width, c.height);
        return c.toDataURL("image/jpeg", 0.85);
      };
      const f1 = snap();
      await new Promise((r) => setTimeout(r, 380));
      const f2 = snap();
      stream.getTracks().forEach((t) => t.stop());

      const gps = await new Promise<{ lat: number; lng: number; acc: number }>((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(
          (pos) =>
            resolve({
              lat: pos.coords.latitude,
              lng: pos.coords.longitude,
              acc: pos.coords.accuracy,
            }),
          () => reject(new Error("GPS permission denied")),
          { enableHighAccuracy: true, timeout: 10000 }
        );
      });

      const res = await fetch("/api/hrm/attendance/field-visits", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          employeeId,
          customerId: fvCustomerId || null,
          customerName: fvCustomerName.trim(),
          purpose: fvPurpose.trim(),
          notes: fvNotes.trim(),
          latitude: gps.lat,
          longitude: gps.lng,
          gpsAccuracyMeters: gps.acc,
          imageBase64: f2,
          livenessFrames: [f1, f2],
        }),
      });
      const out = await res.json();
      if (!res.ok) {
        toast.error(out.error || "Field visit logging failed");
        return;
      }
      toast.success("Field visit verified & logged");
      setFvCustomerName("");
      setFvPurpose("");
      setFvNotes("");
      loadData();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSubmittingFv(false);
    }
  }

  const todayRecord = data?.records?.[0] ?? null;
  const punches = todayRecord?.punches ?? [];
  const lastInOut = [...punches]
    .filter((p) => p.punchType === "CHECK_IN" || p.punchType === "CHECK_OUT")
    .pop();
  const nextPunchType = lastInOut?.punchType === "CHECK_IN" ? "CHECK_OUT" : "CHECK_IN";

  const totalMinutes = (data?.monthlyRecords ?? []).reduce((s, r) => s + r.workMinutes, 0);
  const totalOt = (data?.monthlyRecords ?? []).reduce((s, r) => s + r.overtimeMinutes, 0);
  const lateDays = (data?.monthlyRecords ?? []).filter((r) => r.status === "LATE").length;
  const presentDays = (data?.monthlyRecords ?? []).filter((r) =>
    ["PRESENT", "LATE", "FIELD_VISIT", "HALF_DAY"].includes(r.status)
  ).length;

  return (
    <div className="space-y-6">
      {/* Face Enrollment Gate / Management */}
      <FaceEnrollmentFlow
        employeeId={employeeId}
        isHrAdmin={isHrAdmin}
        onCompleted={() => {
          loadData();
          onProfileChange?.();
        }}
      />

      {/* Assigned Field Visits Requiring Attendance */}
      {(data?.scheduledFieldVisits ?? []).length > 0 && (
        <Card className="border-teal-200 bg-teal-50/50">
          <CardHeader className="pb-2.5">
            <CardTitle className="text-base flex items-center gap-2 text-teal-950">
              <MapPin className="h-4 w-4 text-teal-600" />
              Assigned Field Visits — Attendance Required
            </CardTitle>
            <CardDescription className="text-teal-800">
              Arrive within the geofence during the scheduled time window and mark your Face + GPS attendance below.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {(data?.scheduledFieldVisits ?? []).map((sfv) => {
              const marked = sfv.markedVisits.find((mv) => mv.employeeId === employeeId);
              const startMs = sfv.visitStartAt ? new Date(sfv.visitStartAt).getTime() : null;
              const endMs =
                startMs !== null ? startMs + sfv.visitDurationMins * 60_000 : null;
              const nowMs = Date.now();
              const isActive =
                startMs !== null && endMs !== null && nowMs >= startMs && nowMs <= endMs;
              const isUpcoming = startMs !== null && nowMs < startMs;

              return (
                <div
                  key={sfv.id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 rounded-lg border border-teal-200 bg-white px-3.5 py-2.5 text-xs"
                >
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-slate-900 text-sm">
                        {sfv.name}
                      </span>
                      <Badge variant="outline" className="text-[10px]">
                        {sfv.radiusMeters}m radius
                      </Badge>
                      {marked ? (
                        <Badge className="bg-emerald-100 text-emerald-800 border-emerald-200 text-[10px]">
                          Marked at {formatDateTimeIN(marked.checkInAt)}
                        </Badge>
                      ) : isActive ? (
                        <Badge className="bg-teal-600 text-white text-[10px]">
                          Active Window — Mark Attendance
                        </Badge>
                      ) : isUpcoming ? (
                        <Badge variant="outline" className="text-blue-700 border-blue-200 text-[10px]">
                          Upcoming
                        </Badge>
                      ) : (
                        <Badge variant="outline" className="text-slate-500 text-[10px]">
                          Window Ended
                        </Badge>
                      )}
                    </div>
                    <p className="text-slate-600">
                      {sfv.address || sfv.city}
                      {sfv.visitStartAt && (
                        <>
                          {" "}
                          &bull;{" "}
                          <strong>
                            {formatDateTimeIN(sfv.visitStartAt)}
                            {endMs
                              ? ` – ${new Date(endMs).toLocaleTimeString("en-IN", {
                                  hour: "2-digit",
                                  minute: "2-digit",
                                  timeZone: "Asia/Kolkata",
                                })}`
                              : ""}
                          </strong>{" "}
                          ({sfv.visitDurationMins} min)
                        </>
                      )}
                    </p>
                  </div>
                  {!marked && isActive && (
                    <Button
                      type="button"
                      size="sm"
                      className="bg-teal-600 hover:bg-teal-700 text-white shrink-0"
                      onClick={() =>
                        kioskRef.current?.scrollIntoView({
                          behavior: "smooth",
                          block: "center",
                        })
                      }
                    >
                      <Navigation className="h-3.5 w-3.5" />
                      Mark Attendance Here
                    </Button>
                  )}
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}

      {/* Check-in / Check-out Kiosk */}
      <div ref={kioskRef}>
        <PunchKiosk
          employeeId={employeeId}
          employeeName={employeeName}
          faceStatus={faceStatus}
          nextPunchType={nextPunchType}
          onSuccess={() => {
            loadData();
            onProfileChange?.();
          }}
        />
      </div>

      {/* Monthly Summary + Today's Punches */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <Clock className="h-4 w-4 text-amber-600" />
              Today&apos;s Punch History
            </CardTitle>
            <CardDescription>
              Status: <strong>{todayRecord?.status ?? "Not Punched Yet"}</strong> &bull; Worked:{" "}
              <strong>{Math.floor((todayRecord?.workMinutes ?? 0) / 60)}h {(todayRecord?.workMinutes ?? 0) % 60}m</strong>
            </CardDescription>
          </CardHeader>
          <CardContent>
            {loading ? (
              <div className="h-24 bg-slate-100 rounded-lg animate-pulse" />
            ) : punches.length === 0 ? (
              <p className="text-sm text-slate-500">No punches recorded today yet.</p>
            ) : (
              <div className="space-y-2.5">
                {punches.map((p) => (
                  <div
                    key={p.id}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs"
                  >
                    <div>
                      <p className="font-semibold text-slate-900">
                        {p.punchType.replace("_", " ")} &bull;{" "}
                        {formatDateTimeIN(p.serverTimestamp)}
                      </p>
                      <p className="text-slate-500">
                        {p.matchedLocationName || p.address || "Location captured"}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {p.faceMatchScore !== null && (
                        <Badge variant="outline">
                          Face {Math.round(p.faceMatchScore * 100)}%
                        </Badge>
                      )}
                      {p.isFlagged && (
                        <>
                          <Badge variant="destructive">Flagged</Badge>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-6 px-2 text-[11px]"
                            onClick={() => startRegularizationFromPunch(p)}
                          >
                            Regularize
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

        {/* Monthly Stats & Colour Calendar */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0">
            <div>
              <CardTitle className="text-base flex items-center gap-2">
                <Calendar className="h-4 w-4 text-amber-600" />
                Monthly Attendance Calendar
              </CardTitle>
              <CardDescription>
                Present: {presentDays}d &bull; Late: {lateDays} &bull; Hours:{" "}
                {(totalMinutes / 60).toFixed(1)}h &bull; OT: {(totalOt / 60).toFixed(1)}h
              </CardDescription>
            </div>
            <div className="flex gap-1.5">
              <Select
                className="w-24 h-8 text-xs"
                value={month}
                onChange={(e) => setMonth(Number(e.target.value))}
              >
                {Array.from({ length: 12 }, (_, i) => (
                  <option key={i + 1} value={i + 1}>
                    {new Date(2026, i, 1).toLocaleString("en-IN", { month: "short" })}
                  </option>
                ))}
              </Select>
              <Input
                type="number"
                className="w-20 h-8 text-xs"
                value={year}
                onChange={(e) => setYear(Number(e.target.value))}
              />
            </div>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-5 sm:grid-cols-7 gap-1.5">
              {(data?.monthlyRecords ?? []).map((rec) => {
                const dayNum = new Date(rec.date).getUTCDate();
                return (
                  <div
                    key={rec.id}
                    title={`${formatDateIN(rec.date)}: ${rec.status}`}
                    className={`rounded-md border p-1.5 text-center text-[10px] font-medium ${
                      CALENDAR_STATUS_CLASS[rec.status]
                    }`}
                  >
                    <div className="font-bold">{dayNum}</div>
                    <div className="truncate">{rec.status.slice(0, 4)}</div>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Field Visit & Regularization Forms */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <Navigation className="h-4 w-4 text-amber-600" />
              Log Field Visit (Face + GPS)
            </CardTitle>
            <CardDescription>
              Captures face verification &amp; GPS at visit start, linked to CRM customers.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={logFieldVisit} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label>CRM Customer (Optional)</Label>
                  <Select
                    value={fvCustomerId}
                    onChange={(e) => {
                      const id = e.target.value;
                      setFvCustomerId(id);
                      const found = customers.find((c) => c.id === id);
                      if (found) setFvCustomerName(found.companyName);
                    }}
                  >
                    <option value="">Select CRM Customer...</option>
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.companyName}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label>Customer / Site Name *</Label>
                  <Input
                    required
                    value={fvCustomerName}
                    onChange={(e) => setFvCustomerName(e.target.value)}
                    placeholder="Dealer / Builder site name"
                  />
                </div>
              </div>
              <div className="space-y-1">
                <Label>Visit Purpose</Label>
                <Input
                  value={fvPurpose}
                  onChange={(e) => setFvPurpose(e.target.value)}
                  placeholder="e.g. Joyo Fix T3 6003 Grey Demo"
                />
              </div>
              <div className="space-y-1">
                <Label>Notes</Label>
                <Textarea
                  rows={2}
                  value={fvNotes}
                  onChange={(e) => setFvNotes(e.target.value)}
                />
              </div>
              <Button type="submit" variant="accent" disabled={submittingFv}>
                {submittingFv ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <MapPin className="h-4 w-4" />
                )}
                Verify Face &amp; Log Field Visit
              </Button>
            </form>
            {(data?.fieldVisits ?? []).length > 0 && (
              <div className="mt-4 border-t border-slate-100 pt-3 space-y-1.5">
                <p className="text-xs font-semibold text-slate-600">Recent Logged Field Visits</p>
                {data!.fieldVisits.slice(0, 4).map((fv) => (
                  <div key={fv.id} className="flex items-center justify-between gap-2 rounded border border-slate-200 px-2.5 py-1.5 text-xs">
                    <span className="truncate">{formatDateIN(fv.visitDate)} &bull; {fv.customerName}</span>
                    <a
                      href={`/hrm?tab=expenses&fieldVisitId=${fv.id}`}
                      className="shrink-0 font-medium text-amber-700 hover:underline"
                    >
                      Add expense to this visit
                    </a>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Card ref={regFormRef}>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <Send className="h-4 w-4 text-amber-600" />
              Request Attendance Regularization
            </CardTitle>
            <CardDescription>
              Submit punch corrections, missed check-in/out, GPS/face failures, field visits, or holiday work.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {(data?.openFlags ?? []).length > 0 && (
              <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-2.5 space-y-1.5">
                <p className="text-xs font-semibold text-amber-900 flex items-center gap-1.5">
                  <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
                  Open Attendance Flags ({data?.openFlags?.length})
                </p>
                <div className="space-y-1.5 max-h-36 overflow-y-auto">
                  {(data?.openFlags ?? []).map((f) => (
                    <div
                      key={f.id}
                      className="flex items-center justify-between gap-2 rounded bg-white border border-amber-200/70 px-2.5 py-1.5 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-medium text-slate-900 truncate">
                          {f.code === "MISSING_CHECKOUT" ? "Missing Check-out" : f.code}: {f.title}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {formatDateIN(f.date)} &bull; Severity: {f.severity}
                        </p>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 shrink-0 text-[11px] border-amber-300 text-amber-800 hover:bg-amber-100"
                        onClick={() => startRegularizationFromFlag(f)}
                      >
                        Request Regularization
                      </Button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {linkedLabel && (
              <div className="flex items-center justify-between gap-2 rounded-md border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs text-blue-900">
                <span>Linked to: <strong>{linkedLabel}</strong></span>
                <button
                  type="button"
                  className="text-blue-700 hover:text-blue-900 font-medium"
                  onClick={() => {
                    setLinkedFlagId(null);
                    setLinkedPunchId(null);
                    setLinkedLabel(null);
                  }}
                >
                  Clear
                </button>
              </div>
            )}

            <form onSubmit={submitRegularization} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <Label>Date *</Label>
                  <Input
                    type="date"
                    required
                    value={regDate}
                    onChange={(e) => setRegDate(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label>Request Type *</Label>
                  <Select
                    value={regType}
                    onChange={(e) => {
                      const next = e.target.value as RegularizationRequestType;
                      setRegType(next);
                      const found = REGULARIZATION_REQUEST_TYPES.find((t) => t.value === next);
                      if (found) setRegStatus(found.defaultStatus);
                    }}
                  >
                    {REGULARIZATION_REQUEST_TYPES.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="space-y-1">
                  <Label>Target Status</Label>
                  <Select
                    value={regStatus}
                    onChange={(e) => setRegStatus(e.target.value as AttendanceStatus)}
                  >
                    <option value="PRESENT">Present</option>
                    <option value="HALF_DAY">Half Day</option>
                    <option value="FIELD_VISIT">Field Visit</option>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label>Requested In Time</Label>
                  <Input
                    type="time"
                    value={regIn}
                    onChange={(e) => setRegIn(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label>Requested Out Time</Label>
                  <Input
                    type="time"
                    value={regOut}
                    onChange={(e) => setRegOut(e.target.value)}
                  />
                </div>
              </div>

              <div className="space-y-1">
                <Label>Reason *</Label>
                <Textarea
                  rows={2}
                  required
                  minLength={5}
                  value={regReason}
                  onChange={(e) => setRegReason(e.target.value)}
                  placeholder="Explain missed punch, client visit, or correction reason..."
                />
              </div>

              <div className="space-y-1">
                <Label className="flex items-center gap-1.5">
                  <Paperclip className="h-3.5 w-3.5 text-slate-500" />
                  Supporting Attachment (Optional: PDF, JPG, PNG)
                </Label>
                <Input
                  type="file"
                  accept=".pdf,.png,.jpg,.jpeg,.webp"
                  onChange={handleAttachmentChange}
                  className="text-xs file:mr-2 file:rounded file:border-0 file:bg-slate-100 file:px-2 file:py-1 file:text-xs"
                />
                {regAttachmentName && (
                  <p className="text-[11px] text-emerald-700">Attached: {regAttachmentName}</p>
                )}
              </div>

              <Button type="submit" variant="outline" disabled={submittingReg}>
                {submittingReg && <Loader2 className="h-4 w-4 animate-spin" />}
                Submit Regularization
              </Button>
            </form>

            {(data?.regularizations ?? []).length > 0 && (
              <div className="border-t border-slate-100 pt-3 space-y-2">
                <p className="text-xs font-semibold text-slate-600">
                  My Regularization Requests ({data?.regularizations.length})
                </p>
                <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                  {data?.regularizations.map((r) => {
                    const typeLabel =
                      REGULARIZATION_REQUEST_TYPES.find((t) => t.value === r.requestType)?.label ??
                      r.requestType;
                    return (
                      <div
                        key={r.id}
                        className="rounded-md border border-slate-200 px-3 py-2 text-xs space-y-1 bg-slate-50/40"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="font-semibold text-slate-900">
                            {formatDateIN(r.date)} &bull; {typeLabel}
                          </div>
                          <div className="flex items-center gap-1.5">
                            <Badge
                              variant={
                                r.status === "APPROVED"
                                  ? "default"
                                  : r.status === "REJECTED" || r.status === "CANCELLED"
                                  ? "destructive"
                                  : "outline"
                              }
                              className={
                                r.status === "APPROVED"
                                  ? "bg-emerald-100 text-emerald-800 border-emerald-200"
                                  : r.status === "REJECTED"
                                  ? "bg-red-100 text-red-800 border-red-200"
                                  : r.status === "CANCELLED"
                                  ? "bg-slate-100 text-slate-600 border-slate-200"
                                  : "bg-amber-50 text-amber-800 border-amber-200"
                              }
                            >
                              {r.status}
                            </Badge>
                            {r.status === "PENDING" && (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                disabled={cancellingId === r.id}
                                onClick={() => cancelRegularization(r.id)}
                                className="h-6 px-2 text-[11px] text-red-600 hover:text-red-700 hover:bg-red-50"
                              >
                                {cancellingId === r.id ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <XCircle className="h-3 w-3" />
                                )}
                                Cancel
                              </Button>
                            )}
                          </div>
                        </div>
                        <p className="text-slate-600">
                          Requested: {r.requestedStatus}
                          {(r.requestedCheckIn || r.requestedCheckOut) && (
                            <>
                              {" "}
                              ({r.requestedCheckIn ? new Date(r.requestedCheckIn).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" }) : "--"}
                              {" – "}
                              {r.requestedCheckOut ? new Date(r.requestedCheckOut).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" }) : "--"})
                            </>
                          )}
                          {r.status === "PENDING" && (
                            <span className="ml-2 text-slate-500">
                              • Stage: {r.approvalStage === "HR_PENDING" ? "HR Approval" : "Reporting Manager"}
                            </span>
                          )}
                        </p>
                        {(r.isOverWindow || r.isOverCap || r.escalationReason) && (
                          <p className="text-[11px] text-amber-700">
                            Escalation: {r.escalationReason || "2-level Manager + HR review"}
                          </p>
                        )}
                        <p className="text-slate-500 line-clamp-2">{r.reason}</p>
                        {r.attachmentUrl && (
                          <a
                            href={r.attachmentUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-[11px] text-blue-600 hover:underline"
                          >
                            <FileText className="h-3 w-3" />
                            View attachment
                          </a>
                        )}
                        {(r.rejectionReasonCode || r.approverComment) && (
                          <p className="text-[11px] text-slate-700 bg-white border border-slate-200 rounded px-2 py-1">
                            {r.rejectionReasonCode ? <strong>[{r.rejectionReasonCode}] </strong> : null}
                            {r.approverComment}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
