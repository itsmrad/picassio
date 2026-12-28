import { createHash } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { AssetRef, Clip, clipEnd, isVisual, newId, type TranscriptWord } from "@picassio/core";
import { type GraphicSpec, type Hit, hitsIn, timeToNarration } from "@picassio/graphics";
import { z } from "zod";
import { type Asset, Assets } from "../../assets/service.ts";
import { AppError } from "../../errors.ts";
import { type Ready, whatIsReady } from "../../generate/ready.ts";
import { GenerateRequest } from "../../generate/request.ts";
import { Draft } from "../draft.ts";
import type { EditSession } from "../session.ts";
import { sec } from "../time.ts";
import { findVoice, voicesOf } from "./making.ts";
import { checkLimit, refuseWhileClosed } from "./plan.ts";
import { defineTool } from "./tool.ts";
import { ASK_EVERY_MS, forPrice, patienceMs } from "./waiting.ts";

type GraphicClip = Extract<Clip, { type: "graphic" }>;

/** Quiet before the first word of a drawing, after its last, and at the end of the film. */
const BEFORE_MS = 90;
const AFTER_MS = 170;
const END_MS = 900;
/** Those of the free voices that tell well. Which one it is depends on the project, so films differ. */
const TELLERS = ["Milo", "June", "Archie", "Carmen", "Ellis", "Tess", "Rupert", "Pip"];

export const speakDrawings = defineTool({
  name: "speak_drawings",
  title: "Speaking the lines",
  description:
    "Read the lines of all drawings on the timeline aloud, make each step begin as its words are said, make each drawing as long as its lines, and put sounds on what lands, bursts, or rushes by. Call it when all drawings are there, once, and again after you changed a line: it only speaks what is new. Free with the voices of this server, in English.",
  input: z.object({
    voice: z
      .string()
      .max(100)
      .optional()
      .describe('Only if the user wants a certain one. "list" says which there are'),
    sounds: z.boolean().default(true),
  }),
  does: "generate",
  async run(session, input, signal = new AbortController().signal) {
    const { generate } = session.services;
    const { ownerId, projectId } = session.options;
    const ready = (await whatIsReady(session.services, ownerId)).voice;
    if (input.voice === "list") return { text: voicesOf(ready, undefined).text };
    const told = session.doc.tracks
      .filter((track) => track.role === "main")
      .flatMap((track) => track.clips)
      .flatMap((clip) => {
        const text = clip.type === "graphic" ? linesOf(clip) : "";
        return clip.type === "graphic" && text ? [{ clip, text }] : [];
      });
    if (!told.length) {
      throw new AppError(
        422,
        "nothing_to_say",
        "There is no drawing with words yet. Make them first.",
      );
    }
    if (ready.problem) {
      const text = `${ready.problem} So the film cannot speak yet. Tell the user this, in one sentence.`;
      throw new AppError(422, "no_voice", text);
    }
    const who = input.voice ?? teller(ready, projectId);
    const chosen = who ? findVoice(ready, undefined, who) : {};
    const parts = told.map(({ clip, text }) => ({ clip, text, name: nameOf(text, who) }));
    const missing = parts.filter(({ name }) => !voiceCalled(session, name));
    if (missing.length) {
      const requests = missing.map(({ text, name }) =>
        GenerateRequest.parse({ kind: "voice", prompt: text, name, projectId, ...chosen }),
      );
      let [usd, mostUsd, model] = [0, 0, ""];
      for (const request of requests) {
        const price = await generate.estimateMost(request, ownerId);
        usd += price.usd;
        model = price.model ?? model;
        mostUsd += price.mostUsd;
      }
      refuseWhileClosed(session);
      await checkLimit(
        session,
        {
          kind: "voice",
          count: requests.length,
          what: "the words of the film",
          usd,
          model: requests[0]!.model,
        },
        mostUsd,
      );
      const spend = { ownerId, projectId, purpose: "voice", ...session.mediaSpend };
      // Read whole, because one line alone does not tell whose words it quotes.
      await generate.checkScript(spend, requests[0]!, parts.map(({ text }) => text).join("\n\n"));
      for (const request of requests) {
        session.library.unshift(await generate.start(spend, request, undefined, true));
      }
    }
    const voices = await voicesMade(
      session,
      parts.map(({ name }) => name),
      signal,
    );
    if (!voices) {
      return {
        text: "The voice is still speaking the lines. Call speak_drawings once more to wait for it and to fit the drawings.",
        said: "Speaking the lines",
      };
    }
    const change = await fitToVoices(session, parts, voices, input.sounds);
    return {
      text: `${who ?? "A voice"} reads all ${parts.length} drawings aloud${missing.length ? "" : ", as before"}. Each step now begins with its words. The film is ${sec(session.durationMs)}s long. If that is more than 4 seconds from what was asked, make lines longer or shorter and call this again, and do not use set_length. ${change}`,
      said: `Spoke the lines ${forPrice(0)}`,
    };
  },
});

