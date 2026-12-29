"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Clock,
  CloudOff,
  Loader2,
  MapPin,
  RefreshCw,
  ShieldAlert,
} from "lucide-react";
import { FaceEnrollmentStatus, PunchType } from "@prisma/client";
import {
  captureGpsReadingsBurst,
  clearOfflinePunchById,
  collectDeviceHints,
  enqueueOfflinePunch,
  getOfflinePunchQueue,
  getStableDeviceIdentity,
  OfflinePunchPayload,
} from "@/lib/attendance-client";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export function PunchKiosk({
  employeeId,
  employeeName,
  faceStatus,
  nextPunchType,
  onSuccess,
}: {
  employeeId: string;
  employeeName: string;
  faceStatus: FaceEnrollmentStatus;
  nextPunchType: "CHECK_IN" | "CHECK_OUT";
  onSuccess: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [cameraReady, setCameraReady] = useState(false);
  const [permissionHelp, setPermissionHelp] = useState<string | null>(null);
  const [processing, setProcessing] = useState(false);
  const [attempt, setAttempt] = useState(1);
  const [lastGps, setLastGps] = useState<{ lat: number; lng: number; acc: number } | null>(null);
  const [offlineQueue, setOfflineQueue] = useState<OfflinePunchPayload[]>([]);
  const [syncingOffline, setSyncingOffline] = useState(false);
  const [rejectedPunch, setRejectedPunch] = useState<OfflinePunchPayload | null>(null);
  const [statusBanner, setStatusBanner] = useState<{
    tone: "success" | "warning" | "error";
    title: string;
    detail: string;
    lowFlags?: Array<{ code: string; summary: string }>;
  } | null>(null);

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setCameraReady(false);
  }, []);

  const syncOfflineQueue = useCallback(async () => {
    const queue = (await getOfflinePunchQueue()).filter(item => item.payload.employeeId === employeeId);
    setOfflineQueue(queue);
    if (queue.length === 0 || (typeof navigator !== "undefined" && !navigator.onLine)) return;

    setSyncingOffline(true);
    let syncedCount = 0;
    try {
      for (const item of queue) {
        try {
          const res = await fetch("/api/hrm/attendance", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(item.payload),
          });
          const result = await res.json();
          if (!res.ok || !["SUCCESS", "FLAGGED_SUCCESS", "DUPLICATE_IGNORED"].includes(result.outcome)) {
            if (res.status === 400 || res.ok) setRejectedPunch(item);
            toast.error(result.error || result.message || "Offline punch not accepted. Check attendance before retrying.");
            break;
          }
          await clearOfflinePunchById(item.id);
          setRejectedPunch(null);
          syncedCount += 1;
        } catch {
          toast.error("Unable to reach the PC. The punch is still queued.");
          break;
        }
      }
      const remaining = await getOfflinePunchQueue();
      setOfflineQueue(remaining.filter(item => item.payload.employeeId === employeeId));
      if (syncedCount > 0) {
        toast.success(
          `Confirmed ${syncedCount} offline punch(es). Check attendance for any pending reviews.`
        );
        window.dispatchEvent(new Event("attendance-session"));
        onSuccess();
      }
    } finally {
      setSyncingOffline(false);
    }
  }, [employeeId, onSuccess]);

  useEffect(() => () => stopCamera(), [stopCamera]);

  useEffect(() => {
    getOfflinePunchQueue().then(items => setOfflineQueue(items.filter(item => item.payload.employeeId === employeeId)));
    const onOnline = () => void syncOfflineQueue();
    window.addEventListener("online", onOnline);
    return () => {
      window.removeEventListener("online", onOnline);
    };
  }, [employeeId, syncOfflineQueue]);

  async function ensureCamera(): Promise<boolean> {
    if (cameraReady && streamRef.current) return true;
    if (!navigator.mediaDevices?.getUserMedia) {
      setPermissionHelp(
        "Camera requires HTTPS on mobile devices (or localhost on desktop)."
      );
      return false;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      streamRef.current = stream;
      setCameraReady(true);
      await new Promise((r) => setTimeout(r, 150));
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      await new Promise((r) => setTimeout(r, 350));
      return true;
    } catch {
      setPermissionHelp(
        "Camera permission denied. Open Browser Site Settings -> Allow Camera & Location, then reload."
      );
      return false;
    }
  }

  function snapFrame(): string | null {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0) return null;
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.86);
  }

  async function handlePunch(options?: {
    allowLowAccuracyFlag?: boolean;
    allowNoGps?: boolean;
  }) {
    if (faceStatus !== FaceEnrollmentStatus.ENROLLED) {
      toast.error("Please register your face first.");
      return;
    }

    setPermissionHelp(null);
    setStatusBanner(null);
    setProcessing(true);

    try {
      const camOk = await ensureCamera();
      if (!camOk) return;

      // Capture liveness burst + multi-reading watchPosition GPS burst + device fingerprint in parallel
      const gpsPromise = captureGpsReadingsBurst(2200, 5);
      const devPromise = getStableDeviceIdentity();

      const frame1 = snapFrame();
      await new Promise((r) => setTimeout(r, 420));
      const frame2 = snapFrame();
      await new Promise((r) => setTimeout(r, 420));
      const frame3 = snapFrame();

      const [gpsResult, dev] = await Promise.all([gpsPromise, devPromise]);

      if (!gpsResult.available && !options?.allowNoGps) {
        setStatusBanner({
          tone: "warning",
          title: "GPS Location Unavailable",
          detail: `${gpsResult.reason}. Retry outdoors or submit flagged as LOCATION_UNAVAILABLE.`,
        });
        return;
      }

      if (gpsResult.available) {
        setLastGps({
          lat: gpsResult.latest.latitude,
          lng: gpsResult.latest.longitude,
          acc: gpsResult.latest.accuracy,
        });
      }

      if (!frame1 || !frame3) {
        toast.error("Camera frame capture failed. Please retry.");
        return;
      }

      const livenessFrames = [frame1, ...(frame2 ? [frame2] : []), frame3];
      const payload = {
        employeeId,
        punchType:
          nextPunchType === "CHECK_IN" ? PunchType.CHECK_IN : PunchType.CHECK_OUT,
        latitude: gpsResult.available ? gpsResult.latest.latitude : null,
        longitude: gpsResult.available ? gpsResult.latest.longitude : null,
        gpsAccuracyMeters: gpsResult.available ? gpsResult.latest.accuracy : null,
        locationUnavailable: !gpsResult.available,
        locationUnavailableReason: !gpsResult.available ? gpsResult.reason : undefined,
        gpsReadings: gpsResult.available ? gpsResult.readings : [],
        imageBase64: frame3,
        livenessFrames,
        deviceInfo: dev.deviceLabel,
        deviceId: dev.deviceId,
        uaHash: dev.uaHash,
        deviceHints: collectDeviceHints(),
        clientTimestamp: new Date().toISOString(),
        isOfflineSynced: false,
        attemptNumber: attempt,
        allowLowAccuracyFlag: Boolean(options?.allowLowAccuracyFlag),
      };

      if (typeof navigator !== "undefined" && !navigator.onLine) {
        const queued = await enqueueOfflinePunch(payload);
        setOfflineQueue(queued.filter(item => item.payload.employeeId === employeeId));
        stopCamera();
        setStatusBanner({
          tone: "warning",
          title: "Saved to Offline Queue",
          detail:
            "Device is offline. Punch evidence captured and will auto-sync with OFFLINE_PUNCH_SYNCED flag when connection returns.",
        });
        toast.warning("Offline — punch queued for manager review on sync.");
        return;
      }

      let res: Response;
      try {
        res = await fetch("/api/hrm/attendance", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
      } catch {
        const queued = await enqueueOfflinePunch(payload);
        setOfflineQueue(queued.filter(item => item.payload.employeeId === employeeId));
        stopCamera();
        setStatusBanner({
          tone: "warning",
          title: "Network Unreachable — Queued Offline",
          detail:
            "Could not reach server. Face & GPS evidence queued safely and will sync when back online.",
        });
        return;
      }

      const data = await res.json();

      if (data.outcome === "RETRY_FACE") {
        setAttempt((a) => a + 1);
        setStatusBanner({
          tone: "warning",
          title: `Face Verification Retry (${data.attemptsRemaining} attempt(s) left)`,
          detail: data.message,
        });
        toast.warning(data.message);
        return;
      }

      if (data.outcome === "LOW_GPS_ACCURACY") {
        setStatusBanner({
          tone: "warning",
          title: `Low GPS Accuracy (±${data.accuracyMeters}m)`,
          detail: data.message,
        });
        return;
      }

      if (data.outcome === "DUPLICATE_IGNORED") {
        setAttempt(1);
        stopCamera();
        setStatusBanner({
          tone: "success",
          title: "Duplicate Punch Auto-Resolved",
          detail: data.message,
        });
        toast.info(data.message);
        window.dispatchEvent(new Event("attendance-session"));
        onSuccess();
        return;
      }

      if (!res.ok) {
        setStatusBanner({
          tone: "error",
          title: "Punch Rejected",
          detail: data.error || data.message || "Unable to complete punch.",
        });
        toast.error(data.error || data.message);
        return;
      }

      setAttempt(1);
      stopCamera();

      const lowFlags = Array.isArray(data.flags)
        ? data.flags
            .filter((f: { severity: string }) => f.severity === "LOW")
            .map((f: { code: string; evidence?: { summary?: string } }) => ({
              code: f.code,
              summary: f.evidence?.summary || f.code,
            }))
        : [];

      if (data.outcome === "FLAGGED_SUCCESS") {
        setStatusBanner({
          tone: "warning",
          title: "Punch Recorded (Flagged for Review)",
          detail: data.message,
          lowFlags,
        });
        toast.warning(data.message);
      } else {
        setStatusBanner({
          tone: "success",
          title: nextPunchType === "CHECK_IN" ? "Checked In" : "Checked Out",
          detail: data.message,
          lowFlags,
        });
        toast.success(data.message);
      }

      window.dispatchEvent(new Event("attendance-session"));
      onSuccess();
    } catch (err) {
      setPermissionHelp((err as Error).message);
      toast.error((err as Error).message);
    } finally {
      setProcessing(false);
    }
  }

  const isCheckIn = nextPunchType === "CHECK_IN";

  return (
    <Card className="border-slate-200 overflow-hidden">
      <CardHeader className="bg-slate-900 text-white py-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="text-base text-white">
              Face attendance
            </CardTitle>
            <CardDescription className="text-slate-300 text-xs">
              {employeeName} &bull; GPS and device details recorded at punch time (IST)
            </CardDescription>
          </div>
          <Badge variant={isCheckIn ? "info" : "warning"}>
            Next: {isCheckIn ? "Check In" : "Check Out"}
          </Badge>
        </div>
      </CardHeader>

      <CardContent className="p-4 sm:p-5 space-y-4">
        {offlineQueue.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            <span className="flex items-center gap-1.5 font-medium">
              <CloudOff className="h-4 w-4" />
              {offlineQueue.length} offline punch(es) waiting to sync
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={syncingOffline}
              onClick={() => void syncOfflineQueue()}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncingOffline ? "animate-spin" : ""}`} />
              Sync Now
            </Button>
              {rejectedPunch && rejectedPunch.id === offlineQueue[0].id && (
                <Button type="button" size="sm" variant="outline" disabled={syncingOffline} onClick={async () => {
                  if (!window.confirm("Discard this rejected punch from the phone? Use Attendance Corrections if the punch is missing on the PC.")) return;
                  await clearOfflinePunchById(rejectedPunch.id);
                  setOfflineQueue(queue => queue.filter(entry => entry.id !== rejectedPunch.id));
                  setRejectedPunch(null);
                }}>Discard rejected punch · {new Date(rejectedPunch.queuedAt).toLocaleString("en-IN")}</Button>
              )}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-center">
          <div className="relative aspect-[4/3] w-full overflow-hidden rounded-xl border border-slate-200 bg-slate-950 flex items-center justify-center">
            {cameraReady ? (
              <video
                ref={videoRef}
                playsInline
                muted
                className="h-full w-full object-cover -scale-x-100"
              />
            ) : (
              <div className="text-center text-slate-400 p-4 space-y-2">
                <Camera className="h-9 w-9 mx-auto text-amber-500" />
                <p className="text-xs">
                  Camera activates automatically when you tap {isCheckIn ? "Check In" : "Check Out"}
                </p>
              </div>
            )}
          </div>

          <div className="space-y-3">
            <Button
              type="button"
              size="lg"
              variant={isCheckIn ? "accent" : "default"}
              disabled={processing || faceStatus !== FaceEnrollmentStatus.ENROLLED}
              onClick={() => handlePunch()}
              className="w-full h-14 text-base font-semibold shadow-md"
            >
              {processing ? (
                <>
                  <Loader2 className="h-5 w-5 animate-spin" />
                  Verifying Face, Liveness &amp; GPS...
                </>
              ) : (
                <>
                  <Clock className="h-5 w-5" />
                  {isCheckIn ? "Check In Now" : "Check Out Now"}
                </>
              )}
            </Button>

            {lastGps && (
              <div className="flex items-center gap-2 text-xs text-slate-500 bg-slate-50 rounded-lg px-3 py-2 border border-slate-200">
                <MapPin className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                <span>
                  GPS: {lastGps.lat.toFixed(5)}, {lastGps.lng.toFixed(5)} (&plusmn;
                  {Math.round(lastGps.acc)}m)
                </span>
              </div>
            )}

            {statusBanner && (
              <div
                className={`rounded-xl border p-3 text-xs space-y-1.5 ${
                  statusBanner.tone === "success"
                    ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                    : statusBanner.tone === "warning"
                    ? "border-amber-200 bg-amber-50 text-amber-900"
                    : "border-red-200 bg-red-50 text-red-900"
                }`}
              >
                <p className="font-semibold flex items-center gap-1.5">
                  {statusBanner.tone === "success" ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                  ) : (
                    <ShieldAlert className="h-4 w-4 text-amber-600" />
                  )}
                  {statusBanner.title}
                </p>
                <p>{statusBanner.detail}</p>
                {statusBanner.lowFlags && statusBanner.lowFlags.length > 0 && (
                  <div className="flex flex-wrap gap-1 pt-1">
                    {statusBanner.lowFlags.map((lf) => (
                      <Badge key={lf.code} variant="outline" title={lf.summary}>
                        {lf.code} (Info)
                      </Badge>
                    ))}
                  </div>
                )}
                {statusBanner.title.includes("Low GPS Accuracy") && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => handlePunch({ allowLowAccuracyFlag: true })}
                  >
                    Submit Anyway (Flagged)
                  </Button>
                )}
                {statusBanner.title.includes("Location Unavailable") && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => handlePunch({ allowNoGps: true })}
                  >
                    Submit Without GPS (Flagged)
                  </Button>
                )}
              </div>
            )}

            {permissionHelp && (
              <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800 flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-semibold">Permission / Device Notice</p>
                  <p>{permissionHelp}</p>
                </div>
              </div>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
