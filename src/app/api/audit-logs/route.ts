import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireApiAuth } from "@/lib/rbac";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { error } = await requireApiAuth("audit:read");
  if (error) return error;

  const { searchParams } = new URL(request.url);
  const entityType = searchParams.get("entityType") || undefined;
  const limit = Math.min(Number(searchParams.get("limit") || 50), 200);

  const logs = await prisma.auditLog.findMany({
    where: entityType ? { entityType } : undefined,
    include: {
      actor: { select: { id: true, name: true, email: true, role: true } },
    },
    orderBy: { createdAt: "desc" },
    take: limit,
  });

  return NextResponse.json({ logs });
}
