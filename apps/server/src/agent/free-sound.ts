import { setTimeout as sleep } from "node:timers/promises";
import type { Asset } from "../assets/service.ts";
import { AppError } from "../errors.ts";
import type { StockItem } from "../stock/sources.ts";
import { isNoisy } from "./level.ts";
import type { EditSession } from "./session.ts";
import { ASK_EVERY_MS, patienceMs } from "./tools/waiting.ts";

/** Sounds from the free sources on the internet, found for one video. The app brings none of its own. */

/** How long a file is that can be used as this, in milliseconds. */
const LENGTHS = {
  music: [20_000, 600_000],
  effect: [100, 30_000],
  place: [8000, 600_000],
} as const;
export type SoundKind = keyof typeof LENGTHS;

/** Of so many of the best results, one is taken by chance: two people never have to get the same. */
const GOOD_ONES = 8;
/** Below this, a sound that asks for a credit is as good as one that does not. */
const ENOUGH_WITHOUT_CREDIT = 3;
/** Some files are gone, or are not what their page says. */
const TRIES = 3;

const needsCredit = ({ license }: StockItem) => license.startsWith("CC BY");

/** Best first, without those that were in the project before, so that a new try brings another. */
export function thoseThatFit(items: StockItem[], kind: SoundKind, had: Set<string>): StockItem[] {
  const [least, most] = LENGTHS[kind];
  const fit = items.filter(
    ({ id, durationMs }) => durationMs && durationMs >= least && durationMs <= most && !had.has(id),
  );
  const free = fit.filter((item) => !needsCredit(item));
  return (free.length < ENOUGH_WITHOUT_CREDIT ? fit : free).slice(0, GOOD_ONES);
}

/** Copies a sound into the project that fits these words, and waits until it can be used. */
export async function fetchSound(
  session: EditSession,
  words: string,
  kind: SoundKind,
  signal: AbortSignal,
): Promise<{ asset: Asset; credit: string }> {
  const { services, options } = session;
  const { ownerId, projectId } = options;
  const until = Date.now() + patienceMs(options);
  const { items } = await services.stock
    .search(ownerId, { query: words, kind: "audio" })
    .catch(refuseKindly);
  const had = new Set(session.library.flatMap(({ attribution }) => attribution?.id ?? []));
  const left = thoseThatFit(items, kind, had);
  for (let tries = 0; left.length && tries < TRIES; tries++) {
    const [item] = left.splice(Math.floor(Math.random() * left.length), 1);
    const { source, id } = item!;
    const { id: assetId } = await services.stock.add(ownerId, {
      ...{ source, id, kind: "audio", projectId },
    });
    const asset = await whenReady(session, assetId, until, signal);
    if (!asset) continue;
    if (kind !== "music" || !(await isNoisy(session, asset, signal))) {
      return { asset, credit: creditOf(item!) };
    }
    await services.assets.remove(assetId, ownerId);
    await session.reloadFiles();
  }
  const text = `No free sound fits "${words}". Try once more with fewer or other words. If nothing fits then, leave it out and tell the user in one line: silence is better than a wrong sound.`;
  throw new AppError(404, "not_found", text);
}

/** A new file of the project, once it can be used, or nothing when it cannot. */
export async function whenReady(
  session: EditSession,
  assetId: string,
  until: number,
  signal: AbortSignal,
): Promise<Asset | undefined> {
  for (;;) {
    await session.reloadFiles();
    const asset = session.library.find((a) => a.id === assetId);
    if (asset?.status === "ready") return asset;
    if (asset?.status !== "processing") return undefined;
    if (Date.now() > until) {
      const text = "The sound is still on its way. Wait for it with progress, then try again.";
      throw new AppError(503, "still_loading", text);
    }
    await sleep(ASK_EVERY_MS, undefined, { signal });
  }
}

const creditOf = (item: StockItem) =>
  needsCredit(item)
    ? ` Its licence, ${item.license}, asks for a credit. Give the user this line to publish with the video: "${item.title}" by ${item.author}, ${item.license}, ${item.sourceUrl}`
    : "";

function refuseKindly(error: unknown): never {
  if (!(error instanceof AppError) || !["unavailable", "rate_limit"].includes(error.code))
    throw error;
  const why =
    error.code === "rate_limit"
      ? "The free search for sounds takes no more questions today"
      : "The free search for sounds cannot be reached";
  const text = `${why}, so nothing was added. Do not take another sound instead. Tell the user that this sound is missing, and that they can upload one of their own.`;
  throw new AppError(error.status, error.code, text);
}
