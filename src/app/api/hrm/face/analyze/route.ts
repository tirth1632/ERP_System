import { NextResponse } from "next/server";
import { z } from "zod";
import { requireHrmActor } from "@/modules/hrm/rbac";
import { faceService } from "@/modules/hrm/services/face.service";

const analyzeSchema = z.object({
  imageBase64: z.string().min(50),
});

export async function POST(request: Request) {
  const { error } = await requireHrmActor();
  if (error) return error;

  const body = await request.json();
  const parsed = analyzeSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Image is required" }, { status: 400 });
  }

  try {
    const analysis = await faceService.analyzeFrame(parsed.data.imageBase64);
    // Strip numeric embedding before returning to browser (never expose biometric templates)
    return NextResponse.json({
      faceCount: analysis.faceCount,
      qualityOk: analysis.qualityOk,
      feedback: analysis.feedback,
      detScore: analysis.detScore,
      blurScore: analysis.blurScore,
      brightness: analysis.brightness,
      pose: analysis.pose,
    });
  } catch (err) {
    return NextResponse.json(
      { error: (err as Error).message || "Face analysis failed" },
      { status: 503 }
    );
  }
}
