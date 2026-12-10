import { NextResponse } from "next/server";
import { requireApiAuth } from "@/lib/rbac";
import { convertLeadToCustomer } from "@/modules/crm/crm.service";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { user, error } = await requireApiAuth("customers:write");
  if (error) return error;

  const { id } = await context.params;
  const result = await convertLeadToCustomer(user, id, request);
  if ("error" in result) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }

  return NextResponse.json(
    { customerId: result.customerId, customerCode: result.customerCode },
    { status: 201 }
  );
}
