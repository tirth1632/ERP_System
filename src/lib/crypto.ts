import crypto from "crypto";

const ALGO = "aes-256-gcm";

function getKey(): Buffer {
  const raw =
    process.env.FACE_ENCRYPTION_KEY ||
    process.env.AUTH_SECRET ||
    "joyous-dev-biometric-fallback-key";
  return crypto.createHash("sha256").update(raw).digest();
}

export function encryptEmbedding(embedding: number[]): {
  encryptedEmbedding: string;
  iv: string;
  authTag: string;
} {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGO, getKey(), iv);
  const floatArr = new Float32Array(embedding);
  const rawBuf = Buffer.from(floatArr.buffer);
  const encrypted = Buffer.concat([cipher.update(rawBuf), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return {
    encryptedEmbedding: encrypted.toString("base64"),
    iv: iv.toString("base64"),
    authTag: authTag.toString("base64"),
  };
}

export function decryptEmbedding(
  encryptedEmbedding: string,
  ivB64: string,
  authTagB64: string
): number[] {
  const decipher = crypto.createDecipheriv(
    ALGO,
    getKey(),
    Buffer.from(ivB64, "base64")
  );
  decipher.setAuthTag(Buffer.from(authTagB64, "base64"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(encryptedEmbedding, "base64")),
    decipher.final(),
  ]);
  const floatArr = new Float32Array(
    decrypted.buffer,
    decrypted.byteOffset,
    decrypted.byteLength / Float32Array.BYTES_PER_ELEMENT
  );
  return Array.from(floatArr);
}
