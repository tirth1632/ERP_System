import { DocumentCategory } from "@prisma/client";
import path from "path";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { getStorageProvider } from "@/lib/storage";
import { canAccessEmployeeById, isHrAdmin, requireHrmActor } from "@/modules/hrm/rbac";
import { uploadDocMetaSchema } from "@/modules/hrm/validators/employee";

const ALLOWED_EXT = new Set([".pdf", ".png", ".jpg", ".jpeg", ".webp", ".doc", ".docx"]);
const MAX_BYTES = 5 * 1024 * 1024;

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  const { id: employeeId } = await context.params;
  if (!isHrAdmin(actor) && actor.employeeId !== employeeId) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const allowed = await canAccessEmployeeById(actor, employeeId);
  if (!allowed) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const formData = await request.formData();
  const file = formData.get("file");
  const category = String(formData.get("category") || "OTHER") as DocumentCategory;
  const title = String(formData.get("title") || "");

  const meta = uploadDocMetaSchema.safeParse({ category, title });
  if (!meta.success) {
    return NextResponse.json({ error: "Invalid document title or category" }, { status: 400 });
  }
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "File is required" }, { status: 400 });
  }
  if (file.size > MAX_BYTES) {
    return NextResponse.json({ error: "File must be 5 MB or less" }, { status: 400 });
  }

  const ext = path.extname(file.name).toLowerCase();
  if (!ALLOWED_EXT.has(ext)) {
    return NextResponse.json(
      { error: "Allowed file types: PDF, PNG, JPG, WEBP, DOC, DOCX" },
      { status: 400 }
    );
  }

  const storage = getStorageProvider();
  const stored = await storage.save(
    `hrm/employees/${employeeId}`,
    `${Date.now()}-${file.name}`,
    Buffer.from(await file.arrayBuffer())
  );

  const doc = await prisma.employeeDocument.create({
    data: {
      employeeId,
      category: meta.data.category,
      title: meta.data.title.trim(),
      fileUrl: stored.url,
      fileName: file.name,
      mimeType: file.type || null,
      fileSize: stored.size,
      uploadedById: actor.user.id,
    },
  });

  await logAudit({
    actorId: actor.user.id,
    action: "CREATE",
    entityType: "EmployeeDocument",
    entityId: doc.id,
    after: { employeeId, category: doc.category, title: doc.title, fileName: doc.fileName },
    request,
  });

  return NextResponse.json({ document: doc }, { status: 201 });
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  if (!isHrAdmin(actor)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { id: employeeId } = await context.params;
  const { searchParams } = new URL(request.url);
  const docId = searchParams.get("docId");
  if (!docId) {
    return NextResponse.json({ error: "docId is required" }, { status: 400 });
  }

  const doc = await prisma.employeeDocument.findFirst({
    where: { id: docId, employeeId },
  });
  if (!doc) {
    return NextResponse.json({ error: "Document not found" }, { status: 404 });
  }

  const storageKey = doc.fileUrl.replace(/^\/api\/files\//, "");
  await getStorageProvider().remove(storageKey);
  await prisma.employeeDocument.delete({ where: { id: docId } });

  await logAudit({
    actorId: actor.user.id,
    action: "DELETE",
    entityType: "EmployeeDocument",
    entityId: docId,
    before: doc,
    request,
  });

  return NextResponse.json({ ok: true });
}
