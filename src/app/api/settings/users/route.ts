import { Role } from "@prisma/client";
import bcrypt from "bcryptjs";
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { hasPermission, requireApiAuth } from "@/lib/rbac";
import { logAudit } from "@/lib/audit";

export const dynamic = "force-dynamic";

const createUserSchema = z.object({
  name: z.string().min(2).max(100),
  email: z.string().email(),
  password: z.string().min(6).max(100),
  phone: z.string().max(20).optional().nullable(),
  role: z.nativeEnum(Role),
});

const updateUserSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(2).max(100).optional(),
  phone: z.string().max(20).optional().nullable(),
  role: z.nativeEnum(Role).optional(),
  isActive: z.boolean().optional(),
  password: z.string().min(6).max(100).optional(),
});

export async function GET(request: Request) {
  const { user, error } = await requireApiAuth();
  if (error) return error;

  const { searchParams } = new URL(request.url);
  const mode = searchParams.get("mode");

  if (mode === "assignees") {
    const assignees = await prisma.user.findMany({
      where: {
        isActive: true,
        role: { in: [Role.SUPER_ADMIN, Role.SALES_MANAGER, Role.SALES_EXECUTIVE] },
      },
      select: { id: true, name: true, role: true },
      orderBy: { name: "asc" },
    });
    return NextResponse.json({ users: assignees });
  }

  if (!hasPermission(user.role, "settings:read")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const users = await prisma.user.findMany({
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      role: true,
      isActive: true,
      createdAt: true,
    },
    orderBy: [{ role: "asc" }, { name: "asc" }],
  });

  return NextResponse.json({ users });
}

export async function POST(request: Request) {
  const { user: actor, error } = await requireApiAuth("users:manage");
  if (error) return error;

  const body = await request.json();
  const parsed = createUserSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", issues: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const email = parsed.data.email.trim().toLowerCase();
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    return NextResponse.json({ error: "Email is already registered" }, { status: 409 });
  }

  const passwordHash = await bcrypt.hash(parsed.data.password, 10);
  const created = await prisma.user.create({
    data: {
      name: parsed.data.name.trim(),
      email,
      passwordHash,
      phone: parsed.data.phone || null,
      role: parsed.data.role,
    },
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      role: true,
      isActive: true,
      createdAt: true,
    },
  });

  await logAudit({
    actorId: actor.id,
    action: "CREATE",
    entityType: "User",
    entityId: created.id,
    after: created,
    request,
  });

  return NextResponse.json({ user: created }, { status: 201 });
}

export async function PATCH(request: Request) {
  const { user: actor, error } = await requireApiAuth("users:manage");
  if (error) return error;

  const body = await request.json();
  const parsed = updateUserSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", issues: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const existing = await prisma.user.findUnique({
    where: { id: parsed.data.id },
    select: { id: true, name: true, email: true, phone: true, role: true, isActive: true },
  });
  if (!existing) {
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }

  if (existing.id === actor.id && parsed.data.isActive === false) {
    return NextResponse.json(
      { error: "You cannot deactivate your own account" },
      { status: 400 }
    );
  }

  const updateData: {
    name?: string;
    phone?: string | null;
    role?: Role;
    isActive?: boolean;
    passwordHash?: string;
  } = {};

  if (parsed.data.name !== undefined) updateData.name = parsed.data.name.trim();
  if (parsed.data.phone !== undefined) updateData.phone = parsed.data.phone || null;
  if (parsed.data.role !== undefined) updateData.role = parsed.data.role;
  if (parsed.data.isActive !== undefined) updateData.isActive = parsed.data.isActive;
  if (parsed.data.password) {
    updateData.passwordHash = await bcrypt.hash(parsed.data.password, 10);
  }

  const updated = await prisma.user.update({
    where: { id: parsed.data.id },
    data: updateData,
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      role: true,
      isActive: true,
      createdAt: true,
    },
  });

  await logAudit({
    actorId: actor.id,
    action: "UPDATE",
    entityType: "User",
    entityId: updated.id,
    before: existing,
    after: updated,
    request,
  });

  return NextResponse.json({ user: updated });
}
