import { AttendanceFlagStatus, HrmRole } from "@prisma/client";
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import {
  canAccessEmployeeById,
  employeeScopeWhere,
  isHrAdmin,
  isManagerOrHr,
  requireHrmActor,
} from "@/modules/hrm/rbac";

export const dynamic = "force-dynamic";

const overtimeActionSchema = z.object({
  attendanceRecordId: z.string().min(1),
  updatedAt: z.string().datetime().optional(),
  decision: z.enum(["APPROVE", "REJECT"]),
  comment: z.string().max(500).optional(),
});

export async function GET(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  const { searchParams } = new URL(request.url);
  const filter = searchParams.get("status") || "PENDING";
  if (!["PENDING", "APPROVED", "REJECTED", "ALL"].includes(filter))
    return NextResponse.json({ error: "Invalid overtime status" }, { status: 400 });
  const scope = employeeScopeWhere(actor);

  const allOt = await prisma.attendanceRecord.findMany({
    where: {
      overtimeMinutes: { gt: 0 },
      employee: scope,
    },
    include: {
      employee: {
        select: {
          id: true,
          hrmRole: true,
          empCode: true,
          fullName: true,
          designation: true,
          empGroup: true,
          employmentType: true,
          department: { select: { name: true } },
          workLocation: { select: { name: true } },
        },
      },
      shift: {
        select: {
          name: true,
          startTime: true,
          endTime: true,
          fullDayHours: true,
          overtimeEligible: true,
          overtimeMultiplier: true,
        },
      },
    },
    orderBy: [{ overtimeApproved: "asc" }, { date: "desc" }],

  });

  const pendingRecords = allOt.filter((r) => !r.overtimeApproved && !r.overtimeRejectedAt);
  const approvedRecords = allOt.filter((r) => r.overtimeApproved);

  const visible =
    filter === "REJECTED" ? allOt.filter(r => r.overtimeRejectedAt) : filter === "APPROVED"
      ? approvedRecords
      : filter === "ALL"
      ? allOt
      : pendingRecords;

  return NextResponse.json({
    requests: visible.map((r) => ({
      id: r.id,
      employeeId: r.employeeId,
      date: r.date.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
      status: r.status,
      checkInAt: r.checkInAt?.toISOString() ?? null,
      checkOutAt: r.checkOutAt?.toISOString() ?? null,
      workMinutes: r.workMinutes,
      overtimeMinutes: r.overtimeMinutes,
      overtimeApproved: r.overtimeApproved,
      rejected: !!r.overtimeRejectedAt,
      canReview: isManagerOrHr(actor) && r.employeeId !== actor.employeeId &&
        (isHrAdmin(actor) || (r.employee.hrmRole !== HrmRole.MANAGER && r.employee.hrmRole !== HrmRole.HR_ADMIN)),
      remarks: r.remarks,
      employee: r.employee,
      shift: r.shift
        ? {
            ...r.shift,
            fullDayHours: Number(r.shift.fullDayHours),
            overtimeMultiplier: Number(r.shift.overtimeMultiplier),
          }
        : null,
    })),
    summary: {
      pendingCount: pendingRecords.length,
      pendingMinutes: pendingRecords.reduce((s, r) => s + r.overtimeMinutes, 0),
      approvedCount: approvedRecords.length,
      approvedMinutes: approvedRecords.reduce((s, r) => s + r.overtimeMinutes, 0),
    },
    canApprove: isManagerOrHr(actor),
  });
}

