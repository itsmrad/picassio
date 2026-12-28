import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const IV_BYTES = 12;
const TAG_BYTES = 16;

/**
 * Encrypts a secret with AES-256-GCM. `boundTo` names its owner and use: the result cannot be
 * opened with any other, so a row copied to another account is worthless.
 */
export function seal(secret: string, encryptionKey: string, boundTo: string[]): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", Buffer.from(encryptionKey, "base64"), iv);
  cipher.setAAD(Buffer.from(JSON.stringify(boundTo)));
  const body = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  return `v1.${Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64")}`;
}

/** Throws if the text was changed, or belongs to someone or something else. */
export function open(sealed: string, encryptionKey: string, boundTo: string[]): string {
  const data = Buffer.from(sealed.replace(/^v1\./, ""), "base64");
  const iv = data.subarray(0, IV_BYTES);
  const decipher = createDecipheriv("aes-256-gcm", Buffer.from(encryptionKey, "base64"), iv, {
    authTagLength: TAG_BYTES,
  });
  decipher.setAAD(Buffer.from(JSON.stringify(boundTo)));
  decipher.setAuthTag(data.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
  const body = data.subarray(IV_BYTES + TAG_BYTES);
  return Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8");
}
