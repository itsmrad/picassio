import { SOUNDS } from "@picassio/core";
import { THING_NAMES } from "@picassio/graphics/things";
import { z } from "zod";
import { CutKind } from "../style/fields.ts";
import { Medium, NARRATOR, Recipe, RecipeLook } from "../style/recipe.ts";

/** Characters in one shot. Models that make pictures mix up more than a few. */
export const MOST_SEEN = 4;

export { NARRATOR };

/** Moods of the music that comes with the app. */
export const MOODS = [...new Set(SOUNDS.filter((s) => s.kind === "music").map((s) => s.group))];

/** Enough for a video of this length without paid pictures. A run can set another limit. */
export const defaultBudgetUsd = (durationMs: number) =>
  2 + 0.2 * Math.max(0, Math.ceil(durationMs / 60_000) - 10);

const LONGEST_MS = 30 * 60_000;
const SHORTEST_MS = 10_000;

/** Somebody that the person has described, or has pictures of. */
export const Wanted = z.strictObject({
  words: z.string().trim().max(800).default(""),
  pictures: z.array(z.string().max(64)).max(6).default([]),
});
export type Wanted = z.infer<typeof Wanted>;

/** Makes a video of the same kind as a reference, instead of a narrated one with graphics. */
const Recreate = z.strictObject({
  recipe: Recipe,
  /** Keeps what happens in each shot, and changes only who and where. */
  sameStory: z.boolean().default(false),
  /** Who plays a part instead, by the id in the recipe. */
  cast: z.record(z.string().max(40), Wanted).default({}),
  /** What is made before the person looks and says go on: every picture, one whole shot, or all. */
  first: z.enum(["pictures", "shot", "all"]).default("pictures"),
  /** Its captions, lettering, and music level are used. */
  styleId: z.string().max(64).optional(),
  pictureModel: z.string().max(100).optional(),
  clipModel: z.string().max(100).optional(),
});

const Asked = z.strictObject({
  projectId: z.string().max(64),
  brief: z.string().trim().min(3).max(50_000),
  durationMs: z
    .number()
    .int()
    .min(SHORTEST_MS)
    .max(LONGEST_MS)
    .optional()
    .describe("A minute when left out, or as long as the reference."),
  /** `auto` picks one from the length and from how strong the lead is. */
  mode: z.enum(["auto", "single", "team"]).default("auto"),
  /** False stops after the script, so the person can read and change it. */
  justMakeIt: z.boolean().default(false),
  budgetUsd: z.number().positive().max(1000).optional(),
  /** Two-letter code. */
  language: z.string().min(2).max(10).default("en"),
  theme: z.string().max(40).optional(),
  /** `none` leaves out the narrator: the captions carry the words. */
  voice: z
    .union([
      z.literal("none"),
      z.strictObject({ model: z.string().max(100), voice: z.string().max(100).optional() }),
    ])
    .optional(),
  captions: z.boolean().default(true),
  music: z.boolean().default(true),
  /** Generated pictures and clips cost money, so they are used only when allowed here. */
  media: z.enum(["none", "images", "video"]).default("none"),
  /** Replace the models that the mode would choose. */
  models: z
    .strictObject({ lead: z.string(), scenes: z.string(), reviewer: z.string().nullable() })
    .partial()
    .default({}),
  /** 1 makes the scenes one after another. */
  maxParallel: z.number().int().min(1).max(16).default(8),
  recreate: Recreate.optional(),
});
type Asked = z.infer<typeof Asked>;
const lengthOf = ({ durationMs, recreate }: Asked) =>
  durationMs ??
  (recreate ? Math.min(LONGEST_MS, Math.max(SHORTEST_MS, recreate.recipe.durationMs)) : 60_000);
/** What a person asks for. */
export const StudioRequest = Asked.transform((asked) => ({
  ...asked,
  durationMs: lengthOf(asked),
  budgetUsd: asked.budgetUsd ?? defaultBudgetUsd(lengthOf(asked)),
}));
export type StudioRequest = z.infer<typeof StudioRequest>;

const line = (max: number) => z.string().trim().min(1).max(max);
/** For models: a line that is a few letters too long is not worth writing the script again. */
export const cut = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .transform((text) =>
      text.length > max ? `${text.slice(0, max - 1).replace(/\s+\S*$/, "")}…` : text,
    );
const upTo = <T extends z.ZodType>(count: number, item: T) =>
  z.array(item).transform((items) => items.slice(0, count));

/**
 * Decisions that hold for the whole video. Every scene is made from the same one. Only models read
 * most of it, so the limits are wide: a long description is not worth writing the script again.
 */
