import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdminOnlyApi } from "@/lib/rbac";
import { submitAccessReview } from "@/modules/settings/org-chart.service";

export const dynamic = "force-dynamic";

const reviewSchema = z.object({
  notes: z.string().max(500).optional(),
  items: z.array(
    z.object({
      userId: z.string().min(1),
      confirmedRoleCode: z.string().min(2),
      status: z.enum(["CONFIRMED", "CHANGED", "DEACTIVATE"]),
    })
  ),
});

export async function GET() {
  const { error } = await requireAdminOnlyApi();
  if (error) return error;

  const reviews = await prisma.accessReview.findMany({
    include: { reviewedBy: { select: { name: true, email: true } } },
    orderBy: { reviewedAt: "desc" },
    take: 20,
  });

  return NextResponse.json({
    reviews: reviews.map((r) => ({
      ...r,
      reviewedAt: r.reviewedAt.toISOString(),
      nextDueAt: r.nextDueAt.toISOString(),
    })),
  });
}

export async function POST(request: Request) {
  const { user, error } = await requireAdminOnlyApi();
  if (error) return error;

  const body = await request.json();
  const parsed = reviewSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid access review payload" },
      { status: 400 }
    );
  }

  try {
    const review = await submitAccessReview(user, parsed.data, request);
    return NextResponse.json({ review });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 400 });
  }
}
