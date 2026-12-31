import { ad } from "./ad.ts";
import { explainer } from "./explainer.ts";
import { facts } from "./facts.ts";
import { photos } from "./photos.ts";
import { story } from "./story.ts";
import { talk } from "./talk.ts";

/** What code can count in the words of a video. Lengths are in words. */
export interface Limits {
  /** Spoken words a minute, the least and the most. Without it nobody writes what is said. */
  pace?: [number, number];
  /** The longest sentence, and the longest first one. */
  sentence: number;
  opening: number;
  /** The longest text on the picture. */
  shown: number;
  /** `given`: only the user's own. `told`: the same if the user told the story. `known`: also what everybody can look up. */
  numbers: "given" | "told" | "known";
  /** Praise and promises have to come from the user too. */
  claims?: boolean;
  /** What is said was recorded, so each sentence must be in the transcript. */
  spoken?: boolean;
}

/** How one kind of video is written: a line to choose it by, the text that is read once it is chosen, and its limits. */
export interface Guide {
  about: string;
  text: string;
  /** Good ways to begin. One of them is named each time, or all videos of a person would begin alike. */
  openings?: string[];
  /** What comes after the opening. The order is drawn too, but `price` always stands before `next`. */
  points?: {
    price: string;
    next: string;
    others: string[];
    /** Openings that are one of the points already, which then does not come again. */
    opened: Record<string, string>;
  };
  limits: Limits;
}

export const GUIDES = { explainer, facts, ad, talk, photos, story } satisfies Record<string, Guide>;
export type Kind = keyof typeof GUIDES;
export const KIND_NAMES = Object.keys(GUIDES) as [Kind, ...Kind[]];

/** True for each kind, so it stands here once. */
const ALWAYS = `FOR EVERY KIND
- Words that the user wrote to be said or shown stay as they are.
- The language and letters of the user, as people talk there. Take no subject and no sentence from the examples above.
- No dash inside a sentence, no emoji, no hashtag, no "it's not just this, it's that", no three short bits in a row for effect.
- If no voice can be made, show the sentences one at a time, in half as many words.

Now write. Then call script with this kind, "said" (one entry a sentence), and "shown" (one entry a text), repair what it finds, and only then make the voice and the pictures.`;

/** What a model reads once it chose the kind. */
export function guideText(kind: Kind, lot: () => number = Math.random): string {
  const { text, openings, points }: Guide = GUIDES[kind];
  const opening = openings?.[Math.floor(lot() * openings.length)];
  return [
    text,
    `THE FIRST LINE belongs to a picture in which something already happens, and says what the picture does not. If it could only be shown as words on a background, write another.${opening ? ` This time, unless ${points ? "it needs something that nobody told you" : "another suits much better"}: ${opening}.` : ""}`,
    points &&
      `THE ORDER THIS TIME, after the first line: ${drawOrder(points, lot)
        .filter((point) => point !== points.opened[opening ?? ""])
        .join(
          ", then ",
        )}. Keep to it, unless the user gave another. Nothing is said twice, also not in other words.`,
    ALWAYS,
  ]
    .filter(Boolean)
    .join("\n\n");
}

function drawOrder({ price, next, others }: NonNullable<Guide["points"]>, lot: () => number) {
  const left = [price, price, ...others];
  const order: string[] = [];
  while (left.length) order.push(...left.splice(Math.floor(lot() * left.length), 1));
  // Both places of the price are drawn alike, and the second one is for what to do next.
  order[order.lastIndexOf(price)] = next;
  return order;
}
