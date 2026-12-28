import {
  type AnimatableProp,
  AssetRef,
  type ClipOf,
  newId,
  type ProjectDoc,
  type Transform,
} from "@picassio/core";
import {
  cuesOf,
  describeTemplates,
  EDITION,
  type GraphicSpec,
  lintGraphic,
  parseGraphic,
  TEMPLATES,
  THEMES,
  timeToNarration,
} from "@picassio/graphics";
import { animated } from "@picassio/render";
import { z } from "zod";
import { type Asset, Assets } from "../../assets/service.ts";
import { AppError } from "../../errors.ts";
import { Draft } from "../draft.ts";
import { ALL_FROM_NOTHING, stepPicture } from "../drawings.ts";
import { hearWish, OpeningAsked, refuseWordsFirst } from "../opening.ts";
import type { EditSession } from "../session.ts";
import { sec, span, Time } from "../time.ts";
import { contained, cutTo, quoted } from "../view.ts";
import { defineTool } from "./tool.ts";

const uses = Object.values(TEMPLATES)
  .map((t) => `${t.id}: ${t.useFor}`)
  .join(" ");
const themes = Object.values(THEMES)
  .map((t) => `${t.name}: ${t.goodFor}`)
  .join(" ");

/** In characters. One that we cannot read has no limits of its own. */
const MAX_CONTENT = 20_000;

export const graphicTemplates = defineTool({
  name: "graphic_templates",
  title: "Looking at graphics",
  description: `What to fill in for an animated graphic, or what one on the timeline says now. Call it before graphic, also to make a whole video from nothing. Templates: ${uses}`,
  input: z.object({
    templates: z.array(z.string()).max(6).default([]).describe("The ones you think of using"),
    clip: z.string().optional().describe("A graphic on the timeline"),
  }),
  does: "read",
  async run(session, input) {
    const now = input.clip ? graphicClip(session, input.clip).graphic : undefined;
    const names = [...new Set([...input.templates, ...(now ? [String(now.template)] : [])])];
    if (!names.length) throw new AppError(422, "missing", "Name a template or a clip.");
    for (const name of names) known(name);
    const { template, theme, content, ground } = now ?? {};
    const says =
      now && `${input.clip} is now ${JSON.stringify({ template, theme, content, ground })}`;
    return {
      text: [
        session.durationMs ? "" : ALL_FROM_NOTHING,
        says && contained(cutTo(says, MAX_CONTENT)),
        describeTemplates(names),
      ]
        .filter(Boolean)
        .join("\n\n"),
    };
  },
});

