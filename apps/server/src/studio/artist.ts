import { setImmediate } from "node:timers/promises";
import {
  describeTemplates,
  EDITION,
  type GraphicSpec,
  lintGraphic,
  parseGraphic,
  type SpokenWord,
  TEMPLATES,
  type ThemeRef,
  timeToNarration,
} from "@picassio/graphics";
import { z } from "zod";
import { ask, type Question } from "./ask.ts";
import {
  chartProblems,
  cueOnFigure,
  hiddenFigures,
  inventedFigures,
  misspelledNames,
  otherFigure,
  plain,
  repeatsNarration,
  shows,
  thinProblems,
} from "./facts.ts";
import { fillEarly, keepWithVoice, longestEmptyMs } from "./pace.ts";
import { canDraw, DRAWN, mostOfOne, type Plan, type Scene, thingsNamed } from "./plan.ts";
import { appErrorIn } from "./runs.ts";
import { inSaidSize, tidy } from "./tidy.ts";

/** When things are said in a scene, from the start of its clip. */
export interface Timing {
  words: SpokenWord[];
  durationMs: number;
}

export interface Drawn {
  scene: string;
  graphic: GraphicSpec;
  /** For a scene whose picture is made by a model. The graphic is there in case that fails. */
  prompt?: string;
  /** Who got it right: the first try, a repair, the strong model, or nobody. */
  by: "first" | "repair" | "strong" | "fallback";
  /** Small problems that were left, for the reviewer. */
  problems: string[];
}

export interface Drawing extends Pick<Question<unknown>, "ai" | "spend" | "model" | "signal"> {
  /** Asked when `model` cannot get a scene right. */
  strong: string;
  plan: Plan;
  brief: string;
  language: string;
  theme: ThemeRef;
  canvas: { width: number; height: number };
  captions: boolean;
  timings: Map<string, Timing>;
  /** Scenes drawn before these, so that they are not repeated. */
  earlier: Drawn[];
  /** What to change, for scenes that are drawn again. */
  notes?: Record<string, string>;
}

const RULES = `You make the pictures for a narrated video. The script is finished and will be read aloud. For each scene you are given, choose a template and fill in its content. Code draws it, in time with the narrator.

- Do what "Show" asks for, as closely as a template can. Use the first suggested template. The others are for when it cannot hold what the scene needs: other people draw the scenes around yours, and the same picture twice in a row bores the viewer.
- Use a template for what it means: "compare" for the same questions asked of two things, "process" when each step leads to the next, "causes" when the parts make the result. One figure is a "number", and one idea is a "title".
- A drawn thing stands only for itself: a ship is never a beach, and a ball is never seaweed. When no template draws what the scene names, explain it with words, figures, or boxes, and leave the drawing out.
- The bible and "Show" are notes for you. Never put on screen what a colour means, how something is drawn, or what the camera does.
- The viewer hears the narration, so the screen must not repeat it. Put labels, names, figures, and short phrases on screen that add to what is said. Each must be clear to someone who reads only the screen. Fewer words are better.
- Only a "sentence" shows the narrator's own words. Copy them letter for letter, at most six words in a line, from the part of the narration that matters most. Let a line keep words of the line before.
- Numbers and names come from the script, written exactly the same way. Never make up a figure, a date, or a label for something the script does not mention. A chart holds only figures that the narration or the brief gives. If one is missing, use a template that needs none. Never draw an example curve. "source" names where the figures were published, as the script says it; leave it out otherwise.
- The parts of a "share" add up to the whole, so the whole is never one of them. The notes of a "trend" belong to its first line.
- In a "compare", every row tells the viewer something that the two names at the top do not. Leave out a row that has nothing true to say about one side.
- A label says what a figure is, for someone who has not heard the narrator: "Growth on $17,300", and never "$17,300" as the name of a bar worth $1,200. The title says what is measured.
- A figure stands on screen while the narrator says it. A "number" shows a figure from the narration of its own scene. When that figure comes late in the scene, give the "number" a "context", which stands there first.
- The "label" of a "number" is read right after its figure: "$18,000" and then "or more, in one year", never "more than, in one year".
- An item with a "value" shows that figure by itself. Its label never says it again: "Paid in", and never "Paid in: $12,000".
- A list of phrases needs punctuation to be read as phrases: "Let go."
- Everything listed under "Must be on screen" must be there.
- "cue" is 1 to 6 words copied from the narration of that same scene, letter for letter. Items appear in the order of their cues, so the cues must follow the order of the narration. Use the words with which the narrator reaches the item.
- Two scenes never share a heading. When a scene "continues" the one before, keep its template, its heading, and its items, and add to them.
- Leave "image" out: there are no photos.
- When the bible has a "motif", show it wherever the scene allows, as it is at that point of the story.
- People and things that return look as the bible says. They move the same way in every scene: a hill that goes down once goes down each time.

Answer with one JSON object and nothing else.`;

