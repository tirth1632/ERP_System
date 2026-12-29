import { DocumentCategory, DocRequestStatus } from "@prisma/client";
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { canAccessEmployeeById, isHrAdmin, requireHrmActor } from "@/modules/hrm/rbac";

const createRequestSchema = z.object({
  category: z.nativeEnum(DocumentCategory),
  title: z.string().trim().min(2).max(120),
  note: z.string().trim().max(400).optional().nullable(),
  dueDate: z.string().optional().nullable(),
});

const patchRequestSchema = z.object({
  requestId: z.string().min(1),
  action: z.enum(["REMIND", "CANCEL", "VERIFY", "REJECT"]),
  reason: z.string().trim().max(300).optional(),
  expiry: z.string().date().optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  if (!isHrAdmin(actor)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { id: employeeId } = await context.params;
  const allowed = await canAccessEmployeeById(actor, employeeId);
  if (!allowed) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await request.json();
  const parsed = createRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid document request", issues: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const employee = await prisma.employee.findFirst({
    where: { id: employeeId, deletedAt: null },
    select: { id: true, fullName: true, userId: true },
  });
  if (!employee) {
    return NextResponse.json({ error: "Employee not found" }, { status: 404 });
  }

  const parsedDueDate =
    parsed.data.dueDate && parsed.data.dueDate.trim()
      ? new Date(`${parsed.data.dueDate.trim()}T00:00:00.000Z`)
      : null;

  const requesterName = actor.user.name || actor.user.email || "HR / Admin";
  const created = await prisma.employeeDocumentRequest.create({
    data: {
      employeeId,
      category: parsed.data.category,
      title: parsed.data.title,
      note: parsed.data.note || null,
      dueDate: parsedDueDate && !Number.isNaN(parsedDueDate.getTime()) ? parsedDueDate : null,
      status: DocRequestStatus.PENDING,
      requestedById: actor.user.id !== "guest-admin" ? actor.user.id : null,
      requestedByName: requesterName,
    },
  });

  if (employee.userId) {
    await prisma.notification.create({
      data: {
        userId: employee.userId,
        title: `Document Requested: ${created.title}`,
        message: `${requesterName} requested "${created.title}"${
          created.dueDate ? ` (due ${created.dueDate.toISOString().slice(0, 10)})` : ""
        }${created.note ? ` — ${created.note}` : "."}`,
        type: "HRM_DOC_REQUEST",
        link: `/hrm/employees/${employeeId}`,
      },
    });
  }

  await logAudit({
    actorId: actor.user.id,
    action: "CREATE",
    entityType: "EmployeeDocumentRequest",
    entityId: created.id,
    after: {
      employeeId,
      category: created.category,
      title: created.title,
      dueDate: created.dueDate?.toISOString().slice(0, 10) ?? null,
    },
    request,
  });

  return NextResponse.json({ request: created }, { status: 201 });
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  if (!isHrAdmin(actor)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { id: employeeId } = await context.params;
  const body = await request.json();
  const parsed = patchRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid action" }, { status: 400 });
  }

  const existing = await prisma.employeeDocumentRequest.findFirst({
    where: { id: parsed.data.requestId, employeeId },
    include: { employee: { select: { userId: true } } },
  });
  if (!existing) {
    return NextResponse.json({ error: "Document request not found" }, { status: 404 });
  }

  const { action, reason, expiry } = parsed.data;
  if (action === "VERIFY" || action === "REJECT") {
    if (existing.status !== "SUBMITTED" || !existing.fulfilledDocId || (action === "REJECT" && !reason))
      return NextResponse.json({ error: "Check the submission and supply a reason for rejection" }, { status: 409 });
    const status = action === "VERIFY" ? "VERIFIED" : "REJECTED";
    await prisma.$transaction(async tx => {
      await tx.employeeDocumentRequest.update({
        where: { id: existing.id, status: "SUBMITTED", fulfilledDocId: existing.fulfilledDocId },
        data: { status, reviewReason: reason || null, expiresOn: action === "VERIFY" && expiry ? new Date(expiry) : null, remindedAt: null },
      });
      if (existing.employee.userId) await tx.notification.create({ data: {
        userId: existing.employee.userId, type: "HRM_DOC_REQUEST", title: existing.title + " · " + status,
        message: reason || "Document verified", link: "/hrm/employees/" + employeeId,
      } });
    });
    await logAudit({actorId:actor.user.id,action:"UPDATE",entityType:"EmployeeDocumentRequest",entityId:existing.id,after:{status,reason,expiry},request});
    return NextResponse.json({ ok: true });
  }
  if (parsed.data.action === "CANCEL") {
    const updated = await prisma.employeeDocumentRequest.update({
      where: { id: existing.id },
      data: { status: DocRequestStatus.CANCELLED },
    });
    await logAudit({
      actorId: actor.user.id,
      action: "UPDATE",
      entityType: "EmployeeDocumentRequest",
      entityId: existing.id,
      before: { status: existing.status },
      after: { status: updated.status },
      request,
    });
    return NextResponse.json({ request: updated });
  }

  // REMIND
  if (existing.employee.userId) {
    const requesterName = actor.user.name || actor.user.email || "HR / Admin";
    await prisma.notification.create({
      data: {
        userId: existing.employee.userId,
        title: `Reminder: Upload ${existing.title}`,
        message: `${requesterName} sent a reminder to upload "${existing.title}" in Employee Documents.`,
        type: "HRM_DOC_REQUEST",
        link: `/hrm/employees/${employeeId}`,
      },
    });
  }
  return NextResponse.json({ ok: true, notified: Boolean(existing.employee.userId) });
}
