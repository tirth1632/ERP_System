import { NextResponse } from "next/server";
import { z } from "zod";
import { requireHrmActor } from "@/modules/hrm/rbac";
import { createHoliday, deleteHoliday } from "@/modules/hrm/services/leave-reports.service";

export const dynamic = "force-dynamic";

const holidaySchema = z.object({
  name: z.string().min(2).max(100),
  date: z.string().min(8),
  locationId: z.string().optional().nullable(),
  isOptional: z.boolean().optional(),
});

export async function POST(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  const raw = await request.json();
  const parsed = holidaySchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid holiday" },
      { status: 400 }
    );
  }
  try {
    const holiday = await createHoliday(actor, parsed.data, request);
    return NextResponse.json({ holiday }, { status: 201 });
  } catch (err) {
    const msg = (err as Error).message;
    if (msg === "FORBIDDEN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}

export async function DELETE(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id");
  if (!id) return NextResponse.json({ error: "id is required" }, { status: 400 });

  try {
    await deleteHoliday(actor, id, request);
    return NextResponse.json({ deleted: true });
  } catch (err) {
    const msg = (err as Error).message;
    if (msg === "FORBIDDEN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