export async function PATCH(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  if (!isManagerOrHr(actor)) {
    return NextResponse.json(
      { error: "Only Manager or HR Admin can approve or reject overtime requests" },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = overtimeActionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid overtime decision" },
      { status: 400 }
    );
  }

  const record = await prisma.attendanceRecord.findUnique({
    where: { id: parsed.data.attendanceRecordId },
    include: {
      employee: { select: { id: true, userId: true, fullName: true, hrmRole: true } },
    },
  });
  if (record && (record.overtimeMinutes <= 0 || record.overtimeApproved || record.overtimeRejectedAt)) {
    return NextResponse.json({ error: "This request is not pending" }, { status: 409 });
  }
  if (!record) {
    return NextResponse.json({ error: "Attendance record not found" }, { status: 404 });
  }

  // Nobody may approve or reject their own overtime request
  if (actor.employeeId && record.employeeId === actor.employeeId) {
    return NextResponse.json(
      { error: "Employees cannot approve or reject their own overtime request." },
      { status: 403 }
    );
  }

  // Requests raised by a Head or Admin must be reviewed by Admin
  if (
    (record.employee.hrmRole === HrmRole.MANAGER ||
      record.employee.hrmRole === HrmRole.HR_ADMIN) &&
    !isHrAdmin(actor)
  ) {
    return NextResponse.json(
      { error: "Requests raised by a Department Head require Admin approval." },
      { status: 403 }
    );
  }

  const allowed = await canAccessEmployeeById(actor, record.employeeId);
  if (!allowed) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const otMonth = record.date.getUTCMonth() + 1;
  const otYear = record.date.getUTCFullYear();
  const lockedRun = await prisma.payrollRun.findFirst({
    where: {
      month: otMonth,
      year: otYear,
      cycleKey: "REGULAR",
      OR: [{ status: "LOCKED" }, { status: "PAID" }, { lockedAt: { not: null } }],
    },
    select: { id: true },
  });
  if (lockedRun) {
    return NextResponse.json(
      {
        error: `PAYROLL_LOCKED: Payroll for ${String(otMonth).padStart(2, "0")}/${otYear} is locked. Overtime cannot be modified.`,
      },
      { status: 409 }
    );
  }

  const commentText =
    parsed.data.comment?.trim() ||
    (parsed.data.decision === "APPROVE"
      ? "Overtime approved for payroll"
      : "Overtime request rejected");

  const updated = await prisma.$transaction(async (tx) => {
    const rec = await tx.attendanceRecord.update({
      where: {
        id: record.id, overtimeApproved: false, overtimeRejectedAt: null,
        updatedAt: parsed.data.updatedAt ? new Date(parsed.data.updatedAt) : record.updatedAt,
      },
      data:
        parsed.data.decision === "APPROVE"
          ? {
              overtimeApproved: true,
              overtimeApprovedById: actor.employeeId,
            }
          : {
              overtimeRejectedAt: new Date(),
              overtimeApproved: false,
              remarks: [record.remarks, `Overtime rejected: ${commentText}`].filter(Boolean).join(" · "),
            },
    });

    await tx.attendanceFlag.updateMany({
      where: {
        attendanceRecordId: record.id,
        code: "OVERTIME_PENDING_APPROVAL",
      },
      data: {
        status:
          parsed.data.decision === "APPROVE"
            ? AttendanceFlagStatus.APPROVED
            : AttendanceFlagStatus.REJECTED,
        resolvedById: actor.employeeId,
        resolvedAt: new Date(),
        comment: commentText,
      },
    });

    return rec;
  }).catch(error => {
    if (error?.code === "P2025") return null;
    throw error;
  });
  if (!updated) return NextResponse.json({ error: "This request changed. Refresh before reviewing." }, { status: 409 });

  if (record.employee.userId) {
    await prisma.notification.create({
      data: {
        userId: record.employee.userId,
        title:
          parsed.data.decision === "APPROVE"
            ? "Overtime Approved"
            : "Overtime Request Rejected",
        message: `${(record.overtimeMinutes / 60).toFixed(1)}h overtime on ${record.date
          .toISOString()
          .slice(0, 10)} was ${parsed.data.decision === "APPROVE" ? "approved" : "rejected"}.`,
        type: "OVERTIME_DECISION",
        link: `/hrm/employees/${record.employeeId}`,
      },
    });
  }

  await logAudit({
    actorId: actor.user.id,
    action: "UPDATE",
    entityType: "OvertimeApproval",
    entityId: record.id,
    before: {
      overtimeMinutes: record.overtimeMinutes,
      overtimeApproved: record.overtimeApproved,
    },
    after: {
      decision: parsed.data.decision,
      overtimeMinutes: updated.overtimeMinutes,
      overtimeApproved: updated.overtimeApproved,
      comment: commentText,
    },
    request,
  });

  return NextResponse.json({ ok: true, record: updated });
}
