import type { Ai } from "../ai/ai.ts";
import { PROVIDERS, type ProviderId } from "../ai/providers.ts";
import type { MediaModel } from "./catalog.ts";
import { CHECKING_PROVIDERS } from "./people.ts";
import { MediaKind } from "./request.ts";
import type { Generate } from "./service.ts";

/** What one person can have made of one kind, at the moment of asking. */
export interface Ready {
  /** Those that work now come first. */
  models: (MediaModel & { ready: boolean })[];
  /** Why nothing of this kind can be made, and the one thing to do about it. */
  problem?: string;
  /** The provider to add a key for first. */
  start?: ProviderId;
}

export const MADE: Record<MediaKind, string> = {
  image: "pictures",
  video: "video clips",
  voice: "voices",
  music: "music",
  sfx: "sound effects",
};

const anyOf = new Intl.ListFormat("en", { type: "disjunction" });
const named = (providers: ProviderId[]) => anyOf.format(providers.map((p) => PROVIDERS[p].label));

/** Never remembered: a key can come or go between two messages. */
export async function whatIsReady(
  { ai, generate }: { ai: Ai; generate: Generate },
  ownerId: string,
): Promise<Record<MediaKind, Ready>> {
  const keys = await ai.keys.list(ownerId);
  const connected = new Set<ProviderId>(keys.filter((k) => k.saved || k.shared).map((k) => k.id));
  // Its models are only offered when it can make them.
  connected.add("server");
  const isChecked =
    CHECKING_PROVIDERS.some((p) => connected.has(p)) || (await generate.checksForFree(ownerId));
  const of = (kind: MediaKind): Ready => {
    const models = generate
      .models(kind)
      .filter((m) => !m.old)
      .map((m) => ({ ...m, ready: connected.has(m.provider) }))
      .sort((a, b) => Number(b.ready) - Number(a.ready));
    const isMade = models.some((m) => m.ready);
    if (isMade && isChecked) return { models };
    const makers = [...new Set(models.map((m) => m.provider))].filter((p) => p !== "server");
    const both = makers.filter((p) => CHECKING_PROVIDERS.includes(p));
    const checkers = named(CHECKING_PROVIDERS);
    const cannot = `Nothing here can make ${MADE[kind]} yet.`;
    if (isMade) {
      const problem = `${cannot} Everything is checked first, so that no real person is imitated. Add a key for ${checkers} in Settings for this check.`;
      return { models, problem, start: CHECKING_PROVIDERS[0] };
    }
    if (isChecked || both.length) {
      const useful = isChecked ? makers : both;
      const problem = `${cannot} Add a key for ${named(useful)} in Settings.`;
      return { models, problem, start: useful[0] };
    }
    const problem = `${cannot} It takes two keys in Settings: one for ${named(makers)}, and one for ${checkers}, which checks that no real person is imitated.`;
    return { models, problem, start: makers[0] };
  };
  return Object.fromEntries(MediaKind.options.map((kind) => [kind, of(kind)])) as Record<
    MediaKind,
    Ready
  >;
}

/** For a model without a key, while others of its kind have one. */
export function noKeyFor(model: MediaModel, { models }: Ready): string {
  const { label } = PROVIDERS[model.provider];
  const others = models.filter((m) => m.ready).map((m) => m.id);
  return `${model.label} needs a key for ${label}. Add it in Settings, or use what is ready now: ${anyOf.format(others)}.`;
}
