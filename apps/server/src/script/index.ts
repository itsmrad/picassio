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
  /** The longest text on the picture, and how many of them there are. */
  shown: number;
  texts?: [number, number];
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
  limits: Limits;
}

export const GUIDES = { explainer, facts, ad, talk, photos, story } satisfies Record<string, Guide>;
export type Kind = keyof typeof GUIDES;
export const KIND_NAMES = Object.keys(GUIDES) as [Kind, ...Kind[]];

/** True for each kind, so it stands here once. */
const ALWAYS = `FOR EVERY KIND
- If the user wrote the words themselves, use them as they are. This guide is for what is missing.
- Write in the language and the letters of the user, as people talk there, not translated.
- Take nothing from the examples above: no subject, no sentence.
- No dash in the middle of a sentence, no emoji, no hashtag. Write numbers that are said as words.
- No "it's not just this, it's that", no three short bits in a row for effect, no question that you answer yourself with one word.
- If no voice can be made, show the sentences instead, one at a time, in half as many words.

Now write. Then call script again with this kind, "said" (one entry for each sentence) and "shown" (one for each text on the picture), repair what it finds, and only then make the voice and the pictures.`;

export const guideText = (kind: Kind) => `${GUIDES[kind].text}\n\n${ALWAYS}`;