export const Bible = z.object({
  /** The one thing a viewer should remember. */
  message: line(600),
  audience: line(600),
  tone: z.array(line(40)).min(1).max(5),
  /** How the story moves from the first scene to the last. */
  arc: line(1500),
  theme: line(40),
  /** People, things, and places that return, described once so that they stay the same. */
  cast: z.array(z.object({ name: line(40), look: line(800) })).max(8),
  /** One thing from the story that returns through the video and changes as the story does. */
  motif: z.string().trim().max(600).default(""),
  /** Claims a person should check. `given` ones come from the brief. */
  facts: z.array(z.object({ text: line(600), given: z.boolean() })).max(60),
  /** Words and claims to keep out. */
  avoid: z.array(line(300)).max(30),
  /** Names the narrator could get wrong, with a spelling that sounds right. */
  say: z.array(z.object({ word: line(40), as: line(80) })).max(20),
  pace: z.enum(["calm", "steady", "fast"]),
  /** The mood of the music. */
  music: z.enum(MOODS).catch("calm"),
});
export type Bible = z.infer<typeof Bible>;

const Said = z.object({
  /** One of the cast, or "narrator". */
  who: z.string().max(40),
  words: line(700),
});
export type Said = z.infer<typeof Said>;

/** What a scene needs besides, when it is a shot of a video made like a reference. */
export const Shot = z.object({
  /** Its length in the reference. Words that take longer make it longer. */
  leastMs: z.number().int().min(1).max(600_000),
  /** The part of the story it belongs to. */
  beat: line(80),
  framing: line(300),
  camera: line(200),
  /** Ids of who is seen. */
  cast: z.array(z.string().max(40)).max(MOST_SEEN),
  place: z.string().max(40).nullable(),
  /** The narration, split by who speaks. */
  says: z.array(Said).max(8),
  /** Lettering that is not a caption. */
  text: z.string().trim().max(120).default(""),
  /** The id of a sound that comes with the app, or a description of one to make. */
  sound: z.string().trim().max(200).default(""),
  into: CutKind,
});
export type Shot = z.infer<typeof Shot>;

const Looks = z.object({
  id: z.string().max(40),
  look: line(800),
});

/** What every shot of such a video shares. */
export const Film = z.object({
  medium: Medium,
  look: RecipeLook,
  cast: z
    .array(
      Looks.extend({
        role: line(120),
        voice: z.string().max(100).optional(),
        /** The person's own, which its picture is made from. */
        pictures: Wanted.shape.pictures,
      }),
    )
    .max(12),
  places: z.array(Looks).max(20),
  narratorVoice: z.string().max(100).optional(),
  /** As fast as in the reference. */
  wordsPerMinute: z.number().min(60).max(300),
});
export type Film = z.infer<typeof Film>;

export const wordsOfAll = (says: Said[]) => says.map((s) => s.words).join(" ");

export const Scene = z.object({
  /** `s01`. Keeps its name when scenes around it are added or removed. */
  id: z.string().regex(/^s\d{2,4}$/),
  chapter: z.number().int().min(0),
  /** Exactly what the narrator says. */
  narration: z.string().trim().max(2000),
  /** The point, short enough to stand on screen by itself. */
  headline: line(60),
  /** What the picture shows. */
  show: line(1000),
  /** Templates that would suit it, best first. */
  templates: z.array(line(40)).min(1).max(3),
  /** Names, numbers, or labels that must be on screen. */
  mustShow: z.array(line(200)).max(6).default([]),
  /** Who makes the picture: our own graphics, or a model that makes pictures or clips. */
  picture: z.enum(["graphic", "image", "video"]).default("graphic"),
  /** The picture grows out of the one before, such as the next step of one diagram. */
  continues: z.boolean().default(false),
  shot: Shot.optional(),
});
export type Scene = z.infer<typeof Scene>;

/** What the lead writes for a scene. */
export const SceneDraft = Scene.omit({ id: true, chapter: true, shot: true }).extend({
  narration: line(700),
  headline: cut(60),
  templates: z
    .array(line(40))
    .min(1)
    .transform((ids) => ids.slice(0, 3)),
  mustShow: upTo(6, line(200)).default([]),
});
export type SceneDraft = z.infer<typeof SceneDraft>;

export const Chapter = z.object({ title: line(60), goal: line(300) });
export type Chapter = z.infer<typeof Chapter>;

export const Plan = z.object({
  /** Goes up with every change, so that a scene knows which version it was made from. */
  version: z.number().int().min(1),
  title: line(100),
  bible: Bible,
  chapters: z.array(Chapter).min(1).max(40),
  scenes: z.array(Scene).min(1).max(400),
  /** Only in a video made like a reference. Then every scene has a `shot`. */
  film: Film.optional(),
});
export type Plan = z.infer<typeof Plan>;

