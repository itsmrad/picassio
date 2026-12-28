import { rm } from "node:fs/promises";
import { join } from "node:path";
import type { Asset } from "../assets/service.ts";
import { AppError } from "../errors.ts";
import { type JobContext, PermanentError } from "../jobs/queue.ts";
import type { Services } from "../services.ts";
import { newWork } from "../work.ts";
import { analyse } from "./analyse.ts";
import type { Measures } from "./fields.ts";
import { assertMayLearnFrom } from "./gate.ts";
import { grid, takeStills } from "./measure/stills.ts";
import { LONGEST_RECIPE_MS, type MeasuredShot, type RecipeFacts } from "./read-recipe.ts";

/**
 * Reads how a video is made, so that the assistant can make one of the same kind about something
 * else. Only measuring, which is free: the assistant sees the pictures itself.
 */

export const EXAMPLE_JOB = "asset.example";
/** More could not be drawn in one answer. In a faster video, the shortest shots are joined. */
export const MOST_SHOTS = 24;
/** Raise this when what is measured changes. */
const VERSION = 1;

export interface ExampleFacts {
  version: number;
  facts: RecipeFacts;
  measures: Measures;
}

export function registerExamples(services: Services) {
  services.jobs.handle(EXAMPLE_JOB, (context) => run(services, context), { perPerson: 1 });
}

/** What was measured of a file before, or the job that is measuring it. */
export async function readExample({ jobs }: Services, asset: Asset, projectId: string) {
  if (asset.kind !== "video") {
    throw new AppError(422, "not_a_video", "The example has to be a video.");
  }
  if ((asset.durationMs ?? 0) > LONGEST_RECIPE_MS) {
    const text = `This works with videos of up to ${LONGEST_RECIPE_MS / 60_000} minutes. Tell the user to give a shorter one.`;
    throw new AppError(422, "too_long", text);
  }
  const { ownerId, id: assetId } = asset;
  await assertMayLearnFrom({ ownerId, kind: "upload" });
  const [last] = await jobs.ofAsset(ownerId, assetId, { type: EXAMPLE_JOB });
  const isOld = last?.status === "succeeded" && last.result?.version !== VERSION;
  if (last && !isOld && last.status !== "failed" && last.status !== "cancelled") return last;
  return jobs.enqueue({ type: EXAMPLE_JOB, ownerId, projectId, payload: { assetId } });
}

async function run(services: Services, { job, signal, progress }: JobContext) {
  const { ffmpeg, speech, assets } = services;
  const { ownerId } = job;
  const asset = await assets.get(String(job.payload.assetId), ownerId);
  const { video, done } = await fetched(services, asset, signal);
  try {
    let language = { code: asset.transcript?.language ?? "", guessed: false };
    const analysis = await analyse(video, {
      ...{ ffmpeg, signal, progress },
      transcribe: async () => {
        if (asset.transcript) return asset.transcript.words;
        // Nobody asked for this to cost anything.
        if (await speech.hearingUsd(ownerId, asset.durationMs ?? 0)) throw new Error("not free");
        const heard = await speech.hear({ ownerId, purpose: "style" }, video, { signal });
        language = { code: heard.language, guessed: heard.languageGuessed };
        return heard.words;
      },
      language: () => language,
      // No model is asked here, so what one would be shown is kept as "unread".
      recipe: () => Promise.reject(new Error("only measured")),
    });
    if (!analysis.unread) throw new PermanentError("The shots of this video could not be read.");
    const { facts } = analysis.unread;
    const spoken = (facts.words?.length ?? 0) / (facts.durationMs / 60_000);
    const result: ExampleFacts = {
      version: VERSION,
      facts: spoken < LEAST_WORDS_A_MINUTE ? { ...facts, words: facts.words && [] } : facts,
      measures: analysis.measures,
    };
    return { ...result };
  } finally {
    await done();
  }
}

async function fetched(services: Services, asset: Asset, signal: AbortSignal) {
  const work = await newWork(services, "example", asset);
  const video = join(work, "video");
  await services.storage.getFile(services.assets.fileKey(asset, "original"), video, signal);
  return { video, done: () => rm(work, { recursive: true, force: true }) };
}

/** Nothing can be told in less. It is mostly what a transition leaves over. */
const SHORTEST_MS = 450;
/** Speech fills more of a video than this. A stray word is music that was taken for a voice. */
const LEAST_WORDS_A_MINUTE = 20;

/** Joins the shortest shots with a neighbour until all can be seen, and there are few enough. */
export function fewer(shots: MeasuredShot[], most = MOST_SHOTS): MeasuredShot[] {
  const list = shots.map((s) => ({ ...s }));
  const length = (s: MeasuredShot) => s.endMs - s.startMs;
  while (list.length > 1) {
    const at = list.reduce((least, s, i) => (length(s) < length(list[least]!) ? i : least), 0);
    if (list.length <= most && length(list[at]!) >= SHORTEST_MS) break;
    const into = at ? at - 1 : 0;
    list.splice(into, 2, { ...list[into]!, endMs: list[into + 1]!.endMs });
  }
  return list;
}

const PICTURES_A_SHEET = 12;
const MOST_SHEETS = 4;

/** Pictures of every shot, a few on each sheet, in the order of the video. */
export async function sheetsOf(
  services: Services,
  asset: Asset,
  shots: MeasuredShot[],
  signal: AbortSignal,
) {
  const { ffmpeg } = services;
  const { video, done } = await fetched(services, asset, signal);
  try {
    const { video: shape, durationMs } = await ffmpeg.probe(video, { signal });
    const each = Math.max(1, Math.min(4, Math.floor((PICTURES_A_SHEET * 3) / shots.length)));
    const moments = shots.flatMap((shot, i) =>
      Array.from({ length: each }, (_, n) => ({
        shot: i + 1,
        atMs: Math.round(shot.startMs + ((n + 0.5) / each) * (shot.endMs - shot.startMs)),
      })),
    );
    const times = moments.slice(0, PICTURES_A_SHEET * MOST_SHEETS).map((m) => m.atMs);
    const stills = await takeStills(ffmpeg, video, { ...shape!, durationMs }, times, signal, 480);
    const sheets = [];
    for (let i = 0; i < stills.length; i += PICTURES_A_SHEET) {
      const some = stills.slice(i, i + PICTURES_A_SHEET);
      const named = some.map(({ atMs }) => moments.find((m) => m.atMs === atMs)!.shot);
      sheets.push({ data: await grid(ffmpeg, some, signal), shots: named });
    }
    return sheets;
  } finally {
    await done();
  }
}
