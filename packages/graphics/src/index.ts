import { type Region, regionOf } from "@picassio/render/east";
import { z } from "zod";
import { texture, veil } from "./art.ts";
import { beatsFromCues, MIN_GAP_MS, type SpokenWord } from "./cues.ts";
import { hash } from "./ease.ts";
import { ICON_NAMES } from "./icons.ts";
import { emptyUntil, judge, measuringCanvas, type Sample } from "./lint.ts";
import { EXIT_MS, type Picture, type Speech, Stage, type TextRecord } from "./stage.ts";
import { cut, type GraphicTemplate, timesSigns } from "./template.ts";
import { album } from "./templates/album.ts";
import { bars } from "./templates/bars.ts";
import { beforeAfter } from "./templates/before-after.ts";
import { callouts } from "./templates/callouts.ts";
import { causes } from "./templates/causes.ts";
import { chapter } from "./templates/chapter.ts";
import { chat } from "./templates/chat.ts";
import { code } from "./templates/code.ts";
import { compare } from "./templates/compare.ts";
import { crowd } from "./templates/crowd.ts";
import { dialogue } from "./templates/dialogue.ts";
import { drawing, type Hit, hitsOf, stepsOf } from "./templates/drawing.ts";
import { end } from "./templates/end.ts";
import { fill } from "./templates/fill.ts";
import { hook } from "./templates/hook.ts";
import { list } from "./templates/list.ts";
import { lowerThird } from "./templates/lower-third.ts";
import { map } from "./templates/map.ts";
import { number } from "./templates/number.ts";
import { photo } from "./templates/photo.ts";
import { post } from "./templates/post.ts";
import { process } from "./templates/process.ts";
import { quote } from "./templates/quote.ts";
import { rank } from "./templates/rank.ts";
import { sentence } from "./templates/sentence.ts";
import { share } from "./templates/share.ts";
import { timeline } from "./templates/timeline.ts";
import { title } from "./templates/title.ts";
import { travel } from "./templates/travel.ts";
import { trend } from "./templates/trend.ts";
import { type Ground, paletteFor, resolveTheme, THEMES, Theme, type ThemeRef } from "./theme.ts";

export { beatsFromCues, type SpokenWord } from "./cues.ts";
export { ICON_NAMES } from "./icons.ts";
export type { Picture, Speech, TextRecord } from "./stage.ts";
export type { GraphicTemplate } from "./template.ts";
export { type Ground, paletteFor, resolveTheme, THEMES, Theme, type ThemeRef } from "./theme.ts";

export const TEMPLATES: Record<string, GraphicTemplate> = Object.fromEntries(
  [
    drawing,
    hook,
    sentence,
    title,
    chapter,
    number,
    bars,
    trend,
    travel,
    dialogue,
    crowd,
    fill,
    share,
    rank,
    map,
    list,
    process,
    causes,
    compare,
    timeline,
    quote,
    photo,
    album,
    beforeAfter,
    callouts,
    chat,
    post,
    code,
    lowerThird,
    end,
  ].map((t) => [t.id, t]),
);

export interface GraphicSpec {
  template: string;
  variant?: string;
  /** A built-in theme name, or a whole theme. */
  theme: ThemeRef;
  content: Record<string, unknown>;
  /** When the narrator reaches each item, in milliseconds from the start of the clip. */
  beats?: number[];
  /** Gives clips variety: variant, entrance, and small details follow from it. */
  seed?: number;
  /** Which of the theme's backgrounds it has. The first one if not given. Count up from scene to scene. */
  look?: number;
  /** `none` is transparent, for graphics over footage. */
  ground?: Ground;
  /** Keeps the caption area free, for drawing and lint on their own. In a video its captions decide. */
  captions?: boolean;
  /** Moves the mouths of talking characters, and brings in words as they are said. */
  speech?: Speech;
  /** Which way of moving it was made with. The first one if not given, so that saved graphics stay as they are. */
  edition?: typeof EDITION;
}

/** Give this to every graphic that is new or that somebody changes. */
export const EDITION = 2 as const;

