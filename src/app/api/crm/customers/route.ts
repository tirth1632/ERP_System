import { NextResponse } from "next/server";
import { requireApiAuth } from "@/lib/rbac";
import { createCustomer, listCustomers } from "@/modules/crm/crm.service";
import { createCustomerSchema } from "@/modules/crm/validators";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { user, error } = await requireApiAuth("customers:read");
  if (error) return error;

  const { searchParams } = new URL(request.url);
  const customers = await listCustomers(user, {
    search: searchParams.get("search") ?? undefined,
    customerType: searchParams.get("customerType") ?? undefined,
  });

  return NextResponse.json({ customers });
}

export async function POST(request: Request) {
  const { user, error } = await requireApiAuth("customers:write");
  if (error) return error;

  const body = await request.json();
  const parsed = createCustomerSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message || "Validation failed",
        issues: parsed.error.flatten(),
      },
      { status: 400 }
    );
  }

  const customer = await createCustomer(user, parsed.data, request);
  return NextResponse.json({ customer }, { status: 201 });
}
