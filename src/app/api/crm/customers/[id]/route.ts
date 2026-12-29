import { NextResponse } from "next/server";
import { requireApiAuth } from "@/lib/rbac";
import {
  getCustomerDetail,
  softDeleteCustomer,
  updateCustomer,
} from "@/modules/crm/crm.service";
import { updateCustomerSchema } from "@/modules/crm/validators";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { user, error } = await requireApiAuth("customers:read");
  if (error) return error;

  const { id } = await context.params;
  const result = await getCustomerDetail(user, id);
  if (result.forbidden) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  if (!result.customer) {
    return NextResponse.json({ error: "Customer not found" }, { status: 404 });
  }

  return NextResponse.json({ customer: result.customer });
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { user, error } = await requireApiAuth("customers:write");
  if (error) return error;

  const { id } = await context.params;
  const body = await request.json();
  const parsed = updateCustomerSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message || "Validation failed",
        issues: parsed.error.flatten(),
      },
      { status: 400 }
    );
  }

  const result = await updateCustomer(user, id, parsed.data, request);
  if ("error" in result) return NextResponse.json({ error: result.error }, { status: 400 });
  if (result.forbidden) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  if (result.notFound || !result.customer) {
    return NextResponse.json({ error: "Customer not found" }, { status: 404 });
  }

  return NextResponse.json({ customer: result.customer });
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { user, error } = await requireApiAuth("customers:delete");
  if (error) return error;

  const { id } = await context.params;
  const result = await softDeleteCustomer(user, id, request);
  if (result.forbidden) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  if (result.notFound) {
    return NextResponse.json({ error: "Customer not found" }, { status: 404 });
  }

  return NextResponse.json({ ok: true });
}