const Spec = z.strictObject({
  template: z.string(),
  variant: z.string().optional(),
  theme: z.union([z.string(), z.record(z.string(), z.unknown())]),
  content: z.record(z.string(), z.unknown()),
  beats: z.array(z.number().min(0)).max(60).optional(),
  seed: z.number().int().min(0).optional(),
  look: z.number().int().min(0).optional(),
  ground: z.enum(["base", "alt", "accent", "none"]).optional(),
  captions: z.boolean().optional(),
  edition: z.literal(EDITION).optional(),
  speech: z
    .strictObject({
      words: z
        .array(z.object({ startMs: z.number(), endMs: z.number(), text: z.string().optional() }))
        .max(5000)
        .optional(),
      loudness: z.array(z.number()).max(20_000).optional(),
      stepMs: z.number().positive().optional(),
    })
    .optional(),
});

const oneOf = (names: string[]) => names.join(", ");

function explain(error: z.ZodError, prefix: string): string[] {
  return error.issues.slice(0, 8).map((issue) => {
    const path = [prefix, ...issue.path]
      .filter((part) => part !== "")
      .map((part) => cut(String(part)))
      .join(".");
    if (issue.code === "unrecognized_keys") {
      const keys = issue.keys.slice(0, 5).map((key) => `"${cut(key)}"`);
      const more = issue.keys.length > 5 ? ` and ${issue.keys.length - 5} more` : "";
      return `${path || "graphic"}: remove ${keys.join(", ")}${more}, not a field here`;
    }
    return `${path || "graphic"}: ${issue.message}`;
  });
}

/** Checks a graphic from a model or a saved project. Problems say what to change. */
export function parseGraphic(
  value: unknown,
): { ok: true; spec: GraphicSpec } | { ok: false; problems: string[] } {
  const outer = Spec.safeParse(value);
  if (!outer.success) return { ok: false, problems: explain(outer.error, "") };
  const spec = outer.data;
  const problems: string[] = [];
  const known = Object.hasOwn(TEMPLATES, spec.template) ? TEMPLATES[spec.template] : undefined;
  if (!known)
    problems.push(
      `template: "${cut(spec.template)}" does not exist. Use one of: ${oneOf(Object.keys(TEMPLATES))}`,
    );
  if (typeof spec.theme === "string") {
    if (!Object.hasOwn(THEMES, spec.theme))
      problems.push(
        `theme: "${cut(spec.theme)}" does not exist. Use one of: ${oneOf(Object.keys(THEMES))}`,
      );
  } else {
    const theme = Theme.safeParse(spec.theme);
    if (!theme.success) problems.push(...explain(theme.error, "theme"));
  }
  if (known) {
    if (spec.variant !== undefined && !Object.hasOwn(known.variants, spec.variant))
      problems.push(
        `variant: "${cut(spec.variant)}" does not exist. Use one of: ${oneOf(Object.keys(known.variants))}, or leave it out`,
      );
    const content = known.content.safeParse(spec.content);
    if (!content.success) problems.push(...explain(content.error, "content"));
    else spec.content = content.data as Record<string, unknown>;
  }
  return problems.length ? { ok: false, problems } : { ok: true, spec: spec as GraphicSpec };
}

const read = new WeakMap<object, GraphicSpec | null>();

/**
 * Limits may become stricter after a graphic was saved. Its long texts are then drawn as they are:
 * small words are better than an empty clip.
 */
function parseSaved(graphic: Record<string, unknown>) {
  const { template, content } = graphic;
  const known = typeof template === "string" && Object.hasOwn(TEMPLATES, template);
  const checked = known ? TEMPLATES[template]!.content.safeParse(content) : undefined;
  if (!checked?.error) return parseGraphic(graphic);
  const short = structuredClone(content);
  const swapped: { path: PropertyKey[]; full: string; cut: string }[] = [];
  for (const issue of checked.error.issues) {
    const most = issue.code === "custom" && issue.params?.mostLetters;
    if (!most) continue;
    const full = timesSigns(at(content, issue.path) as string);
    const cut = full.replaceAll("*", "").trim().slice(0, most).trim();
    put(short, issue.path, cut);
    swapped.push({ path: issue.path, full: full.trim(), cut });
  }
  const parsed = parseGraphic({ ...graphic, content: short });
  if (parsed.ok)
    for (const { path, full, cut } of swapped)
      if (at(parsed.spec.content, path) === cut) put(parsed.spec.content, path, full);
  return parsed;
}

