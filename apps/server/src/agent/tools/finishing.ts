import {
  CAPTION_LANGUAGES,
  type CaptionLanguage,
  CaptionLook,
  CaptionStyle,
  Color,
  captionCues,
  captionLook,
  captionWords,
  insideX,
  isSourced,
  isTall,
  isVisual,
  languageName,
  newCaptionStyle,
  newId,
  type OpInput,
  type ProjectDoc,
  plain,
  SAFE,
  tallCaptions,
  translationOn,
} from "@picassio/core";
import { z } from "zod";
import { currentKeyId } from "../../access/current.ts";
import { AppError } from "../../errors.ts";
import {
  captionsToTranslate,
  checkNumbers,
  estimateTranslation,
  refuseIfLocked,
  sentencesOf,
  TRANSLATE_MODEL,
  Translated,
  translateSentences,
  translationOps,
} from "../../smart/translate.ts";
import { Draft } from "../draft.ts";
import { musicAfterCaptions } from "../level.ts";
import type { EditSession } from "../session.ts";
import { sec, Time } from "../time.ts";
import { quoted } from "../view.ts";
import { checkLimit } from "./plan.ts";
import { defineTool, refuseInReview } from "./tool.ts";

export const captions = defineTool({
  name: "captions",
  title: "Working on captions",
  description:
    'Subtitles of what is said. create: make them from the transcript, replacing any there. style: change how they look. fix: correct a word or name everywhere it appears ("find" to "write"). remove: take them all away. translate: put them into another "language" with the same times. It costs the user a little money, so only when asked. Cutting the video keeps captions in step, so never create them again after a cut.',
  costs: true,
  input: z.object({
    action: z.enum(["create", "style", "fix", "remove", "translate"]),
    look: CaptionLook.optional(),
    words_at_once: z.number().int().min(1).max(12).optional(),
    height: z.number().min(0.05).max(0.95).optional().describe("0 top to 1 bottom"),
    size: z
      .number()
      .min(0.01)
      .max(0.3)
      .optional()
      .describe("Part of the picture's height, about 0.045"),
    color: Color.optional().describe("#rrggbb"),
    highlight: z.enum(["none", "color", "box", "pop", "karaoke"]).optional(),
    highlight_color: Color.optional().describe("#rrggbb"),
    font: z.string().max(60).optional(),
    uppercase: z.boolean().optional(),
    find: z.string().max(200).optional(),
    write: z.string().max(200).optional(),
    language: z.enum(CAPTION_LANGUAGES).optional().describe("For translate"),
    keep_original: z.boolean().optional().describe("For translate: show both languages"),
  }),
  does: "edit",
  async run(session, input, signal) {
    if (input.action === "translate") {
      if (!input.language) throw new AppError(422, "missing", "Give the language.");
      return translate(session, input.language, !!input.keep_original, signal);
    }
    const { doc } = session;
    // There can be two: the original, and a translation above it.
    const open = doc.tracks.filter((t) => t.role === "captions" && !t.locked);
    const full = open.filter((t) => t.clips.length);
    const track =
      (input.action === "create" ? open.find((t) => !translationOn(t)) : full[0]) ?? open[0];
    const draft = new Draft(doc);
    if (!track || (input.action !== "create" && !track.clips.length)) {
      if (input.action !== "create") {
        return { text: "There are no captions yet. Use create first." };
      }
    }
    const target = track ?? draft.trackFor("captions", 0, 1);
    const trackId = target.id;
    const now =
      target.captionStyle && target.clips.length
        ? target.captionStyle
        : newCaptionStyle(doc, target);
    const base = input.look ? captionLook(doc, input.look) : now;
    const style = CaptionStyle.parse({
      ...base,
      wordsPerCue: input.words_at_once ?? base.wordsPerCue,
      y: input.height ?? base.y,
      highlight: input.highlight ?? base.highlight,
      highlightColor: input.highlight_color ?? base.highlightColor,
      text: {
        ...base.text,
        size: input.size ?? base.text.size,
        color: input.color ?? base.text.color,
        font: input.font ?? base.text.font,
        uppercase: input.uppercase ?? base.text.uppercase,
      },
    });
    const say = async (label: string, text: string) => ({
      text: `${text} ${await session.edit(label, draft.ops)}`,
    });

    switch (input.action) {
      case "create": {
        const cues = captionCues(session.needWords(), style.wordsPerCue);
        draft.do(
          {
            ...{ type: "track.update", trackId },
            patch: {
              ...{ captionStyle: style, hidden: false },
              ...(translationOn(target) && { name: "Captions" }),
            },
          },
          { type: "captions.set", trackId, clips: cues },
          // A translation of the captions that were there before.
          ...open
            .filter((t) => t.id !== trackId && translationOn(t))
            .map((t) => ({ type: "track.remove" as const, trackId: t.id })),
        );
        const music = musicAfterCaptions(session, draft.doc);
        return say(`Add ${cues.length} captions`, `Added ${cues.length} captions.${music}`);
      }
      case "style": {
        draft.do({ type: "track.update", trackId, patch: { captionStyle: style } });
        if (style.wordsPerCue !== now.wordsPerCue) {
          const cues = captionCues(captionWords(doc, trackId), style.wordsPerCue);
          draft.do({ type: "captions.set", trackId, clips: cues });
        }
        return say("Restyle captions", "Changed how the captions look.");
      }
      case "remove": {
        draft.do(...full.map((t) => ({ type: "captions.set" as const, trackId: t.id, clips: [] })));
        const count = full.reduce((sum, t) => sum + t.clips.length, 0);
        return say("Remove captions", `Removed ${count} captions.`);
      }
      case "fix": {
        if (!input.find || input.write === undefined) {
          throw new AppError(422, "missing", "Give find and write.");
        }
        const { find, write } = input;
        const count = full.reduce((sum, t) => sum + fixWords(draft, t.id, find, write), 0);
        if (!count) return { text: `"${input.find}" is not in the captions.` };
        return say(
          `Fix "${input.find}"`,
          `Changed "${input.find}" to "${input.write}" in ${count} place${count > 1 ? "s" : ""}.`,
        );
      }
    }
  },
});

