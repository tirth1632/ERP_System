import { NextResponse } from "next/server";
import { requireApiAuth } from "@/lib/rbac";
import {
  createFollowUp,
  deleteFollowUp,
  listFollowUps,
  updateFollowUp,
} from "@/modules/crm/crm.service";
import { createFollowUpSchema, updateFollowUpSchema } from "@/modules/crm/validators";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { user, error } = await requireApiAuth("leads:read");
  if (error) return error;

  const { searchParams } = new URL(request.url);
  const followUps = await listFollowUps(user, {
    filter: searchParams.get("filter") ?? "ALL",
  });

  return NextResponse.json({ followUps });
}

export async function POST(request: Request) {
  const { user, error } = await requireApiAuth("activities:write");
  if (error) return error;

  const body = await request.json();
  const parsed = createFollowUpSchema.safeParse(body);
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
    const followUp = await createFollowUp(user, parsed.data, request);
    return NextResponse.json({ followUp }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: (err as Error).message || "Failed to create follow-up" },
      { status: 400 }
    );
  }
}

export async function PATCH(request: Request) {
  const { user, error } = await requireApiAuth("activities:write");
  if (error) return error;

  const body = await request.json();
  const parsed = updateFollowUpSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message || "Validation failed",
        issues: parsed.error.flatten(),
      },
      { status: 400 }
    );
  }

  const result = await updateFollowUp(user, parsed.data, request);
  if ("error" in result) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }

  return NextResponse.json({ followUp: result.followUp });
}

export async function DELETE(request: Request) {
  const { user, error } = await requireApiAuth("activities:write");
  if (error) return error;

  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id");
  if (!id) {
    return NextResponse.json({ error: "Follow-up id is required" }, { status: 400 });
  }

  const result = await deleteFollowUp(user, id, request);
  if ("error" in result) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }

  return NextResponse.json({ ok: true });
}
