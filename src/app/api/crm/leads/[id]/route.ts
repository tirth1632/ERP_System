import { NextResponse } from "next/server";
import { requireApiAuth } from "@/lib/rbac";
import { getLeadDetail, softDeleteLead, updateLead } from "@/modules/crm/crm.service";
import { updateLeadSchema } from "@/modules/crm/validators";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { user, error } = await requireApiAuth("leads:read");
  if (error) return error;

  const { id } = await context.params;
  const result = await getLeadDetail(user, id);
  if (result.forbidden) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  if (!result.lead) {
    return NextResponse.json({ error: "Lead not found" }, { status: 404 });
  }

  return NextResponse.json({ lead: result.lead });
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { user, error } = await requireApiAuth("leads:write");
  if (error) return error;

  const { id } = await context.params;
  const body = await request.json();
  const parsed = updateLeadSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message || "Validation failed",
        issues: parsed.error.flatten(),
      },
      { status: 400 }
    );
  }

  try {
    const result = await updateLead(user, id, parsed.data, request);
    if (result.forbidden) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    if (result.notFound || !result.lead) {
      return NextResponse.json({ error: "Lead not found" }, { status: 404 });
    }
    return NextResponse.json({ lead: result.lead });
  } catch (err) {
    return NextResponse.json(
      { error: (err as Error).message || "Failed to update lead" },
      { status: 400 }
    );
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { user, error } = await requireApiAuth("leads:delete");
  if (error) return error;

  const { id } = await context.params;
  const result = await softDeleteLead(user, id, request);
  if (result.forbidden) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  if (result.notFound) {
    return NextResponse.json({ error: "Lead not found" }, { status: 404 });
  }

  return NextResponse.json({ ok: true });
}
