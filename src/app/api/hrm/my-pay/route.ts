import { requireHrmActor } from "@/modules/hrm/rbac";
import { prisma } from "@/lib/prisma";
import { statements } from "@/lib/commission";

export async function GET() {
  const { actor, error } = await requireHrmActor();
  if (error) return error;
  const employeeId = actor.employeeId;
  if (!employeeId || actor.user.isViewAsPreview || !await prisma.employee.findFirst({
    where: { id: employeeId, userId: actor.user.id, deletedAt: null, status: { not: "EXITED" } },
    select: { id: true },
  })) return Response.json({ error: "Employee access required" }, { status: 403 });

  const [items, entries] = await Promise.all([
    prisma.payrollItem.findMany({
      where: { employeeId, payrollRun: { status: { in: ["APPROVED", "LOCKED", "PAID"] } } },
      orderBy: [{ payrollRun: { year: "desc" } }, { payrollRun: { month: "desc" } }],
      select: {
        id: true, isHeld: true, paidAt: true, grossEarnings: true, totalDeductions: true,
        incentiveBonus: true, overtimePay: true, netPay: true,
        payrollRun: { select: { year: true, month: true, runType: true } },
      },
    }),
    statements(prisma, { person: { employeeId } }),
  ]);
  return Response.json({
    slips: items.map(({ paidAt, isHeld, ...item }) => ({
      ...item, status: paidAt ? "Paid" : isHeld ? "On hold" : "Approved",
    })),
    commissions: entries.map(({ id, reference, period, basis, rate, amount, status }) =>
      ({ id, reference, period, basis, rate, amount, status })),
  }, { headers: { "Cache-Control": "private, no-store" } });
}
