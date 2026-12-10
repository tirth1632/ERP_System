import { NextResponse } from "next/server";
import { requireApiAuth } from "@/lib/rbac";
import { createActivity } from "@/modules/crm/crm.service";
import { createActivitySchema } from "@/modules/crm/validators";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const { user, error } = await requireApiAuth("activities:write");
  if (error) return error;

  const body = await request.json();
  const parsed = createActivitySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message || "Validation failed",
        issues: parsed.error.flatten(),
      },
      { status: 400 }
    );
  }

  const result = await createActivity(user, parsed.data, request);
  if ("error" in result) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }

  return NextResponse.json({ activity: result.activity }, { status: 201 });
}
