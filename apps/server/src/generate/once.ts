import { createHash } from "node:crypto";
import type { Asset, Assets } from "../assets/service.ts";
import { AppError } from "../errors.ts";
import type { Generation, Order } from "./service.ts";

const hash = (text: string) => createHash("sha256").update(text).digest("hex");

/**
 * Starts making something. Sent again with the same key, a request gives the first asset. `asked` is
 * the whole request as it came, so that no other request passes for it.
 */
export async function once(
  assets: Assets,
  { ownerId, key, asked }: { ownerId: string; key?: string; asked: unknown },
  start: (order?: Order) => Promise<Asset>,
): Promise<Asset> {
  if (key === undefined) return start();
  // The key decides the id, so the database refuses a second one.
  const id = `ast_${hash(`generate/${ownerId}/${key}`).slice(0, 24)}`;
  const order = { id, asked: hash(JSON.stringify(asked)) };
  const made = async () => {
    const [asset] = await assets.getMany([id], ownerId);
    if (!asset) return undefined;
    if ((asset.generation as unknown as Generation).asked !== order.asked) {
      throw new AppError(409, "key_used", "This idempotency key belongs to another request.");
    }
    if (asset.deletedAt) {
      throw new AppError(409, "key_used", "What this key made was removed. Send a new key.");
    }
    return asset;
  };
  const earlier = await made();
  if (earlier) return earlier;
  try {
    return await start(order);
  } catch (error) {
    // The same request may have been a moment faster.
    const faster = await made();
    if (faster) return faster;
    throw error;
  }
}

/** The name of a new try. The same key gives the same name, so that a repeated request is known. */
export const tryFor = (assetId: string, ownerId: string, key: string) =>
  `tsk_${hash(`retry/${ownerId}/${assetId}/${key}`).slice(0, 24)}`;
