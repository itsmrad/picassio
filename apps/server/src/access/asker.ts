import { and, eq, isNull } from "drizzle-orm";
import { lockOwner, type Tx } from "../db/client.ts";
import { apiKeys, session } from "../db/schema.ts";
import { AppError } from "../errors.ts";

/** Who sent a request: a signed-in person, or a program with one of their API keys. */
export type Asker = { userId: string } & ({ sessionId: string } | { keyId: string });

/**
 * For whatever outlives the request, such as a new key. A request is let in before its body has
 * arrived, and somebody can hold it open until the owner has reset their password. So this asks
 * again, under the lock that the reset takes after it has ended the sessions.
 */
export async function lockAsker(tx: Tx, asker: Asker) {
  await lockOwner(tx, asker.userId);
  const here =
    "sessionId" in asker
      ? await tx.$count(session, eq(session.id, asker.sessionId))
      : await tx.$count(apiKeys, and(eq(apiKeys.id, asker.keyId), isNull(apiKeys.revokedAt)));
  if (!here) throw new AppError(401, "signed_out", "Please sign in.");
}
