import { NextResponse } from "next/server";
import { hasPermission, requireApiAuth } from "@/lib/rbac";
import { createQuotation, listQuotations } from "@/modules/crm/crm.service";
import { createQuotationSchema } from "@/modules/crm/validators";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { user, error } = await requireApiAuth("quotations:read");
  if (error) return error;
  if (!hasPermission(user, "leads:read")) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const { searchParams } = new URL(request.url);
  const quotations = await listQuotations(user, {
    search: searchParams.get("search") ?? undefined,
    status: searchParams.get("status") ?? undefined,
  });

  return NextResponse.json({ quotations });
}

export async function POST(request: Request) {
  const { user, error } = await requireApiAuth("quotations:write");
  if (error) return error;
  if (!hasPermission(user, "leads:read")) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const body = await request.json();
  const parsed = createQuotationSchema.safeParse(body);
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
    const quotation = await createQuotation(user, parsed.data, request);
    return NextResponse.json({ quotation }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: (err as Error).message || "Failed to create quotation" },
      { status: 400 }
    );
  }
}
