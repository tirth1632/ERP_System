import { ApprovalStatus } from "@prisma/client";
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { isHrAdmin, requireHrmActor } from "@/modules/hrm/rbac";
import { syncCrmSalesIncentivesForMonth } from "@/modules/hrm/services/payroll.service";

export const dynamic = "force-dynamic";

const postSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("CREATE"),
    employeeId: z.string().min(1),
    month: z.coerce.number().int().min(1).max(12),
    year: z.coerce.number().int().min(2020).max(2100),
    category: z.enum(["SALES_INCENTIVE", "BONUS", "PERFORMANCE_BONUS", "FESTIVAL_BONUS"]),
    amount: z.coerce.number().positive(),
    description: z.string().min(3).max(300),
  }),
  z.object({
    action: z.literal("SYNC_CRM"),
    month: z.coerce.number().int().min(1).max(12),
    year: z.coerce.number().int().min(2020).max(2100),
    incentivePercent: z.coerce.number().min(0.1).max(25).optional(),
  }),
]);

export async function POST(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;
  if (!isHrAdmin(actor)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const raw = await request.json();
  const parsed = postSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid incentive payload" },
      { status: 400 }
    );
  }

  if (parsed.data.action === "SYNC_CRM") {
    const summary = await syncCrmSalesIncentivesForMonth(actor, parsed.data, request);
    return NextResponse.json(summary);
  }

  const entry = await prisma.incentiveBonusEntry.create({
    data: {
      employeeId: parsed.data.employeeId,
      month: parsed.data.month,
      year: parsed.data.year,
      category: parsed.data.category,
      sourceType: "MANUAL",
      amount: parsed.data.amount,
      description: parsed.data.description.trim(),
      status: ApprovalStatus.APPROVED,
      createdById: actor.user.id,
    },
  });
  await logAudit({
    actorId: actor.user.id,
    action: "CREATE",
    entityType: "IncentiveBonusEntry",
    entityId: entry.id,
    after: {
      employeeId: parsed.data.employeeId,
      category: parsed.data.category,
      amount: parsed.data.amount,
    },
    request,
  });
  return NextResponse.json({ entry }, { status: 201 });
}

export async function DELETE(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;
  if (!isHrAdmin(actor)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id");
  if (!id) return NextResponse.json({ error: "id is required" }, { status: 400 });

  const entry = await prisma.incentiveBonusEntry.findUnique({ where: { id } });
  if (!entry) return NextResponse.json({ error: "Entry not found" }, { status: 404 });
  if(entry.sourceType==="COMMISSION")return NextResponse.json({error:"This entry belongs to Commissions."},{status:409});
  if (entry.payrollItemId) {
    return NextResponse.json(
      { error: "Cannot delete an incentive already included in a payroll run" },
      { status: 400 }
    );
  }
  await prisma.incentiveBonusEntry.delete({ where: { id } });
  await logAudit({
    actorId: actor.user.id,
    action: "DELETE",
    entityType: "IncentiveBonusEntry",
    entityId: id,
    before: entry,
    request,
  });
  return NextResponse.json({ deleted: true });
}
