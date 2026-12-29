import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { employeeScopeWhere, isHrAdmin, isManagerOrHr, requireHrmActor } from "@/modules/hrm/rbac";
import { getIstDateOnlyUtc } from "@/modules/hrm/services/shift-attendance.service";

export async function GET() {
  const { actor, error } = await requireHrmActor();
  if (error) return error;
  const rows = await prisma.overtimePlan.findMany({
    where: { employee: employeeScopeWhere(actor) },
    include: { employee: { select: { fullName: true, hrmRole: true } } },
    orderBy: [{ status: "asc" }, { date: "desc" }],
  });
  return Response.json({ canRequest: !!actor.employeeId, rows: rows.map(r => ({
    id: r.id, name: r.employee.fullName, date: r.date.toISOString().slice(0,10),
    reason: r.reason, minutes: r.minutes, status: r.status,
    own: actor.employeeId === r.employeeId,
    review: isHrAdmin(actor) || (isManagerOrHr(actor) && r.employee.hrmRole === "EMPLOYEE"),
  })) });
}

const action = z.union([
  z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), minutes: z.coerce.number().int().min(1).max(1440), reason: z.string().trim().min(2).max(300) }),
  z.object({ id: z.string(), status: z.enum(["CANCELLED","APPROVED","REJECTED"]) }),
]);

export async function POST(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;
  const parsed = action.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Check the date, minutes and reason" }, { status: 400 });
  const value = parsed.data;
  if ("date" in value) {
    const date = new Date(value.date);
    if (!actor.employeeId || !Number.isFinite(+date) || date.toISOString().slice(0,10) !== value.date || date < getIstDateOnlyUtc(new Date()))
      return Response.json({ error: "Choose today or a future date" }, { status: 400 });
    try {
      await prisma.overtimePlan.create({ data: { ...value, date, employeeId: actor.employeeId } });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")
        return Response.json({ error: "An active request already exists for this date" }, { status: 409 });
      throw e;
    }
  } else {
    const cancel = value.status === "CANCELLED";
    if (cancel ? !actor.employeeId : !isManagerOrHr(actor)) return new Response(null, { status: 403 });
    const result = await prisma.$transaction(async tx => {
      const updated = await tx.overtimePlan.updateMany({
        where: { id: value.id, status: "PENDING", employeeId: cancel ? actor.employeeId! : { not: actor.employeeId ?? "" },
          employee: { AND: [employeeScopeWhere(actor), cancel || isHrAdmin(actor) ? {} : { hrmRole: "EMPLOYEE" }] } },
        data: { status: value.status, reviewedBy: actor.user.id },
      });
      if (updated.count && !cancel) {
        const plan = await tx.overtimePlan.findUniqueOrThrow({
          where: { id: value.id },
          select: { date: true, minutes: true, employee: { select: { userId: true } } },
        });
        if (plan.employee.userId) await tx.notification.create({ data: {
          userId: plan.employee.userId, type: "OVERTIME_PLAN",
          title: "Overtime " + value.status.toLowerCase(),
          message: plan.date.toISOString().slice(0, 10) + " · " + plan.minutes + " minutes",
          link: "/hrm?tab=overtime",
        } });
      }
      return updated;
    });
    if (!result.count) return Response.json({ error: "Not available for review" }, { status: 409 });
  }
  return Response.json({ ok: true });
}
