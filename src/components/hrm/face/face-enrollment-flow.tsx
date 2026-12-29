"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  XCircle,
} from "lucide-react";
import { FaceEnrollmentStatus } from "@prisma/client";
import { getStableDeviceIdentity } from "@/lib/attendance-client";
import { formatDateTimeIN } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

export const FACE_STATUS_BADGE: Record<
  FaceEnrollmentStatus,
  { label: string; variant: "success" | "warning" | "destructive" }
> = {
  NOT_ENROLLED: { label: "Not Enrolled", variant: "destructive" },
  ENROLLED: { label: "Enrolled", variant: "success" },
  REENROLL_PENDING: { label: "Re-enroll Pending", variant: "warning" },
};

const CAPTURE_PROMPTS = [
  { key: "FRONT", label: "Step 1: Look straight at the camera" },
  { key: "LEFT", label: "Step 2: Turn head slightly left" },
  { key: "RIGHT", label: "Step 3: Turn head slightly right" },
  { key: "LIVENESS", label: "Step 4: Blink or smile naturally (liveness)" },
];

export function FaceEnrollmentFlow({
  employeeId,
  isHrAdmin,
  onCompleted,
}: {
  employeeId: string;
  isHrAdmin: boolean;
  onCompleted: () => void;
}) {
  const [loading, setLoading] = useState(true);
  const [faceStatus, setFaceStatus] = useState<FaceEnrollmentStatus>("NOT_ENROLLED");
  const [faceEnrolledAt, setFaceEnrolledAt] = useState<string | null>(null);
  const [policyText, setPolicyText] = useState("");
  const [policyVersion, setPolicyVersion] = useState("DPDP-2026-v1");
  const [policyUpdated, setPolicyUpdated] = useState(false);
  const [consentChecked, setConsentChecked] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);

  const [samples, setSamples] = useState<Array<{ label: string; imageBase64: string }>>([]);
  const [livenessFrames, setLivenessFrames] = useState<string[]>([]);
  const [liveFeedback, setLiveFeedback] = useState<string[]>([]);
  const [qualityOk, setQualityOk] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [reenrollOpen, setReenrollOpen] = useState(false);
  const [reenrollReason, setReenrollReason] = useState("");

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setCameraActive(false);
  }, []);

  const loadConsentState = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/hrm/face/consent?employeeId=${employeeId}`, {
        cache: "no-store",
      });
      if (!res.ok) return;
      const data = await res.json();
      setFaceStatus(data.employee.faceStatus);
      setFaceEnrolledAt(data.employee.faceEnrolledAt);
      setPolicyText(data.policy.text);
      setPolicyVersion(data.policy.version);
      setPolicyUpdated(Boolean(data.policy.policyUpdated));
      setConsentChecked(Boolean(data.employee.dpdpConsentGiven) && !data.policy.policyUpdated);
    } finally {
      setLoading(false);
    }
  }, [employeeId]);

  useEffect(() => {
    loadConsentState();
    return () => stopCamera();
  }, [loadConsentState, stopCamera]);

  async function startCamera() {
    setCameraError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError(
        "Camera API unavailable. On mobile or remote devices, open this app over HTTPS (or localhost)."
      );
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      streamRef.current = stream;
      setCameraActive(true);
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => undefined);
        }
      }, 60);
    } catch {
      setCameraError(
        "Camera permission denied or camera busy. Allow camera access in browser site settings (requires HTTPS on phone) and retry."
      );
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
    return canvas.toDataURL("image/jpeg", 0.88);
  }

  async function checkLiveQuality() {
    const frame = snapFrame();
    if (!frame) return;
    setAnalyzing(true);
    try {
      const res = await fetch("/api/hrm/face/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ imageBase64: frame }),
      });
      const data = await res.json();
      if (!res.ok) {
        setLiveFeedback([data.error || "Face analysis error"]);
        setQualityOk(false);
        return;
      }
      setLiveFeedback(data.feedback ?? []);
      setQualityOk(Boolean(data.qualityOk));
    } catch {
      setQualityOk(false);
      setLiveFeedback(["Face analysis unavailable. Check the PC connection and retry."]);
    } finally {
      setAnalyzing(false);
    }
  }

  async function captureCurrentStep() {
    const stepDef = CAPTURE_PROMPTS[samples.length];
    if (!stepDef) return;
    const frame = snapFrame();
    if (!frame) {
      toast.error("Camera frame not ready yet.");
      return;
    }

    setAnalyzing(true);
    try {
      const res = await fetch("/api/hrm/face/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ imageBase64: frame }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Face analysis failed");
        return;
      }
      setLiveFeedback(data.feedback ?? []);
      setQualityOk(Boolean(data.qualityOk));
      if (data.faceCount !== 1 || !data.qualityOk) {
        toast.warning((data.feedback ?? ["Adjust lighting/position and retry"]).join(" "));
        return;
      }

      const nextSamples = [...samples, { label: stepDef.key, imageBase64: frame }];
      setSamples(nextSamples);

      // Capture a short burst for liveness on the final step
      if (stepDef.key === "LIVENESS" || nextSamples.length >= 3) {
        const extraFrame = await new Promise<string | null>((resolve) => {
          setTimeout(() => resolve(snapFrame()), 450);
        });
        const burst = [
          nextSamples[0].imageBase64,
          frame,
          ...(extraFrame ? [extraFrame] : []),
        ];
        setLivenessFrames(burst);
      }

      toast.success(`Captured ${stepDef.key}`);
    } catch {
      toast.error("Could not verify the sample. Check the PC connection and retry.");
    } finally {
      setAnalyzing(false);
    }
  }

  async function submitEnrollment() {
    if (!consentChecked) {
      toast.error("Please accept the DPDP consent notice first.");
      return;
    }
    if (samples.length < 3) {
      toast.error("Capture at least 3 guided samples first.");
      return;
    }
    setSubmitting(true);
    try {
      const dev = await getStableDeviceIdentity();
      const res = await fetch("/api/hrm/face/enroll", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          employeeId,
          consentAccepted: consentChecked,
          deviceId: dev.deviceId,
          uaHash: dev.uaHash,
          deviceLabel: dev.deviceLabel,
          samples,
          livenessFrames:
            livenessFrames.length >= 2
              ? livenessFrames
              : [samples[0].imageBase64, samples[samples.length - 1].imageBase64],
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Enrollment failed");
        return;
      }
      toast.success(`Face enrolled (${data.sampleCount} encrypted templates stored)`);
      stopCamera();
      setSamples([]);
      await loadConsentState();
      onCompleted();
    } catch {
      toast.error("Could not confirm enrollment. Check your face status before retrying.");
    } finally {
      setSubmitting(false);
    }
  }

  async function acceptUpdatedPolicy() {
    const res = await fetch("/api/hrm/face/consent", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ employeeId, action: "ACCEPT" }),
    });
    if (res.ok) {
      toast.success("Updated DPDP notice accepted");
      await loadConsentState();
    }
  }

  async function handleWithdrawConsent() {
    const res = await fetch("/api/hrm/face/consent", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ employeeId, action: "WITHDRAW" }),
    });
    const data = await res.json();
    if (!res.ok) {
      toast.error(data.error || "Failed to withdraw consent");
      return;
    }
    toast.success(data.message);
    await loadConsentState();
    onCompleted();
  }

  async function submitReenrollRequest(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/hrm/face/reenroll", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ employeeId, reason: reenrollReason }),
    });
    const data = await res.json();
    if (!res.ok) {
      toast.error(data.error || "Failed to submit request");
      return;
    }
    toast.success("Re-enrollment request sent to HR for approval");
    setReenrollOpen(false);
    setReenrollReason("");
    await loadConsentState();
    onCompleted();
  }

  async function handleHrReset() {
    const res = await fetch("/api/hrm/face/reenroll", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        employeeId,
        action: "HR_RESET",
        comment: "Reset by HR Admin",
      }),
    });
    if (res.ok) {
      toast.success("Enrollment reset. Employee can now re-enroll.");
      await loadConsentState();
      onCompleted();
    }
  }

  if (loading) {
    return <div className="h-44 rounded-xl bg-slate-100 animate-pulse" />;
  }

  const badge = FACE_STATUS_BADGE[faceStatus];

  return (
    <Card className="border-slate-200">
      <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <UserCheck className="h-5 w-5 text-amber-600" />
            <CardTitle className="text-base">
              {faceStatus === "NOT_ENROLLED"
                ? "Register Your Face (Required for Attendance)"
                : "Face setup & privacy"}
            </CardTitle>
          </div>
          <CardDescription className="mt-1">
            1:1 server-side ArcFace verification • Numeric templates encrypted with AES-256-GCM
          </CardDescription>
        </div>
        <Badge variant={badge.variant}>{badge.label}</Badge>
      </CardHeader>

      <CardContent className="space-y-4">
        {policyUpdated && faceStatus === "ENROLLED" && (
          <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 space-y-2">
            <p className="text-sm font-semibold text-amber-900">
              DPDP Privacy Notice Updated ({policyVersion})
            </p>
            <p className="text-xs text-amber-800">{policyText}</p>
            <Button size="sm" variant="accent" onClick={acceptUpdatedPolicy}>
              Accept Updated Policy
            </Button>
          </div>
        )}

        {faceStatus === "ENROLLED" && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1">
              <p className="text-sm font-semibold text-emerald-900 flex items-center gap-1.5">
                <ShieldCheck className="h-4 w-4 text-emerald-700" />
                Face Enrolled ({formatDateTimeIN(faceEnrolledAt)})
              </p>
              <p className="text-xs text-emerald-800">
                Existing enrollment cannot be overwritten directly by employee. You may request HR approval for re-enrollment or withdraw consent.
              </p>
            </div>
            <div className="flex flex-wrap gap-2 shrink-0">
              <Dialog open={reenrollOpen} onOpenChange={setReenrollOpen}>
                <DialogTrigger asChild>
                  <Button size="sm" variant="outline">
                    <RefreshCw className="h-3.5 w-3.5" /> Request Re-enroll
                  </Button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>Request Face Re-enrollment</DialogTitle>
                    <DialogDescription>
                      HR must approve before existing encrypted templates are replaced.
                    </DialogDescription>
                  </DialogHeader>
                  <form onSubmit={submitReenrollRequest} className="space-y-3">
                    <Textarea
                      required
                      rows={3}
                      placeholder="Reason (e.g. new spectacles, lighting issue)..."
                      value={reenrollReason}
                      onChange={(e) => setReenrollReason(e.target.value)}
                    />
                    <DialogFooter>
                      <Button type="submit" variant="accent">
                        Submit to HR
                      </Button>
                    </DialogFooter>
                  </form>
                </DialogContent>
              </Dialog>

              {isHrAdmin && (
                <Button size="sm" variant="secondary" onClick={handleHrReset}>
                  HR Reset
                </Button>
              )}

              <Button size="sm" variant="destructive" onClick={handleWithdrawConsent}>
                Withdraw Consent
              </Button>
            </div>
          </div>
        )}

        {faceStatus === "REENROLL_PENDING" && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs text-amber-900 space-y-1">
              <p className="font-semibold text-sm">Re-enrollment Request Pending HR Approval</p>
              <p>Once HR approves or resets your enrollment, you can capture new face samples.</p>
            </div>
            {isHrAdmin && (
              <Button size="sm" variant="accent" onClick={handleHrReset}>
                Approve &amp; Reset Now
              </Button>
            )}
          </div>
        )}

        {faceStatus === "NOT_ENROLLED" && (
          <div className="space-y-4">
            {/* DPDP Notice */}
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-700">
                DPDP Act Biometric &amp; Location Consent ({policyVersion})
              </p>
              <p className="text-xs text-slate-600 leading-relaxed">{policyText}</p>
              <label className="flex items-start gap-2 pt-1 text-xs font-medium text-slate-900 cursor-pointer">
                <input
                  type="checkbox"
                  checked={consentChecked}
                  onChange={(e) => setConsentChecked(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300"
                />
                <span>
                  I explicitly consent to Joyous Industries storing encrypted face embeddings and capturing GPS only at check-in, check-out, and field visits.
                </span>
              </label>
            </div>

            {cameraError && (
              <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800 flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold">Camera Access Issue</p>
                  <p>{cameraError}</p>
                </div>
              </div>
            )}

            {/* Guided Camera Capture */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
              <div className="space-y-2">
                <div className="relative aspect-[4/3] w-full overflow-hidden rounded-xl border border-slate-200 bg-slate-900 flex items-center justify-center">
                  {cameraActive ? (
                    <video
                      ref={videoRef}
                      playsInline
                      muted
                      className="h-full w-full object-cover -scale-x-100"
                    />
                  ) : (
                    <div className="text-center text-slate-400 p-4 space-y-2">
                      <Camera className="h-8 w-8 mx-auto" />
                      <p className="text-xs">Camera preview appears here</p>
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap gap-2">
                  {!cameraActive ? (
                    <Button type="button" variant="accent" onClick={startCamera}>
                      <Camera className="h-4 w-4" /> Start Camera
                    </Button>
                  ) : (
                    <>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={checkLiveQuality}
                        disabled={analyzing}
                      >
                        Check Lighting &amp; Face
                      </Button>
                      <Button
                        type="button"
                        variant="accent"
                        size="sm"
                        onClick={captureCurrentStep}
                        disabled={analyzing || samples.length >= 4}
                      >
                        {analyzing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                        Capture Sample ({samples.length}/4)
                      </Button>
                      <Button type="button" variant="ghost" size="sm" onClick={stopCamera}>
                        Stop
                      </Button>
                    </>
                  )}
                </div>
              </div>

              <div className="space-y-3">
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Guided Capture Steps
                </p>
                <div className="space-y-2">
                  {CAPTURE_PROMPTS.map((p, idx) => {
                    const done = idx < samples.length;
                    const current = idx === samples.length;
                    return (
                      <div
                        key={p.key}
                        className={`flex items-center justify-between rounded-lg border px-3 py-2 text-xs ${
                          done
                            ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                            : current
                            ? "border-amber-400 bg-amber-50 text-amber-900 font-medium"
                            : "border-slate-200 bg-white text-slate-500"
                        }`}
                      >
                        <span>{p.label}</span>
                        {done && <CheckCircle2 className="h-4 w-4 text-emerald-600" />}
                      </div>
                    );
                  })}
                </div>

                {liveFeedback.length > 0 && (
                  <div
                    className={`rounded-lg border p-2.5 text-xs flex items-start gap-2 ${
                      qualityOk
                        ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                        : "border-amber-200 bg-amber-50 text-amber-900"
                    }`}
                  >
                    {qualityOk ? (
                      <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
                    ) : (
                      <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" />
                    )}
                    <span>{liveFeedback.join(" ")}</span>
                  </div>
                )}

                <div className="flex items-center gap-2 pt-2">
                  <Button
                    type="button"
                    variant="accent"
                    disabled={!consentChecked || samples.length < 3 || submitting}
                    onClick={submitEnrollment}
                    className="w-full"
                  >
                    {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                    Complete Face Registration
                  </Button>
                  {samples.length > 0 && (
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      onClick={() => setSamples([])}
                      title="Clear samples"
                    >
                      <XCircle className="h-4 w-4" />
                    </Button>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