export const graphic = defineTool({
  name: "graphic",
  title: "Making a graphic",
  description: `Put an animated graphic on the timeline, or change one (give clip, and only what should change). For pictures that you draw, numbers, charts, lists, maps, quotes, chapters, and names. For plain words on the picture use text. Never open a video with one that is only words. Get what content takes from graphic_templates first. Use only facts and numbers the user gave or somebody says. Themes: ${themes} Keep one theme in a video.`,
  input: z.object({
    template: z.string().optional().describe("Needed for a new one"),
    content: z.record(z.string(), z.unknown()).optional().describe("All of it, also in a change"),
    clip: z
      .string()
      .optional()
      .describe("Only to change a graphic that is there: its short name. Leave out for a new one"),
    theme: z.string().optional().describe("If not given, the one of the graphics already there"),
    how: z
      .enum(["over", "insert"])
      .optional()
      .describe(
        '"over" shows it while the sound goes on. "insert" pushes the rest later. If not given: "insert" for a drawing without at and at the end of the video, else "over"',
      ),
    at: Time.optional().describe('When it starts. If not given: 0 for "over", or the end'),
    seconds: z.number().min(0.5).max(120).optional().describe("Leave out for a good length"),
    ground: z
      .enum(["base", "alt", "accent", "none"])
      .optional()
      .describe('Its background. "none" lets the video show through'),
    opening_asked: OpeningAsked,
  }),
  does: "edit",
  async run(session, input) {
    const { doc } = session;
    hearWish(session, input.opening_asked);
    const old = input.clip ? graphicClip(session, input.clip) : undefined;
    const before = old?.graphic as unknown as GraphicSpec | undefined;
    const id = input.template ?? before?.template;
    if (!id) throw new AppError(422, "missing", "Give the template.");
    const template = known(id);
    const files = new Map<string, Asset>();
    const captions = doc.tracks.some((t) => t.role === "captions" && t.clips.length > 0);
    const { beats, speech, ...kept } =
      before?.template === id ? before : ({} as Partial<GraphicSpec>);
    const parsed = parseGraphic({
      ...kept,
      template: id,
      theme: input.theme ?? before?.theme ?? themeOf(doc),
      edition: EDITION,
      content: withFiles(session, input.content ?? before?.content ?? {}, files),
      ...(input.ground && { ground: input.ground }),
      ...(captions && { captions }),
    });
    if (!parsed.ok) {
      const text = `This graphic does not work:\n${parsed.problems.join("\n")}\n\n${describeTemplates([id])}`;
      throw new AppError(422, "bad_graphic", text);
    }

    const isNew = !old;
    const end = session.durationMs;
    // A drawing fills the frame, so without a time it is the next one and covers nothing.
    const atEnd =
      input.at === undefined
        ? id === "drawing" && parsed.spec.ground !== "none"
        : session.at(input.at) >= end;
    const insert = isNew && (input.how === "insert" || !end || (!input.how && atEnd));
    const startMs =
      input.at === undefined ? (old?.startMs ?? (insert ? end : 0)) : session.at(input.at);
    let durationMs =
      input.seconds === undefined
        ? (old?.durationMs ?? template.idealMs(parsed.spec.content))
        : Math.round(input.seconds * 1000);
    if (isNew && !insert) {
      // One that outlasts the video would make it longer.
      durationMs = Math.min(durationMs, end - startMs);
      if (durationMs < Math.min(template.minMs, end)) {
        throw new AppError(
          422,
          "no_room",
          `Only ${sec(end - startMs)}s of video are left there, and ${id} needs ${sec(template.minMs)}s. Start it earlier, or use how "insert".`,
        );
      }
    }
    const retimed = isNew || !!input.content || input.at !== undefined || !!input.seconds;
    const { spec, missed } = retimed
      ? timed(session, parsed.spec, insert ? 0 : startMs, insert ? 0 : durationMs)
      : {
          spec: { ...parsed.spec, ...(beats && { beats }), ...(speech && { speech }) },
          missed: [],
        };

    const draft = new Draft(doc);
    for (const asset of files.values()) {
      if (!doc.assets[asset.id]) {
        draft.do({ type: "asset.add", asset: AssetRef.parse(Assets.ref(asset)) });
      }
    }
    const clip = { name: template.title, startMs, durationMs, graphic: { ...spec } };
    const clipId = old?.id ?? newId("clip");
    if (old) {
      draft.do({
        type: "clip.update",
        clipId,
        patch: {
          ...clip,
          ...(retimed && {
            offsetMs: 0,
            lengthMs: null,
            transform: { keyframes: keyframesFrom(old.transform, old.offsetMs) },
          }),
        },
      });
    } else {
      if (insert) draft.splitAt(startMs);
      const track = insert
        ? draft.doc.tracks.find((t) => t.role === "main")!
        : draft.trackFor("overlay", startMs, durationMs);
      draft.do({
        type: "clip.add",
        trackId: track.id,
        clip: { type: "graphic", id: clipId, ...clip },
        ripple: insert ? "all" : "none",
      });
      if (insert) crossInto(draft, clipId);
    }
    refuseWordsFirst(session, draft.doc);
    const change = await session.edit(
      `${old ? "Change" : "Add"} ${template.title.toLowerCase()} graphic`,
      draft.ops,
    );
    const { width, height } = doc.canvas;
    const shot = { width, height, durationMs };
    const problems = [
      ...missed.map((cue) => `Nobody says the cue ${quoted(cue)} meanwhile.`),
      ...lintGraphic(spec, { width, height, durationMs, captions }).slice(0, 5),
    ];
    return {
      text: `${old ? "Changed" : "Added"} ${session.clips.of(clipId)}, a ${id} graphic at ${span(startMs, startMs + durationMs)}. ${change}${
        problems.length ? `\nThis could be better:\n${problems.join("\n")}` : ""
      }`,
      ...(id === "drawing" && { images: [stepPicture(spec, shot)] }),
    };
  },
});

