import { LookupCategory } from "@prisma/client";
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireApiAuth } from "@/lib/rbac";
import { logAudit } from "@/lib/audit";

export const dynamic = "force-dynamic";

const createLookupSchema = z.object({
  category: z.nativeEnum(LookupCategory),
  label: z.string().min(1).max(80),
  sortOrder: z.coerce.number().int().min(0).default(0),
});

const updateLookupSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1).max(80).optional(),
  sortOrder: z.coerce.number().int().min(0).optional(),
  isActive: z.boolean().optional(),
});

export async function GET(request: Request) {
  const { error } = await requireApiAuth();
  if (error) return error;

  const { searchParams } = new URL(request.url);
  const categoryParam = searchParams.get("category") as LookupCategory | null;

  const options = await prisma.lookupOption.findMany({
    where: categoryParam ? { category: categoryParam } : undefined,
    orderBy: [{ category: "asc" }, { sortOrder: "asc" }, { label: "asc" }],
  });

  return NextResponse.json({ options });
}

export async function POST(request: Request) {
  const { user, error } = await requireApiAuth("settings:write");
  if (error) return error;

  const body = await request.json();
  const parsed = createLookupSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", issues: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const code = parsed.data.label
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");

  const existing = await prisma.lookupOption.findUnique({
    where: {
      category_code: {
        category: parsed.data.category,
        code,
      },
    },
  });

  if (existing) {
    return NextResponse.json(
      { error: "An option with this name already exists" },
      { status: 409 }
    );
  }

  const option = await prisma.lookupOption.create({
    data: {
      category: parsed.data.category,
      label: parsed.data.label.trim(),
      code,
      sortOrder: parsed.data.sortOrder,
    },
  });

  await logAudit({
    actorId: user.id,
    action: "CREATE",
    entityType: "LookupOption",
    entityId: option.id,
    after: option,
    request,
  });

  return NextResponse.json({ option }, { status: 201 });
}

export async function PATCH(request: Request) {
  const { user, error } = await requireApiAuth("settings:write");
  if (error) return error;

  const body = await request.json();
  const parsed = updateLookupSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", issues: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const existing = await prisma.lookupOption.findUnique({
    where: { id: parsed.data.id },
  });
  if (!existing) {
    return NextResponse.json({ error: "Option not found" }, { status: 404 });
  }

  const updated = await prisma.lookupOption.update({
    where: { id: parsed.data.id },
    data: {
      label: parsed.data.label?.trim() ?? existing.label,
      sortOrder: parsed.data.sortOrder ?? existing.sortOrder,
      isActive: parsed.data.isActive ?? existing.isActive,
    },
  });

  await logAudit({
    actorId: user.id,
    action: "UPDATE",
    entityType: "LookupOption",
    entityId: updated.id,
    before: existing,
    after: updated,
    request,
  });

  return NextResponse.json({ option: updated });
}
