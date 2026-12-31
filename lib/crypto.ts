import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const VERSION_PREFIX = "v1";

function getEncryptionKey(): Buffer {
  const raw = (process.env.AROADMAP_ENCRYPTION_KEY || process.env.AUTH_SESSION_SECRET || "").trim();
  if (Buffer.byteLength(raw) < 32) {
    throw new Error(
      "AROADMAP_ENCRYPTION_KEY (or AUTH_SESSION_SECRET) of at least 32 bytes is required to encrypt tenant tokens."
    );
  }
  return createHash("sha256").update(raw).digest();
}

export function encryptSecret(plaintext: string): string {
  const key = getEncryptionKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [
    VERSION_PREFIX,
    iv.toString("base64url"),
    tag.toString("base64url"),
    encrypted.toString("base64url"),
  ].join(":");
}

export function decryptSecret(ciphertext: string): string {
  const parts = ciphertext.split(":");
  if (parts.length !== 4 || parts[0] !== VERSION_PREFIX) {
    throw new Error("Unsupported encrypted secret format.");
  }
  const [, ivB64, tagB64, dataB64] = parts;
  const key = getEncryptionKey();
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivB64, "base64url"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64url"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64, "base64url")),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}

export function normalizeGitHubRepo(raw: string): string {
  return (raw || "")
    .trim()
    .replace(/^https?:\/\/(www\.)?github\.com\//i, "")
    .replace(/\.git$/i, "")
    .replace(/^\/+|\/+$/g, "");
}
