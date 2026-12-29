import NextAuth, { CredentialsSignin } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { authConfig } from "@/lib/auth.config";
import { logAudit } from "@/lib/audit";
import { normalizeLoginMobile, normalizeRoleCode } from "@/lib/rbac-matrix";
import { decryptSecret, verifyTotpCode } from "@/lib/security";

class LoginFailedError extends CredentialsSignin {
  constructor(code: string) {
    super();
    this.code = code;
  }
}

const loginSchema = z.object({
  identifier: z.string().min(1),
  password: z.string().min(1),
  totpCode: z.string().optional(),
});

export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  providers: [
    Credentials({
      name: "Credentials",
      credentials: {
        identifier: { label: "Email or Mobile", type: "text" },
        password: { label: "Password", type: "password" },
        totpCode: { label: "2FA Code", type: "text" },
      },
      async authorize(credentials, req) {
        const creds = (credentials ?? {}) as Record<string, unknown>;
        const parsed = loginSchema.safeParse({
          identifier:
            (creds.identifier as string | undefined) ||
            (creds.email as string | undefined) ||
            "",
          password: creds.password,
          totpCode: creds.totpCode,
        });
        if (!parsed.success) {
          throw new LoginFailedError("INVALID_INPUT");
        }

        const rawId = parsed.data.identifier.trim();
        const isEmail = rawId.includes("@");
        const mobileNorm = normalizeLoginMobile(rawId);

        const user = await prisma.user.findFirst({
          where: isEmail
            ? { email: rawId.toLowerCase() }
            : mobileNorm
            ? {
                OR: [{ mobileNormalized: mobileNorm }, { email: rawId.toLowerCase() }],
              }
            : { email: rawId.toLowerCase() },
          include: {
            employee: { select: { id: true, status: true, exitDate: true } },
          },
        });

        const settings = await prisma.companyProfile
          .findUnique({
            where: { id: "default" },
            select: { maxLoginFailures: true, lockoutMinutes: true },
          })
          .catch(() => null);
        const maxFailures = settings?.maxLoginFailures ?? 5;
        const lockoutMins = settings?.lockoutMinutes ?? 15;

        if (!user) {
          await logAudit({
            actorId: null,
            action: "LOGIN_FAILED",
            entityType: "User",
            entityId: rawId.toLowerCase(),
            after: { identifier: rawId, reason: "ACCOUNT_NOT_FOUND" },
            request: req,
          });
          throw new LoginFailedError("INVALID_CREDENTIALS");
        }

        if (req.headers.get("x-joyous-pair") === "employee" && normalizeRoleCode(user.role, user.roleCode) === "ADMIN") {
          throw new LoginFailedError("ADMIN_PAIR_REQUIRED");
        }

        // Auto-deactivate exited employees whose last working day is <= today
        if (user.employee?.status === "EXITED") {
          const todayEnd = new Date();
          todayEnd.setUTCHours(23, 59, 59, 999);
          if (!user.employee.exitDate || user.employee.exitDate <= todayEnd) {
            if (user.isActive) {
              await prisma.user.update({
                where: { id: user.id },
                data: { isActive: false, sessionVersion: { increment: 1 } },
              });
            }
            await logAudit({
              actorId: user.id,
              action: "LOGIN_FAILED",
              entityType: "User",
              entityId: user.id,
              after: { reason: "EMPLOYEE_EXITED" },
              request: req,
            });
            throw new LoginFailedError("ACCOUNT_INACTIVE");
          }
        }

        if (!user.isActive) {
          await logAudit({
            actorId: user.id,
            action: "LOGIN_FAILED",
            entityType: "User",
            entityId: user.id,
            after: { reason: "ACCOUNT_INACTIVE" },
            request: req,
          });
          throw new LoginFailedError("ACCOUNT_INACTIVE");
        }

        if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
          await logAudit({
            actorId: user.id,
            action: "LOGIN_FAILED",
            entityType: "User",
            entityId: user.id,
            after: { reason: "ACCOUNT_LOCKED", lockedUntil: user.lockedUntil.toISOString() },
            request: req,
          });
          throw new LoginFailedError("ACCOUNT_LOCKED");
        }

        const validPassword = await bcrypt.compare(parsed.data.password, user.passwordHash);
        if (!validPassword) {
          const nextFails = user.failedLoginAttempts + 1;
          const shouldLock = nextFails >= maxFailures;
          await prisma.user.update({
            where: { id: user.id },
            data: {
              failedLoginAttempts: nextFails,
              lockedUntil: shouldLock ? new Date(Date.now() + lockoutMins * 60_000) : null,
            },
          });
          await logAudit({
            actorId: user.id,
            action: "LOGIN_FAILED",
            entityType: "User",
            entityId: user.id,
            after: {
              reason: shouldLock ? "LOCKED_AFTER_FAILURES" : "WRONG_PASSWORD",
              attempts: nextFails,
            },
            request: req,
          });
          throw new LoginFailedError(shouldLock ? "ACCOUNT_LOCKED" : "INVALID_CREDENTIALS");
        }

        // Optional Two-Factor Auth check (for Admins when enabled)
        if (user.twoFactorEnabled && user.twoFactorSecretEnc) {
          const code = parsed.data.totpCode?.trim();
          if (!code) {
            throw new LoginFailedError("2FA_REQUIRED");
          }
          const secret = decryptSecret(user.twoFactorSecretEnc);
          if (!verifyTotpCode(secret, code)) {
            await logAudit({
              actorId: user.id,
              action: "LOGIN_FAILED",
              entityType: "User",
              entityId: user.id,
              after: { reason: "INVALID_2FA_CODE" },
              request: req,
            });
            throw new LoginFailedError("2FA_INVALID");
          }
        }

        const now = new Date();
        const roleCode = normalizeRoleCode(user.role, user.roleCode);
        await prisma.user.update({
          where: { id: user.id },
          data: {
            failedLoginAttempts: 0,
            lockedUntil: null,
            lastLoginAt: now,
            lastActivityAt: now,
          },
        });

        await logAudit({
          actorId: user.id,
          action: "LOGIN",
          entityType: "User",
          entityId: user.id,
          after: { email: user.email, role: user.role, roleCode },
          request: req,
        });

        return {
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role,
          roleCode,
          sessionVersion: user.sessionVersion,
          mustChangePassword: user.mustChangePassword,
          phone: user.phone,
        };
      },
    }),
  ],
});
