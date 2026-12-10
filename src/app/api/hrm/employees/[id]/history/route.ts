import { NextResponse } from "next/server";
import { isHrAdmin, requireHrmActor } from "@/modules/hrm/rbac";
import { addEmploymentHistory } from "@/modules/hrm/services/employee.service";
import { createHistorySchema } from "@/modules/hrm/validators/employee";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  if (!isHrAdmin(actor)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { id: employeeId } = await context.params;
  const body = await request.json();
  const parsed = createHistorySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", issues: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const event = await addEmploymentHistory(actor, employeeId, parsed.data, request);
  return NextResponse.json({ event }, { status: 201 });
}
