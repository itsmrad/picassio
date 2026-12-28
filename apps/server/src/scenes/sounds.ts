import { createHash } from "node:crypto";
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setImmediate as breathe } from "node:timers/promises";
import type { FilmPlan } from "@picassio/scenes";
import { playRooms, soundsOf } from "@picassio/scenes/foley/rooms";
import { heardIn, playFoley } from "@picassio/scenes/foley/track";
import { playScore, type Sound, waveFile } from "@picassio/scenes/score";
import type { Asset } from "../assets/service.ts";
import { line } from "../line.ts";
import { ingest } from "../media/ingest.ts";
import type { Services } from "../services.ts";
import { newWork } from "../work.ts";
import { bedsIn, recordedTakes } from "./recordings.ts";

/** The sound of a long film takes 200 MB while it is made. */
const inTurn = line();

interface Place {
  ownerId: string;
  projectId: string;
  /** What the project has already. The same sound is made once. */
  library: Asset[];
}

/** The music of a film as a file of the project, or nothing if it has no score. */
export async function musicFor(
  services: Services,
  place: Place,
  title: string,
  plan: FilmPlan,
  signal: AbortSignal,
) {
  if (!plan.score) return;
  const { score, seconds, sound } = plan;
  const starts = plan.shots.map(({ id, from }) => [id, from]);
  const hits = sound.noises.filter((n) => n.hit).map((n) => n.from);
  return keep(services, place, `Music for ${title}`, [score, seconds, starts, hits], signal, () =>
    played(playScore(plan), signal),
  );
}

/** Steps, knocks, doors, and all other contacts of a film, each at its moment, as one file. */
export const contactsFor = (
  services: Services,
  place: Place,
  title: string,
  plan: FilmPlan,
  signal: AbortSignal,
) =>
  keep(
    services,
    place,
    `Sounds of ${title}`,
    ["contacts", heardIn(plan), plan.seconds],
    signal,
    async () => played(playFoley(plan, await recordedTakes(services.ffmpeg)), signal),
  );

/** The quiet sound of the places of a film, as one file. */
export const roomsFor = (
  services: Services,
  place: Place,
  title: string,
  plan: FilmPlan,
  signal: AbortSignal,
) => {
  const airs = plan.shots.map((shot) => [shot.from, soundsOf(shot)]);
  const hits = plan.sound.noises.filter((n) => n.hit).map((n) => n.from);
  return keep(
    services,
    place,
    `Places of ${title}`,
    ["places", airs, hits, plan.seconds],
    signal,
    async () => played(playRooms(plan, await bedsIn(services.ffmpeg, plan)), signal),
  );
};

async function played(playing: Generator<undefined, Sound | undefined>, signal: AbortSignal) {
  let next = playing.next();
  while (!next.done) {
    await breathe(undefined, { signal });
    next = playing.next();
  }
  return next.value;
}

const VERSION = 2;
async function keep(
  services: Services,
  { ownerId, projectId, library }: Place,
  name: string,
  from: unknown[],
  signal: AbortSignal,
  make: () => Promise<Sound | undefined>,
): Promise<Asset | undefined> {
  const made = createHash("sha256")
    .update(JSON.stringify([VERSION, ...from]))
    .digest("hex")
    .slice(0, 24);
  const same = library.find((a) => a.generation?.made === made && a.status === "ready");
  if (same) return same;
  const { assets, ffmpeg } = services;
  const work = await newWork(services, "sound", { ownerId, projectId });
  try {
    const [wave, path] = [join(work, "sound.wav"), join(work, "sound.m4a")];
    const length = await inTurn(
      signal,
      () => {},
      async () => {
        const sound = await make();
        if (sound) await writeFile(wave, waveFile(sound));
        return sound?.[0].length;
      },
    );
    if (!length) return;
    await ffmpeg.run(["-i", wave, "-c:a", "aac", "-b:a", "192k", path], { signal });
    const asset = await assets.createIfItFits({
      ...{ ownerId, projectId, name, kind: "audio", status: "processing", source: "generated" },
      ...{ mime: "audio/mp4", hasAudio: true, generation: { made } },
      sizeBytes: length,
      durationMs: Math.round(length / 48),
    });
    const job = { ownerId, projectId, payload: { assetId: asset.id, path } };
    await ingest(services, { job, signal, progress: () => {} });
    const [ready] = await assets.getMany([asset.id], ownerId);
    library.unshift(ready!);
    return ready;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
