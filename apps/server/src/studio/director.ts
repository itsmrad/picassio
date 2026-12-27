import { z } from "zod";
import { type Answer, ask, type Question } from "./ask.ts";
import {
  Bible,
  Chapter,
  checkScenes,
  countWords,
  Plan,
  type Scene,
  SceneDraft,
  type StudioRequest,
  sceneId,
  wordsFor,
} from "./plan.ts";

/** What the lead may choose from. */
export interface Menu {
  /** One line for each template. */
  templates: string;
  templateIds: Set<string>;
  themes: string;
  themeNames: Set<string>;
}

/** Longer scripts are outlined first and then written chapter by chapter. */
export const CHAPTER_WORDS = 800;

const RULES = `You are the lead of a small video studio. You turn a brief into a script and a list of scenes. Other people then draw the scenes from your list, a few each, without seeing the rest. A narrator reads your words aloud, and the pictures are timed to them.

# The script
- Write for the ear: short sentences, everyday words, one voice from the first line to the last. Speak to one viewer.
- Open with the most interesting true thing you have: a surprise, a question, or a consequence. Never open with a greeting, "in this video", or "have you ever wondered".
- Each scene makes one point and hands over to the next. Raise a question before you answer it. Come back at the end to how you opened.
- Prefer a concrete example, a comparison, or a number to a general statement. If you are not sure that a fact is true, leave it out.
- Cut filler: "let's dive in", "it's important to note", "game-changer", "in today's world", "not just X, but Y". No lists of three out of habit.
- Write numbers and names the way they should appear on screen: "7%", "$1,000", "Marie Curie".
- Do what the brief says. If it gives exact words, facts, an order, or things to avoid, follow them to the letter.

# The scenes
- A scene is 5 to 12 seconds, about 12 to 30 words. Vary the length: a short line lands harder after a long one.
- "show" says what the picture does while the words are spoken: what appears, what it is compared with, what changes. Pictures carry what words cannot: size, order, cause, place, a face. They never repeat the sentence as text.
- "templates" are the ones that could draw it, best first. Choose by what the scene has to explain. Do not use the same one three times in a row, and return to a picture when the script returns to its idea.
- "headline" is the point of the scene in at most 8 words, good enough to stand on screen alone.
- "mustShow" has the names, numbers, and labels that must be readable on screen, spelled as in the narration.
- "continues" is true only when this picture is the last one with something added.

# The bible
It is all that the people who draw will know about the whole video. Say what the viewer should remember, the tone, the arc, and how recurring people and things look: colours, shape, clothes. List every factual claim in the script under "facts", with "given": true if it comes from the brief. Under "say", spell out only names that a narrator would get wrong.

Answer with one JSON object and nothing else.`;

const BIBLE_SHAPE = `"bible": {"message": "", "audience": "", "tone": [""], "arc": "", "theme": "one of the themes", "cast": [{"name": "", "look": ""}], "facts": [{"text": "", "given": true}], "avoid": [""], "say": [{"word": "", "as": ""}], "pace": "calm | steady | fast", "music": ""}`;
const SCENE_SHAPE = `{"narration": "", "headline": "", "show": "", "templates": [""], "mustShow": [""], "picture": "graphic", "continues": false}`;

const describeMenu = (menu: Menu) => `# Templates\n${menu.templates}\n\n# Themes\n${menu.themes}`;

const describeRequest = (request: StudioRequest, canvas: { width: number; height: number }) => {
  const seconds = Math.round(request.durationMs / 1000);
  return [
    `# Brief\n${request.brief}`,
    `# Format\n${canvas.width}x${canvas.height}, ${seconds} seconds, narrated in the language "${request.language}".`,
    request.theme && `Use the theme "${request.theme}".`,
    request.media !== "none" &&
      `A scene may have "picture": ${request.media === "video" ? '"image" or "video"' : '"image"'} instead of "graphic", which has a model make a photograph${request.media === "video" ? " or a clip" : ""}. It costs money, so use it for at most one scene in five, where a real place, person, or texture matters.`,
  ]
    .filter(Boolean)
    .join("\n\n");
};