/** The same for every call, so that a provider can cache it. */
let rules: string | undefined;

function contextOf({ plan, theme, brief }: Drawing): string {
  const { bible, title, scenes, chapters } = plan;
  const script = scenes.map((s) => `${s.id}: ${s.narration}`).join("\n");
  const themeName = typeof theme === "string" ? theme : theme.name;
  return [
    `# Video\n${title}\nTheme: "${themeName}"`,
    `# Bible\n${JSON.stringify({ ...bible, theme: undefined, say: undefined, music: undefined })}`,
    chapters.length > 1 && `# Chapters\n${chapters.map((c) => c.title).join(" / ")}`,
    `# Whole script\n${script}`,
    // The brief can be long, and the lead has already read it.
    `# What was asked for\n${brief.slice(0, 1500)}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

const drawnBy = (scene: Scene, { plan, language, notes }: Drawing) =>
  canDraw(scene, plan.bible.motif, language, notes?.[scene.id]);

function describeScene(scene: Scene, drawing: Drawing): string {
  const { timings, plan, notes } = drawing;
  const seconds = (timings.get(scene.id)!.durationMs / 1000).toFixed(1);
  const before = plan.scenes[plan.scenes.indexOf(scene) - 1];
  return [
    `## ${scene.id}, ${seconds} seconds`,
    `Narration: ${scene.narration}`,
    `Point: ${scene.headline}`,
    `Show: ${scene.show}`,
    `Suggested templates: ${drawnBy(scene, drawing).join(", ")}`,
    scene.mustShow.length && `Must be on screen: ${scene.mustShow.join("; ")}`,
    scene.continues && before && `Continues ${before.id}.`,
    scene.picture !== "graphic" &&
      `Also write "prompt": what a photographer would capture for this scene, in one or two sentences, with subject, place, light, and framing, and no text in the picture. The graphic is used if the picture cannot be made.`,
    notes?.[scene.id] && `Change this: ${notes[scene.id]}`,
  ]
    .filter(Boolean)
    .join("\n");
}

const AnsweredScene = z.looseObject({
  id: z.string(),
  template: z.string(),
  // Models write null for what they leave out.
  variant: z.string().optional().catch(undefined),
  content: z.record(z.string(), z.unknown()),
  prompt: z.string().max(1500).optional().catch(undefined),
});
type AnsweredScene = z.infer<typeof AnsweredScene>;
/** A scene that cannot be read counts as missing, and the others are kept. */
const Answered = z.object({ scenes: z.array(z.unknown()).min(1) }).transform(({ scenes }) => ({
  scenes: scenes.flatMap((scene) => {
    const { data } = AnsweredScene.safeParse(scene);
    return data ? [data] : [];
  }),
}));

/** Variants that mean something else are used only when a model asks for them. */
const USUAL: Record<string, string> = { process: "flow", end: "sign", list: "rows" };

const HEADINGS = ["heading", "title", "label"];
const headingOf = (graphic: GraphicSpec) => {
  const field = HEADINGS.find((name) => typeof graphic.content[name] === "string");
  return field && String(graphic.content[field]).replaceAll("*", "").toLowerCase();
};

