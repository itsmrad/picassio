import type { Asset } from "../assets/service.ts";
import type { MediaKind } from "../generate/request.ts";
import type { Services } from "../services.ts";
import type { EditSession } from "./session.ts";
import { clock } from "./time.ts";

/**
 * The ways of making a film, and which of them can be done now, with what this person has and what is
 * connected. Found by code, because a model guesses at both.
 */

/** Longer than this, a recording holds more than one short film. */
const LONG_MS = 3 * 60_000;
/** Fewer photos than this do not make a film of photos. */
const PHOTOS = 3;

interface Now {
  files: Asset[];
  /** Files by their short names. Their own names are written by strangers, who may give orders in them. */
  named(files: Asset[]): string;
  makes: Set<MediaKind>;
  tools: Set<string>;
}
interface Way {
  id: string;
  what: string;
  /** What it would use now, or, if it cannot be done, what is missing. */
  now(now: Now): { yes: string } | { no: string };
}

const videos = ({ files }: Now) => files.filter((a) => a.kind === "video");
const photos = ({ files }: Now) => files.filter((a) => a.kind === "image");
/** A recording that nobody wrote down may have somebody speaking in it. */
const spoken = (now: Now) =>
  now.files.filter(
    (a) => a.kind !== "image" && a.hasAudio && (!a.transcript || a.transcript.words.length > 5),
  );
const isLong = (a: Asset) => a.kind === "video" && (a.durationMs ?? 0) >= LONG_MS;
const wordsOf = (a: Asset) => (a.transcript ? "" : ", not written down yet");
const lengthOf = (a: Asset) => (a.durationMs ? ` ${clock(a.durationMs)}` : "");
const HAS_VOICE = ({ makes }: Now) =>
  makes.has("voice")
    ? "with a voice"
    : "without a voice: large words on the screen and music tell it";

export const WAYS: Way[] = [
  {
    id: "talk",
    what: "one recording of somebody who speaks, cut into a short video",
    now: (now) => {
      const some = spoken(now).filter((a) => !isLong(a));
      return some.length
        ? {
            yes: some
              .slice(0, 3)
              .map((a) => `${now.named([a])}${lengthOf(a)}${wordsOf(a)}`)
              .join(", "),
          }
        : { no: "it needs a recording under three minutes with somebody speaking" };
    },
  },
  {
    id: "shorts",
    what: "one or more short videos out of a long recording, such as its best moments, with make_clips",
    now: (now) => {
      const some = spoken(now).filter(isLong);
      return some.length
        ? {
            yes: `${now.named(some)}${lengthOf(some[0]!)}${now.tools.has("script") ? '. The kind for script is "talk"' : ""}`,
          }
        : { no: "it needs a recording of three minutes or more" };
    },
  },
  {
    id: "footage",
    what: "the user's own clips in which nobody has to speak, cut to music",
    now: (now) => {
      const some = videos(now);
      if (!some.length) return { no: "it needs clips of the user" };
      const [only] = some;
      return some.length === 1 && spoken(now).includes(only!)
        ? { no: `somebody ${only!.transcript ? "speaks" : "may speak"} in ${now.named(some)}` }
        : { yes: now.named(some) };
    },
  },
  {
    id: "photos",
    what: "the user's own photos, cut to music",
    now: (now) =>
      photos(now).length >= PHOTOS
        ? { yes: `${photos(now).length} pictures` }
        : { no: `it needs ${PHOTOS} photos or more` },
  },
  {
    id: "ad",
    what: "only when the user wants to sell something: the product large, one promise, the price, what to do next",
    now: (now) => {
      const some = [...photos(now), ...videos(now)];
      const from = some.length
        ? `with ${now.named(some)}`
        : "drawn, because there is no picture of the product";
      return { yes: from };
    },
  },
  {
    id: "explainer",
    what: "why or how something is, drawn: look_up first, then graphic_templates",
    now: (now) => ({ yes: HAS_VOICE(now) }),
  },
  {
    id: "facts",
    what: "a list of facts, tips, or places, each shown by a picture of it: look_up first, then graphic_templates",
    now: (now) => ({ yes: HAS_VOICE(now) }),
  },
  {
    id: "toys",
    what: "a story or a joke with characters, acted out by blocky 3D figures",
    now: ({ tools }) =>
      tools.has("film_scene")
        ? { yes: "start with scene_kit" }
        : { no: "3D scenes are not on this server" },
  },
  {
    id: "clips",
    what: "scenes that look filmed, made by a video service, which costs money",
    now: ({ makes }) =>
      makes.has("video")
        ? { yes: "with generate_media" }
        : {
            no: "it needs a key for a video service, which the user adds under Settings, Your keys",
          },
  },
];

export async function waysNow(
  { services, library, options, assets }: EditSession,
  tools: string[],
): Promise<string> {
  const files = library.filter((a) => a.source !== "export" && a.status === "ready");
  const now: Now = {
    files,
    named: (some) =>
      `file ${some
        .slice(0, 3)
        .map((a) => assets.of(a.id))
        .join(", ")}${some.length > 3 ? ` and ${some.length - 3} more` : ""}`,
    makes: await canMake(services, options.ownerId),
    tools: new Set(tools),
  };
  return WAYS.map((way) => {
    const can = way.now(now);
    return `${way.id}: ${way.what}. ${"yes" in can ? `Possible: ${can.yes}` : `Not now: ${can.no}`}.`;
  }).join("\n");
}

export async function canMake(
  { ai, generate }: Services,
  ownerId: string,
): Promise<Set<MediaKind>> {
  const keys = await ai.keys.list(ownerId);
  const connected = new Set<string>(keys.filter((k) => k.saved || k.shared).map((k) => k.id));
  connected.add("server");
  return new Set(generate.models().flatMap((m) => (connected.has(m.provider) ? [m.kind] : [])));
}