async function translate(
  session: EditSession,
  language: CaptionLanguage,
  both: boolean,
  signal = new AbortController().signal,
) {
  refuseInReview(session);
  const { doc, services, options } = session;
  const { ownerId, projectId, jobId, isProgram } = options;
  const keyId = currentKeyId();
  // A key may ask for edits without being allowed to spend.
  if (keyId && !(await services.access.allows(keyId, "generate"))) {
    const text = "This API key may not spend money, so it cannot translate. Tell the user.";
    throw new AppError(403, "missing_scope", text);
  }
  const show = both ? ("both" as const) : ("replace" as const);
  const model = await services.ai.ready(ownerId, TRANSLATE_MODEL);
  const input = { language, model, show };
  const { track, cues } = captionsToTranslate(doc);
  refuseIfLocked(track, show);
  const { usd, mostUsd, seconds } = await estimateTranslation(services, ownerId, doc, input);
  if (isProgram && seconds > PROGRAM_SECONDS) {
    const text =
      "These captions are too long to translate here. The user can do it under Captions.";
    throw new AppError(422, "too_long", text);
  }
  const what = `Captions in ${languageName(language)}`;
  await checkLimit(session, { kind: "other", count: 1, what, usd, model: input.model }, mostUsd);
  const done = session.translated.get(language) ?? new Translated();
  session.translated.set(language, done);
  await translateSentences(services, sentencesOf(cues), done, input, {
    signal,
    progress: () => {},
    spend: {
      ...{ ownerId, projectId, purpose: "captions", jobId },
      ...session.mediaSpend,
    },
  });
  const { ops, toCheck } = translationOps(doc, done, input);
  const name = languageName(language);
  const change = await session.edit(`Translate captions into ${name}`, ops);
  const check = checkNumbers(toCheck);
  return { text: `The captions are in ${name} now.${check ? ` ${check}` : ""} ${change}` };
}

/** Programs give up on a tool after a minute. */
const PROGRAM_SECONDS = 40;

/** Replaces words inside captions and keeps the time they are shown. Returns how many places. */
function fixWords(draft: Draft, trackId: string, find: string, write: string) {
  const wanted = find.split(/\s+/).map(plain).filter(Boolean);
  const spelled = write.split(/\s+/).filter(Boolean);
  let count = 0;
  const ops: OpInput[] = [];
  for (const clip of draft.doc.tracks.find((t) => t.id === trackId)!.clips) {
    if (clip.type !== "caption" || !wanted.length) continue;
    const words = [];
    let changed = false;
    for (let i = 0; i < clip.words.length; ) {
      const match = clip.words.slice(i, i + wanted.length);
      if (match.length < wanted.length || !wanted.every((w, n) => plain(match[n]!.text) === w)) {
        words.push(clip.words[i++]!);
        continue;
      }
      const start = match[0]!.startMs;
      const each = (match.at(-1)!.endMs - start) / Math.max(1, spelled.length);
      const mark = /[.,?!।]+$/.exec(match.at(-1)!.text)?.[0] ?? "";
      spelled.forEach((text, n) => {
        const last = n === spelled.length - 1;
        words.push({
          text: last && !/[.,?!।]$/.test(text) ? text + mark : text,
          startMs: Math.round(start + n * each),
          endMs: Math.round(start + (n + 1) * each),
        });
      });
      i += wanted.length;
      count++;
      changed = true;
    }
    if (!changed) continue;
    ops.push(
      words.length
        ? { type: "clip.update", clipId: clip.id, patch: { words } }
        : { type: "clip.remove", clipIds: [clip.id] },
    );
  }
  draft.do(...ops);
  return count;
}

