import type { Ai } from "../ai/ai.ts";
import { isMadeHere, PROVIDERS, type ProviderId } from "../ai/providers.ts";
import type { MediaModel } from "./catalog.ts";
import { CHECKING_PROVIDERS, whyUnchecked } from "./people.ts";
import { MediaKind } from "./request.ts";
import type { Generate } from "./service.ts";

/** `problem`: why not, although there is a key for it. */
type ReadyModel = MediaModel & { ready: boolean; problem?: string };
/** What one person can have made of one kind, at the moment of asking. */
export interface Ready {
  /** Those that work now come first. */
  models: ReadyModel[];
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

const SILENT =
  "The free ElevenLabs plan makes no music. The music that comes with Picassio is free.";
const anyOf = new Intl.ListFormat("en", { type: "disjunction" });
/** The services that make these, such as "fal, OpenAI, or Google Gemini", to add a key for. */
export const makersOf = (models: MediaModel[]) =>
  named(
    [...new Set(models.filter((m) => !m.old).map((m) => m.provider))].filter((p) => !isMadeHere(p)),
  );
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
  connected.add("server-voice");
  const cannotSing = connected.has("elevenlabs") && !(await ai.keys.maySing(ownerId));
  const unchecked = await whyUnchecked(ai, ownerId);
  const isChecked = !unchecked;
  const of = (kind: MediaKind): Ready => {
    const models = generate
      .models(kind)
      .filter((m) => !m.old)
      .map((m) => {
        const isSilent = cannotSing && m.provider === "elevenlabs" && m.kind === "music";
        if (isSilent) return { ...m, ready: false, problem: SILENT };
        return { ...m, ready: connected.has(m.provider) };
      })
      .sort((a, b) => Number(b.ready) - Number(a.ready));
    const isMade = models.some((m) => m.ready);
    if (isMade && isChecked) return { models };
    const makers = [...new Set(models.map((m) => m.provider))].filter((p) => !isMadeHere(p));
    const both = makers.filter((p) => CHECKING_PROVIDERS.includes(p));
    const checkers = named(CHECKING_PROVIDERS);
    const cannot = `Nothing here can make ${MADE[kind]} yet.`;
    if (kind === "music" && cannotSing && !isMade) {
      return { models, problem: SILENT, start: "elevenlabs" };
    }
    if (isMade) {
      const problem = `${cannot} ${unchecked}`;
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

/** Music is chosen here, because the usual choice does not know what a plan allows. */
export const usualFor = ({ models }: Ready, kind: MediaKind) =>
  kind === "music" ? models[0]?.id : undefined;

/** For a model without a key, while others of its kind have one. */
export function noKeyFor(model: ReadyModel, { models }: Ready): string {
  const { label } = PROVIDERS[model.provider];
  const others = models.filter((m) => m.ready).map((m) => m.id);
  if (model.problem) return model.problem;
  return `${model.label} needs a key for ${label}. Add it in Settings, or use what is ready now: ${anyOf.format(others)}.`;
}
