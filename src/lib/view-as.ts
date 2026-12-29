import crypto from "crypto";

export const VIEW_AS_COOKIE_NAME = "joyus_view_as";

export interface ViewAsPayload {
  roleCode: string;
  targetUserId?: string | null;
  targetName?: string | null;
  targetEmployeeId?: string | null;
  targetDepartmentId?: string | null;
  targetDepartmentName?: string | null;
  startedById: string;
  exp: number;
}

function getSigningKey(): string {
  return (
    process.env.AUTH_SECRET ||
    process.env.FACE_ENCRYPTION_KEY ||
    "joyous-dev-view-as-signing-key"
  );
}

export function signViewAsToken(payload: ViewAsPayload): string {
  const data = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto
    .createHmac("sha256", getSigningKey())
    .update(data)
    .digest("base64url");
  return `${data}.${sig}`;
}

export function verifyViewAsToken(token: string | undefined | null): ViewAsPayload | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [data, sig] = parts;
  if (!data || !sig) return null;

  const expectedSig = crypto
    .createHmac("sha256", getSigningKey())
    .update(data)
    .digest("base64url");
  if (sig.length !== expectedSig.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expectedSig))) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(data, "base64url").toString("utf8")) as ViewAsPayload;
    if (!parsed.roleCode || !parsed.startedById || !parsed.exp || parsed.exp < Date.now()) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}
