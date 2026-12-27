import { z } from "zod";

/** Enough for a video of this length. The person sees it before the start and can change it. */
export const defaultBudgetUsd = (durationMs: number) =>
  2 + 0.2 * Math.max(0, Math.ceil(durationMs / 60_000) - 10);

const Asked = z.strictObject({
  projectId: z.string().max(64),
  brief: z.string().trim().min(3).max(50_000),
  durationMs: z
    .number()
    .int()
    .min(10_000)
    .max(30 * 60_000)
    .default(60_000),
  /** `auto` picks one from the length, the number of scenes, and the budget. */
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
  music: z.boolean().default(false),
  /** Generated pictures and clips cost money, so they are used only when allowed here. */
  media: z.enum(["none", "images", "video"]).default("none"),
  /** Replace the models that the mode would choose. */
  models: z
    .strictObject({ lead: z.string(), scenes: z.string(), reviewer: z.string().nullable() })
    .partial()
    .default({}),
  /** 1 makes the scenes one after another. */
  maxParallel: z.number().int().min(1).max(16).default(8),
});
/** What a person asks for. */
export const StudioRequest = Asked.transform((asked) => ({
  ...asked,
  budgetUsd: asked.budgetUsd ?? defaultBudgetUsd(asked.durationMs),
}));
export type StudioRequest = z.infer<typeof StudioRequest>;

const line = (max: number) => z.string().trim().min(1).max(max);

/** Decisions that hold for the whole video. Every scene is made from the same one. */
export const Bible = z.object({
  /** The one thing a viewer should remember. */
  message: line(300),
  audience: line(200),
  tone: z.array(line(40)).min(1).max(5),
  /** How the story moves from the first scene to the last. */
  arc: line(500),
  theme: line(40),
  /** People, things, and places that return, described once so that they stay the same. */
  cast: z.array(z.object({ name: line(40), look: line(240) })).max(8),
  /** Claims a person should check. `given` ones come from the brief. */
  facts: z.array(z.object({ text: line(300), given: z.boolean() })).max(60),
  /** Words and claims to keep out. */
  avoid: z.array(line(80)).max(20),
  /** Names the narrator could get wrong, with a spelling that sounds right. */
  say: z.array(z.object({ word: line(40), as: line(80) })).max(20),
  pace: z.enum(["calm", "steady", "fast"]),
  /** What the music should feel like. */
  music: line(200),
});
export type Bible = z.infer<typeof Bible>;

/** What the lead writes for a scene. */
export const SceneDraft = z.object({
  /** Exactly what the narrator says. */
  narration: line(700),
  /** The point, short enough to stand on screen by itself. */
  headline: line(60),
  /** What the picture shows. */
  show: line(400),
  /** Templates that would suit it, best first. */
  templates: z.array(line(40)).min(1).max(3),
  /** Names, numbers, or labels that must be on screen. */
  mustShow: z.array(line(80)).max(6).default([]),
  /** Who makes the picture: our own graphics, or a model that makes pictures or clips. */
  picture: z.enum(["graphic", "image", "video"]).default("graphic"),
  /** The picture grows out of the one before, such as the next step of one diagram. */
  continues: z.boolean().default(false),
});
export type SceneDraft = z.infer<typeof SceneDraft>;

export const Scene = SceneDraft.extend({
  /** `s01`. Keeps its name when scenes around it are added or removed. */
  id: z.string().regex(/^s\d{2,4}$/),
  chapter: z.number().int().min(0),
});
export type Scene = z.infer<typeof Scene>;

export const Chapter = z.object({ title: line(60), goal: line(300) });
export type Chapter = z.infer<typeof Chapter>;

export const Plan = z.object({
  /** Goes up with every change, so that a scene knows which version it was made from. */
  version: z.number().int().min(1),
  title: line(100),
  bible: Bible,
  chapters: z.array(Chapter).min(1).max(40),
  scenes: z.array(Scene).min(1).max(400),
});
export type Plan = z.infer<typeof Plan>;

export const WORDS_PER_MINUTE = 150;
/** The picture is there a moment before the narrator speaks, and stays a moment longer. */
export const HEAD_MS = 100;
export const TAIL_MS = 250;
/** Average length of a scene, for estimates. */
const SCENE_MS = 8000;

export const estimateScenes = (durationMs: number) => Math.max(2, Math.ceil(durationMs / SCENE_MS));

/** Words that fill a duration, leaving room for the pauses between scenes. */
export const wordsFor = (durationMs: number, wordsPerMinute = WORDS_PER_MINUTE) =>
  Math.round(
    ((durationMs - estimateScenes(durationMs) * (HEAD_MS + TAIL_MS)) / 60_000) * wordsPerMinute,
  );

export const countWords = (text: string) => text.split(/\s+/).filter(Boolean).length;

export const sceneId = (index: number) => `s${String(index + 1).padStart(2, "0")}`;

const MAX_SCENE_WORDS = 45;

/** Problems with a script that a program can find. */
export function checkScenes(
  scenes: SceneDraft[],
  options: {
    words: number;
    templates: Set<string>;
    avoid: string[];
    media: StudioRequest["media"];
  },
): string[] {
  const problems: string[] = [];
  const total = scenes.reduce((sum, s) => sum + countWords(s.narration), 0);
  if (Math.abs(total - options.words) > options.words * 0.12) {
    problems.push(
      `The narration has ${total} words in total. Write between ${Math.round(options.words * 0.92)} and ${Math.round(options.words * 1.08)}.`,
    );
  }
  const most = Math.max(3, Math.ceil(scenes.length * 0.35));
  for (const template of options.templates) {
    const used = scenes.filter((s) => s.templates[0] === template && !s.continues).length;
    if (used > most)
      problems.push(
        `${used} scenes have the template "${template}" first. Give at most ${most} of them that one, and choose what suits the others best.`,
      );
  }
  const seen = new Map<string, number>();
  for (const [index, scene] of scenes.entries()) {
    const name = `Scene ${index + 1}`;
    const words = countWords(scene.narration);
    if (words > MAX_SCENE_WORDS)
      problems.push(`${name} has ${words} words. Split it: at most ${MAX_SCENE_WORDS} each.`);
    const unknown = scene.templates.filter((t) => !options.templates.has(t));
    if (unknown.length)
      problems.push(`${name} uses a template that does not exist: ${unknown.join(", ")}.`);
    if (scene.picture !== "graphic" && !allowed(options.media, scene.picture))
      problems.push(`${name} asks for "${scene.picture}", which is not allowed. Use "graphic".`);
    for (const word of options.avoid)
      if (scene.narration.toLowerCase().includes(word.toLowerCase()))
        problems.push(`${name} says "${word}", which must be avoided.`);
    const same = seen.get(scene.narration.toLowerCase());
    if (same !== undefined) problems.push(`${name} repeats scene ${same + 1}.`);
    seen.set(scene.narration.toLowerCase(), index);
    const run = scenes.slice(Math.max(0, index - 2), index + 1);
    if (run.length === 3 && !scene.continues && new Set(run.map((s) => s.templates[0])).size === 1)
      problems.push(
        `${name} is the third in a row with the template "${scene.templates[0]}". Use another.`,
      );
  }
  return problems;
}

const allowed = (media: StudioRequest["media"], picture: SceneDraft["picture"]) =>
  media === "video" || (media === "images" && picture === "image");
