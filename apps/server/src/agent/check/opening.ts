import { type Clip, clipEnd, type ProjectDoc, projectDurationMs } from "@picassio/core";
import { readGraphic } from "@picassio/graphics";
import { animated } from "@picassio/render";
import { sec } from "../time.ts";
import { type Fault, shownClips } from "./faults.ts";
import { OPENING_MS } from "./moments.ts";
import { isOnlyWords } from "./pictures.ts";

/** What is wrong with the first seconds, whatever kind of film it is. Reads only the project, so it is instant. */
export function openingFaults(doc: ProjectDoc): Fault[] {
  const length = projectDurationMs(doc);
  const bare = OPENING_MS.filter((ms) => ms < length && isOnlyWords(doc, ms));
  if (bare.length)
    return [
      {
        atMs: bare[0]!,
        what: `The film opens on words over a background: cover them, and nothing is left at ${bare.map((ms) => `${sec(ms)}s`).join(", ")}.`,
        fix: "Open on the most surprising thing of the film itself, large and already doing something: a real picture or clip of it with find_pictures if you have it, the user's own, or a drawn one with graphic. A few words may stand on it.",
        isSure: true,
      },
    ];
  if (length < SOON_MS) return [];
  if (fadesIn(doc))
    return [
      {
        atMs: 0,
        what: "The film fades in slowly, so its first picture is nearly empty.",
        fix: "Take the transition or the fade off the first clip. Begin inside the deed.",
        isSure: true,
      },
    ];
  if (!somethingHappens(doc))
    return [
      {
        atMs: 0,
        what: "Nothing happens in the first second: a photo stands there, and a slow zoom is not enough.",
        fix: "Open on a clip or a drawing in which its subject does something. With photos only, cut to a second one, closer or from another side, before 1s.",
        isSure: true,
      },
    ];
  return [];
}

/** Only that it opens on words, and in the first second. The rest may still come while a film is being built. */
export const opensOnWords = (doc: ProjectDoc) =>
  [0, SOON_MS].some((ms) => ms < projectDurationMs(doc) && isOnlyWords(doc, ms));

/** By then something has to have happened. */
const SOON_MS = 1000;
/** Before this, a second picture is a flash and not a cut. */
const FLASH_MS = 150;
/** A camera move that is felt: this much of the picture in the first second. */
const FELT = { scale: 0.1, x: 0.08, y: 0.08, rotation: 6 };
/** A shorter fade is over before anybody sees it. */
const QUICK_MS = 250;
/** Graphics that only lay a photo out. The camera goes over it slowly, or not at all. */
const LAID_OUT = ["photo", "callouts", "title", "quote"];

const picturesFrom = (doc: ProjectDoc, untilMs: number) =>
  shownClips(doc).filter((clip) => clip.type !== "text" && clip.startMs < untilMs);

function somethingHappens(doc: ProjectDoc): boolean {
  const there = picturesFrom(doc, SOON_MS);
  // Without a picture there is another fault to tell.
  if (!there.length) return true;
  return there.some((clip) => {
    if (clip.type === "video" || clip.startMs >= FLASH_MS) return true;
    if (clip.type === "graphic")
      return !LAID_OUT.includes(String(readGraphic(clip.graphic)?.template));
    return movesFast(clip);
  });
}

function movesFast(clip: Clip) {
  if (clip.type !== "image") return false;
  const { transform, offsetMs } = clip;
  return Object.entries(FELT).some(([prop, much]) => {
    const [from, to] = [0, SOON_MS].map((ms) =>
      animated(transform, prop as keyof typeof FELT, offsetMs + ms),
    );
    const change = Math.abs(to! - from!);
    return (prop === "scale" ? change / from! : change) >= much;
  });
}

function fadesIn(doc: ProjectDoc): boolean {
  const first = picturesFrom(doc, 1);
  return (
    first.length > 0 &&
    first.every((clip) => {
      if (clip.type === "audio" || clipEnd(clip) < QUICK_MS) return false;
      const { transitionIn, transform, offsetMs } = clip;
      const isFaded = /fade|blur/i.test(transitionIn?.type ?? "");
      return (
        (isFaded && transitionIn!.durationMs > QUICK_MS) ||
        animated(transform, "opacity", offsetMs + QUICK_MS) <
          0.7 * animated(transform, "opacity", offsetMs + SOON_MS)
      );
    })
  );
}
