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
  makes: Set<MediaKind>;
  tools: Set<string>;
}
interface Way {
  id: string;
  what: string;
  /** What it would use now, or, if it cannot be done, what is missing. */
  now(now: Now): { yes: string } | { no: string };
}

const named = (files: Asset[]) => {
  const some = files.slice(0, 3).map((a) => `${JSON.stringify(a.name.slice(0, 60))}`);
  return `${some.join(", ")}${files.length > 3 ? ` and ${files.length - 3} more` : ""}`;
};
const videos = ({ files }: Now) => files.filter((a) => a.kind === "video");
const photos = ({ files }: Now) => files.filter((a) => a.kind === "image");
/** A recording that nobody wrote down may have somebody speaking in it. */
const spoken = (now: Now) =>
  now.files.filter(
    (a) => a.kind !== "image" && a.hasAudio && (!a.transcript || a.transcript.words.length > 5),
  );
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
      const some = spoken(now);
      return some.length
        ? {
            yes: some
              .slice(0, 3)
              .map((a) => `${named([a])}${lengthOf(a)}${wordsOf(a)}`)
              .join(", "),
          }
        : { no: "it needs a recording with somebody speaking" };
    },
  },
  {
    id: "shorts",
    what: "several short videos out of a long one, with make_clips",
    now: (now) => {
      const some = spoken(now).filter((a) => a.kind === "video" && (a.durationMs ?? 0) >= LONG_MS);
      return some.length
        ? { yes: `${named(some)}${lengthOf(some[0]!)}` }
        : { no: "it needs a recording of three minutes or more" };
    },
  },
  {
    id: "footage",
    what: "the user's own clips in which nobody has to speak, cut to music",
    now: (now) =>
      videos(now).length ? { yes: named(videos(now)) } : { no: "it needs clips of the user" },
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
    what: "something to sell: the product large, one promise, the price, what to do next",
    now: (now) => {
      const some = [...photos(now), ...videos(now)];
      const from = some.length
        ? `with ${named(some)}`
        : "drawn, because there is no picture of the product";
      return { yes: from };
    },
  },
  {
    id: "explainer",
    what: "why or how something is, drawn with graphics",
    now: (now) => ({ yes: HAS_VOICE(now) }),
  },
  {
    id: "facts",
    what: "a list of facts, tips, or places, drawn with graphics",
    now: (now) => ({ yes: HAS_VOICE(now) }),
  },
  {
    id: "toys",
    what: "a story or a joke acted out by blocky 3D figures, free",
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
  { services, library, options }: EditSession,
  tools: string[],
): Promise<string> {
  const files = library.filter((a) => a.source !== "export" && a.status === "ready");
  const now: Now = {
    files,
    makes: await canMake(services, options.ownerId),
    tools: new Set(tools),
  };
  return WAYS.map((way) => {
    const can = way.now(now);
    return `${way.id}: ${way.what}. ${"yes" in can ? `Possible: ${can.yes}` : `Not now: ${can.no}`}.`;
  }).join("\n");
}

async function canMake({ ai, generate }: Services, ownerId: string): Promise<Set<MediaKind>> {
  const keys = await ai.keys.list(ownerId);
  const connected = new Set<string>(keys.filter((k) => k.saved || k.shared).map((k) => k.id));
  connected.add("server");
  return new Set(generate.models().flatMap((m) => (connected.has(m.provider) ? [m.kind] : [])));
}
