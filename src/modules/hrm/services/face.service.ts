import { spawn, spawnSync } from "child_process";
import fs from "fs";
import path from "path";
import { ApprovalStatus, FaceEnrollmentStatus, HrmRole } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { decryptEmbedding, encryptEmbedding } from "@/lib/crypto";
import { getStorageProvider } from "@/lib/storage";

export const DEFAULT_DPDP_POLICY_VERSION = "DPDP-2026-v1";
const ORIGINAL_ATTENDANCE_NOTICE =
  "Joyous Industries collects encrypted facial recognition templates (numeric embeddings, not raw photos) solely for 1:1 attendance verification and field-visit confirmation, and captures GPS location strictly at punch-in, punch-out, and logged field visits (never continuous background tracking). Templates are retained during active employment and automatically deleted upon exit or consent withdrawal. Attendance selfies are purged after the configured retention period (default 90 days). You may withdraw consent at any time from My Attendance and fall back to manual regularization.";

export const DEFAULT_DPDP_POLICY_TEXT = ORIGINAL_ATTENDANCE_NOTICE.replace("Joyous Industries","Your employer").replace(
  "strictly at punch-in, punch-out, and logged field visits (never continuous background tracking)",
  "at punch-in, punch-out and logged field visits. This consent alone does not start background tracking. You can separately share your location with admins during a shift. On Android this includes background GPS, battery and serving cell details. Stop sharing at any time from the app or notification"
);

export interface FrameAnalysisResult {
  faceCount: number;
  highConfFaceCount?: number;
  faceAreaRatio?: number;
  qualityOk: boolean;
  feedback: string[];
  detScore: number;
  blurScore: number;
  brightness: number;
  pose: { yaw: number; pitch: number; roll: number };
  embedding?: number[] | null;
}

export interface LivenessResult {
  passed: boolean;
  reason: string;
  yawDelta?: number;
  pitchDelta?: number;
  earDelta?: number;
  motionScore?: number;
}

export interface EnrollResult {
  enrolled: boolean;
  sampleCount: number;
  duplicateEmployeeId?: string;
  duplicateScore?: number;
  error?: string;
}

export interface VerifyResult {
  matched: boolean;
  score: number;
  livenessPassed: boolean;
  livenessReason: string;
  faceCount: number;
  highConfFaceCount?: number;
  faceAreaRatio?: number;
  detScore?: number;
  blurScore?: number;
  brightness?: number;
  feedback: string[];
  embedding?: number[] | null;
}

export interface FaceService {
  analyzeFrame(imageBase64: string): Promise<FrameAnalysisResult>;
  detectLiveness(framesBase64: string[]): Promise<LivenessResult>;
  enroll(params: {
    employeeId: string;
    actorUserId: string;
    samples: Array<{ label: string; imageBase64: string }>;
    livenessFrames: string[];
    consentAccepted: boolean;
    deviceId?: string;
    uaHash?: string;
    deviceLabel?: string;
    request?: Request;
  }): Promise<EnrollResult>;
  verify(params: {
    employeeId: string;
    imageBase64: string;
    livenessFrames?: string[];
    threshold?: number;
  }): Promise<VerifyResult>;
}

const FACE_SERVICE_URL = process.env.FACE_SERVICE_URL || "http://127.0.0.1:8765";

const globalForFaceWorker = globalThis as unknown as {
  __joyusFaceBootPromise?: Promise<boolean>;
  __joyusFacePythonBin?: string;
};

function hasFaceDependencies(pyBin: string): boolean {
  try {
    const probe = spawnSync(
      pyBin,
      [
        "-c",
        "import importlib.util, sys; sys.exit(0 if importlib.util.find_spec('cv2') and importlib.util.find_spec('insightface') and importlib.util.find_spec('onnxruntime') else 1)",
      ],
      { stdio: "ignore", windowsHide: true, timeout: 5000 }
    );
    return probe.status === 0;
  } catch {
    return false;
  }
}

