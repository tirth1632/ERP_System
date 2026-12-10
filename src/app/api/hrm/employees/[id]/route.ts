import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { isHrAdmin, requireHrmActor } from "@/modules/hrm/rbac";
import { getEmployeeProfile, updateEmployee } from "@/modules/hrm/services/employee.service";
import { updateEmployeeSchema } from "@/modules/hrm/validators/employee";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  const { id } = await context.params;
  const { searchParams } = new URL(request.url);
  const revealSensitive = searchParams.get("reveal") === "1";

  const result = await getEmployeeProfile(actor, id, { revealSensitive, request });
  if (result.forbidden) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  if (!result.employee) {
    return NextResponse.json({ error: "Employee not found" }, { status: 404 });
  }

  return NextResponse.json(result);
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  const { id } = await context.params;
  const body = await request.json();
  const parsed = updateEmployeeSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", issues: parsed.error.flatten() },
      { status: 400 }
    );
  }

  try {
    const updated = await updateEmployee(actor, id, parsed.data, request);
    if (!updated) {
      return NextResponse.json({ error: "Employee not found" }, { status: 404 });
    }
    return NextResponse.json({ employee: updated });
  } catch (err) {
    if ((err as Error).message === "FORBIDDEN") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    return NextResponse.json({ error: (err as Error).message }, { status: 400 });
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  if (!isHrAdmin(actor)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { id } = await context.params;
  const existing = await prisma.employee.findFirst({ where: { id, deletedAt: null } });
  if (!existing) {
    return NextResponse.json({ error: "Employee not found" }, { status: 404 });
  }

  await prisma.employee.update({
    where: { id },
    data: { deletedAt: new Date() },
  });

  await logAudit({
    actorId: actor.user.id,
    action: "DELETE",
    entityType: "Employee",
    entityId: id,
    before: { empCode: existing.empCode, fullName: existing.fullName },
    request,
  });

  return NextResponse.json({ ok: true });
}
