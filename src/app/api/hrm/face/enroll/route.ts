import { NextResponse } from "next/server";
import { z } from "zod";
import { isHrAdmin, requireHrmActor } from "@/modules/hrm/rbac";
import { faceService } from "@/modules/hrm/services/face.service";

const enrollSchema = z.object({
  employeeId: z.string().optional(),
  consentAccepted: z.boolean(),
  deviceId: z.string().max(160).optional(),
  uaHash: z.string().max(128).optional(),
  deviceLabel: z.string().max(200).optional(),
  samples: z
    .array(
      z.object({
        label: z.string().min(1).max(40),
        imageBase64: z.string().min(50),
      })
    )
    .min(3)
    .max(5),
  livenessFrames: z.array(z.string().min(50)).min(2).max(6),
});

export async function POST(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  const body = await request.json();
  const parsed = enrollSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Please capture 3-5 face samples, liveness frames, and accept consent." },
      { status: 400 }
    );
  }

  const targetEmployeeId = parsed.data.employeeId || actor.employeeId;
  if (!targetEmployeeId) {
    return NextResponse.json({ error: "No employee profile linked" }, { status: 400 });
  }
  if (!isHrAdmin(actor) && targetEmployeeId !== actor.employeeId) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  try {
    const result = await faceService.enroll({
      employeeId: targetEmployeeId,
      actorUserId: actor.user.id,
      samples: parsed.data.samples,
      livenessFrames: parsed.data.livenessFrames,
      consentAccepted: parsed.data.consentAccepted,
      deviceId: parsed.data.deviceId,
      uaHash: parsed.data.uaHash,
      deviceLabel: parsed.data.deviceLabel,
      request,
    });

    if (!result.enrolled) {
      return NextResponse.json(
        {
          error: result.error,
          duplicateDetected: Boolean(result.duplicateEmployeeId),
        },
        { status: result.duplicateEmployeeId ? 409 : 400 }
      );
    }

    return NextResponse.json({
      enrolled: true,
      sampleCount: result.sampleCount,
    });
  } catch (err) {
    return NextResponse.json(
      { error: (err as Error).message || "Enrollment failed" },
      { status: 503 }
    );
  }
}