function resolvePythonExecutable(): string {
  if (globalForFaceWorker.__joyusFacePythonBin) {
    return globalForFaceWorker.__joyusFacePythonBin;
  }
  if (process.env.FACE_PYTHON_BIN && fs.existsSync(process.env.FACE_PYTHON_BIN)) {
    globalForFaceWorker.__joyusFacePythonBin = process.env.FACE_PYTHON_BIN;
    return process.env.FACE_PYTHON_BIN;
  }
  const cwd = process.cwd();
  const localCandidates = [
    path.join(cwd, ".venv", "Scripts", "python.exe"),
    path.join(cwd, "face", ".venv", "Scripts", "python.exe"),
    path.join(cwd, ".venv", "bin", "python"),
    path.join(cwd, "face", ".venv", "bin", "python"),
    process.platform === "win32" ? "python" : "python3",
    ...(process.platform === "win32" && process.env.LOCALAPPDATA
      ? [
          path.join(process.env.LOCALAPPDATA, "Programs", "Python", "Python310", "python.exe"),
          path.join(process.env.LOCALAPPDATA, "Programs", "Python", "Python311", "python.exe"),
        ]
      : []),
  ];
  for (const cand of localCandidates) {
    if ((cand === "python" || cand === "python3" || fs.existsSync(cand)) && hasFaceDependencies(cand)) {
      globalForFaceWorker.__joyusFacePythonBin = cand;
      return cand;
    }
  }
  return process.platform === "win32" ? "python" : "python3";
}

