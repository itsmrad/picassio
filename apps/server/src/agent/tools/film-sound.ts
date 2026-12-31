import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { AssetRef, AudioClip, newId } from "@picassio/core";
import { z } from "zod";
import { type Asset, Assets } from "../../assets/service.ts";
import type { FilmEffect, FilmShot } from "../../db/schema.ts";
import { AppError } from "../../errors.ts";
import { inFolder } from "../../films/index-page.ts";
import { oneAtATime } from "../../films/line.ts";
import { makeSounds } from "../../films/locked.ts";
import { noteShot } from "../../films/store.ts";
import { Draft } from "../draft.ts";
import { clipOf, hitOf, momentOf, moveClip, putAt } from "../film-effects.ts";
import { fetchSound, whenReady } from "../free-sound.ts";
import { setLevel } from "../level.ts";
import type { EditSession } from "../session.ts";
import { sec } from "../time.ts";
import { FilmName, filmCalled, ShotId, waitingOf } from "./films.ts";
import { defineTool, refuseInReview } from "./tool.ts";
import { patienceMs } from "./waiting.ts";

const LONGEST = 10;
/** A recording begins at most so long before its loudest moment, and ends so long after it. */
const [LEAD_MS, TAIL_MS] = [1500, 3000];

const Effect = z.object({
  name: z.string().trim().min(1).max(40).describe('What it is, such as "claw snaps"'),
  shot: ShotId.optional().describe("The shot in which it happens. Needed for a new one"),
  word: z.string().max(60).optional().describe("The word of its line. Without it, its beginning"),
  nth: z.number().int().min(1).max(50).optional().describe("Which one, if it is said again"),
  after: z.number().min(-5).max(30).optional().describe("Seconds after the word"),
  code: z
    .string()
    .max(6000)
    .optional()
    .describe("Makes it: JavaScript for Web Audio, as the guide page sound says"),
  seconds: z.number().min(0.05).max(LONGEST).default(1).describe("With code: how long it is"),
  find: z
    .string()
    .min(2)
    .max(80)
    .optional()
    .describe("Or 2 to 4 English words, to find a recording on the internet"),
  file: z.string().optional().describe("Or a sound of the project"),
  remove: z.boolean().optional(),
});
type Effect = z.infer<typeof Effect>;

export const filmSound = defineTool({
  name: "film_sound",
  title: "Adding the sounds of the film",
  description:
    "Give a film the sounds of its deeds, when its shots are on the timeline. Read film_guide page sound first. Each belongs to a shot and a word, is loudest exactly then, stays under every voice, and follows when the shot is filmed again. Send only what is new or different: the same name with new code takes the place of the old sound, and without code, find, or file only its moment changes. Music comes from find_sound. You cannot hear it, so do not say how it sounds.",
  input: z.object({ film: FilmName, effects: z.array(Effect).min(1).max(12) }),
  does: "edit",
  async run(session, input, signal = new AbortController().signal) {
    refuseInReview(session);
    const film = await filmCalled(session, input.film);
    const changed = new Set<FilmShot>();
    const problems: string[] = [];
    const heard: string[] = [];
    const files = await soundsOf(session, input.effects, problems, signal);
    const draft = new Draft(session.doc);
    let levels = "";
    for (const [i, effect] of input.effects.entries()) {
      const { name, remove } = effect;
      const { asset, credit } = files[i] ?? {};
      const hasSource = effect.code || effect.find || effect.file;
      if (hasSource && !asset) continue;
      const home = film.shots.find(({ effects }) => effects?.some((e) => e.name === name));
      const old = home?.effects?.find((e) => e.name === name);
      const oldClip = old && clipOf(draft.doc, old);
      const shot = effect.shot ? film.shots.find(({ id }) => id === effect.shot) : home;
      const refuse = (why: string) => problems.push(`${name}: ${why}`);
      if (remove) {
        if (oldClip) draft.do({ type: "clip.remove", clipIds: [oldClip.id] });
        if (home) {
          home.effects = home.effects!.filter((e) => e !== old);
          changed.add(home);
        }
        continue;
      }
      if (!shot) {
        refuse(`Say its shot, one of ${film.shots.map(({ id }) => id).join(", ")}.`);
        continue;
      }
      if (!asset && !oldClip) {
        refuse("It is not there yet. Give code, find, or file.");
        continue;
      }
      const { word, nth, after } = effect;
      const isMoved = effect.shot || word || nth !== undefined || after !== undefined;
      const moment = isMoved || !old ? { word, nth, after } : old;
      const at = await momentOf(session, draft.doc, film.takes, shot.id, moment);
      if (typeof at === "string") {
        refuse(at);
        continue;
      }
      const hitMs = asset ? await hitOf(session, asset, signal) : old!.hitMs;
      const inMs = effect.code ? 0 : Math.max(0, hitMs - LEAD_MS);
      const clip = asset
        ? clipFrom(asset, name, inMs, effect.code ? undefined : hitMs - inMs + TAIL_MS)
        : oldClip!;
      const placed = putAt(draft.doc, clip, hitMs, at);
      if (!placed) {
        refuse("The film is over by then.");
        continue;
      }
      if (asset) {
        if (oldClip) draft.do({ type: "clip.remove", clipIds: [oldClip.id] });
        if (!draft.doc.assets[asset.id]) {
          draft.do({ type: "asset.add", asset: AssetRef.parse(Assets.ref(asset)) });
        }
        const track = draft.trackFor("sfx", placed.startMs, placed.durationMs);
        draft.do({ type: "clip.add", trackId: track.id, clip: placed });
        levels = await setLevel(session, draft, asset, [placed.id], signal);
      } else moveClip(draft, placed);
      if (home) {
        home.effects = home.effects!.filter((e) => e !== old);
        changed.add(home);
      }
      const { word: said, nth: which, after: later } = moment;
      const made: FilmEffect = {
        name,
        word: said,
        nth: which,
        after: later,
        hitMs,
        clipId: clip.id,
      };
      shot.effects = [...(shot.effects ?? []), made];
      changed.add(shot);
      heard.push(`${name} at ${sec(at)}s${credit ?? ""}`);
    }
    const change = draft.ops.length ? await session.edit("Sounds of the film", draft.ops) : "";
    for (const { id, effects } of changed)
      await noteShot(session.services, session.options, film.name, id, { effects });
    return {
      text: [
        heard.length && `Loudest exactly then: ${heard.join(", ")}. ${change}${levels}`,
        !heard.length && change,
        problems.length &&
          `These are missing. Repair them, or leave them out:\n${problems.join("\n")}`,
      ]
        .filter(Boolean)
        .join("\n\n"),
    };
  },
});

