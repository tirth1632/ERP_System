import { NextResponse } from "next/server";
import { ownershipWhereFilter, requireApiAuth } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { createLead, listLeads } from "@/modules/crm/crm.service";
import { createLeadSchema } from "@/modules/crm/validators";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { user, error } = await requireApiAuth("leads:read");
  if (error) return error;

  const { searchParams } = new URL(request.url);
  const revision = searchParams.get("revision");
  if (revision && searchParams.size === 1) {
    const meta = await prisma.lead.aggregate({
      where: { ...ownershipWhereFilter(user), deletedAt: null },
      _count: true, _max: { updatedAt: true },
    });
    if (revision === meta._count + "-" + (meta._max.updatedAt?.getTime() ?? 0))
      return new Response(null, { status: 204 });
  }
  const leads = await listLeads(user, {
    search: searchParams.get("search") ?? undefined,
    stage: searchParams.get("stage") ?? undefined,
    priority: searchParams.get("priority") ?? undefined,
    assignedToId: searchParams.get("assignedToId") ?? undefined,
  });

  return NextResponse.json({ leads });
}

export async function POST(request: Request) {
  const { user, error } = await requireApiAuth("leads:write");
  if (error) return error;

  const body = await request.json();
  const parsed = createLeadSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message || "Validation failed",
        issues: parsed.error.flatten(),
      },
      { status: 400 }
    );
  }

  const lead = await createLead(user, parsed.data, request);
  return NextResponse.json({ lead }, { status: 201 });
}