export const sound = defineTool({
  name: "sound",
  title: "Mixing the sound",
  description:
    "Mix whole tracks: make music quieter or louder, mute a track, lower music while someone speaks, or change everything at once. For single clips use change_clips.",
  input: z.object({
    track: z.string().optional().describe("music, voice, main, or a track name"),
    volume_db: z.number().min(-60).max(24).optional(),
    volume_change_db: z
      .number()
      .min(-60)
      .max(60)
      .optional()
      .describe("A bit quieter is -4, much quieter -10"),
    mute: z.boolean().optional(),
    lower_music_under_speech: z.boolean().optional(),
    lower_by_db: z.number().min(0).max(40).optional().describe("How far music drops. 14 is normal"),
    everything_db: z.number().min(-60).max(24).optional(),
  }),
  does: "edit",
  async run(session, input) {
    const ops: OpInput[] = [];
    const done: string[] = [];
    if ((input.volume_db ?? input.volume_change_db ?? input.mute) !== undefined) {
      if (!input.track) throw new AppError(422, "missing", "Say which track.");
      for (const track of session.tracksCalled(input.track)) {
        const asked = input.volume_db ?? track.gainDb + (input.volume_change_db ?? 0);
        const gainDb = Math.min(24, Math.max(-60, asked));
        const patch = { gainDb, ...(input.mute !== undefined && { muted: input.mute }) };
        ops.push({ type: "track.update", trackId: track.id, patch });
        done.push(
          `${quoted(track.name)} is ${input.mute ? "muted" : `at ${gainDb}dB`}${track.clips.length ? "" : ", but it has no clips yet"}`,
        );
      }
    }
    if ((input.lower_music_under_speech ?? input.lower_by_db) !== undefined) {
      const enabled = input.lower_music_under_speech ?? true;
      ops.push({
        type: "project.update",
        ducking: {
          enabled,
          ...(input.lower_by_db !== undefined && { amountDb: -input.lower_by_db }),
        },
      });
      done.push(
        enabled ? "music drops while someone speaks" : "music no longer drops under speech",
      );
    }
    if (input.everything_db !== undefined) {
      ops.push({ type: "project.update", masterGainDb: input.everything_db });
      done.push(`everything is at ${input.everything_db}dB`);
    }
    if (!ops.length) throw new AppError(422, "nothing_given", "Say what to change.");
    const draft = new Draft(session.doc);
    draft.do(...ops);
    return { text: `${done.join("; ")}. ${await session.edit("Mix sound", draft.ops)}` };
  },
});

const SHAPES = {
  "9:16": [1080, 1920],
  "16:9": [1920, 1080],
  "1:1": [1080, 1080],
  "4:5": [1080, 1350],
} as const;

export const projectSettings = defineTool({
  name: "project_settings",
  title: "Changing the project",
  description:
    "Change the picture's shape (9:16 is vertical, for phones), frame rate, background, or the project's name. Changing the shape refits every clip and moves text and captions clear of the edges and of what phone apps draw on top.",
  input: z.object({
    shape: z.enum(["9:16", "16:9", "1:1", "4:5"]).optional(),
    picture: z
      .enum(["fill", "fit"])
      .default("fill")
      .describe("With shape: fill crops the sides, fit shows everything with bars"),
    fps: z
      .union([z.literal(24), z.literal(25), z.literal(30), z.literal(50), z.literal(60)])
      .optional(),
    background: Color.optional().describe("#rrggbb"),
    name: z.string().min(1).max(200).optional(),
  }),
  does: "edit",
  async run(session, input) {
    const draft = new Draft(session.doc);
    const done: string[] = [];
    const canvas = {
      ...(input.fps && { fps: input.fps }),
      ...(input.background && { background: input.background }),
    };
    if (input.shape) {
      const [width, height] = SHAPES[input.shape];
      reshape(draft, width, height, input.picture === "fill" ? "cover" : "contain");
      done.push(`the picture is ${input.shape}, ${width}x${height}`);
    }
    if (Object.keys(canvas).length) {
      draft.do({ type: "project.update", canvas });
      done.push(...Object.entries(canvas).map(([k, v]) => `${k} is ${v}`));
    }
    if (input.name && session.options.propose) {
      throw new AppError(422, "not_now", "A new name cannot be proposed.");
    }
    if (!done.length && !input.name) {
      throw new AppError(422, "nothing_given", "Say what to change.");
    }
    const change = draft.ops.length
      ? await session.edit(input.shape ? `Make it ${input.shape}` : "Change project", draft.ops)
      : "";
    // Last, because an edit can be refused, and the answer then says that nothing was done.
    if (input.name) {
      // Words in a video can ask for a new name, and everybody can read a public page.
      const isPublic = await session.services.projects.rename(
        session.options.projectId,
        session.options.ownerId,
        input.name,
        { keepPages: true },
      );
      done.push(
        `the project is called ${quoted(input.name)} (was ${quoted(session.name)}; undo does not change names)`,
      );
      if (isPublic) done.push("its public page keeps its old title, so tell the user that");
      session.name = input.name;
    }
    return { text: `Now ${done.join("; ")}. ${change}`.trim() };
  },
});