/** Words as they are spoken, see `spokenWords`. Measured in two films with 40 figures each. */
export const WORDS_PER_MINUTE = 160;
/** The picture is there a moment before the narrator speaks, and stays a moment longer. */
export const HEAD_MS = 100;
export const TAIL_MS = 250;
/** Average length of a scene, for estimates. */
const SCENE_MS = 8000;

export const estimateScenes = (durationMs: number) => Math.max(2, Math.ceil(durationMs / SCENE_MS));

/**
 * Words that fill a duration, leaving room for the pauses between scenes.
 * shortcut: one speed for every language, use the voice's own once it has been measured.
 */
export const wordsFor = (durationMs: number) =>
  Math.round(
    ((durationMs - estimateScenes(durationMs) * (HEAD_MS + TAIL_MS)) / 60_000) * WORDS_PER_MINUTE,
  );

const segmenter = new Intl.Segmenter(undefined, { granularity: "word" });
/** Also finds the words of languages that put no spaces between them. */
const wordsIn = (text: string) =>
  [...segmenter.segment(text.toLowerCase())].filter((s) => s.isWordLike).map((s) => s.segment);
export const countWords = (text: string) => wordsIn(text).length;

/** Counts a figure as a narrator says it: "$17,300" takes as long as five words. */
export function spokenWords(text: string): number {
  let extra = 0;
  for (const [, before, digits, after] of text.matchAll(
    /(\p{Sc}?)(\d[\d.,]*\d|\d)(\s?[%\p{Sc}])?/gu,
  )) {
    const said = digits!.replace(/[^1-9]/g, "").length || 1;
    const thousand = /\d[.,]\d{3}/.test(digits!) ? 1 : 0;
    extra += said + thousand + (before || after ? 1 : 0) - 1;
  }
  return countWords(text) + extra;
}
const totalWords = (scenes: Pick<SceneDraft, "narration">[]) =>
  scenes.reduce((sum, s) => sum + spokenWords(s.narration), 0);
/** Compares whole words, so that "AI" is not found in "said". */
const says = (text: string, phrase: string) =>
  ` ${wordsIn(text).join(" ")} `.includes(` ${wordsIn(phrase).join(" ")} `);

export const sceneId = (index: number) => `s${String(index + 1).padStart(2, "0")}`;

/** Scenes that may use the same template before a video looks like a slide show. */
export const mostOfOne = (scenes: number) => Math.max(2, Math.ceil(scenes / 5));

/** Templates that draw a thing in a place. The others draw words, figures, and boxes. */
export const DRAWN = ["travel", "fill", "crowd"];
/** People in a place count as something to look at as well. */
const SHOWS = [...DRAWN, "dialogue"];
/** A video opens on one of these, never on words. */
const OPENS = [...SHOWS, "map"];

/** What a script calls each thing that "travel" draws. A coin may also stand for money. */
const CALLED: Record<(typeof THING_NAMES)[number], RegExp> = {
  snowball: /\bsnowballs?\b/i,
  boulder: /\b(boulder|rock|stone)s?\b/i,
  ball: /\bballs?\b/i,
  coin: /\b(coin|cent|dollar|euro|pound|rupee)s?\b|\b(money|cash|savings)\b|\p{Sc}/iu,
  car: /\bcars?\b/i,
  train: /\b(train|railway|locomotive)s?\b/i,
  ship: /\b(ship|boat|sailboat|yacht)s?\b|\bferr(y|ies)\b/i,
  plane: /\b(plane|airplane|aeroplane|airliner)s?\b|\baircraft\b/i,
  balloon: /\bballoons?\b/i,
};

type Shown = Pick<SceneDraft, "narration" | "headline" | "show" | "mustShow" | "templates">;

/**
 * The things of "travel" that a scene or the motif names, so that a ship never stands for a beach.
 * shortcut: only English names are known, so other languages may use all of them. Add their names
 * when films in them show wrong things.
 */
export function thingsNamed(scene: Shown, motif: string, language: string, note = ""): string[] {
  if (!language.startsWith("en")) return THING_NAMES;
  const { narration, headline, show, mustShow } = scene;
  const text = [narration, headline, show, ...mustShow, motif, note].join("\n");
  return THING_NAMES.filter((name) => CALLED[name].test(text));
}

/** The templates that can draw what a scene is about. */
export function canDraw(scene: Shown, motif: string, language: string, note?: string): string[] {
  if (thingsNamed(scene, motif, language, note).length) return scene.templates;
  const others = scene.templates.filter((t) => t !== "travel");
  return others.length ? others : ["title"];
}

