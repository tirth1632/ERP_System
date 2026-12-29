import bcrypt from "bcryptjs";
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { hashInviteToken } from "@/lib/security";
import { validatePasswordStrength } from "@/lib/rbac-matrix";
import { logAudit } from "@/lib/audit";

export const dynamic = "force-dynamic";

const postSchema = z.object({
  token: z.string().min(10),
  password: z.string().min(8).max(128),
});

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const token = searchParams.get("token")?.trim();
  if (!token) {
    return NextResponse.json({ valid: false, error: "Missing invite token" }, { status: 400 });
  }

  const tokenHash = hashInviteToken(token);
  const user = await prisma.user.findFirst({
    where: {
      inviteTokenHash: tokenHash,
      inviteExpiresAt: { gt: new Date() },
    },
    select: { id: true, name: true, email: true, roleCode: true },
  });

  if (!user) {
    return NextResponse.json(
      { valid: false, error: "Invite link is invalid or has expired." },
      { status: 404 }
    );
  }

  return NextResponse.json({ valid: true, user });
}

export async function POST(request: Request) {
  const body = await request.json();
  const parsed = postSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid input" },
      { status: 400 }
    );
  }

  const strengthErr = validatePasswordStrength(parsed.data.password);
  if (strengthErr) {
    return NextResponse.json({ error: strengthErr }, { status: 400 });
  }

  const tokenHash = hashInviteToken(parsed.data.token);
  const user = await prisma.user.findFirst({
    where: {
      inviteTokenHash: tokenHash,
      inviteExpiresAt: { gt: new Date() },
    },
    select: { id: true, email: true },
  });

  if (!user) {
    return NextResponse.json(
      { error: "Invite link is invalid or has expired. Ask your Admin for a new invite." },
      { status: 400 }
    );
  }

  const passwordHash = await bcrypt.hash(parsed.data.password, 10);
  await prisma.user.update({
    where: { id: user.id },
    data: {
      passwordHash,
      inviteTokenHash: null,
      inviteExpiresAt: null,
      mustChangePassword: false,
      isActive: true,
      passwordChangedAt: new Date(),
      failedLoginAttempts: 0,
      lockedUntil: null,
      sessionVersion: { increment: 1 },
    },
  });

  await logAudit({
    actorId: user.id,
    action: "PASSWORD_SET_VIA_INVITE",
    entityType: "User",
    entityId: user.id,
    after: { email: user.email },
    request,
  });

  return NextResponse.json({ ok: true });
}
