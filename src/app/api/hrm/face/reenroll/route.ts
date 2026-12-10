import { ApprovalStatus, FaceEnrollmentStatus, HrmRole } from "@prisma/client";
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { isHrAdmin, requireHrmActor } from "@/modules/hrm/rbac";

export const dynamic = "force-dynamic";

const requestSchema = z.object({
  employeeId: z.string().optional(),
  reason: z.string().min(5, "Please explain why you need to re-enroll").max(500),
});

const reviewSchema = z.object({
  requestId: z.string().optional(),
  employeeId: z.string().optional(),
  action: z.enum(["APPROVE", "REJECT", "HR_RESET"]),
  comment: z.string().max(500).optional(),
});

export async function GET() {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  const where = isHrAdmin(actor)
    ? {}
    : actor.employeeId
    ? { employeeId: actor.employeeId }
    : { id: "__none__" };

  const requests = await prisma.faceReenrollRequest.findMany({
    where,
    include: {
      employee: {
        select: {
          id: true,
          empCode: true,
          fullName: true,
          designation: true,
          faceStatus: true,
        },
      },
      reviewedBy: { select: { fullName: true } },
    },
    orderBy: [{ status: "asc" }, { createdAt: "desc" }],
    take: 30,
  });

  return NextResponse.json({ requests });
}

export async function POST(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  const body = await request.json();
  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid request" },
      { status: 400 }
    );
  }

  const targetId = parsed.data.employeeId || actor.employeeId;
  if (!targetId) {
    return NextResponse.json({ error: "Employee ID required" }, { status: 400 });
  }
  if (!isHrAdmin(actor) && targetId !== actor.employeeId) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const emp = await prisma.employee.findUnique({
    where: { id: targetId },
    select: { id: true, fullName: true, empCode: true },
  });
  if (!emp) {
    return NextResponse.json({ error: "Employee not found" }, { status: 404 });
  }

  const created = await prisma.$transaction(async (tx) => {
    const req = await tx.faceReenrollRequest.create({
      data: {
        employeeId: targetId,
        reason: parsed.data.reason.trim(),
        status: ApprovalStatus.PENDING,
      },
    });
    await tx.employee.update({
      where: { id: targetId },
      data: { faceStatus: FaceEnrollmentStatus.REENROLL_PENDING },
    });
    return req;
  });

  const hrAdmins = await prisma.employee.findMany({
    where: { hrmRole: HrmRole.HR_ADMIN, userId: { not: null }, deletedAt: null },
    select: { userId: true },
  });
  await Promise.all(
    hrAdmins
      .filter((h) => h.userId)
      .map((h) =>
        prisma.notification.create({
          data: {
            userId: h.userId!,
            title: "Face Re-enrollment Requested",
            message: `${emp.fullName} (${emp.empCode}) requested face re-enrollment: ${parsed.data.reason.trim()}`,
            type: "BIOMETRIC_REENROLL",
            link: `/hrm/employees/${emp.id}`,
          },
        })
      )
  );

  await logAudit({
    actorId: actor.user.id,
    action: "CREATE",
    entityType: "FaceReenrollRequest",
    entityId: created.id,
    after: created,
    request,
  });

  return NextResponse.json({ request: created }, { status: 201 });
}

export async function PATCH(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  if (!isHrAdmin(actor)) {
    return NextResponse.json({ error: "Only HR Admin can approve or reset face enrollment" }, { status: 403 });
  }

  const body = await request.json();
  const parsed = reviewSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid review payload" }, { status: 400 });
  }

  if (parsed.data.action === "HR_RESET" && parsed.data.employeeId) {
    const empId = parsed.data.employeeId;
    await prisma.$transaction([
      prisma.faceTemplate.deleteMany({ where: { employeeId: empId } }),
      prisma.employee.update({
        where: { id: empId },
        data: { faceStatus: FaceEnrollmentStatus.NOT_ENROLLED, faceEnrolledAt: null },
      }),
      prisma.faceReenrollRequest.updateMany({
        where: { employeeId: empId, status: ApprovalStatus.PENDING },
        data: {
          status: ApprovalStatus.APPROVED,
          reviewedById: actor.employeeId,
          reviewComment: parsed.data.comment || "Reset by HR Admin",
          reviewedAt: new Date(),
        },
      }),
    ]);

    await logAudit({
      actorId: actor.user.id,
      action: "UPDATE",
      entityType: "FaceEnrollmentReset",
      entityId: empId,
      after: { action: "HR_RESET", comment: parsed.data.comment },
      request,
    });
    return NextResponse.json({ ok: true });
  }

  if (!parsed.data.requestId) {
    return NextResponse.json({ error: "requestId is required" }, { status: 400 });
  }

  const req = await prisma.faceReenrollRequest.findUnique({
    where: { id: parsed.data.requestId },
  });
  if (!req) {
    return NextResponse.json({ error: "Request not found" }, { status: 404 });
  }

  if (parsed.data.action === "APPROVE") {
    await prisma.$transaction([
      prisma.faceTemplate.deleteMany({ where: { employeeId: req.employeeId } }),
      prisma.employee.update({
        where: { id: req.employeeId },
        data: { faceStatus: FaceEnrollmentStatus.NOT_ENROLLED, faceEnrolledAt: null },
      }),
      prisma.faceReenrollRequest.update({
        where: { id: req.id },
        data: {
          status: ApprovalStatus.APPROVED,
          reviewedById: actor.employeeId,
          reviewComment: parsed.data.comment || "Approved by HR",
          reviewedAt: new Date(),
        },
      }),
    ]);
  } else {
    await prisma.$transaction([
      prisma.employee.update({
        where: { id: req.employeeId },
        data: { faceStatus: FaceEnrollmentStatus.ENROLLED },
      }),
      prisma.faceReenrollRequest.update({
        where: { id: req.id },
        data: {
          status: ApprovalStatus.REJECTED,
          reviewedById: actor.employeeId,
          reviewComment: parsed.data.comment || "Rejected by HR",
          reviewedAt: new Date(),
        },
      }),
    ]);
  }

  await logAudit({
    actorId: actor.user.id,
    action: "UPDATE",
    entityType: "FaceReenrollRequest",
    entityId: req.id,
    after: { action: parsed.data.action, comment: parsed.data.comment },
    request,
  });

  return NextResponse.json({ ok: true });
}
