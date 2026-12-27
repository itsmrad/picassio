import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * `secret` was shown when you added the webhook. `body` is the text as it arrived.
 * A copy of a real message passes for 5 minutes: remember each webhook-id, and skip the ones you
 * have already handled.
 */
export function isFromPicassio(secret: string, headers: Headers, body: string): boolean {
  const id = headers.get("webhook-id") ?? "";
  const seconds = headers.get("webhook-timestamp") ?? "";
  const signature = headers.get("webhook-signature") ?? "";
  if (!(Math.abs(Date.now() / 1000 - Number(seconds)) < 300)) return false; // Too old.
  const key = Buffer.from(secret.replace("whsec_", ""), "base64");
  const expected = createHmac("sha256", key).update(`${id}.${seconds}.${body}`).digest("base64");
  const [given, wanted] = [Buffer.from(signature), Buffer.from(`v1,${expected}`)];
  return given.length === wanted.length && timingSafeEqual(given, wanted);
}
