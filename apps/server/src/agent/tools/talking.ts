import {
  type AnimatableProp,
  CHOSEN_SOUNDS,
  type Clip,
  captionCues,
  captionLook,
  clipEnd,
  findWords,
  newId,
  type OpInput,
  type ProjectDoc,
  phrases,
  plain,
  type Range,
  SAFE,
  type SpokenWord,
  translationOn,
} from "@picassio/core";
import { z } from "zod";
import { AppError } from "../../errors.ts";
import { loudnessOf } from "../../smart/highlights.ts";
import { SMART_EDITS } from "../../smart/index.ts";
import { Draft } from "../draft.ts";
import type { EditSession } from "../session.ts";
import { afterCut, between, findTakes, type Loudness } from "../takes.ts";
import { sec, span, Time } from "../time.ts";
import { mainTrack, oneLine, quoted, spoken } from "../view.ts";
import { fixWords } from "./finishing.ts";
import { smartEdit } from "./smart.ts";
import { librarySound } from "./sounds.ts";
import { defineTool, type ToolResult } from "./tool.ts";

/** Closer at every other cut, so that a cut looks meant and not like a jump. */
const NEAR = 1.12;
/** On what matters most. */
const CLOSE = 1.25;
/** Faster changes of the picture are hard to watch. */
const SHORTEST_SHOT_MS = 1800;
/** Nothing new for longer than this is dull. */
const LONGEST_SHOT_MS = 5500;
/** The picture grows around this point, which is where `reframe` puts a face. */
const FACE = { x: 0.5, y: 0.38 };
/** Hides the click where two pieces of sound meet. */
const SOFT_CUT_MS = 12;
const TITLE_MS = 3200;

const music = CHOSEN_SOUNDS.filter((s) => s.kind === "music");

export const talkingVideo = defineTool({
  name: "talking_video",
  title: "Editing the talk",
  description: `Turns a raw recording of somebody who talks into a finished reel, in one call. Use it, and not the single tools, when the user wants a reel, a short, or a finished video from a recording of a person talking. You choose what is said and in which order. It does the rest by itself: cleans the voice, keeps the face in the frame, cuts pauses, "um", and first tries without cutting a word, moves closer at cuts, adds captions with the key words marked, a title, and quiet music. Afterwards add a graphic or a picture where a thing, a number, or a place is named. Call it once, on the raw recording.`,
  input: z.object({
    parts: z
      .array(z.object({ from: Time, to: Time }))
      .min(1)
      .max(40)
      .describe(
        "What stays, by the times in the transcript, in the order it is heard. The first is the strongest sentence of all, wherever it was said: a claim, a surprise, or a problem. Never a greeting. Whole sentences only, each once. Leave out what is weak, said twice, or not clear without the rest. A reel is 20 to 45 seconds, and as short as the idea allows",
      ),
    key_words: z
      .array(z.string().min(1).max(60))
      .max(40)
      .default([])
      .describe("The word or two that matter in each sentence, as they are said"),
    close_on: z
      .array(z.string().min(1).max(200))
      .max(6)
      .default([])
      .describe(
        "The first words of the one to three sentences that matter most: the camera is closest there",
      ),
    title: z
      .string()
      .min(1)
      .max(60)
      .optional()
      .describe(
        "3 to 7 words over the first seconds that make a stranger stay. Only what the talk really says",
      ),
    corrections: z
      .array(z.object({ heard: z.string().min(1).max(100), write: z.string().min(1).max(100) }))
      .max(30)
      .default([])
      .describe("Names and words that the transcript got wrong, for the captions"),
    shape: SMART_EDITS.reframe.input.shape.aspect,
    music: z
      .enum(["none", ...music.map((s) => s.id)] as [string, ...string[]])
      .describe(`Quiet, under the voice. ${music.map((s) => `${s.id}: ${s.group}`).join(", ")}`),
  }),
  does: "edit",
  async run(session, input, signal) {
    session.needWords();
    // Both leave every time as it is, so the parts still fit when this is called again.
    for (const [name, wish] of [
      ["cleanVoice", { on: true }],
      ["reframe", { aspect: input.shape, people: "speaker" }],
    ] as const) {
      const step: ToolResult & { unfinished?: boolean } = await smartEdit(
        session,
        name,
        wish,
        signal,
      ).catch((error: unknown) => {
        // A recording that cannot be cleaned, or without a face, can still be cut.
        if (!(error instanceof AppError && error.code === "not_possible")) throw error;
        return { text: error.message };
      });
      if (step.unfinished) return step;
    }

    const words = session.needWords();
    const ranges = input.parts.map(({ from, to }): Range => [session.at(from), session.at(to)]);
    const takes = findTakes(session.doc, words, ranges, await listen(session, signal));
    if (!takes.length) {
      throw new AppError(
        422,
        "not_said",
        "Nobody speaks in these parts. Use the times of the transcript.",
      );
    }
    const draft = new Draft(session.doc);
    draft.removeTime(between(takes, session.durationMs));
    draft.rearrange(afterCut(takes));

    const said = session.words(draft.doc);
    const missing: string[] = [];
    const find = (quote: string) => {
      const [found] = findWords(said, quote);
      if (!found) missing.push(quote);
      return found;
    };
    const points = input.close_on.flatMap((quote) => find(quote)?.[0] ?? []);
    moveCamera(draft, said, points);
    soften(draft);

    const key = new Set(
      input.key_words.flatMap((quote) => (find(quote) ? marked(said, quote) : [])),
    );
    writeCaptions(draft, said, key, input.corrections);
    if (input.title) writeTitle(draft, input.title);
    const change = await session.edit("Edit the talk", draft.ops);
    const heard =
      input.music === "none"
        ? ""
        : (
            await librarySound.run(
              session,
              librarySound.input.parse({ sound: input.music }),
              signal,
            )
          ).text;
    return { text: report(session, change, heard, missing), said: "Edited the talk" };
  },
});