const title = Plan.shape.title;
const Whole = z.object({
  title,
  bible: Bible,
  chapters: z
    .array(Chapter.extend({ scenes: z.array(SceneDraft).min(1) }))
    .min(1)
    .max(12),
});
export const Outline = z.object({
  title,
  bible: Bible,
  chapters: z
    .array(
      Chapter.extend({
        words: z.number().int().min(60).max(1500),
        points: z.array(z.string().min(1).max(300)).min(1).max(12),
      }),
    )
    .min(2)
    .max(30),
});
export type Outline = z.infer<typeof Outline>;

const CHANGES = `Return only what changes, as
{"changes": [{"scene": 4, "narration": "..."}, {"after": 6, ${SCENE_SHAPE.slice(1)}, {"scene": 9, "remove": true}]}
Name a scene by its number in your last answer, and give only the fields that are different. "after" adds a new scene.`;

/** Puts changes into a list of scenes. They name scenes by their number before any change. */
export function changeScenes(scenes: SceneDraft[], part: unknown): unknown[] {
  const { changes = [] } = part as { changes?: Record<string, unknown>[] };
  return scenes.flatMap((scene, index) => {
    const mine = changes.filter((c) => c.scene === index + 1);
    const added = changes.filter((c) => c.after === index + 1);
    const kept = mine.some((c) => c.remove) ? [] : [Object.assign({ ...scene }, ...mine)];
    return [...kept, ...added];
  });
}

interface Direction extends Pick<Question<unknown>, "ai" | "spend" | "model" | "signal"> {
  menu: Menu;
  request: StudioRequest;
  canvas: { width: number; height: number };
}

export const needsOutline = (request: StudioRequest) =>
  wordsFor(request.durationMs) > CHAPTER_WORDS;

const common = ({ ai, spend, model, signal, menu, request, canvas }: Direction) => ({
  ai,
  spend,
  model,
  signal,
  effort: "medium" as const,
  rules: `${RULES}\n\n${describeMenu(menu)}`,
  context: describeRequest(request, canvas),
});

const checkBible = ({ theme }: Bible, menu: Menu) =>
  menu.themeNames.has(theme) ? [] : [`There is no theme "${theme}".`];

/** Writes the bible, the script, and the scenes of a short video in one go. */
export async function writePlan(direction: Direction): Promise<{ plan: Plan; tries: string[][] }> {
  const { menu, request } = direction;
  const words = wordsFor(request.durationMs);
  const answer = await ask({
    ...common(direction),
    request: `Write the whole video: about ${words} words of narration. Use one chapter unless the brief asks for more.\n\nShape:\n{"title": "", ${BIBLE_SHAPE}, "chapters": [{"title": "", "goal": "", "scenes": [${SCENE_SHAPE}]}]}`,
    schema: Whole,
    check: ({ bible, chapters }) => [
      ...checkBible(bible, menu),
      ...checkScenes(
        chapters.flatMap((c) => c.scenes),
        { words, templates: menu.templateIds, avoid: bible.avoid, media: request.media },
      ),
    ],
    again: CHANGES,
    merge: mergeWhole,
    maxOutputTokens: 24_000,
  });
  const { title, bible, chapters } = usable(answer);
  const plan = assemblePlan(
    title,
    clean(bible, menu),
    chapters,
    chapters.map((c) => c.scenes),
    menu,
  );
  return { plan, tries: answer.tries };
}

function mergeWhole(before: z.infer<typeof Whole>, part: unknown): unknown {
  const whole = part as Partial<typeof before>;
  if (whole.chapters) return part;
  let from = 0;
  const { changes = [] } = part as { changes?: { scene?: number; after?: number }[] };
  const chapters = before.chapters.map((chapter) => {
    const start = from;
    from += chapter.scenes.length;
    const mine = changes.map((c) => ({
      ...c,
      ...(c.scene !== undefined && { scene: c.scene - start }),
      ...(c.after !== undefined && { after: c.after - start }),
    }));
    return { ...chapter, scenes: changeScenes(chapter.scenes, { changes: mine }) };
  });
  return { ...before, bible: { ...before.bible, ...whole.bible }, chapters };
}

