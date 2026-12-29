import { NextResponse } from "next/server";
import { hasPermission, requireApiAuth } from "@/lib/rbac";
import { getQuotationDetail, updateQuotationStatus } from "@/modules/crm/crm.service";
import { updateQuotationSchema } from "@/modules/crm/validators";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { user, error } = await requireApiAuth("quotations:read");
  if (error) return error;
  if (!hasPermission(user, "leads:read")) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const { id } = await context.params;
  const result = await getQuotationDetail(user, id);
  if (result.forbidden) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  if (!result.quotation) {
    return NextResponse.json({ error: "Quotation not found" }, { status: 404 });
  }

  return NextResponse.json({ quotation: result.quotation });
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { user, error } = await requireApiAuth("quotations:write");
  if (error) return error;
  if (!hasPermission(user, "leads:read")) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const { id } = await context.params;
  const body = await request.json();
  const parsed = updateQuotationSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message || "Validation failed",
        issues: parsed.error.flatten(),
      },
      { status: 400 }
    );
  }

  const result = await updateQuotationStatus(user, id, parsed.data.status, request);
  if ("error" in result) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }

  return NextResponse.json({ quotation: result.quotation });
}