/** Draws some scenes: a try, a repair with the exact problems, the strong model, then a plain title. */
export async function drawScenes(
  ids: string[],
  drawing: Drawing,
): Promise<{ drawn: Drawn[]; tries: string[][] }> {
  const { plan, earlier, model, strong } = drawing;
  const scenes = plan.scenes.filter((s) => ids.includes(s.id));
  const done = new Map<string, Drawn>();
  /** The best answer so far for each scene that is not right yet. */
  const nearly = new Map<string, Drawn>();
  let left = new Map<string, string[]>();

  const check = async (
    { scenes: answered }: z.infer<typeof Answered>,
    by: Exclude<Drawn["by"], "fallback">,
  ): Promise<string[]> => {
    left = new Map();
    for (const scene of scenes) {
      if (done.has(scene.id)) continue;
      const answer = answered.find((a) => a.id === scene.id);
      if (!answer) {
        left.set(scene.id, ["it is missing"]);
        continue;
      }
      const others = [...earlier, ...done.values(), ...nearly.values()];
      const { drawn, wrong, small } = await inTurn(() =>
        checkScene(scene, answer, drawing, others),
      );
      if (drawn && !wrong.length) {
        const best = nearly.get(scene.id);
        const candidate = { ...drawn, by, problems: small };
        if (!best || small.length <= best.problems.length) nearly.set(scene.id, candidate);
        if (!small.length) done.set(scene.id, candidate);
      }
      if (wrong.length + small.length) left.set(scene.id, [...wrong, ...small]);
    }
    return [...left].flatMap(([id, problems]) => problems.map((p) => `${id}: ${p}`));
  };

  rules ??= `${RULES}\n\n${describeTemplates()}`;
  const recent = earlier
    .slice(-8)
    .map(({ scene, graphic }) => `${scene}: ${JSON.stringify([graphic.template, graphic.content])}`)
    .join("\n");
  const request = (wanted: Scene[]) =>
    [
      recent && `# Drawn already\n${recent}`,
      `# Your scenes\n${wanted.map((s) => describeScene(s, drawing)).join("\n\n")}`,
      `Shape:\n{"scenes": [{"id": "${wanted[0]!.id}", "template": "", "content": {}}]}`,
    ]
      .filter(Boolean)
      .join("\n\n");
  const common = {
    ai: drawing.ai,
    spend: drawing.spend,
    signal: drawing.signal,
    rules,
    context: contextOf(drawing),
    schema: Answered,
    again: "Return only the scenes named here, in the same shape.",
    maxOutputTokens: 16_000,
  };
  const again = strong === model ? 2 : 1;
  const answer = await ask(
    {
      ...common,
      check: (value, tries) => check(value, tries ? "repair" : "first"),
      model,
      effort: "low",
      request: request(scenes),
    },
    again,
  );
  if (!answer.value) for (const s of scenes) if (!done.has(s.id)) left.set(s.id, answer.problems);

  // Small problems are not worth the price of the strong model.
  const { tries } = answer;
  const stuck = scenes.filter((s) => !nearly.has(s.id));
  if (stuck.length && strong !== model) {
    const problems = stuck
      .map((s) => `${s.id}: ${(left.get(s.id) ?? []).join("; ") || "no usable answer"}`)
      .join("\n");
    const last = await ask(
      {
        ...common,
        check: (value) => check(value, "strong"),
        model: strong,
        effort: "low",
        // The most it could cost is set aside, and several groups can be stuck at once.
        maxOutputTokens: 4000,
        request: `${request(stuck)}\n\n# An earlier answer was refused because\n${problems}`,
      },
      0,
    ).catch((error: unknown) => {
      // The other scenes are paid for, and a plain title is better than drawing them all again.
      if (drawing.signal.aborted || appErrorIn(error)?.code === "stopped") throw error;
      return { tries: [[`The strong model gave no answer: ${(error as Error).message}`]] };
    });
    tries.push(...last.tries);
  }
  const drawn = scenes.map(
    (scene): Drawn =>
      nearly.get(scene.id) ?? {
        scene: scene.id,
        graphic: plainTitle(scene, drawing),
        by: "fallback",
        problems: left.get(scene.id) ?? [],
      },
  );
  return { drawn, tries };
}