async function isFaceServiceHealthy(timeoutMs = 1500): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${FACE_SERVICE_URL}/health`, {
      method: "GET",
      signal: controller.signal,
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export async function ensureLocalFaceServiceRunning(): Promise<boolean> {
  if (await isFaceServiceHealthy()) return true;

  let parsed: URL;
  try {
    parsed = new URL(FACE_SERVICE_URL);
  } catch {
    return false;
  }
  const isLocal = parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost";
  if (!isLocal) return false;

  if (globalForFaceWorker.__joyusFaceBootPromise) {
    return globalForFaceWorker.__joyusFaceBootPromise;
  }

  globalForFaceWorker.__joyusFaceBootPromise = (async () => {
    try {
      const scriptPath = path.join(process.cwd(), "face", "service.py");
      if (!fs.existsSync(scriptPath)) return false;

      const pyBin = resolvePythonExecutable();
      const child = spawn(pyBin, [scriptPath], {
        cwd: path.dirname(scriptPath),
        env: {
          ...process.env,
          FACE_SERVICE_HOST: parsed.hostname,
          FACE_SERVICE_PORT: parsed.port || "8765",
          FACE_AUTO_RELOAD: process.env.NODE_ENV === "development" ? "true" : "false",
          NO_ALBUMENTATIONS_UPDATE: "1",
          PYTHONUNBUFFERED: "1",
        },
        detached: true,
        stdio: "ignore",
        windowsHide: true,
      });
      child.unref();

      const deadline = Date.now() + 30_000;
      while (Date.now() < deadline) {
        if (await isFaceServiceHealthy(1000)) {
          return true;
        }
        await new Promise((r) => setTimeout(r, 400));
      }
      return false;
    } catch {
      return false;
    } finally {
      globalForFaceWorker.__joyusFaceBootPromise = undefined;
    }
  })();

  return globalForFaceWorker.__joyusFaceBootPromise;
}

async function sendFaceWorkerRequest<T>(endpoint: string, body: unknown, timeoutMs: number): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${FACE_SERVICE_URL}${endpoint}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || `Face service error (${res.status})`);
    }
    return data as T;
  } finally {
    clearTimeout(timer);
  }
}

async function postFaceWorker<T>(endpoint: string, body: unknown): Promise<T> {
  try {
    return await sendFaceWorkerRequest<T>(endpoint, body, 25000);
  } catch (err) {
    const msg = (err as Error)?.message || "";
    const isOffline =
      msg.includes("fetch failed") ||
      msg.includes("ECONNREFUSED") ||
      (err as { cause?: { code?: string } })?.cause?.code === "ECONNREFUSED";

    if (isOffline) {
      const recovered = await ensureLocalFaceServiceRunning();
      if (recovered) {
        try {
          return await sendFaceWorkerRequest<T>(endpoint, body, 35000);
        } catch (retryErr) {
          if ((retryErr as Error).name === "AbortError") {
            throw new Error("Face recognition service timed out");
          }
          throw retryErr;
        }
      }
      throw new Error(
        "Face recognition service (face/service.py) could not start on port 8765."
      );
    }

    if ((err as Error).name === "AbortError") {
      throw new Error("Face recognition service timed out");
    }
    throw err;
  }
}

export async function getOrCreateAttendanceSettings() {
  let settings = await prisma.attendanceSettings.findUnique({
    where: { id: "default" },
  });
  if (!settings) {
    // Several first-login requests can initialize the same company's defaults.
    await prisma.attendanceSettings.createMany({
      skipDuplicates: true,
      data: {
        id: "default",
        faceMatchThreshold: 0.45,
        maxFaceRetries: 3,
        selfieRetentionDays: 90,
        maxGpsAccuracyMeters: 150,
        maxTravelSpeedKmh: 120,
        dpdpPolicyVersion: DEFAULT_DPDP_POLICY_VERSION,
        dpdpPolicyText: DEFAULT_DPDP_POLICY_TEXT,
      },
    });
    settings = await prisma.attendanceSettings.findUniqueOrThrow({ where: { id: "default" } });
  }
  // Clarify the separate shift opt-in for installations using the original default.
  // Preserve administrator-authored notices.
  return settings.dpdpPolicyText === ORIGINAL_ATTENDANCE_NOTICE
    ? { ...settings, dpdpPolicyText: DEFAULT_DPDP_POLICY_TEXT }
    : settings;
}

class InsightFaceService implements FaceService {
  async analyzeFrame(imageBase64: string): Promise<FrameAnalysisResult> {
    return postFaceWorker<FrameAnalysisResult>("/analyze", { image: imageBase64 });
  }

  async detectLiveness(framesBase64: string[]): Promise<LivenessResult> {
    return postFaceWorker<LivenessResult>("/liveness", { frames: framesBase64 });
  }

  async enroll(params: {
    employeeId: string;
    actorUserId: string;
    samples: Array<{ label: string; imageBase64: string }>;
    livenessFrames: string[];
    consentAccepted: boolean;
    deviceId?: string;
    uaHash?: string;
    deviceLabel?: string;
    request?: Request;
  }): Promise<EnrollResult> {
    if (!params.consentAccepted) {
      return { enrolled: false, sampleCount: 0, error: "Explicit DPDP consent is required." };
    }
    if (params.samples.length < 3 || params.samples.length > 5) {
      return {
        enrolled: false,
        sampleCount: 0,
        error: "Please capture between 3 and 5 face samples.",
      };
    }

    const employee = await prisma.employee.findFirst({
      where: { id: params.employeeId, deletedAt: null },
      select: { id: true, fullName: true, empCode: true, faceStatus: true },
    });
    if (!employee) {
      return { enrolled: false, sampleCount: 0, error: "Employee not found." };
    }
    if (employee.faceStatus === FaceEnrollmentStatus.ENROLLED) {
      return {
        enrolled: false,
        sampleCount: 0,
        error:
          "Face is already enrolled. Submit a re-enrollment request to HR instead of overwriting.",
      };
    }

    const settings = await getOrCreateAttendanceSettings();

    // 1. Liveness verification
    const liveness = await this.detectLiveness(params.livenessFrames);
    if (!liveness.passed) {
      return {
        enrolled: false,
        sampleCount: 0,
        error: liveness.reason || "Liveness check failed.",
      };
    }

    // 2. Extract embeddings from each sample using face/common.py
    const analyzedSamples: Array<{
      label: string;
      embedding: number[];
      detScore: number;
      imageBase64: string;
    }> = [];

    for (const sample of params.samples) {
      const analysis = await this.analyzeFrame(sample.imageBase64);
      if (analysis.faceCount !== 1 || !analysis.embedding) {
        return {
          enrolled: false,
          sampleCount: 0,
          error: `${sample.label}: ${analysis.feedback.join(" ")}`,
        };
      }
      analyzedSamples.push({
        label: sample.label,
        embedding: analysis.embedding,
        detScore: analysis.detScore,
        imageBase64: sample.imageBase64,
      });
    }

    // 3. Duplicate / proxy detection against OTHER enrolled employees
    const otherTemplates = await prisma.faceTemplate.findMany({
      where: { employeeId: { not: employee.id } },
      select: { employeeId: true, encryptedEmbedding: true, iv: true, authTag: true },
    });

    if (otherTemplates.length > 0) {
      const galleryMap = new Map<string, number[][]>();
      for (const tpl of otherTemplates) {
        const vec = decryptEmbedding(tpl.encryptedEmbedding, tpl.iv, tpl.authTag);
        const list = galleryMap.get(tpl.employeeId) ?? [];
        list.push(vec);
        galleryMap.set(tpl.employeeId, list);
      }
      const gallery = Array.from(galleryMap.entries()).map(([employeeId, embeddings]) => ({
        employeeId,
        embeddings,
      }));

      const dupCheck = await postFaceWorker<{
        matchedEmployeeId: string | null;
        score: number;
      }>("/match-gallery", {
        queryEmbedding: analyzedSamples[0].embedding,
        gallery,
        threshold: settings.faceMatchThreshold,
      });

      if (dupCheck.matchedEmployeeId) {
        // Alert HR Admins & log FACE_MATCHES_OTHER_EMPLOYEE flag
        const hrUsers = await prisma.employee.findMany({
          where: { hrmRole: HrmRole.HR_ADMIN, userId: { not: null }, deletedAt: null },
          select: { userId: true },
        });
        const matchedEmp = await prisma.employee.findUnique({
          where: { id: dupCheck.matchedEmployeeId },
          select: { fullName: true, empCode: true },
        });

        await Promise.all([
          prisma.attendanceFlag.create({
            data: {
              employeeId: employee.id,
              code: "FACE_MATCHES_OTHER_EMPLOYEE",
              group: "FACE",
              severity: "HIGH",
              status: "OPEN",
              evidence: {
                summary: `Enrollment face matched ${matchedEmp?.fullName ?? dupCheck.matchedEmployeeId} (${dupCheck.score.toFixed(2)})`,
                measured: {
                  matchedEmployeeId: dupCheck.matchedEmployeeId,
                  otherScore: Number(dupCheck.score.toFixed(4)),
                  ownScore: 0,
                  context: "ENROLLMENT",
                },
                thresholds: { threshold: settings.faceMatchThreshold },
              },
            },
          }),
          ...hrUsers
            .filter((h) => h.userId)
            .map((h) =>
              prisma.notification.create({
                data: {
                  userId: h.userId!,
                  title: "Duplicate Face Enrollment Blocked",
                  message: `${employee.fullName} (${employee.empCode}) attempted to enroll a face matching ${matchedEmp?.fullName ?? dupCheck.matchedEmployeeId} (score ${dupCheck.score.toFixed(2)}).`,
                  type: "BIOMETRIC_ALERT",
                  link: `/hrm/employees/${employee.id}`,
                },
              })
            ),
          logAudit({
            actorId: params.actorUserId,
            action: "CREATE",
            entityType: "FaceDuplicateAlert",
            entityId: employee.id,
            after: {
              matchedEmployeeId: dupCheck.matchedEmployeeId,
              score: dupCheck.score,
            },
            request: params.request,
          }),
        ]);

        return {
          enrolled: false,
          sampleCount: 0,
          duplicateEmployeeId: dupCheck.matchedEmployeeId,
          duplicateScore: dupCheck.score,
          error:
            "This face matches another existing employee. Enrollment was rejected and HR has been notified.",
        };
      }
    }

    // 4. Save one reference photo for HR visual review (optional)
    const frontSample = analyzedSamples[0];
    const base64Body = frontSample.imageBase64.includes(",")
      ? frontSample.imageBase64.split(",", 2)[1]
      : frontSample.imageBase64;
    const storedRef = await getStorageProvider().save(
      `hrm/employees/${employee.id}/biometric-ref`,
      `ref-${Date.now()}.jpg`,
      Buffer.from(base64Body, "base64")
    );

    // 5. Encrypt embeddings at rest and store in PostgreSQL
    await prisma.$transaction(async (tx) => {
      await tx.faceTemplate.deleteMany({ where: { employeeId: employee.id } });
      await tx.faceTemplate.createMany({
        data: analyzedSamples.map((s) => {
          const enc = encryptEmbedding(s.embedding);
          return {
            employeeId: employee.id,
            encryptedEmbedding: enc.encryptedEmbedding,
            iv: enc.iv,
            authTag: enc.authTag,
            sampleLabel: s.label,
            qualityScore: s.detScore,
          };
        }),
      });

      await tx.employee.update({
        where: { id: employee.id },
        data: {
          faceStatus: FaceEnrollmentStatus.ENROLLED,
          faceEnrolledAt: new Date(),
          faceReferencePhotoUrl: storedRef.url,
          dpdpConsentGiven: true,
          dpdpConsentAt: new Date(),
          dpdpConsentVersion: settings.dpdpPolicyVersion,
        },
      });

      await tx.locationConsentLog.create({
        data: {
          employeeId: employee.id,
          consentType: "BIOMETRIC_AND_LOCATION",
          consentVersion: settings.dpdpPolicyVersion,
          consentText: settings.dpdpPolicyText,
          accepted: true,
          ipAddress:
            params.request?.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
          userAgent: params.request?.headers.get("user-agent") ?? null,
        },
      });

      await tx.faceReenrollRequest.updateMany({
        where: { employeeId: employee.id, status: ApprovalStatus.APPROVED },
        data: { status: ApprovalStatus.CANCELLED },
      });

      if (params.deviceId) {
        const existingTrusted = await tx.employeeDevice.count({
          where: { employeeId: employee.id, isTrusted: true },
        });
        await tx.employeeDevice.upsert({
          where: {
            employeeId_deviceId: {
              employeeId: employee.id,
              deviceId: params.deviceId,
            },
          },
          update: {
            lastSeenAt: new Date(),
            uaHash: params.uaHash ?? undefined,
            label: params.deviceLabel ?? undefined,
            ...(existingTrusted === 0 ? { isTrusted: true } : {}),
          },
          create: {
            employeeId: employee.id,
            deviceId: params.deviceId,
            uaHash: params.uaHash ?? null,
            label: params.deviceLabel ?? "Enrollment Device",
            isTrusted: existingTrusted === 0,
          },
        });
      }
    });

    await logAudit({
      actorId: params.actorUserId,
      action: "CREATE",
      entityType: "FaceEnrollment",
      entityId: employee.id,
      after: {
        sampleCount: analyzedSamples.length,
        consentVersion: settings.dpdpPolicyVersion,
      },
      request: params.request,
    });

    return {
      enrolled: true,
      sampleCount: analyzedSamples.length,
    };
  }

  async verify(params: {
    employeeId: string;
    imageBase64: string;
    livenessFrames?: string[];
    threshold?: number;
  }): Promise<VerifyResult> {
    const settings = await getOrCreateAttendanceSettings();
    const threshold = params.threshold ?? settings.faceMatchThreshold;

    let livenessPassed = true;
    let livenessReason = "Verified";

    if (params.livenessFrames && params.livenessFrames.length >= 2) {
      const liveness = await this.detectLiveness(params.livenessFrames);
      livenessPassed = liveness.passed;
      livenessReason = liveness.reason;
      if (!livenessPassed) {
        return {
          matched: false,
          score: 0,
          livenessPassed: false,
          livenessReason,
          faceCount: 1,
          feedback: [livenessReason],
        };
      }
    }

    const templates = await prisma.faceTemplate.findMany({
      where: { employeeId: params.employeeId },
      select: { encryptedEmbedding: true, iv: true, authTag: true },
    });

    if (templates.length === 0) {
      return {
        matched: false,
        score: 0,
        livenessPassed,
        livenessReason,
        faceCount: 0,
        feedback: ["No enrolled face templates found for this employee."],
      };
    }

    const referenceEmbeddings = templates.map((t) =>
      decryptEmbedding(t.encryptedEmbedding, t.iv, t.authTag)
    );

    const verifyRes = await postFaceWorker<{
      matched: boolean;
      score: number;
      faceCount: number;
      highConfFaceCount?: number;
      faceAreaRatio?: number;
      detScore?: number;
      blurScore?: number;
      brightness?: number;
      feedback: string[];
      embedding?: number[] | null;
    }>("/verify", {
      image: params.imageBase64,
      referenceEmbeddings,
      threshold,
    });

    return {
      matched: verifyRes.matched,
      score: verifyRes.score,
      livenessPassed,
      livenessReason,
      faceCount: verifyRes.faceCount,
      highConfFaceCount: verifyRes.highConfFaceCount,
      faceAreaRatio: verifyRes.faceAreaRatio,
      detScore: verifyRes.detScore,
      blurScore: verifyRes.blurScore,
      brightness: verifyRes.brightness,
      feedback: verifyRes.feedback,
      embedding: verifyRes.embedding,
    };
  }
}

export async function findBestOtherEmployeeMatch(
  excludeEmployeeId: string,
  queryEmbedding: number[],
  threshold: number
): Promise<{
  matchedEmployeeId: string | null;
  matchedEmployeeName?: string;
  score: number;
}> {
  const otherTemplates = await prisma.faceTemplate.findMany({
    where: { employeeId: { not: excludeEmployeeId } },
    select: { employeeId: true, encryptedEmbedding: true, iv: true, authTag: true },
  });
  if (otherTemplates.length === 0) {
    return { matchedEmployeeId: null, score: 0 };
  }

  const galleryMap = new Map<string, number[][]>();
  for (const tpl of otherTemplates) {
    const vec = decryptEmbedding(tpl.encryptedEmbedding, tpl.iv, tpl.authTag);
    const list = galleryMap.get(tpl.employeeId) ?? [];
    list.push(vec);
    galleryMap.set(tpl.employeeId, list);
  }
  const gallery = Array.from(galleryMap.entries()).map(([employeeId, embeddings]) => ({
    employeeId,
    embeddings,
  }));

  const matchRes = await postFaceWorker<{
    matchedEmployeeId: string | null;
    score: number;
  }>("/match-gallery", {
    queryEmbedding,
    gallery,
    threshold,
  });

  if (!matchRes.matchedEmployeeId) {
    return { matchedEmployeeId: null, score: matchRes.score };
  }

  const emp = await prisma.employee.findUnique({
    where: { id: matchRes.matchedEmployeeId },
    select: { fullName: true },
  });
  return {
    matchedEmployeeId: matchRes.matchedEmployeeId,
    matchedEmployeeName: emp?.fullName,
    score: matchRes.score,
  };
}

export const faceService: FaceService = new InsightFaceService();

export async function withdrawBiometricConsent(
  employeeId: string,
  actorUserId: string,
  request?: Request
) {
  const emp = await prisma.employee.findUnique({
    where: { id: employeeId },
    select: { faceReferencePhotoUrl: true },
  });
  const settings = await getOrCreateAttendanceSettings();

  if (emp?.faceReferencePhotoUrl) {
    const key = emp.faceReferencePhotoUrl.replace(/^\/api\/files\//, "");
    await getStorageProvider().remove(key);
  }

  await prisma.$transaction([
    prisma.faceTemplate.deleteMany({ where: { employeeId } }),
    prisma.employee.update({
      where: { id: employeeId },
      data: {
        faceStatus: FaceEnrollmentStatus.NOT_ENROLLED,
        faceEnrolledAt: null,
        faceReferencePhotoUrl: null,
        dpdpConsentGiven: false,
      },
    }),
    prisma.locationConsentLog.create({
      data: {
        employeeId,
        consentType: "WITHDRAWAL",
        consentVersion: settings.dpdpPolicyVersion,
        consentText: "Employee withdrew biometric and location consent.",
        accepted: false,
        ipAddress: request?.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
        userAgent: request?.headers.get("user-agent") ?? null,
      },
    }),
  ]);

  await logAudit({
    actorId: actorUserId,
    action: "DELETE",
    entityType: "FaceEnrollment",
    entityId: employeeId,
    after: { reason: "Consent withdrawn; embeddings deleted" },
    request,
  });
}

export async function deleteBiometricsOnExit(employeeId: string, actorUserId?: string) {
  const emp = await prisma.employee.findUnique({
    where: { id: employeeId },
    select: { faceReferencePhotoUrl: true },
  });
  if (emp?.faceReferencePhotoUrl) {
    const key = emp.faceReferencePhotoUrl.replace(/^\/api\/files\//, "");
    await getStorageProvider().remove(key);
  }

  const deleted = await prisma.faceTemplate.deleteMany({ where: { employeeId } });
  await prisma.employee.update({
    where: { id: employeeId },
    data: {
      faceStatus: FaceEnrollmentStatus.NOT_ENROLLED,
      faceReferencePhotoUrl: null,
    },
  });

  if (deleted.count > 0) {
    await logAudit({
      actorId: actorUserId ?? null,
      action: "DELETE",
      entityType: "FaceEnrollment",
      entityId: employeeId,
      after: { reason: "Auto-deleted on employee exit", deletedTemplates: deleted.count },
    });
  }
}
