import { NextResponse } from "next/server";
import path from "path";
import { getCurrentUser, hasPermission } from "@/lib/rbac";
import { getStorageProvider } from "@/lib/storage";
import { logAudit } from "@/lib/audit";
import { canAccessEmployeeById, getHrmActor, isHrAdmin } from "@/modules/hrm/rbac";

export const dynamic = "force-dynamic";

const MIME_MAP: Record<string, string> = {
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".doc": "application/msword",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};

export async function GET(
  _request: Request,
  context: { params: Promise<{ path: string[] }> }
) {
  const { path: segments } = await context.params;
  if (!segments || segments.length === 0) {
    return NextResponse.json({ error: "File not specified" }, { status: 400 });
  }

  if (segments.some(part => !part || part === "." || part === ".." || /[\\/]/.test(part))) {
    return NextResponse.json({ error: "Invalid path" }, { status: 400 });
  }
  if (segments[0] !== "branding") {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    if (segments[0] === "hrm" && segments[1] === "employees" && segments[2]) {
      const actor = await getHrmActor();
      if (!actor) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      }
      const allowed = await canAccessEmployeeById(actor, segments[2]);
      const privateRecord = segments.length === 4 || segments.includes("biometric-ref");
      if (!allowed || !hasPermission(actor.user, "hrm:read") || actor.user.mustChangePassword ||
        (privateRecord && !isHrAdmin(actor) && actor.employeeId !== segments[2])) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
      if (segments.includes("biometric-ref") || segments.includes("selfies")) {
        await logAudit({
          actorId: actor.user.id,
          action: "VIEW_BIOMETRIC",
          entityType: "Employee",
          entityId: segments[2],
          after: { file: segments.join("/") },
        });
      }
    }
  }

  const key = segments.join("/");

  try {
    const data = await getStorageProvider().read(key);
    const ext = path.extname(key).toLowerCase();
    const contentType = MIME_MAP[ext] || "application/octet-stream";

    return new NextResponse(new Uint8Array(data), {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Cache-Control": segments[0] === "hrm" ? "private, no-store" : "private, max-age=3600",
      },
    });
  } catch (err) {
    if ((err as Error).message === "Invalid storage path") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    return NextResponse.json({ error: "File not found" }, { status: 404 });
  }
}