async function listen(session: EditSession, signal = new AbortController().signal) {
  const loudness: Loudness = new Map();
  for (const clip of mainTrack(session)) {
    if (!("assetId" in clip) || loudness.has(clip.assetId)) continue;
    const asset = session.library.find((a) => a.id === clip.assetId);
    const peaks = asset && (await loudnessOf(session.services, asset, signal));
    if (peaks) loudness.set(clip.assetId, peaks);
  }
  return loudness;
}

const isPicture = (clip: Clip) => clip.type === "video" || clip.type === "image";
const mainOf = (doc: ProjectDoc) =>
  doc.tracks.find((t) => t.role === "main")!.clips.filter(isPicture);

/** Splits what stands still for too long, and changes how close the picture is at the cuts. */
function moveCamera(draft: Draft, said: SpokenWord[], points: SpokenWord[]) {
  const onMain = new Set(mainOf(draft.doc).map((clip) => clip.id));
  const split = (atMs: number) => {
    draft.splitAt(atMs, (clip) => onMain.has(clip.id));
    for (const clip of mainOf(draft.doc)) onMain.add(clip.id);
  };
  const lines = phrases(said, 250);
  const closeUntil = new Map<number, number>();
  for (const word of points) {
    const line = lines.find((l) => l.words.includes(word))!;
    const start = mainOf(draft.doc).findLast((clip) => clip.startMs <= word.startMs)!.startMs;
    // At the beginning of a shot there is a cut already.
    const from = word.startMs - start < SHORTEST_SHOT_MS / 4 ? start : word.startMs - 40;
    if (from !== start) split(from);
    closeUntil.set(from, line.endMs);
  }
  for (const clip of mainOf(draft.doc)) {
    let since = clip.startMs;
    while (clipEnd(clip) - since > LONGEST_SHOT_MS) {
      const good = bestSplit(said, since, clipEnd(clip));
      if (good === undefined) break;
      split(good);
      since = good;
    }
  }

  const shots = mainOf(draft.doc);
  let near = false;
  let since = 0;
  const changes: OpInput[] = [];
  for (const [i, clip] of shots.entries()) {
    const close = [...closeUntil].some(
      ([from, to]) => clip.startMs >= from - 50 && clip.startMs < to - 200,
    );
    if (i && (close || clip.startMs - since >= SHORTEST_SHOT_MS)) {
      near = !near;
      since = clip.startMs;
    }
    const by = close ? CLOSE : near ? NEAR : 1;
    // After a close shot the picture opens up again.
    if (close) near = true;
    if (by !== 1) changes.push(closer(clip, by));
  }
  draft.do(...changes);
}

/** Between two words, best after a sentence or a comma, and about in the middle of what is left. */
function bestSplit(said: SpokenWord[], from: number, to: number): number | undefined {
  const ideal = Math.min(from + 3800, (from + to) / 2);
  let best: { at: number; cost: number } | undefined;
  for (const [i, word] of said.entries()) {
    const next = said[i + 1];
    if (!next || word.endMs < from + SHORTEST_SHOT_MS || next.startMs > to - SHORTEST_SHOT_MS)
      continue;
    const mark = /[.?!।]$/.test(word.text) ? 1500 : /[,;:]$/.test(word.text) ? 900 : 0;
    const cost = Math.abs(word.endMs - ideal) - mark;
    if (!best || cost < best.cost) best = { at: Math.round((word.endMs + next.startMs) / 2), cost };
  }
  return best?.at;
}

