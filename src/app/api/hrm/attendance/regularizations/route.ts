import {
  ApprovalStatus,
  AttendanceStatus,
  RegularizationRequestType,
} from "@prisma/client";
import { NextResponse } from "next/server";
import { z } from "zod";
import { isManagerOrHr, requireHrmActor } from "@/modules/hrm/rbac";
import {
  bulkApproveRegularizations,
  cancelRegularizationRequest,
  createRegularizationRequest,
  getRegularizationReport,
  listRegularizationsDetailed,
  reviewRegularizationRequest,
} from "@/modules/hrm/services/regularization.service";

export const dynamic = "force-dynamic";

const createRegSchema = z.object({
  employeeId: z.string().optional(),
  date: z.string().min(8),
  requestType: z
    .nativeEnum(RegularizationRequestType)
    .default(RegularizationRequestType.MISSED_CHECK_IN),
  requestedStatus: z.nativeEnum(AttendanceStatus).default(AttendanceStatus.PRESENT),
  requestedCheckIn: z.string().optional().nullable(),
  requestedCheckOut: z.string().optional().nullable(),
  reason: z.string().min(5, "Please explain the correction reason").max(500),
  linkedFlagId: z.string().optional().nullable(),
  linkedPunchId: z.string().optional().nullable(),
  attachmentBase64: z.string().optional().nullable(),
  attachmentName: z.string().max(160).optional().nullable(),
});

const patchRegSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("REVIEW"),
    id: z.string().min(1),
    decision: z.enum(["APPROVE", "REJECT"]),
    reasonCode: z.string().max(80).optional(),
    comment: z.string().max(500).optional(),
  }),
  z.object({
    action: z.literal("CANCEL"),
    id: z.string().min(1),
  }),
  z.object({
    action: z.literal("BULK_APPROVE"),
    ids: z.array(z.string().min(1)).min(1),
    comment: z.string().max(500).optional(),
  }),
]);

export async function GET(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  const { searchParams } = new URL(request.url);
  const from = searchParams.get("fromDate");
  const to = searchParams.get("toDate");
  if ((from && !z.string().date().safeParse(from).success) || (to && !z.string().date().safeParse(to).success) || (from && to && from > to)) {
    return NextResponse.json({ error: "Invalid correction date range" }, { status: 400 });
  }
  const filters = {
    status: (searchParams.get("status") || "ALL") as ApprovalStatus | "ALL",
    fromDate: searchParams.get("fromDate") || undefined,
    toDate: searchParams.get("toDate") || undefined,
    employeeId: searchParams.get("employeeId") || undefined,
    departmentId: searchParams.get("departmentId") || undefined,
    requestType: (searchParams.get("requestType") || "ALL") as
      | RegularizationRequestType
      | "ALL",
  };

  const data = await listRegularizationsDetailed(actor, filters);
  if (searchParams.get("includeReport") === "true") {
    const report = await getRegularizationReport(actor, filters);
    return NextResponse.json({ ...data, report });
  }
  return NextResponse.json(data);
}

export async function POST(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  const body = await request.json();
  const parsed = createRegSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid regularization request" },
      { status: 400 }
    );
  }

  try {
    const reg = await createRegularizationRequest(actor, parsed.data, request);
    return NextResponse.json({ regularization: reg }, { status: 201 });
  } catch (err) {
    const msg = (err as Error).message;
    if (msg === "FORBIDDEN") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}

export async function PATCH(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  const raw = await request.json();
  // Support legacy payload without explicit action key cleanly
  const normalized = raw.action ? raw : { action: "REVIEW", ...raw };
  const parsed = patchRegSchema.safeParse(normalized);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid review payload" },
      { status: 400 }
    );
  }

  try {
    if (parsed.data.action === "CANCEL") {
      const updated = await cancelRegularizationRequest(
        actor,
        parsed.data.id,
        request
      );
      return NextResponse.json({ ok: true, regularization: updated });
    }

    if (!isManagerOrHr(actor)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    if (parsed.data.action === "BULK_APPROVE") {
      const result = await bulkApproveRegularizations(
        actor,
        parsed.data.ids,
        parsed.data.comment,
        request
      );
      return NextResponse.json({ ok: true, ...result });
    }

    const res = await reviewRegularizationRequest(
      actor,
      {
        id: parsed.data.id,
        decision: parsed.data.decision,
        reasonCode: parsed.data.reasonCode,
        comment: parsed.data.comment,
      },
      request
    );
    return NextResponse.json({ ok: true, ...res });
  } catch (err) {
    const msg = (err as Error).message;
    if (msg === "NOT_FOUND") {
      return NextResponse.json({ error: "Request not found" }, { status: 404 });
    }
    if (msg === "FORBIDDEN" || msg.includes("cannot approve") || msg.includes("Only the employee")) {
      return NextResponse.json({ error: msg }, { status: 403 });
    }
    if (msg.startsWith("PAYROLL_LOCKED")) {
      return NextResponse.json({ error: msg }, { status: 409 });
    }
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
