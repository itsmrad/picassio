import {
  CHOSEN_SOUNDS,
  type Clip,
  type ClipOf,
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
import { lookAt, SIGHTS_PER_SECOND } from "../../smart/look.ts";
import { sourceRange } from "../../smart/reframe.ts";
import { closer, type FaceSpot } from "../closer.ts";
import { placesToCover } from "../cover.ts";
import { Draft } from "../draft.ts";
import type { EditSession } from "../session.ts";
import { afterCut, between, findTakes, type Loudness } from "../takes.ts";
import { sec, span, Time } from "../time.ts";
import { mainTrack, oneLine, quoted, spoken } from "../view.ts";
import { fixWords } from "./finishing.ts";
import { smartEdit } from "./smart.ts";
import { librarySound } from "./sounds.ts";
import { defineTool, type ToolResult } from "./tool.ts";
import { patienceMs } from "./waiting.ts";

/** Closer at every other cut, so that a cut looks meant and not like a jump. */
const NEAR = 1.12;
/** On what matters most. */
const CLOSE = 1.25;
/** Faster changes of the picture are hard to watch. */
const SHORTEST_SHOT_MS = 1800;
/** Nothing new for longer than this is dull. */
const LONGEST_SHOT_MS = 5500;
/** Hides the click where two pieces of sound meet. */
const SOFT_CUT_MS = 12;
const TITLE_MS = 3200;
/** Eyes that are this much brighter than this person's usual are shut. Measured: 1.4 to 1.8, open up to 1.2. */
const SHUT = 1.35;
const SIGHT_MS = 1000 / SIGHTS_PER_SECOND;

const music = CHOSEN_SOUNDS.filter((s) => s.kind === "music");

export const talkingVideo = defineTool({
  name: "talking_video",
  title: "Editing the talk",
  description: `Turns a raw recording of somebody who talks into a finished reel, in one call. Use it, and not the single tools, when the user wants a reel, a short, or a finished video from a recording of a person talking. You choose what is said and in which order. It does the rest by itself: cleans the voice, keeps the face in the frame, cuts pauses, "um", and first tries without cutting a word, moves closer at cuts, adds captions with the key words marked, a title, and quiet music. Its answer lists the stretches to cover with pictures or graphics afterwards. Call it once, on the raw recording.`,
  input: z.object({
    parts: z
      .array(z.object({ from: Time, to: Time }))
      .min(1)
      .max(40)
      .describe(
        "What stays, by the times in the transcript, in the order it is heard. The first is the strongest sentence of all, wherever it was said: a claim, a surprise, or a problem that touches the viewer. Never a greeting. Whole sentences only, each once. Leave out what is weak, said twice, or not clear without the rest. A reel is 20 to 45 seconds, and as short as the idea allows",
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
        "3 to 7 words over the first seconds that make a stranger stay: what is at stake, in everyday words, without a name or a short form that only insiders know. Only what the talk really says",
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
    // One wait for both, because programs give up on a call that takes a minute.
    const until = Date.now() + patienceMs(session.options);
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
        Math.max(1000, until - Date.now()),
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
    const faces = await facesIn(session, signal);
    const close = moveCamera(draft, said, points, faces);
    const [opening] = mainOf(draft.doc);
    const startsShut =
      !!opening && !!faces.get(opening.assetId)?.shutAt(sourceRange(opening).startMs);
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
    return {
      text: report(session, change, heard, missing, { close, startsShut }),
      said: "Edited the talk",
    };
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

/** Where the face usually is in each recording. `reframe` has looked already, so this is quick. */
async function facesIn(session: EditSession, signal = new AbortController().signal) {
  const { services, options, doc } = session;
  const faces = new Map<string, FaceSpot & { shutAt: (ms: number) => boolean }>();
  const clips = mainOf(doc);
  for (const asset of session.library.filter((a) => a.kind === "video")) {
    const shown = clips.filter((clip) => clip.assetId === asset.id).map(sourceRange);
    if (!shown.length) continue;
    const range = {
      startMs: Math.min(...shown.map((r) => r.startMs)),
      endMs: Math.max(...shown.map((r) => r.endMs)),
    };
    const place = { ownerId: options.ownerId, projectId: options.projectId };
    const look = await lookAt(services, asset, range, { place, signal }).catch(() => {
      signal.throwIfAborted();
      return undefined;
    });
    // Without a face, the picture still comes closer at the cuts.
    if (!look) continue;
    const seen = look.sights.flatMap(({ atMs, faces }) => {
      const [face] = faces.toSorted((a, b) => b.h - a.h);
      return face ? [{ ...face, atMs }] : [];
    });
    // Seen now and then, it can be a picture on the wall.
    if (seen.length < look.sights.length / 3) continue;
    const usual = (key: "x" | "y" | "h" | "eyes") =>
      seen.map((face) => face[key]).sort((a, b) => a - b)[Math.floor(seen.length / 2)]!;
    const shutAt = (ms: number) =>
      seen.some((f) => Math.abs(f.atMs - ms) <= SIGHT_MS && f.eyes > usual("eyes") * SHUT);
    faces.set(asset.id, { x: usual("x"), y: usual("y"), h: usual("h"), shutAt });
  }
  return faces;
}

const isPicture = (clip: Clip): clip is ClipOf<"video"> | ClipOf<"image"> =>
  clip.type === "video" || clip.type === "image";
const mainOf = (doc: ProjectDoc) =>
  doc.tracks.find((t) => t.role === "main")!.clips.filter(isPicture);

/**
 * Splits what stands still for too long, and changes how close the picture is at the cuts. Answers with
 * the times where it is closest.
 */
function moveCamera(
  draft: Draft,
  said: SpokenWord[],
  points: SpokenWord[],
  faces: Map<string, FaceSpot>,
): Range[] {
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
    const source = draft.doc.assets[clip.assetId];
    if (!source?.width || !source.height || clip.transform.fit !== "cover") continue;
    const size = { width: source.width, height: source.height };
    changes.push(closer(clip, by, size, draft.doc.canvas, faces.get(clip.assetId)));
  }
  draft.do(...changes);
  return [...closeUntil];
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

function report(
  session: EditSession,
  change: string,
  sound: string,
  missing: string[],
  shots: { close: Range[]; startsShut: boolean },
) {
  const said = session.words();
  const lines = phrases(said, 250);
  const lost = missing.length
    ? ` Not said in what stayed, so not marked: ${missing
        .slice(0, 8)
        .map((m) => quoted(m, 80))
        .join(", ")}.`
    : "";
  const cover = placesToCover(lines, { ...shots, endMs: session.durationMs }).map(([from, to]) => {
    const heard = said.filter((word) => word.endMs > from && word.startMs < to);
    return `[${span(from, to)}] ${oneLine(heard.map((word) => word.text).join(" "))}`;
  });
  const next = cover.length
    ? `Next: one face for the whole time is dull. Cover each of these stretches, from its first to its last second, with what is said in it, and leave the rest to the face.${shots.startsShut ? " The first one is needed most, because the eyes are shut there. The title stays on top of it." : ""}
${spoken(cover.join("\n"))}
For what a camera could see, use a real picture: find_pictures if you have it, or the user's own files. For a number, a list, a cause, or a comparison, use graphic with how "over", all in one theme. When a name or a short form is said that a stranger does not know, write in a few words what it is on the first picture of it. `
    : "";
  return `The talk is ${sec(session.durationMs)}s long now, with a clean voice, the face in the frame, captions, and closer shots at the cuts. ${change}${sound ? ` ${sound}` : ""}${lost}
What is said now:
${spoken(lines.map((l) => `[${span(l.startMs, l.endMs)}] ${oneLine(l.text)}`).join("\n"))}
${next}Do not cut, reframe, or caption again, and leave the captions where they are. Then use look once, at the first second and in each stretch.`;
}