const at = (value: unknown, path: PropertyKey[]) =>
  path.reduce<unknown>((inner, key) => (inner as Record<PropertyKey, unknown>)?.[key], value);

function put(value: unknown, path: PropertyKey[], text: string) {
  (at(value, path.slice(0, -1)) as Record<PropertyKey, unknown>)[path.at(-1)!] = text;
}

/** A graphic from a project, checked once and remembered. null when it cannot be drawn. */
export function readGraphic(graphic: Record<string, unknown>): GraphicSpec | null {
  let spec = read.get(graphic);
  if (spec === undefined) {
    const parsed = parseSaved(graphic);
    spec = parsed.ok ? parsed.spec : null;
    read.set(graphic, spec);
  }
  return spec;
}

/** Ids of the images a graphic shows, so they can be decoded first. */
export function imagesIn(spec: GraphicSpec): string[] {
  const found: string[] = [];
  const walk = (value: unknown, key: string) => {
    if (typeof value === "string") {
      if (key === "image") found.push(value);
    } else if (Array.isArray(value)) for (const item of value) walk(item, key);
    else if (value && typeof value === "object")
      for (const [name, item] of Object.entries(value)) walk(item, name);
  };
  walk(spec.content, "");
  return found;
}

export interface DrawOptions {
  localMs: number;
  durationMs: number;
  /** When the words and the artwork leave. The end of the clip if not given, `Infinity` for never. */
  leavesAtMs?: number;
  width: number;
  height: number;
  /** The video shows captions during this clip, so the graphic leaves room for them. */
  captions?: boolean;
  /** Whose Han letters to draw. Found from the content if not given. */
  region?: Region;
  image?: (id: string) => Picture | null;
}

function chooseVariant(template: GraphicTemplate, spec: GraphicSpec): string {
  if (spec.variant && Object.hasOwn(template.variants, spec.variant)) return spec.variant;
  const suitable = template.suits?.(spec.content) ?? Object.keys(template.variants);
  return suitable[(spec.seed ?? 0) % suitable.length] ?? Object.keys(template.variants)[0]!;
}

/** Fields that are never drawn as words: ids, fixed choices such as `"from":"them"`, and cues. */
const UNREAD =
  /"(?:borders|country|cue|flow|from|icon|image|look|mood|of|place|thing|winner)":"(?:[^"\\]|\\.)*"/g;

/** Whether most letters are Arabic or Hebrew. */
function readsRightToLeft(content: unknown): boolean {
  const values = JSON.stringify(content)
    .replace(UNREAD, "")
    .replace(/"\w+":/g, "");
  const count = (letters: RegExp) => values.match(letters)?.length ?? 0;
  return count(/[\p{Script=Arabic}\p{Script=Hebrew}]/gu) > count(/\p{L}/gu) / 2;
}

/** Holds stay alive: the camera moves in a little over the whole clip. */
function push(s: Stage) {
  const zoom = 1 + (0.025 * s.realMs) / s.durationMs;
  s.ctx.translate(s.w / 2, s.h / 2);
  s.ctx.scale(zoom, zoom);
  s.ctx.translate(-s.w / 2, -s.h / 2);
}

const groundOf = (spec: GraphicSpec): Ground =>
  spec.ground ?? TEMPLATES[spec.template]?.ground ?? "base";

/** Whether a graphic hides everything under it, at every moment. */
export const isOpaque = (spec: GraphicSpec): boolean => groundOf(spec) !== "none";

function drawInto(
  ctx: CanvasRenderingContext2D,
  spec: GraphicSpec,
  options: DrawOptions,
  records?: TextRecord[],
): Stage | undefined {
  const template = TEMPLATES[spec.template];
  if (!template) return;
  const theme = resolveTheme(spec.theme);
  const ground = groundOf(spec);
  const stage = new Stage({
    ctx,
    theme,
    ground,
    colors: paletteFor(theme, ground),
    localMs: options.localMs,
    durationMs: options.durationMs,
    leavesAtMs: options.leavesAtMs ?? options.durationMs,
    width: options.width,
    height: options.height,
    seed: spec.seed ?? hash(JSON.stringify(spec.content)) % 1000,
    look: spec.look ?? 0,
    variant: chooseVariant(template, spec),
    captions: options.captions ?? spec.captions ?? false,
    rtl: readsRightToLeft(spec.content),
    region: options.region ?? regionOf(JSON.stringify(spec.content)),
    beats: spec.beats,
    speech: spec.speech,
    // Templates that came later never moved in the old way.
    soft: (spec.edition ?? template.since) === EDITION,
    image: options.image,
    records,
  });
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, options.width, options.height);
  ctx.clip();
  ctx.save();
  if (!stage.overlay) push(stage);
  else if (template.ownPlate !== true && template.ownPlate !== stage.variant) veil(stage);
  template.draw(stage, spec.content);
  ctx.restore();
  texture(stage);
  ctx.restore();
  return stage;
}