const stepsOf = ({ graphic }: GraphicClip) =>
  graphic.template === "drawing"
    ? ((graphic.content as { steps?: { say?: string }[] }).steps ?? [])
    : [];
const bare = (say = "") => say.replaceAll("*", "").trim();
/** What a voice reads for a drawing. A line without an end would run into the next. */
const linesOf = (clip: GraphicClip) =>
  stepsOf(clip)
    .map(({ say }) => bare(say))
    .filter(Boolean)
    .map((line) => (/[.!?…:,;]$/.test(line) ? line : `${line}.`))
    .join(" ");

/** The same words in the same voice are spoken once. */
const nameOf = (text: string, who = "") =>
  `Voice ${createHash("sha256").update(`${who} ${text}`).digest("hex").slice(0, 8)}: ${text.slice(0, 50)}`;
const voiceCalled = (session: EditSession, name: string): Asset | undefined =>
  session.library.find((a) => a.name === name && a.status !== "failed" && !a.deletedAt);

function teller(ready: Ready, projectId: string): string | undefined {
  const names = new Set(ready.models[0]?.voices?.map((v) => v.name));
  const able = TELLERS.filter((name) => names.has(name));
  return able[createHash("sha256").update(projectId).digest()[0]! % Math.max(1, able.length)];
}

/** The files, or nothing while some are still being made. */
async function voicesMade(session: EditSession, names: string[], signal: AbortSignal) {
  const ids = names.map((name) => voiceCalled(session, name)!.id);
  const until = Date.now() + patienceMs(session.options);
  for (;;) {
    const files = await session.services.assets.getMany(ids, session.options.ownerId);
    const found = ids.map((id) => files.find((a) => a.id === id));
    if (found.some((a) => !a || a.status === "failed")) {
      await session.reloadFiles();
      const why = found.find((a) => a?.error)?.error ?? "";
      const text = `A line could not be spoken. ${why} Call speak_drawings again to try once more.`;
      throw new AppError(502, "no_voice", text);
    }
    if (found.every((a) => a!.status === "ready")) {
      await session.reloadFiles();
      return ids.map((id) => session.library.find((a) => a.id === id)!);
    }
    if (Date.now() > until) return;
    await sleep(ASK_EVERY_MS, undefined, { signal });
  }
}

/** Words with their times. A voice that brings none is taken to speak evenly. */
function wordsOf(voice: Asset, text: string): Pick<TranscriptWord, "text" | "startMs" | "endMs">[] {
  if (voice.transcript?.words.length) return voice.transcript.words;
  const words = text.split(/\s+/);
  const letters = words.reduce((sum, word) => sum + word.length + 2, 0);
  let at = 0;
  return words.map((word) => {
    const startMs = (at / letters) * voice.durationMs!;
    at += word.length + 2;
    return { text: word, startMs, endMs: (at / letters) * voice.durationMs! };
  });
}

const SOUND: Record<Hit["kind"], { id: string; gainDb: number }> = {
  land: { id: "thud-soft", gainDb: -9 },
  burst: { id: "hit-deep", gainDb: -12 },
  pop: { id: "pop", gainDb: -15 },
  rush: { id: "whoosh-soft", gainDb: -14 },
};
/** What is heard first when several things happen at once. */
const LOUDEST: Hit["kind"][] = ["burst", "land", "rush", "pop"];
const APART_MS = 650;
const OURS = "Sound of a drawing";

