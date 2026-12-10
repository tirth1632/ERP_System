import crypto from "crypto";
import path from "path";
import { NextResponse } from "next/server";
import { logAudit } from "@/lib/audit";
import { getStorageProvider } from "@/lib/storage";
import { isHrAdmin, requireHrmActor } from "@/modules/hrm/rbac";

const ALLOWED_EXT = new Set([".pdf", ".png", ".jpg", ".jpeg", ".webp"]);
const MAX_BYTES = 5 * 1024 * 1024;

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  try {
    const formData = await request.formData();
    const file = formData.get("file");
    const targetEmpId =
      isHrAdmin(actor) && formData.get("employeeId")
        ? String(formData.get("employeeId"))
        : actor.employeeId;

    if (!targetEmpId) {
      return NextResponse.json({ error: "Employee profile required for receipt upload." }, { status: 400 });
    }
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "Receipt file is required." }, { status: 400 });
    }
    if (file.size > MAX_BYTES) {
      return NextResponse.json({ error: "Receipt must be 5 MB or less." }, { status: 400 });
    }

    const ext = path.extname(file.name).toLowerCase();
    if (!ALLOWED_EXT.has(ext)) {
      return NextResponse.json(
        { error: "Allowed receipt formats: PDF, PNG, JPG, JPEG, WEBP." },
        { status: 400 }
      );
    }

    const buf = Buffer.from(await file.arrayBuffer());
    const fileHash = crypto.createHash("sha256").update(buf).digest("hex");

    const stored = await getStorageProvider().save(
      `hrm/employees/${targetEmpId}/expenses`,
      `${Date.now()}-${file.name}`,
      buf
    );

    await logAudit({
      actorId: actor.user.id,
      action: "CREATE",
      entityType: "ExpenseReceiptUpload",
      entityId: targetEmpId,
      after: { fileName: file.name, size: stored.size, fileHash },
      request,
    });

    return NextResponse.json({
      receipt: {
        url: stored.url,
        fileName: file.name,
        fileHash,
        mimeType: file.type || "application/octet-stream",
        size: stored.size,
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Upload failed";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