/** How the ways from one graphic to the next take turns, so that no two neighbours are alike. */
const CROSSINGS = ["iris", "slideLeft", "ink", "zoom", "dots", "slideUp"] as const;
const CROSSING_MS = 450;

/** From one graphic that fills the frame to the next there is a movement and no hard cut. */
function crossInto(draft: Draft, clipId: string) {
  const main = draft.doc.tracks.find((t) => t.role === "main")!;
  const at = main.clips.findIndex((c) => c.id === clipId);
  const [before, clip] = [main.clips[at - 1], main.clips[at]];
  if (before?.type !== "graphic" || clip?.type !== "graphic") return;
  const type = CROSSINGS[(at - 1) % CROSSINGS.length]!;
  draft.do({
    type: "clip.update",
    clipId,
    patch: { transitionIn: { type, durationMs: CROSSING_MS } },
  });
}

/** For a clip that skipped `offsetMs` and now starts at its beginning: its fades and zooms look the same. */
function keyframesFrom(transform: Transform, offsetMs: number): Transform["keyframes"] {
  const moved = Object.entries(transform.keyframes).map(([prop, frames]) => {
    if (!frames.length) return [prop, frames];
    const value = animated(transform, prop as AnimatableProp, offsetMs);
    const later = frames.filter((k) => k.atMs > offsetMs);
    return [
      prop,
      [
        { atMs: 0, value, ease: "linear" },
        ...later.map((k) => ({ ...k, atMs: k.atMs - offsetMs })),
      ],
    ];
  });
  return Object.fromEntries(moved);
}

function known(id: string) {
  if (Object.hasOwn(TEMPLATES, id)) return TEMPLATES[id]!;
  const all = Object.keys(TEMPLATES).join(", ");
  throw new AppError(404, "not_found", `There is no template "${id}". There are: ${all}.`);
}

function graphicClip(session: EditSession, ref: string): ClipOf<"graphic"> {
  const { clip } = session.clip(ref);
  if (clip.type === "graphic") return clip;
  throw new AppError(422, "not_graphic", `${ref} is ${clip.type}, not a graphic.`);
}

/** The look of the graphics that are there, so that new ones match. */
function themeOf(doc: ProjectDoc) {
  const last = doc.tracks.flatMap((t) => t.clips.filter((c) => c.type === "graphic")).at(-1);
  return last?.graphic.theme ?? Object.keys(THEMES)[0]!;
}

/** Models name files as they see them in the project. Graphics hold their ids. */
function withFiles(
  session: EditSession,
  value: unknown,
  files: Map<string, Asset>,
  key = "",
): unknown {
  if (key === "image" && typeof value === "string") {
    // One that was deleted from the files may still be in use here.
    if (session.doc.assets[value]) return value;
    const id = session.assets.find(value);
    const asset = session.library.find((a) => a.id === id)!;
    if (asset.kind !== "image" || asset.status !== "ready") {
      const why = asset.kind === "image" ? "not ready yet" : "not a picture";
      throw new AppError(422, "no_picture", `${quoted(asset.name)} is ${why}.`);
    }
    files.set(asset.id, asset);
    return asset.id;
  }
  if (Array.isArray(value)) return value.map((item) => withFiles(session, item, files, key));
  if (typeof value !== "object" || !value) return value;
  return Object.fromEntries(
    Object.entries(value).map(([name, item]) => [name, withFiles(session, item, files, name)]),
  );
}

/** Lets each part appear as its cue is said. */
function timed(session: EditSession, spec: GraphicSpec, startMs: number, durationMs: number) {
  const said = session
    .words()
    .filter((w) => w.startMs >= startMs && w.endMs <= startMs + durationMs)
    .map((w) => ({ text: w.text, startMs: w.startMs - startMs, endMs: w.endMs - startMs }));
  if (!said.length || !cuesOf(spec).some(Boolean)) return { spec, missed: [] };
  const { spec: inTime, missedCues } = timeToNarration(spec, said, durationMs);
  return { spec: inTime, missed: missedCues };
}
