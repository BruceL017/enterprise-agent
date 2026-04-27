import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const ALGORITHM = "aes-256-gcm";

function keyMaterial() {
  return createHash("sha256").update(process.env.APP_SECRET_KEY ?? "local-dev-insecure-secret").digest();
}

export function encryptSecret(value: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGORITHM, keyMaterial(), iv);
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    algorithm: ALGORITHM,
    iv: iv.toString("base64"),
    ciphertext: ciphertext.toString("base64"),
    tag: tag.toString("base64"),
    keyHint: createHash("sha256").update(value).digest("hex").slice(0, 8)
  };
}

export function decryptSecret(payload: unknown) {
  const parsed = payload as { algorithm?: string; iv?: string; ciphertext?: string; tag?: string };
  if (parsed.algorithm !== ALGORITHM || !parsed.iv || !parsed.ciphertext || !parsed.tag) {
    throw new Error("unsupported encrypted secret payload");
  }
  const decipher = createDecipheriv(ALGORITHM, keyMaterial(), Buffer.from(parsed.iv, "base64"));
  decipher.setAuthTag(Buffer.from(parsed.tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(parsed.ciphertext, "base64")), decipher.final()]).toString("utf8");
}

export function maskSecretHint(keyHint?: string) {
  return keyHint ? `encrypted:${keyHint}` : "not_configured";
}
