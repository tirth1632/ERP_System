import { NextResponse } from "next/server";
import { requireHrmActor } from "@/modules/hrm/rbac";
import { exportExpenseDocument } from "@/modules/hrm/services/expense-actions.service";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  try {
    const url = new URL(request.url);
    const type = url.searchParams.get("type") || "EXPENSE_REPORT";
    const format = (url.searchParams.get("format") || "EXCEL").toUpperCase() as "CSV" | "EXCEL" | "PDF";
    const batchId = url.searchParams.get("batchId") || undefined;
    const claimId = url.searchParams.get("claimId") || undefined;

    const result = await exportExpenseDocument(actor, { type, format, batchId, claimId }, request);
    const body =
      typeof result.content === "string" ? result.content : new Uint8Array(result.content);

    return new NextResponse(body, {
      status: 200,
      headers: {
        "Content-Type": result.mimeType,
        "Content-Disposition": `attachment; filename="${result.filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Export failed";
    const status = message === "FORBIDDEN" ? 403 : message.startsWith("RATE_LIMIT_EXCEEDED") ? 429 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
