import { AttendanceFlagStatus } from "@prisma/client";
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import {
  canAccessEmployeeById,
  employeeScopeWhere,
  isManagerOrHr,
  requireHrmActor,
} from "@/modules/hrm/rbac";

export const dynamic = "force-dynamic";

const overtimeActionSchema = z.object({
  attendanceRecordId: z.string().min(1),
  decision: z.enum(["APPROVE", "REJECT"]),
  comment: z.string().max(500).optional(),
});

export async function GET(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  const { searchParams } = new URL(request.url);
  const filter = searchParams.get("status") || "PENDING";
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
    take: 150,
  });

  const pendingRecords = allOt.filter((r) => !r.overtimeApproved);
  const approvedRecords = allOt.filter((r) => r.overtimeApproved);

  const visible =
    filter === "APPROVED"
      ? approvedRecords
      : filter === "ALL"
      ? allOt
      : pendingRecords;

  return NextResponse.json({
    requests: visible.map((r) => ({
      id: r.id,
      employeeId: r.employeeId,
      date: r.date.toISOString(),
      status: r.status,
      checkInAt: r.checkInAt?.toISOString() ?? null,
      checkOutAt: r.checkOutAt?.toISOString() ?? null,
      workMinutes: r.workMinutes,
      overtimeMinutes: r.overtimeMinutes,
      overtimeApproved: r.overtimeApproved,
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

  const body = await request.json();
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
      employee: { select: { id: true, userId: true, fullName: true } },
    },
  });
  if (!record) {
    return NextResponse.json({ error: "Attendance record not found" }, { status: 404 });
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
      where: { id: record.id },
      data:
        parsed.data.decision === "APPROVE"
          ? {
              overtimeApproved: true,
              overtimeApprovedById: actor.employeeId,
            }
          : {
              overtimeMinutes: 0,
              overtimeApproved: false,
              remarks: `Overtime rejected: ${commentText}`,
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
  });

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
          .slice(0, 10)} was ${parsed.data.decision.toLowerCase()}d.`,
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