let checking: Promise<unknown> = Promise.resolve();
/**
 * A check draws frames for up to 0.1 seconds, on the thread that answers everyone. So all groups
 * together check one scene at a time, and the server does its other work in between.
 */
function inTurn<T>(work: () => T): Promise<T> {
  const mine = checking.then(() => setImmediate()).then(work);
  checking = mine.catch(() => {});
  return mine;
}

/** Longer than this, a viewer waits for something to look at. */
const LONGEST_EMPTY_MS = 2000;

/** What always works: the point of the scene as a title. */
export function plainTitle(
  scene: Scene,
  drawing: Pick<Drawing, "theme" | "captions">,
): GraphicSpec {
  return {
    template: "title",
    theme: drawing.theme,
    content: { title: scene.headline },
    captions: drawing.captions,
    edition: EDITION,
  };
}

/** `wrong` problems may not reach the screen. `small` ones may, if nothing better turns up. */
function checkScene(
  scene: Scene,
  answer: AnsweredScene,
  drawing: Drawing,
  others: Drawn[],
): { drawn?: Omit<Drawn, "by" | "problems">; wrong: string[]; small: string[] } {
  const { plan, brief, language, canvas, theme, captions, timings } = drawing;
  // Small models often put the variant one level too deep.
  const { variant: inside, ...given } = answer.content;
  const parsed = parseGraphic({
    template: answer.template,
    variant: answer.variant ?? inside ?? USUAL[answer.template],
    theme,
    content: tidy(
      given,
      plan.bible.cast.map((c) => c.name),
      language,
    ),
    captions,
    seed: plan.scenes.indexOf(scene),
    edition: EDITION,
  });
  if (!parsed.ok) return { wrong: parsed.problems, small: [] };
  if (answer.template === "lowerThird")
    return { wrong: ["lowerThird needs footage behind it. Use another template"], small: [] };

  const { words, durationMs } = timings.get(scene.id)!;
  const { source, ...rest } = parsed.spec.content;
  const said = [brief, ...plan.scenes.map((s) => s.narration)].join("\n");
  // A source that nobody named is made up.
  const honest =
    typeof source === "string" && !shows({ said }, source, language) ? rest : parsed.spec.content;
  const sized = inSaidSize(honest, said, language);
  const timedWith = (content: GraphicSpec["content"]) =>
    timeToNarration({ ...parsed.spec, content }, words, durationMs);
  let timed = timedWith(sized);
  // Items come in their order. A figure that the narrator says in another keeps the cue it had.
  cueOnFigure(sized, scene.narration, language, (changed) => {
    const next = timedWith(changed);
    if (next.missedCues.length > timed.missedCues.length) return false;
    timed = next;
    return true;
  });
  const { missedCues } = timed;
  const shot = { ...canvas, durationMs };
  const spec = keepWithVoice(fillEarly(timed.spec, shot), scene.narration, language);
  const { content } = spec;
  const known = [
    brief,
    ...plan.bible.facts.map((f) => f.text),
    ...plan.bible.cast.map((c) => `${c.name} ${c.look}`),
    ...plan.scenes.flatMap((s) => [s.narration, s.show, ...s.mustShow]),
  ].join("\n");

  const speaker = spec.template === "quote" && String(content.who);
  const figures = [
    ...inventedFigures(spec.template, content, known, language).map(
      (n) => `it shows ${n}, which is not in the script. Use only figures from the script`,
    ),
    ...chartProblems(spec.template, content, said, language),
    ...otherFigure(spec.template, content, scene, language),
  ];
  // Only English number words can be read, so elsewhere a figure may be right after all.
  const readable = language.startsWith("en");
  const names = misspelledNames(content, known);
  const wrongName = (n: (typeof names)[number]) =>
    `it shows "${n.wrong}". Did you mean "${n.right}"?`;
  const planned = drawnBy(scene, drawing)[0]!;
  const things = thingsNamed(scene, plan.bible.motif, language, drawing.notes?.[scene.id]);
  const thin = TEMPLATES[spec.template]?.thin?.(content) ?? [];
  const wrong = [
    ...(spec.template === "travel" && !things.includes(String(content.thing))
      ? [
          `it draws a ${content.thing}, which the scene does not name. ${things.length ? `Draw a ${things.join(" or a ")}, or use another template` : `Use "${planned === "travel" ? "title" : planned}"`}`,
        ]
      : []),
    ...(speaker && !shows({ known }, speaker, language)
      ? [`it quotes "${speaker}", who is not in the script. Use another template`]
      : []),
    ...(readable ? figures : []),
    ...names.filter((n) => n.sure).map(wrongName),
    ...hiddenFigures(spec.template, content),
    ...thin,
  ];
  const small = [
    ...(readable ? [] : figures),
    ...names.filter((n) => !n.sure).map(wrongName),
    ...scene.mustShow
      .filter((wanted) => !shows(content, wanted, language))
      .map((wanted) => `"${wanted}" must be on screen`),
    ...lintGraphic(spec, { ...canvas, durationMs: Math.max(durationMs, shortestMs(spec)) }).filter(
      (problem) => !thin.includes(problem),
    ),
    ...thinProblems(content),
  ];
  const emptyMs = longestEmptyMs(spec, {
    ...canvas,
    durationMs: Math.max(durationMs, shortestMs(spec)),
  });
  // The label of a figure stands there until its word.
  if (emptyMs > LONGEST_EMPTY_MS && spec.template !== "number")
    small.push(
      `most of the picture is missing for ${(emptyMs / 1000).toFixed(1)} seconds. Use fewer items or another template`,
    );
  const at = plan.scenes.indexOf(scene);
  const beside = [plan.scenes[at - 1], plan.scenes[at + 1]].map((s) => s?.templates[0]);
  const used = plan.scenes.filter((s) => s.templates[0] === spec.template).length;
  const crowded = beside.includes(spec.template) || used >= mostOfOne(plan.scenes.length);
  if (spec.template !== planned && crowded && !scene.continues)
    small.push(`other scenes use "${spec.template}" already. Use "${planned}"`);
  if (DRAWN.includes(planned) && !DRAWN.includes(spec.template))
    small.push(`it must show a thing and not only words. Use "${planned}"`);
  const repeated = repeatsNarration(content, scene.narration);
  if (repeated && spec.template !== "quote")
    small.push(`"${repeated}" repeats the narration. Show a shorter phrase`);
  const heading = headingOf(spec);
  const twin =
    heading &&
    !scene.continues &&
    others.find((o) => o.scene !== scene.id && headingOf(o.graphic) === heading);
  if (twin) small.push(`${twin.scene} already has this heading. Use another`);
  if (scene.picture !== "graphic" && !answer.prompt) small.push(`"prompt" is missing`);
  // Items without a cue are spread evenly, which is not worth another call by itself.
  if (wrong.length + small.length)
    small.push(
      ...missedCues.map((cue) =>
        plain(scene.narration).includes(plain(cue))
          ? `the narrator says the cue "${cue}" before the cue of an earlier item. Leave this cue out, or put the items in the order in which they are said`
          : `the cue "${cue}" is not in its narration. Copy words from: ${scene.narration}`,
      ),
    );
  return {
    drawn: { scene: scene.id, graphic: spec, ...(answer.prompt && { prompt: answer.prompt }) },
    wrong,
    small,
  };
}

/** The last item has arrived, its number has stopped counting, and there is time to see it. */
const LAST_ITEM_MS = 1400;

/** How long a scene lasts when its picture needs more time than the narrator. */
export const shortestMs = ({ template, beats }: GraphicSpec) =>
  Math.max(TEMPLATES[template]?.minMs ?? 0, (beats?.at(-1) ?? -LAST_ITEM_MS) + LAST_ITEM_MS);