/**
 * Draws one frame. It depends only on its arguments, so preview and export match.
 * Works with a browser canvas and with @napi-rs/canvas.
 */
export function drawGraphic(
  ctx: CanvasRenderingContext2D,
  spec: GraphicSpec,
  options: DrawOptions,
): void {
  drawInto(ctx, spec, options);
}

/** The texts one frame shows, and exactly where. For checks and for click targets. */
export function textsIn(
  ctx: CanvasRenderingContext2D,
  spec: GraphicSpec,
  options: DrawOptions,
): TextRecord[] {
  const records: TextRecord[] = [];
  drawInto(ctx, spec, options, records);
  return records;
}

/**
 * Finds what a viewer would trip over: text that is too long, too small, too fast, or unreadable.
 * Call it on a parsed graphic. An empty list means nothing was found.
 */
export function lintGraphic(
  spec: GraphicSpec,
  size: { width: number; height: number; durationMs?: number; captions?: boolean },
): string[] {
  const template = TEMPLATES[spec.template];
  if (!template) return [`template: "${spec.template}" does not exist`];
  const durationMs = size.durationMs ?? template.idealMs(spec.content);
  const problems: string[] = [];
  if (durationMs < template.minMs)
    problems.push(
      `durationMs: ${template.title} needs at least ${template.minMs} ms, this has ${durationMs}`,
    );
  problems.push(...(template.thin?.(spec.content) ?? []));
  const items = template.items?.(spec.content).length ?? 0;
  const { beats } = spec;
  if (beats?.length && items && beats.length !== items)
    problems.push(
      `beats: ${template.id} has ${items} items here, but beats has ${beats.length} times`,
    );
  if (beats?.some((time, i) => i > 0 && time < beats[i - 1]!))
    problems.push("beats: times must go up");
  const rushed = beats?.findIndex(
    (time, i) => i > 0 && time >= beats[i - 1]! && time - beats[i - 1]! < MIN_GAP_MS,
  );
  if (beats && rushed && rushed > 0)
    problems.push(
      `beats: items ${rushed} and ${rushed + 1} arrive ${Math.round(beats[rushed]! - beats[rushed - 1]!)} ms apart. Leave at least ${MIN_GAP_MS} ms`,
    );
  if (beats?.length && beats.at(-1)! > durationMs - 900)
    problems.push(
      "beats: the last item arrives less than 0.9 s before the clip ends. Make the clip longer",
    );

  const ctx = measuringCanvas();
  const samples: Sample[] = [];
  let safe = { x: 0, y: 0, w: size.width, h: size.height };
  const count = 14;
  for (let i = 1; i <= count; i++) {
    const records: TextRecord[] = [];
    const atMs = ((durationMs - EXIT_MS) * i) / count - 1;
    const stage = drawInto(ctx, spec, { ...size, localMs: atMs, durationMs }, records);
    if (stage) safe = stage.safe;
    samples.push({ atMs, records });
  }
  const opening = { atMs: Math.min(1000, durationMs / 2), records: [] as TextRecord[] };
  drawInto(ctx, spec, { ...size, localMs: opening.atMs, durationMs }, opening.records);
  const late = emptyUntil(opening, samples, template.items?.(spec.content) ?? []);
  if (late)
    problems.push(
      `beats: the frame is mostly empty until about ${(late / 1000).toFixed(1)} s. The first item must be there within a second`,
    );
  return [...problems, ...judge(samples, spec.content, { ...size, durationMs, safe })];
}