async function fitToVoices(
  session: EditSession,
  parts: { clip: GraphicClip; text: string }[],
  voices: Asset[],
  withSounds: boolean,
) {
  const draft = new Draft(session.doc);
  // What an earlier call placed goes, so that nothing is heard twice.
  const spokenNames = /^Voice [0-9a-f]{8}: /;
  const placed = draft.doc.tracks.flatMap((track) =>
    track.clips.filter(
      (c) => c.type === "audio" && (c.name === OURS || spokenNames.test(c.name ?? "")),
    ),
  );
  if (placed.length) draft.do({ type: "clip.remove", clipIds: placed.map((c) => c.id) });
  const main = () => draft.doc.tracks.find((t) => t.role === "main")!.clips;
  const hits: { kind: Hit["kind"]; atMs: number }[] = [];
  for (const [i, { clip: old, text }] of parts.entries()) {
    const voice = voices[i]!;
    const clip = main().find((c) => c.id === old.id)!;
    const isLast = clip.id === main().at(-1)!.id;
    const crossing = clip.type === "graphic" ? (clip.transitionIn?.durationMs ?? 0) : 0;
    const lead = BEFORE_MS + crossing * 0.4;
    const durationMs = Math.round(lead + voice.durationMs! + (isLast ? END_MS : AFTER_MS));
    const toMs = clip.startMs + durationMs;
    if (toMs !== clipEnd(clip))
      draft.do({ type: "clip.trim", clipId: clip.id, edge: "end", toMs, ripple: "all" });

    const spoken = wordsOf(voice, text).map((w) => ({
      text: w.text,
      startMs: w.startMs + lead,
      endMs: w.endMs + lead,
    }));
    const steps = stepsOf(old).map((step) => {
      const cue = bare(step.say).split(/\s+/).slice(0, 4).join(" ");
      return { ...step, ...(cue && { cue }) };
    });
    const spec = old.graphic as unknown as GraphicSpec;
    const timed = timeToNarration(
      { ...spec, content: { ...spec.content, steps } },
      spoken,
      durationMs,
    ).spec;
    draft.do({ type: "clip.update", clipId: clip.id, patch: { graphic: { ...timed } } });

    if (!draft.doc.assets[voice.id])
      draft.do({ type: "asset.add", asset: AssetRef.parse(Assets.ref(voice)) });
    const startMs = Math.round(clip.startMs + lead);
    const sound = Clip.parse({
      ...{ type: "audio", id: newId("clip"), assetId: voice.id, name: voice.name },
      ...{ startMs, durationMs: Math.floor(voice.durationMs!) },
    });
    const track = draft.trackFor("voice", startMs, voice.durationMs!);
    draft.do({ type: "clip.add", trackId: track.id, clip: sound });
    if (crossing) hits.push({ kind: "rush", atMs: clip.startMs });
    for (const hit of hitsIn(timed, durationMs))
      hits.push({ ...hit, atMs: hit.atMs + clip.startMs });
  }
  if (withSounds) await addSounds(session, draft, hits);
  return session.edit("Speak the lines", draft.ops);
}

async function addSounds(session: EditSession, draft: Draft, hits: Hit[]) {
  const { ownerId, projectId } = session.options;
  const taken: number[] = [];
  const end = Math.max(...draft.doc.tracks.flatMap((t) => t.clips.filter(isVisual).map(clipEnd)));
  for (const kind of LOUDEST) {
    const wanted = hits.filter((h) => h.kind === kind);
    if (!wanted.length) continue;
    const { id, gainDb } = SOUND[kind];
    const asset = await session.services.assets.addSound(ownerId, id, projectId);
    if (!session.library.some((a) => a.id === asset.id)) session.library.unshift(asset);
    for (const { atMs } of wanted) {
      const startMs = Math.round(atMs);
      const durationMs = Math.floor(Math.min(asset.durationMs!, end - startMs));
      if (durationMs < 80 || taken.some((at) => Math.abs(at - startMs) < APART_MS)) continue;
      taken.push(startMs);
      if (!draft.doc.assets[asset.id])
        draft.do({ type: "asset.add", asset: AssetRef.parse(Assets.ref(asset)) });
      const clip = Clip.parse({
        ...{ type: "audio", id: newId("clip"), assetId: asset.id, name: OURS },
        ...{ startMs, durationMs, gainDb },
      });
      const track = draft.trackFor("sfx", startMs, durationMs);
      draft.do({ type: "clip.add", trackId: track.id, clip });
    }
  }
}