/** Plans a long video: what each chapter covers and how long it is. */
export async function writeOutline(direction: Direction): Promise<Outline> {
  const { menu, request } = direction;
  const words = wordsFor(request.durationMs);
  const answer = await ask({
    ...common(direction),
    request: `This video is long, so plan its chapters first. You will write them one by one afterwards. It needs about ${words} words of narration in total; share them out by how much each chapter has to say, 250 to 900 words each. No chapter repeats another's points. Each ends on something that makes the viewer want the next one.\n\nShape:\n{"title": "", ${BIBLE_SHAPE}, "chapters": [{"title": "", "goal": "", "words": 0, "points": [""]}]}`,
    schema: Outline,
    check: ({ bible, chapters }) => {
      const total = chapters.reduce((sum, c) => sum + c.words, 0);
      return [
        ...checkBible(bible, menu),
        ...(Math.abs(total - words) > words * 0.08
          ? [`The chapters add up to ${total} words. They must add up to about ${words}.`]
          : []),
      ];
    },
    maxOutputTokens: 16_000,
  });
  const outline = usable(answer);
  return { ...outline, bible: clean(outline.bible, menu) };
}

/** Writes one chapter, having read everything before it, so that the voice and story carry on. */
export async function writeChapter(
  direction: Direction,
  outline: Outline,
  index: number,
  earlier: SceneDraft[][],
): Promise<{ scenes: SceneDraft[]; tries: string[][] }> {
  const { menu, request } = direction;
  const chapter = outline.chapters[index]!;
  const base = common(direction);
  const written = earlier
    .map(
      (scenes, i) =>
        `## ${outline.chapters[i]!.title}\n${scenes.map((s) => s.narration).join(" ")}`,
    )
    .join("\n\n");
  const last = index === outline.chapters.length - 1;
  const answer = await ask({
    ...base,
    context: `${base.context}\n\n# Your plan\n${JSON.stringify(outline)}`,
    request: [
      written && `# Script so far\n${written}`,
      `Write chapter ${index + 1}, "${chapter.title}": about ${chapter.words} words. ${last ? "It ends the video." : "Do not end the video or sum it up; more chapters follow."} Do not say again what earlier chapters said, except to build on it.`,
      `Shape:\n{"scenes": [${SCENE_SHAPE}]}`,
    ]
      .filter(Boolean)
      .join("\n\n"),
    schema: z.object({ scenes: z.array(SceneDraft).min(1).max(120) }),
    check: ({ scenes }) =>
      checkScenes(scenes, {
        words: chapter.words,
        templates: menu.templateIds,
        avoid: outline.bible.avoid,
        media: request.media,
      }),
    again: CHANGES,
    merge: (before, part) =>
      (part as { scenes?: unknown }).scenes ? part : { scenes: changeScenes(before.scenes, part) },
    maxOutputTokens: 24_000,
  });
  return { scenes: usable(answer).scenes, tries: answer.tries };
}

export function assemblePlan(
  title: string,
  bible: Bible,
  chapters: Chapter[],
  scenes: SceneDraft[][],
  menu: Menu,
): Plan {
  let count = 0;
  const numbered: Scene[] = scenes.flatMap((drafts, chapter) =>
    drafts.map((draft) => {
      const known = draft.templates.filter((t) => menu.templateIds.has(t));
      return {
        ...draft,
        templates: known.length ? known : [[...menu.templateIds][0]!],
        id: sceneId(count++),
        chapter,
      };
    }),
  );
  return {
    version: 1,
    title,
    bible,
    chapters: chapters.map(({ title, goal }) => ({ title, goal })),
    scenes: numbered,
  };
}

export const planWords = (plan: Pick<Plan, "scenes">) =>
  plan.scenes.reduce((sum, s) => sum + countWords(s.narration), 0);

const clean = (bible: Bible, menu: Menu): Bible =>
  menu.themeNames.has(bible.theme) ? bible : { ...bible, theme: [...menu.themeNames][0]! };

function usable<T>({ value }: Answer<T>): T {
  if (value) return value;
  // Thrown as an ordinary error, so the queue asks again from the start.
  throw new Error("The model did not write a usable script.");
}
