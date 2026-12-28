import { z } from "zod";
import { hearWish, OpeningAsked } from "../opening.ts";
import { sec } from "../time.ts";
import { defineTool } from "./tool.ts";

/** Ways to begin, as what is seen at 0, 1, and 3 seconds. Nobody has measured which one wins, so none is called the best. */
export const OPENINGS = {
  thing: "it is in use, close > it does its job > what is odd about it (facts, ad)",
  result: "the finished thing > somebody touches it > back to the start (how-to, ad)",
  size: "two things together > one dwarfs the other > why (facts, history)",
  impossible: "a normal place with one thing wrong > it moves > somebody reacts (why, what if)",
  moment: "a speaker in the middle of a gesture > the claim lands > the reason begins (talk)",
  caught: "a face in the middle of a deed > is seen > bolts or lies (joke)",
  stake: "a person, a goal, and what is in the way > they start > it goes wrong (story)",
  "step-one": "hands at work > the material changes > what it will be (how-to)",
  "about-to-fail": "a hand at the edge > it slips > cut before the crash (joke, story)",
  mistake: "somebody does it wrong > it hurts > the right way begins (tips)",
  "before-after": "before > one move > after, from the same side (ad, travel, photos)",
  detail: "very close > the camera pulls back > half of it is explained (facts, history)",
  reaction: "a face > it turns > a part of what it sees (story)",
  loss: "one thing is missing > somebody notices > nobody comes (sad)",
  "way-in": "through a door or a window > the place opens > a person in it (travel, footage)",
} as const;
const KINDS = Object.keys(OPENINGS) as [keyof typeof OPENINGS, ...(keyof typeof OPENINGS)[]];

const Opening = z.object({
  kind: z.enum(KINDS),
  who: z.string().min(1).max(200).describe("The one subject: a person, an animal, or a thing"),
  where: z.string().min(1).max(200),
  doing: z.string().min(1).max(300).describe("What it is in the middle of at 0s, then by 1s"),
  camera: z.string().min(1).max(200).describe("How near, from where, and what the camera does"),
  words: z
    .string()
    .max(200)
    .default("")
    .describe("The first sentence that is said, 12 words or fewer. Empty if nobody speaks"),
});
type Opening = z.infer<typeof Opening>;

/** What is written or empty is no subject. */
const NO_SUBJECT =
  /^(an? |the |my |our |your )?(\w+ )?(title|text|words?|headline|logo|background|caption|card|slide|gradient|screen|intro)s?(?=$|[,.:"]| (about|saying|reading|that|over|on|in)\b)/i;
/** Whoever only does this does nothing yet. */
const NOTHING =
  /^(is |are )?(just |only |simply )?(there|stand(s|ing)?|sit(s|ting)?|wait(s|ing)?|appear(s|ing)?|fad(es|ing) in|zoom(s|ing)?( in)?|smil(es|ing)|pos(es|ing))( (there|still|in|at|on) ?[^,.;>]*)?[.]?$/i;
const GREETING =
  /^(hi|hey|hello|welcome|namaste|नमस्ते|in (this|today's) (video|reel|short)|did you know|have you ever)(?![\p{L}\p{M}])/iu;
const MOST_WORDS = 12;

function wrongWith({ who, doing, words }: Opening): string[] {
  const count = words.split(/\s+/).filter(Boolean).length;
  return [
    NO_SUBJECT.test(who.trim()) &&
      `"${who}" is no subject. Name a person, an animal, or a thing that this video is about.`,
    NOTHING.test(doing.trim()) && `"${doing}" is not a deed yet. Begin in the middle of one.`,
    GREETING.test(words.trim()) && "The first sentence is an empty one. Begin with the next.",
    count > MOST_WORDS && `The first sentence has ${count} words. Say it in ${MOST_WORDS}.`,
  ].filter((one) => typeof one === "string");
}

/** For the eyes of whoever made it. What code can see alone, `check_film` asks. */
const TEST = `Answer each with yes or no, for the stills and the first sentence:
- Is there one subject that you can name, large enough to know on a phone at arm's length?
- Is it in the middle of something at 0s, and has it or the view changed by 1s? Moving words and a slow zoom do not count.
- Without sound, would a stranger know what this is about?
- Do the pictures alone raise a question that you can write in one line, and does 2.5s add to it?
- Would this opening be wrong for any other video, and does this video keep what it promises?
One no: film another opening. Never add text to repair it.`;

export const planOpening = defineTool({
  name: "plan_opening",
  title: "Choosing how it opens",
  description: `The first step of every new video, of any kind, before its words, pictures, and plan are made. Think of three different openings as shots, choose the one that a stranger would stop for, and give all three. Not for edits of a video that is there. The kinds, as what is seen at 0s > 1s > 3s:\n${Object.entries(
    OPENINGS,
  )
    .map(([kind, is]) => `${kind}: ${is}`)
    .join("\n")}`,
  input: z.object({
    openings: z.array(Opening).length(3).describe("Of three different kinds"),
    choose: z.number().int().min(1).max(3),
    why: z.string().min(1).max(300).describe("In one line: what makes a stranger stay"),
    opening_asked: OpeningAsked,
  }),
  does: "read",
  async run(session, { openings, choose, opening_asked }) {
    hearWish(session, opening_asked);
    if (session.opensAsAsked)
      return { text: "The user wants it to open on words, so do that. The rest is up to you." };
    const chosen = openings[choose - 1]!;
    const wrong = wrongWith(chosen);
    if (new Set(openings.map(({ kind }) => kind)).size < openings.length)
      wrong.unshift("Two of them are of the same kind. Think of three that differ.");
    if (wrong.length) return { text: `Not yet:\n${wrong.map((one) => `- ${one}`).join("\n")}` };
    return {
      text: `Open with ${choose}, ${chosen.kind}. If the user has to agree to a plan first, this opening is its first line.
Make these first 3 seconds before anything else, alone. Then look at ${[0, 1, 2.5].map((s) => sec(s * 1000)).join(", ")}: a 3D scene with scene_look, anything else with look.
${TEST}
Only then make the rest, so that it answers the question: a part of the answer by 3s, a surprise at 7 to 12s, and an end that leads back to this first picture.`,
      said: `Opens on ${chosen.who}`,
    };
  },
});
