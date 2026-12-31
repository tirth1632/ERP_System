import bcrypt from "bcryptjs";
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/rbac";
import {
  buildOtpAuthUri,
  decryptSecret,
  encryptSecret,
  generateTotpSecret,
  verifyTotpCode,
} from "@/lib/security";
import { logAudit } from "@/lib/audit";

export const dynamic = "force-dynamic";

const postSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("SETUP") }),
  z.object({ action: z.literal("ENABLE"), code: z.string().min(6).max(10) }),
  z.object({
    action: z.literal("DISABLE"),
    password: z.string().min(1).optional(),
    code: z.string().optional(),
  }),
]);

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (user.roleCode !== "ADMIN" || user.company!==user.home) {
    return NextResponse.json({ error: "Forbidden: 2FA is optional for Admins only" }, { status: 403 });
  }
  return NextResponse.json({ enabled: user.twoFactorEnabled });
}

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (user.roleCode !== "ADMIN" || user.company!==user.home) {
    return NextResponse.json({ error: "Forbidden: 2FA is optional for Admins only" }, { status: 403 });
  }

  const body = await request.json();
  const parsed = postSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  const dbUser = await prisma.user.findUnique({
    where: { id: user.id },
    select: {
      id: true,
      email: true,
      passwordHash: true,
      twoFactorEnabled: true,
      twoFactorSecretEnc: true,
    },
  });
  if (!dbUser) return NextResponse.json({ error: "User not found" }, { status: 404 });

  if (parsed.data.action === "SETUP") {
    const secret = generateTotpSecret();
    await prisma.user.update({
      where: { id: user.id },
      data: {
        twoFactorSecretEnc: encryptSecret(secret),
        twoFactorEnabled: false,
      },
    });
    const otpauthUri = buildOtpAuthUri({ email: dbUser.email, secret });
    return NextResponse.json({ secret, otpauthUri });
  }

  if (parsed.data.action === "ENABLE") {
    if (!dbUser.twoFactorSecretEnc) {
      return NextResponse.json({ error: "Run 2FA setup first" }, { status: 400 });
    }
    const secret = decryptSecret(dbUser.twoFactorSecretEnc);
    if (!verifyTotpCode(secret, parsed.data.code)) {
      return NextResponse.json({ error: "Invalid 6-digit authenticator code" }, { status: 400 });
    }
    await prisma.user.update({
      where: { id: user.id },
      data: { twoFactorEnabled: true },
    });
    await logAudit({
      actorId: user.id,
      action: "2FA_TOGGLE",
      entityType: "User",
      entityId: user.id,
      after: { twoFactorEnabled: true },
      request,
    });
    return NextResponse.json({ ok: true, enabled: true });
  }

  // DISABLE
  let authorized = false;
  if (parsed.data.code && dbUser.twoFactorSecretEnc) {
    const secret = decryptSecret(dbUser.twoFactorSecretEnc);
    authorized = verifyTotpCode(secret, parsed.data.code);
  }
  if (!authorized && parsed.data.password) {
    authorized = await bcrypt.compare(parsed.data.password, dbUser.passwordHash);
  }
  if (!authorized) {
    return NextResponse.json(
      { error: "Enter your password or current 2FA code to disable 2FA" },
      { status: 400 }
    );
  }

  await prisma.user.update({
    where: { id: user.id },
    data: { twoFactorEnabled: false, twoFactorSecretEnc: null },
  });
  await logAudit({
    actorId: user.id,
    action: "2FA_TOGGLE",
    entityType: "User",
    entityId: user.id,
    after: { twoFactorEnabled: false },
    request,
  });
  return NextResponse.json({ ok: true, enabled: false });
}