/** From this many scenes on, a video needs something to look at besides words. */
const DRAWN_FROM = 8;

const MAX_SCENE_WORDS = 45;
/** Good scenes have 12 to 30 words. */
const mostScenes = (words: number) => Math.ceil(words / 6) + 2;

/**
 * Why a person must read a script before anything is made from it, even if they did not ask to.
 * Models do not always write what was asked for, and every scene costs money.
 */
export function doubtsAbout(scenes: SceneDraft[], durationMs: number): string | null {
  const wanted = wordsFor(durationMs);
  const total = totalWords(scenes);
  if (Math.abs(total - wanted) > Math.max(15, wanted * 0.3))
    return `The script has ${total} words, and a video of this length needs about ${wanted}. Change it, or continue with this one.`;
  if (scenes.length > mostScenes(wanted))
    return `The script has ${scenes.length} scenes, which is a lot for this length. Change it, or continue with this one.`;
  return null;
}

/** Problems with a script that a program can find. */
export function checkScenes(
  scenes: SceneDraft[],
  options: {
    words: number;
    templates: Set<string>;
    avoid: string[];
    media: StudioRequest["media"];
    /** Not one chapter of a longer video. */
    whole?: boolean;
    /** The first of these scenes is the first of the video. */
    opens?: boolean;
  },
): string[] {
  const problems: string[] = [];
  const total = totalWords(scenes);
  if (Math.abs(total - options.words) > options.words * 0.12) {
    problems.push(
      `The narration has ${total} words in total, with figures counted as they are spoken. Write between ${Math.round(options.words * 0.92)} and ${Math.round(options.words * 1.08)}.`,
    );
  }
  if (scenes.length > mostScenes(options.words))
    problems.push(`There are ${scenes.length} scenes. Give most of them 12 to 30 words.`);
  const most = mostOfOne(scenes.length);
  for (const template of options.templates) {
    const used = scenes.filter((s) => s.templates[0] === template && !s.continues).length;
    if (used > most)
      problems.push(
        `${used} scenes have the template "${template}" first. Give at most ${most} of them that one, and choose what suits the others best.`,
      );
  }
  const drawn = scenes.filter((s) => s.picture !== "graphic" || SHOWS.includes(s.templates[0]!));
  const wanted = Math.floor(scenes.length / DRAWN_FROM);
  const showing = SHOWS.filter((t) => options.templates.has(t));
  if (showing.length && drawn.length < wanted)
    problems.push(
      `Only ${drawn.length} scenes show a thing or a place. Give at least ${wanted} of them ${showing.map((t) => `"${t}"`).join(" or ")} first, where it can draw what the scene names.`,
    );
  const first = scenes[0]!;
  const good = OPENS.filter((t) => options.templates.has(t));
  if (
    options.opens &&
    good.length &&
    first.picture === "graphic" &&
    !good.includes(first.templates[0]!)
  )
    problems.push(
      `Scene 1 opens the video on words. Give it ${good.map((t) => `"${t}"`).join(" or ")} first, and let its subject do something at once.`,
    );
  const shows = (s: SceneDraft) => showing.includes(s.templates[0]!);
  const long = options.whole && scenes.length >= DRAWN_FROM;
  if (long && DRAWN.includes(scenes[0]!.templates[0]!) && !scenes.slice(-2).some(shows))
    problems.push(
      `The first scene shows a thing in a place, and the end does not come back to it. Give one of the last two scenes ${showing.map((t) => `"${t}"`).join(" or ")} first.`,
    );
  const seen = new Map<string, number>();
  for (const [index, scene] of scenes.entries()) {
    const name = `Scene ${index + 1}`;
    const words = countWords(scene.narration);
    if (words > MAX_SCENE_WORDS)
      problems.push(`${name} has ${words} words. Split it: at most ${MAX_SCENE_WORDS} each.`);
    const unknown = scene.templates.filter((t) => !options.templates.has(t));
    if (unknown.length)
      problems.push(`${name} uses a template that does not exist: ${unknown.join(", ")}.`);
    if (!mayUse(options.media, scene.picture))
      problems.push(`${name} asks for "${scene.picture}", which is not allowed. Use "graphic".`);
    for (const word of options.avoid)
      if (says(scene.narration, word))
        problems.push(`${name} says "${word}", which must be avoided.`);
    const same = seen.get(scene.narration.toLowerCase());
    if (same !== undefined) problems.push(`${name} repeats scene ${same + 1}.`);
    seen.set(scene.narration.toLowerCase(), index);
  }
  return problems;
}

export const mayUse = (media: StudioRequest["media"], picture: SceneDraft["picture"]) =>
  picture === "graphic" || media === "video" || (media === "images" && picture === "image");
