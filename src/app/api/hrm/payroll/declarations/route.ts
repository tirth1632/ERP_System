import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { isHrAdmin, requireHrmActor } from "@/modules/hrm/rbac";
import { upsertTaxDeclaration } from "@/modules/hrm/services/payroll-exports.service";

export const dynamic = "force-dynamic";

const declSchema = z.object({
  fyYear: z.string().optional(),
  taxRegime: z.enum(["NEW", "OLD"]),
  section80C: z.coerce.number().min(0).max(500000).default(0),
  section80D: z.coerce.number().min(0).max(200000).default(0),
  hraRentPaid: z.coerce.number().min(0).max(2000000).default(0),
  homeLoanInterest: z.coerce.number().min(0).max(500000).default(0),
  otherDeductions: z.coerce.number().min(0).max(500000).default(0),
  previousEmployerIncome: z.coerce.number().min(0).max(50000000).default(0),
  previousEmployerTds: z.coerce.number().min(0).max(20000000).default(0),
  notes: z.string().max(400).optional(),
});

const verifySchema = z.object({
  id: z.string().min(1),
  status: z.enum(["VERIFIED", "REJECTED"]),
  hrComment: z.string().max(300).optional(),
});

export async function POST(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  const raw = await request.json();
  const parsed = declSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid declaration" },
      { status: 400 }
    );
  }
  try {
    const declaration = await upsertTaxDeclaration(actor, parsed.data, request);
    return NextResponse.json({ declaration });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 400 });
  }
}

export async function PATCH(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;
  if (!isHrAdmin(actor)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const raw = await request.json();
  const parsed = verifySchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid verification" },
      { status: 400 }
    );
  }

  const before = await prisma.taxDeclaration.findUnique({ where: { id: parsed.data.id } });
  if (!before) return NextResponse.json({ error: "Declaration not found" }, { status: 404 });

  const updated = await prisma.taxDeclaration.update({
    where: { id: parsed.data.id },
    data: {
      status: parsed.data.status,
      verifiedById: actor.employeeId || actor.user.id,
      verifiedAt: new Date(),
      hrComment: parsed.data.hrComment?.trim() || null,
    },
  });

  await logAudit({
    actorId: actor.user.id,
    action: "UPDATE",
    entityType: "TaxDeclaration",
    entityId: updated.id,
    before: { status: before.status },
    after: { status: updated.status, hrComment: updated.hrComment },
    request,
  });
  return NextResponse.json({ declaration: updated });
}
