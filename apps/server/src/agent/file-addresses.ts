import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, isNotNull, lte } from "drizzle-orm";
import { apiKeys, fileAddresses } from "../db/schema.ts";
import { AppError } from "../errors.ts";
import type { Services } from "../services.ts";

/** Under `/mcp`, so that whatever stands in front of this server lets it through already. */
export const FILES_AT = "/mcp/files";
export const MINUTES = 15;
/** shortcut: it comes in one request, which Node ends after 5 minutes. Take parts for larger files. */
export const MOST_BYTES = 1024 ** 3;

type Address = typeof fileAddresses.$inferSelect;
type What = { takes: NonNullable<Address["takes"]> } | { gives: string };
type Needs = Pick<Services, "access" | "config" | "database">;

const hashOf = (secret: string) => createHash("sha256").update(secret).digest("hex");

/**
 * Makes an address for one file, for a program whose model may not see the API key. Whoever has the
 * address can use it, so it works once, for a few minutes, and only as long as the key does.
 */
export async function makeAddress(
  { config, database }: Pick<Services, "config" | "database">,
  { keyId, projectId, ...what }: { keyId: string; projectId: string } & What,
): Promise<string> {
  const { db } = database;
  await db.delete(fileAddresses).where(lte(fileAddresses.expiresAt, new Date()));
  const secret = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + MINUTES * 60_000);
  await db
    .insert(fileAddresses)
    .values({ hash: hashOf(secret), keyId, projectId, expiresAt, ...what });
  return new URL(`${FILES_AT}/${secret}`, config.APP_URL).href;
}

/** Uses an address up, and says for whom and what it was made. */
export async function useAddress(
  { access, database }: Needs,
  secret: string,
  way: "takes" | "gives",
) {
  // Deleted in the same step, so only one of two requests at once gets it.
  const [address] = await database.db
    .delete(fileAddresses)
    .where(
      and(
        eq(fileAddresses.hash, hashOf(secret)),
        gt(fileAddresses.expiresAt, new Date()),
        isNotNull(fileAddresses[way]),
      ),
    )
    .returning();
  const isGood = address && (await access.allows(address.keyId, way === "takes" ? "edit" : "read"));
  if (!isGood) {
    const text = `This address does not work. Each one works once, for ${MINUTES} minutes. Ask for a new one.`;
    throw new AppError(404, "address_used", text);
  }
  const [key] = await database.db
    .select({ ownerId: apiKeys.ownerId })
    .from(apiKeys)
    .where(eq(apiKeys.id, address.keyId));
  return { ...address, ownerId: key!.ownerId };
}