/** The words that should trigger each item, for finding them in the narration. */
export function cuesOf(spec: GraphicSpec): (string | undefined)[] {
  return (TEMPLATES[spec.template]?.items?.(spec.content) ?? []).map((item) => item.cue);
}

/** Just before each step of a drawing gives way to the next. */
export const endsOfSteps = (spec: GraphicSpec, durationMs: number): number[] =>
  stepsOf(spec.content as never, durationMs, spec.beats)
    .slice(1)
    .map((end) => Math.max(0, end - 260));

export type { Hit };
/** What can be heard in a drawing, for the sounds to it. */
export const hitsIn = (spec: GraphicSpec, durationMs: number): Hit[] =>
  hitsOf(spec.content as never, durationMs, spec.beats);

/** Sets `beats` so that each item appears as the narrator says its cue. */
export function timeToNarration(
  spec: GraphicSpec,
  spoken: SpokenWord[],
  durationMs: number,
): { spec: GraphicSpec; missedCues: string[] } {
  const cues = cuesOf(spec);
  if (!cues.length) return { spec, missedCues: [] };
  const { beats, missed } = beatsFromCues(cues, spoken, durationMs);
  const speech = {
    ...spec.speech,
    words: spoken.map(({ text, startMs, endMs }) => ({ text, startMs, endMs })),
  };
  return {
    spec: { ...spec, beats, ...(TEMPLATES[spec.template]?.voiced && { speech }) },
    missedCues: missed.map((i) => cues[i]!),
  };
}

interface JsonSchema {
  type?: string;
  enum?: unknown[];
  const?: unknown;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  minItems?: number;
  maxItems?: number;
  minimum?: number;
  maximum?: number;
  maxLength?: number;
  description?: string;
  anyOf?: JsonSchema[];
}

/** One schema on one line, much shorter than JSON Schema. */
function shorthand(schema: JsonSchema): string {
  const note = schema.description ? ` (${schema.description})` : "";
  if (schema.enum) return schema.enum.join("|") + note;
  if (schema.const !== undefined) return String(schema.const) + note;
  if (schema.anyOf) return schema.anyOf.map(shorthand).join(" or ") + note;
  if (schema.type === "object") {
    const fields = Object.entries(schema.properties ?? {}).map(([name, field]) =>
      ["cue", "icon", "country"].includes(name)
        ? `${name}?`
        : `${name}${schema.required?.includes(name) ? "" : "?"}: ${shorthand(field)}`,
    );
    return `{${fields.join(", ")}}${note}`;
  }
  if (schema.type === "array")
    return `${schema.minItems ?? 0}-${schema.maxItems ?? "any"} of ${shorthand(schema.items ?? {})}${note}`;
  if (schema.type === "string")
    return `text${schema.maxLength ? ` max ${schema.maxLength}` : ""}${note}`;
  if (schema.type === "number" || schema.type === "integer") {
    const { minimum = -1e15, maximum = 1e15 } = schema;
    const from = minimum > -1e15 ? ` from ${minimum}` : "";
    const to = maximum < 1e15 ? ` to ${maximum}` : "";
    return `number${from}${to}${note}`;
  }
  return (schema.type ?? "any") + note;
}

/** For a model's prompt: what templates are for, and what to fill in. All of them without `only`. */
export function describeTemplates(only = Object.keys(TEMPLATES)): string {
  const templates = only.map((id) => {
    const t = TEMPLATES[id]!;
    const content = shorthand(z.toJSONSchema(t.content, { io: "input" }) as JsonSchema);
    const variants = Object.entries(t.variants).map(([name, what]) => `${name} = ${what}`);
    return `${t.id}: ${t.useFor}\n  content ${content}\n  variants ${variants.join("; ")}`;
  });
  const themes = Object.values(THEMES).map((t) => `${t.name}: ${t.goodFor}`);
  return [
    "Send {template, theme, content}. Leave out variant unless you need a certain one.",
    "Lengths are in characters. In titles and quotes, put *stars* around the one phrase to stress.",
    "cue is 1 to 6 words copied from the narration: the item appears as they are said.",
    'ground: "none" lets footage show through.',
    `icon is one of: ${ICON_NAMES.join(" ")}`,
    "",
    "TEMPLATES",
    ...templates,
    "",
    "THEMES",
    ...themes,
  ].join("\n");
}