/** Larger around the face, also while the frame follows somebody. */
function closer(clip: Clip, by: number): OpInput {
  const { transform } = clip as Extract<Clip, { type: "video" | "image" }>;
  const grown = (prop: string, value: number) => {
    if (prop === "scale") return value * by;
    if (prop === "x" || prop === "y") return FACE[prop] + (value - FACE[prop]) * by;
    return value;
  };
  const round = (value: number) => Math.round(value * 1e4) / 1e4;
  const keyframes = Object.fromEntries(
    (["x", "y", "scale"] satisfies AnimatableProp[]).flatMap((prop) => {
      const frames = transform.keyframes[prop];
      return frames?.length
        ? [[prop, frames.map((k) => ({ ...k, value: round(grown(prop, k.value)) }))]]
        : [];
    }),
  );
  return {
    type: "clip.update",
    clipId: clip.id,
    patch: {
      transform: {
        x: round(grown("x", transform.x)),
        y: round(grown("y", transform.y)),
        scale: round(grown("scale", transform.scale)),
        ...(Object.keys(keyframes).length && { keyframes }),
      },
    },
  };
}

function soften(draft: Draft) {
  const clips = mainOf(draft.doc).filter((clip) => clip.type === "video");
  draft.do(
    ...clips.map((clip): OpInput => {
      const fade = Math.min(SOFT_CUT_MS, Math.floor(clip.durationMs / 4));
      return { type: "clip.update", clipId: clip.id, patch: { fadeInMs: fade, fadeOutMs: fade } };
    }),
  );
}

/** Every place where the words are said, because a key word can come back. */
const marked = (said: SpokenWord[], quote: string) => findWords(said, quote).flat();

function writeCaptions(
  draft: Draft,
  said: SpokenWord[],
  key: Set<SpokenWord>,
  corrections: { heard: string; write: string }[],
) {
  const old = draft.doc.tracks.filter((t) => t.role === "captions" && !t.locked);
  const track = old.find((t) => !translationOn(t)) ?? draft.trackFor("captions", 0, 1);
  const look = captionLook(draft.doc, "bold");
  const captionStyle = { ...look, highlight: "none" as const, wordsPerCue: 3 };
  const words = said.map((word) => (key.has(word) ? { ...word, emphasis: true } : word));
  draft.do(
    { type: "track.update", trackId: track.id, patch: { captionStyle, hidden: false } },
    { type: "captions.set", trackId: track.id, clips: captionCues(words, 3) },
  );
  for (const { heard, write } of corrections) {
    if (plain(heard) !== plain(write)) fixWords(draft, track.id, heard, write);
  }
}

function writeTitle(draft: Draft, title: string) {
  const end = mainOf(draft.doc).reduce((last, clip) => Math.max(last, clipEnd(clip)), 0);
  const durationMs = Math.min(TITLE_MS, end);
  const track = draft.trackFor("overlay", 0, durationMs);
  draft.do({
    type: "clip.add",
    trackId: track.id,
    clip: {
      type: "text",
      id: newId("clip"),
      startMs: 0,
      durationMs,
      text: title,
      transform: { x: 0.5, y: SAFE.top + 0.04 },
      style: {
        size: 0.034,
        weight: 800,
        color: "#111111",
        maxWidth: 0.64,
        background: { color: "#ffffff", padding: 0.35, radius: 0.2 },
      } as object,
      // There from the first frame, because that one is the picture people see before it plays.
      animateIn: "none",
      animateOut: "fade",
    },
  });
}

function report(session: EditSession, change: string, sound: string, missing: string[]) {
  const lines = phrases(session.words()).map(
    (l) => `[${span(l.startMs, l.endMs)}] ${oneLine(l.text)}`,
  );
  const lost = missing.length
    ? ` Not said in what stayed, so not marked: ${missing
        .slice(0, 8)
        .map((m) => quoted(m, 80))
        .join(", ")}.`
    : "";
  return `The talk is ${sec(session.durationMs)}s long now, with a clean voice, the face in the frame, captions, and closer shots at the cuts. ${change}${sound ? ` ${sound}` : ""}${lost}
What is said now:
${spoken(lines.join("\n"))}
Next: where a thing, a number, a place, or a list is named, show it with graphic (how "over") or a picture for 2.5 to 5 seconds, starting when it is said. Two or three in a reel, never over the first 3 seconds or the last sentence. Do not cut, reframe, or caption again. Then use look once, at the first second and in each graphic.`;
}
