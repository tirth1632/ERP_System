import { NextResponse } from "next/server";
import { z } from "zod";
import { isAccountantOrHr, isHrAdmin, isManagerOrHr, requireHrmActor } from "@/modules/hrm/rbac";
import {
  applyLeaveRequest,
  bulkApproveLeaveRequests,
  handleLeaveCancellation,
  listLeaveWorkspace,
  previewLeaveApplication,
  reviewLeaveRequest,
} from "@/modules/hrm/services/leave.service";
import { getLeaveAnalyticsReport } from "@/modules/hrm/services/leave-reports.service";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";

export const dynamic = "force-dynamic";

const dayPartEnum = z.enum(["FULL", "FIRST_HALF", "SECOND_HALF"]);

const applyOrPreviewSchema = z.object({
  action: z.enum(["APPLY", "PREVIEW"]).default("APPLY"),
  employeeId: z.string().optional(),
  policyId: z.string().optional(),
  policyCode: z.string().optional(),
  fromDate: z.string().min(8),
  toDate: z.string().min(8),
  fromDayPart: dayPartEnum.optional().default("FULL"),
  toDayPart: dayPartEnum.optional(),
  reason: z.string().max(1000).optional().default(""),
  hasAttachment: z.boolean().optional(),
  attachmentBase64: z.string().optional().nullable(),
  attachmentName: z.string().max(180).optional().nullable(),
});

const patchLeaveSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("REVIEW"),
    id: z.string().min(1),
    decision: z.enum(["APPROVE", "REJECT"]),
    reasonCode: z.string().max(80).optional(),
    comment: z.string().max(600).optional(),
  }),
  z.object({
    action: z.literal("BULK_APPROVE"),
    ids: z.array(z.string().min(1)).min(1),
    comment: z.string().max(600).optional(),
  }),
  z.object({
    action: z.enum(["CANCEL", "REQUEST_CANCEL", "APPROVE_CANCEL", "REJECT_CANCEL"]),
    id: z.string().min(1),
    reason: z.string().max(500).optional(),
  }),
  z.object({
    action: z.literal("DELETE_SOFT"),
    id: z.string().min(1),
  }),
]);

export async function GET(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  const { searchParams } = new URL(request.url);
  const from = searchParams.get("fromDate");
  const to = searchParams.get("toDate");
  if ((from && !z.string().date().safeParse(from).success) ||
      (to && !z.string().date().safeParse(to).success) || (from && to && from > to)) {
    return NextResponse.json({ error: "Invalid leave date range" }, { status: 400 });
  }
  const fyYear = searchParams.get("fyYear") || undefined;
  const month = searchParams.get("month") ? Number(searchParams.get("month")) : undefined;
  const year = searchParams.get("year") ? Number(searchParams.get("year")) : undefined;
  const departmentId = searchParams.get("departmentId") || undefined;

  if ((month !== undefined && (!Number.isInteger(month) || month < 1 || month > 12)) ||
      (year !== undefined && (!Number.isInteger(year) || year < 1900 || year > 9999))) {
    return NextResponse.json({ error: "Invalid leave period" }, { status: 400 });
  }
  const workspace = await listLeaveWorkspace(actor, {
    fyYear,
    month,
    year,
    status: searchParams.get("status") || undefined,
    policyCode: searchParams.get("policyCode") || undefined,
    departmentId,
    employeeId: searchParams.get("employeeId") || undefined,
    fromDate: searchParams.get("fromDate") || undefined,
    toDate: searchParams.get("toDate") || undefined,
  });

  const canSeeReport = isManagerOrHr(actor) || isAccountantOrHr(actor);
  if (searchParams.get("includeReport") === "true" && canSeeReport) {
    const report = await getLeaveAnalyticsReport(actor, {
      fyYear,
      month,
      year,
      departmentId,
    });
    return NextResponse.json({ ...workspace, report });
  }

  return NextResponse.json(workspace);
}

export async function POST(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  const raw = await request.json();
  const parsed = applyOrPreviewSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid leave payload" },
      { status: 400 }
    );
  }

  try {
    if (parsed.data.action === "PREVIEW") {
      const preview = await previewLeaveApplication(actor, parsed.data);
      return NextResponse.json({ preview });
    }
    if (!parsed.data.reason || parsed.data.reason.trim().length < 3) {
      return NextResponse.json(
        { error: "Please provide a brief leave reason (minimum 3 characters)." },
        { status: 400 }
      );
    }
    const created = await applyLeaveRequest(actor, parsed.data, request);
    return NextResponse.json({ request: created }, { status: 201 });
  } catch (err) {
    const msg = (err as Error).message;
    if (msg === "FORBIDDEN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}

export async function PATCH(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  const raw = await request.json();
  const parsed = patchLeaveSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid review payload" },
      { status: 400 }
    );
  }

  try {
    if (parsed.data.action === "REVIEW") {
      const res = await reviewLeaveRequest(actor, parsed.data, request);
      return NextResponse.json(res);
    }
    if (parsed.data.action === "BULK_APPROVE") {
      const results = await bulkApproveLeaveRequests(
        actor,
        parsed.data.ids,
        parsed.data.comment,
        request
      );
      return NextResponse.json({ results });
    }
    if (parsed.data.action === "DELETE_SOFT") {
      if (!isHrAdmin(actor)) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
      const deleted = await prisma.leaveRequest.update({
        where: { id: parsed.data.id },
        data: { deletedAt: new Date() },
      });
      await logAudit({
        actorId: actor.user.id,
        action: "DELETE",
        entityType: "LeaveRequest",
        entityId: parsed.data.id,
        after: { deletedAt: deleted.deletedAt },
        request,
      });
      return NextResponse.json({ deleted });
    }

    const cancelled = await handleLeaveCancellation(actor, parsed.data, request);
    return NextResponse.json({ request: cancelled });
  } catch (err) {
    const msg = (err as Error).message;
    if (msg === "FORBIDDEN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
