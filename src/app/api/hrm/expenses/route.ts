import { NextResponse } from "next/server";
import { isHrAdmin, requireHrmActor } from "@/modules/hrm/rbac";
import {
  getExpensesWorkspace,
  getUnpaidApprovedReimbursementsForPayroll,
} from "@/modules/hrm/services/expenses.service";
import {
  bulkApproveCleanClaims,
  createExpensePayoutBatch,
  createOrUpdateExpenseClaim,
  createPostPaymentReversal,
  requestOrProcessTravelAdvance,
  reviewExpenseClaim,
  runExpenseEscalationAndReminderSweep,
  submitDraftExpenseClaim,
  updateExpensePolicySettings,
} from "@/modules/hrm/services/expense-actions.service";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  try {
    const url = new URL(request.url);
    const mode = url.searchParams.get("mode");
    if (mode === "payroll-queue") {
      if (!isHrAdmin(actor)) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
      const now = new Date();
      const month = Number(url.searchParams.get("month") || now.getMonth() + 1);
      const year = Number(url.searchParams.get("year") || now.getFullYear());
      const items = await getUnpaidApprovedReimbursementsForPayroll(month, year);
      return NextResponse.json({ items });
    }

    const month = url.searchParams.get("month") ? Number(url.searchParams.get("month")) : undefined;
    const year = url.searchParams.get("year") ? Number(url.searchParams.get("year")) : undefined;
    const statusFilter = url.searchParams.get("statusFilter") || undefined;
    const departmentId = url.searchParams.get("departmentId") || undefined;
    const categoryFilter = url.searchParams.get("categoryFilter") || undefined;
    const employeeId = url.searchParams.get("employeeId") || undefined;

    const data = await getExpensesWorkspace(actor, { month, year, statusFilter, departmentId, categoryFilter, employeeId });
    return NextResponse.json(data);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to load expenses";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

export async function PATCH(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  try {
    const body = (await request.json()) as Record<string, unknown>;
    const updated = await updateExpensePolicySettings(actor, body, request);
    return NextResponse.json({ policy: updated });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed updating policy";
    const status = message === "FORBIDDEN" ? 403 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}

export async function POST(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  try {
    const body = (await request.json()) as Record<string, unknown>;
    const action = String(body.action || "");

    if (action === "SAVE_CLAIM") {
      const claim = await createOrUpdateExpenseClaim(
        actor,
        {
          id: body.id ? String(body.id) : undefined,
          employeeId: body.employeeId ? String(body.employeeId) : undefined,
          title: String(body.title || "Business Expense Claim"),
          periodFrom: body.periodFrom ? String(body.periodFrom) : null,
          periodTo: body.periodTo ? String(body.periodTo) : null,
          submit: Boolean(body.submit),
          hasWeekendWorkReason: Boolean(body.hasWeekendWorkReason),
          lines: Array.isArray(body.lines) ? (body.lines as never[]) : [],
        },
        request
      );
      return NextResponse.json({ claim });
    }

    if (action === "SUBMIT_DRAFT") {
      const claim = await submitDraftExpenseClaim(actor, String(body.claimId || ""), request);
      return NextResponse.json({ claim });
    }

    if (action === "REVIEW_CLAIM") {
      const claim = await reviewExpenseClaim(
        actor,
        {
          claimId: String(body.claimId || ""),
          decision: String(body.decision || "") as "APPROVE" | "REJECT" | "SEND_BACK" | "WITHDRAW",
          comment: body.comment ? String(body.comment) : undefined,
          lineDecisions: Array.isArray(body.lineDecisions) ? (body.lineDecisions as never[]) : undefined,
        },
        request
      );
      return NextResponse.json({ claim });
    }

    if (action === "BULK_APPROVE") {
      const res = await bulkApproveCleanClaims(
        actor,
        Array.isArray(body.claimIds) ? (body.claimIds as string[]) : [],
        request
      );
      return NextResponse.json(res);
    }

    if (action === "TRAVEL_ADVANCE") {
      const advance = await requestOrProcessTravelAdvance(
        actor,
        {
          action: String(body.subAction || "REQUEST") as "REQUEST" | "APPROVE" | "REJECT",
          advanceId: body.advanceId ? String(body.advanceId) : undefined,
          amount: body.amount !== undefined ? Number(body.amount) : undefined,
          purpose: body.purpose ? String(body.purpose) : undefined,
          expectedFromDate: body.expectedFromDate ? String(body.expectedFromDate) : undefined,
          expectedToDate: body.expectedToDate ? String(body.expectedToDate) : undefined,
          comment: body.comment ? String(body.comment) : undefined,
        },
        request
      );
      return NextResponse.json({ advance });
    }

    if (action === "CREATE_PAYOUT_BATCH") {
      const batch = await createExpensePayoutBatch(
        actor,
        {
          claimIds: Array.isArray(body.claimIds) ? (body.claimIds as string[]) : [],
          advanceIds: Array.isArray(body.advanceIds) ? (body.advanceIds as string[]) : [],
          payoutDate: String(body.payoutDate || new Date().toISOString().slice(0, 10)),
          expectedTotal: body.expectedTotal === undefined ? undefined : Number(body.expectedTotal),
          paymentRef: String(body.paymentRef || ""),
          paymentMode: String(body.paymentMode || "BANK_BATCH") as "BANK_BATCH" | "UPI" | "NEFT",
          notes: body.notes ? String(body.notes) : undefined,
        },
        request
      );
      return NextResponse.json({ batch });
    }

    if (action === "REVERSAL") {
      const rev = await createPostPaymentReversal(
        actor,
        String(body.claimId || ""),
        String(body.reason || ""),
        request
      );
      return NextResponse.json({ claim: rev });
    }

    if (action === "RUN_SWEEP") {
      if (!isHrAdmin(actor)) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
      const res = await runExpenseEscalationAndReminderSweep();
      return NextResponse.json(res);
    }

    return NextResponse.json({ error: "Unsupported expense action" }, { status: 400 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Expense operation failed";
    const status = message === "FORBIDDEN" ? 403 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