const clipFrom = (asset: Asset, name: string, inMs: number, mostMs = Number.POSITIVE_INFINITY) =>
  AudioClip.parse({
    ...{ type: "audio", id: newId("clip"), assetId: asset.id, name, startMs: 0, inMs },
    durationMs: Math.min(mostMs, asset.durationMs! - inMs),
  });

/** The files of these effects, in their order. What could not be had is among the problems. */
async function soundsOf(
  session: EditSession,
  effects: Effect[],
  problems: string[],
  signal: AbortSignal,
): Promise<({ asset: Asset; credit?: string } | undefined)[]> {
  const { services, options } = session;
  const written = effects.filter(({ code }) => code);
  const waiting = waitingOf(session, signal);
  const sounds = JSON.stringify(written.map(({ code, seconds }) => ({ code, seconds })));
  const made = written.length
    ? await oneAtATime(`look ${options.ownerId}`).in(
        () =>
          inFolder(services, options, { "sounds.json": sounds }, (folder) =>
            makeSounds(services, folder, waiting),
          ),
        waiting,
      )
    : [];
  const files: ({ asset: Asset; credit?: string } | undefined)[] = [];
  // One after the other, so that chance never takes one recording twice.
  for (const effect of effects) {
    const { name, code, find, file } = effect;
    try {
      if (code) {
        const wav = made[written.indexOf(effect)]!;
        if (typeof wav === "string") throw new AppError(422, "wrong_code", wav);
        files.push({ asset: await keep(session, name, wav, signal) });
      } else if (find) files.push(await fetchSound(session, find, "effect", signal));
      else if (file) files.push({ asset: await usable(session, file) });
      else files.push(undefined);
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      problems.push(`${name}: ${error.message}`);
      files.push(undefined);
    }
  }
  return files;
}

async function usable(session: EditSession, file: string) {
  const asset = await session.file(file);
  if (asset.status === "ready" && asset.hasAudio && asset.durationMs) return asset;
  throw new AppError(422, "no_sound", "This file has no sound, or is not ready yet.");
}

/** Puts a new sound among the project's files, as if it had been uploaded. */
async function keep(session: EditSession, name: string, wav: Buffer, signal: AbortSignal) {
  const { services, options } = session;
  const { assets } = services;
  const { ownerId, projectId } = options;
  await assets.checkRoom(ownerId, wav.length);
  const asset = await assets.create({
    ...{ ownerId, projectId, name, kind: "audio", mime: "audio/wav" },
    ...{ status: "processing", source: "generated", sizeBytes: wav.length },
  });
  const path = assets.uploadPath(asset.id);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, wav);
  await assets.ingest(asset, path);
  const ready = await whenReady(session, asset.id, Date.now() + patienceMs(options), signal);
  if (!ready) throw new AppError(422, "wrong_code", "What it makes is not a sound.");
  return ready;
}