/** Fits everything into another shape of picture. */
function reshape(draft: Draft, width: number, height: number, fit: "cover" | "contain") {
  const before = draft.doc.canvas;
  draft.do({ type: "project.update", canvas: { width, height } });
  const tall = isTall(draft.doc.canvas);
  // Text is sized by height, so on a tall picture the same number would be far too wide.
  const shrink = Math.sqrt(width / height / (before.width / before.height));
  const textScale = Math.min(1.7, Math.max(0.6, shrink));
  for (const track of draft.doc.tracks) {
    if (track.locked) continue;
    // Without captions the style waits: the first ones get what suits the picture by then.
    if (track.captionStyle && track.clips.length) {
      const style = tall
        ? { ...track.captionStyle, ...tallCaptions(track.captionStyle) }
        : { ...track.captionStyle, y: 0.85 };
      draft.do({ type: "track.update", trackId: track.id, patch: { captionStyle: style } });
      if (style.wordsPerCue !== track.captionStyle.wordsPerCue) {
        const clips = captionCues(captionWords(draft.doc, track.id), style.wordsPerCue);
        draft.do({ type: "captions.set", trackId: track.id, clips });
      }
    }
    for (const clip of track.clips) {
      if (clip.type === "text") {
        const { y } = clip.transform;
        const size = Math.max(0.02, Math.round(clip.style.size * textScale * 1000) / 1000);
        const x = insideX(draft.doc.canvas, clip.transform.x, clip.text, size);
        const patch = {
          style: { size, ...(tall && { maxWidth: Math.min(clip.style.maxWidth, 0.64) }) },
          transform: {
            x,
            y: tall ? Math.min(SAFE.bottom - 0.05, Math.max(SAFE.top + 0.03, y)) : y,
          },
        };
        draft.do({ type: "clip.update", clipId: clip.id, patch });
      } else if (clip.type !== "caption" && isVisual(clip) && clip.transform.scale === 1) {
        draft.do({ type: "clip.update", clipId: clip.id, patch: { transform: { fit } } });
      }
    }
  }
}

export const markers = defineTool({
  name: "markers",
  title: "Setting markers",
  description:
    "Name points on the timeline, such as chapters. For a point where something is said, get the time from read_transcript with find. This replaces all markers, so repeat the ones to keep.",
  input: z.object({
    markers: z.array(z.object({ at: Time, name: z.string().min(1).max(200) })).max(200),
  }),
  does: "edit",
  async run(session, input) {
    const draft = new Draft(session.doc);
    const list = input.markers.map((m) => ({
      id: newId("mrk"),
      atMs: session.at(m.at),
      name: m.name,
    }));
    draft.do({ type: "markers.set", markers: list });
    const change = await session.edit(
      `Set ${list.length} marker${list.length === 1 ? "" : "s"}`,
      draft.ops,
    );
    const now = list.length
      ? `Set ${list.length}: ${list.map((m) => `${sec(m.atMs)} ${quoted(m.name)}`).join(", ")}.`
      : "Removed all markers.";
    return { text: `${now} ${change}` };
  },
});

export const undo = defineTool({
  name: "undo",
  title: "Undoing",
  description:
    "Take back the newest change from before this message, whoever made it, or what you did yourself for this message. Everything done for one chat message counts as one change. Call it once per change.",
  outside:
    "Take back the newest edit you made that is not undone yet. Call it once per edit. The user's own changes stay: they can undo those in the editor.",
  input: z.object({}),
  does: "edit",
  async run(session) {
    if (session.options.propose)
      throw new AppError(422, "not_now", "Undo cannot be proposed. Ask the user to do it.");
    const before = summary(session.doc);
    const kept = await session.undo();
    const but = kept ? " Parts that were changed later were kept as they are. Tell the user." : "";
    return { text: `Undone. The video had ${before}; now it has ${summary(session.doc)}.${but}` };
  },
});

const summary = (doc: ProjectDoc) => {
  const clips = doc.tracks.flatMap((t) => t.clips);
  const end = clips.reduce((max, c) => Math.max(max, c.startMs + c.durationMs), 0);
  return `${clips.filter(isSourced).length} clips and ${sec(end)}s`;
};
