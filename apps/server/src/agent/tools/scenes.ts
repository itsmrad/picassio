import { createHash } from "node:crypto";
import { rm } from "node:fs/promises";
import { cpus } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import { findSound } from "@picassio/core";
import { type FilmInput, spokenText, WAY_NAMES } from "@picassio/scenes";
import { MADE } from "@picassio/scenes/foley/sounds";
import { kitText } from "@picassio/scenes/kit";
import { WAYS } from "@picassio/scenes/ways";
import { z } from "zod";
import type { Asset } from "../../assets/service.ts";
import { AppError } from "../../errors.ts";
import { GenerateRequest } from "../../generate/request.ts";
import { openCamera, requireCamera } from "../../scenes/browser.ts";
import { type Change, type Checked, changed, check } from "../../scenes/change.ts";
import { FILM_JOB, isFilmed, sceneOf, sizeAt, startFilming } from "../../scenes/film.ts";
import { arrange } from "../../scenes/place.ts";
import { contactsFor, musicFor, roomsFor } from "../../scenes/sounds.ts";
import type { Scene } from "../../scenes/store.ts";
import { type Heard, listenTo } from "../../scenes/voices.ts";
import { newWork } from "../../work.ts";
import { Draft } from "../draft.ts";
import { type EditSession, MEDIA_LIMIT_USD, mediaRun } from "../session.ts";
import { sec } from "../time.ts";
import { contained, cutTo, quoted } from "../view.ts";
import { findVoice } from "./making.ts";
import { defineTool, refuseInReview } from "./tool.ts";
import { ASK_EVERY_MS, dollars, patienceMs } from "./waiting.ts";

const NEVER = new AbortController().signal;
/** In characters. */
const MAX_SCENE = 200_000;
const MAX_SHOWN = 24_000;
const MAX_KNOWN = 4000;
const MOST_FRAMES = 12;
/** Browsers for looking, on this server at the same time. Each takes several cores for seconds. */
const MOST_LOOKING = 2;
/** What one frame in full size costs, in seconds of one core. */
const CORE_SECONDS = 1.6;

const SceneName = z
  .string()
  .regex(/^[a-z][a-z0-9-]{0,30}$/, "use small letters, digits, and -")
  .default("film")
  .describe("Leave out unless the project has several");
const parts = z.record(z.string(), z.looseObject({}).nullable()).optional();

export const sceneKit = defineTool({
  name: "scene_kit",
  title: "Looking at what scenes are made of",
  description:
    "How to write a scene: the people, animals, places, props, actions, cameras, and music there are, the ways to tell a story, and who and what this project knows already. Read it once before scene, then again with the way you chose. With a scene it answers with that scene as it is now instead.",
  input: z.object({
    way: z.enum(WAY_NAMES).optional().describe("To read how a story is told that way"),
    scene: z.string().max(31).optional().describe("To read one that is there"),
    shots: z.array(z.string()).max(20).optional().describe("Only these shots of it"),
  }),
  does: "read",
  async run(session, input, signal = NEVER) {
    const { config, scenes } = session.services;
    const { ownerId, projectId } = session.options;
    if (input.way) return { text: WAYS[input.way].text };
    if (input.scene) {
      const { film } = await sceneCalled(session, input.scene);
      const shown = input.shots
        ? { shots: film.shots.filter((shot) => input.shots!.includes(shot.id)) }
        : film;
      return { text: contained(cutTo(JSON.stringify(shown), MAX_SHOWN)) };
    }
    await requireCamera(config, signal);
    const [known, all] = await Promise.all([
      scenes.known(ownerId, projectId),
      scenes.list(ownerId, projectId),
    ]);
    const names = all.map(({ name, film }) => `${name} (${film.shots.length} shots)`);
    const here = Object.keys(known.cast).length + Object.keys(known.places).length > 0;
    return {
      text: [
        kitText(),
        here &&
          `KNOWN IN THIS PROJECT, used by name without sending them again:\n${contained(cutTo(JSON.stringify(known), MAX_KNOWN))}`,
        names.length && `Scenes: ${names.join(", ")}`,
      ]
        .filter(Boolean)
        .join("\n\n"),
    };
  },
});

export const scene = defineTool({
  name: "scene",
  title: "Writing the scene",
  description:
    "Write a film with blocky 3D toy figures, or change it. Free, and no video service is needed. Read scene_kit first. Send only what is new or different: cast, places, and shots are kept by name, and a shot by its id. It answers with everything that is wrong. Send a new story in parts, or it gets too long: first cast, places, and score, then five or six shots in each call.",
  input: z.object({
    scene: SceneName,
    title: z.string().max(80).optional(),
    label: z.string().max(40).optional().describe('Small at the top, such as "PART 1"'),
    shape: z
      .string()
      .max(5)
      .optional()
      .describe('"9:16" if not given, whatever the project has now'),
    cast: parts.describe("By name. null takes one out"),
    places: parts.describe("By name. null takes one out"),
    shots: z.array(z.looseObject({})).max(80).optional(),
    order: z.array(z.string()).max(80).optional().describe("All ids to keep, in their order"),
    score: z.looseObject({}).optional().describe("Music that is played for it"),
    narration: z
      .array(z.looseObject({}))
      .max(24)
      .optional()
      .describe("All that is told, in order. Shots hang on its words. Send all of it to change it"),
    pace: z.number().optional().describe("Words a minute of the narration"),
    music: z.string().max(80).optional().describe("A music file instead of a score"),
    start_over: z.boolean().default(false).describe("Forget its shots, cast, and places first"),
  }),
  does: "edit",
  async run(session, { scene: name, ...change }) {
    const { scenes } = session.services;
    const { ownerId, projectId } = session.options;
    const [old, known] = await Promise.all([
      scenes.get(ownerId, projectId, name),
      scenes.known(ownerId, projectId),
    ]);
    const made = changed(old?.film, change as Change, known);
    const problems = [...made.problems, ...nameFiles(session, made.film)];
    if (JSON.stringify(made.film).length > MAX_SCENE) {
      throw new AppError(422, "too_large", "This scene is too large. Use fewer parts and shots.");
    }
    const saved = await scenes.save(ownerId, projectId, name, made.film);
    const heard = await voicesOf(session, saved.film);
    const checked = check(saved.film, heard.voices);
    return {
      text: [
        problems.length &&
          `These parts were NOT saved. Send them again, corrected:\n${lines(problems)}`,
        report(checked),
        planText(checked),
        !problems.length &&
          !checked.problems.length &&
          !checked.faults.length &&
          `Next: ${next(saved, await canSpeak(session))}`,
      ]
        .filter(Boolean)
        .join("\n\n"),
      said: old ? "Changed the scene" : `Wrote ${quoted(saved.film.title)}`,
    };
  },
});

export const sceneVoices = defineTool({
  name: "scene_voices",
  title: "Making the voices",
  description:
    'Let a connected voice service speak the lines of a scene that have no voice yet. The mouths move with it, and shots without "seconds" become as long as their lines. It costs the user money, a few cents for a short film, so tell them the price. Give each speaker a voice of their own that fits their age and temper. Let them speak, also in secret: a whisper turns into hiss. Without a voice service the film has captions only.',
  input: z.object({
    scene: SceneName,
    voices: z
      .record(z.string(), z.string().max(100))
      .describe('Who speaks with which voice, such as {"ivy":"Alice"}. {} lists the voices'),
    model: z.string().max(100).optional().describe("Only if the user names one"),
  }),
  does: "generate",
  async run(session, input) {
    const { generate, scenes } = session.services;
    const { ownerId, projectId, groupId } = session.options;
    const { film, name } = await sceneCalled(session, input.scene);
    const ask = (prompt: string, title: string) =>
      GenerateRequest.parse({ kind: "voice", prompt, name: title, model: input.model, projectId });
    if (!Object.keys(input.voices).length) {
      const found = await findVoice(session, ask("Hello", "voice"), "list");
      return { text: "list" in found ? found.list : "" };
    }
    const wanted = linesOf(film).filter(
      (line) => !line.voice && Object.hasOwn(input.voices, speakerOf(line)),
    );
    if (!wanted.length) return { text: "Every line of these speakers has a voice already." };
    const requests = [];
    let usd = 0;
    for (const line of wanted) {
      const text = spokenText(line.text);
      const request = ask(text, `${speakerOf(line)}: ${text.slice(0, 60)}`);
      if (film.pace) request.params = { speed: speedOf(film.pace) };
      const found = await findVoice(session, request, input.voices[speakerOf(line)]!);
      if ("list" in found) return { text: found.list };
      Object.assign(request, found);
      usd += (await generate.estimate(request, ownerId)).usd;
      requests.push({ line, request });
    }
    if (usd > MEDIA_LIMIT_USD) {
      const text = `These ${wanted.length} lines would cost about ${dollars(usd)}. For one message you may spend ${dollars(MEDIA_LIMIT_USD)}. Make the story shorter.`;
      throw new AppError(402, "too_expensive", text);
    }
    try {
      for (const { line, request } of requests) {
        const context = { ownerId, projectId, purpose: "voice" };
        const run = { runId: mediaRun(groupId), runLimitUsd: MEDIA_LIMIT_USD };
        const asset = await generate.start({ ...context, ...run }, request);
        session.library.unshift(asset);
        line.voice = asset.id;
      }
    } finally {
      // Those that were started are paid for, also when a later one was refused.
      await scenes.save(ownerId, projectId, name, film);
    }
    return {
      text: `Making ${wanted.length} voices for about ${dollars(usd)}. film_scene waits for them and fits the shots to them.`,
      said: `Making ${wanted.length} voices, about ${dollars(usd)}`,
    };
  },
});

/** People with a scene being drawn to look at. */
const looking = new Set<string>();

export const sceneLook = defineTool({
  name: "scene_look",
  title: "Looking at the scene",
  description:
    "See frames of a scene before it is filmed, with their light checked. Always look after writing or changing it, with your own eyes: is each face seen and whole, is somebody doing something, does each shot tell the story without words, is anything cut off, empty, or strange? Repair it with scene, and look again at those shots.",
  input: z.object({
    scene: SceneName,
    shots: z
      .array(z.string())
      .max(MOST_FRAMES)
      .optional()
      .describe("Up to 4 shows three moments of each, more shows one. All if not given"),
  }),
  does: "read",
  async run(session, input, signal = NEVER) {
    const { config, scenes } = session.services;
    const { ownerId, projectId } = session.options;
    const { film, name } = await sceneCalled(session, input.scene);
    const heard = await voicesOf(session, film);
    const checked = check(film, heard.voices);
    const { plan } = checked;
    if (!plan) throw new AppError(422, "bad_scene", report(checked));
    const chosen = plan.shots.flatMap(({ id }, i) =>
      !input.shots || input.shots.includes(id) ? [i] : [],
    );
    if (!chosen.length) {
      const ids = plan.shots.map((shot) => shot.id).join(", ");
      throw new AppError(422, "unknown_ref", `There is no such shot. There are: ${ids}.`);
    }
    const moments = chosen.length <= 4 ? [0.12, 0.5, 0.88] : [0.55];
    const all = chosen.flatMap((shot) =>
      moments.map((part) => ({ shot, frame: Math.floor(plan.shots[shot]!.frames * part) })),
    );
    if (looking.has(ownerId)) {
      throw new AppError(429, "one_at_a_time", "Ask for all shots in one call.");
    }
    if (looking.size >= MOST_LOOKING) {
      throw new AppError(429, "busy", "The server is drawing for others. Try again in 20 seconds.");
    }
    looking.add(ownerId);
    try {
      const isTall = plan.shape === "9:16" || plan.shape === "4:5";
      const camera = await openCamera(config, signal);
      const sheets = [];
      try {
        await camera.open(plan.shots, sizeAt(plan.shape, isTall ? 480 : 300));
        for (let i = 0; i < all.length; i += MOST_FRAMES) {
          sheets.push(await camera.sheet(all.slice(i, i + MOST_FRAMES), isTall ? 4 : 3));
        }
      } finally {
        await camera.close();
      }
      const notes = sheets.flatMap((sheet) => sheet.notes);
      const key = `${projectId}/${name}`;
      const seen = scenes.seen.get(key) ?? new Map();
      for (const { id } of chosen.map((i) => plan.shots[i]!)) {
        const dark = sheets.flatMap((sheet) => sheet.dark).find((one) => one.shot === id)?.why;
        seen.set(id, { look: lookOf(film, id), dark });
      }
      scenes.seen.set(key, seen);
      return {
        text: [
          "Here are the frames, each with its shot and time. Captions come later.",
          notes.length && `The light:\n${lines(notes)}`,
          report(checked),
        ]
          .filter(Boolean)
          .join("\n\n"),
        said: `Looked at ${chosen.length} shots`,
        images: sheets.map(({ picture }, i) => ({
          mime: "image/jpeg",
          data: Buffer.from(picture, "base64"),
          caption: i ? "More:" : "Frames:",
        })),
      };
    } finally {
      looking.delete(ownerId);
    }
  },
});

export const filmScene = defineTool({
  name: "film_scene",
  title: "Filming the scene",
  description:
    "Film a scene and put it on the timeline with its voices, captions, effects, and music. After a change it takes the place of the last film, and only shots that changed are filmed again. Look at it with scene_look first. It goes on in the background: first a small draft, then full size.",
  input: z.object({
    scene: SceneName,
    captions_only: z.boolean().default(false).describe("Only if the user wants no voices"),
  }),
  does: "edit",
  async run(session, input, signal = NEVER) {
    refuseInReview(session);
    const { services } = session;
    const { scenes } = services;
    const { ownerId, projectId } = session.options;
    const found = await sceneCalled(session, input.scene);
    const { film, name } = found;
    const mute = silentLines(film).length;
    if (mute && !input.captions_only && (await canSpeak(session))) {
      const text = `${mute} lines have no voice yet, and a voice service is connected. Make them with scene_voices.`;
      throw new AppError(409, "no_voice", text);
    }
    if (!(await voicesReady(session, found, signal))) {
      return { text: "The voices are still being made. Call film_scene again." };
    }
    const heard = await voicesOf(session, film);
    const checked = check(film, heard.voices);
    const { plan } = checked;
    if (!plan || checked.faults.length) throw new AppError(422, "bad_scene", report(checked));
    const seen = scenes.seen.get(`${projectId}/${name}`);
    const ids = plan.shots.map((shot) => shot.id);
    const unseen = ids.filter((id) => seen?.get(id)?.look !== lookOf(film, id));
    if (unseen.length) {
      const text = `You have not seen these shots since they last changed: ${unseen.join(", ")}. Look at them with scene_look, and repair what is wrong.`;
      throw new AppError(409, "look_first", text);
    }
    const dark = ids.flatMap((id) => seen?.get(id)?.dark ?? []);
    if (dark.length) {
      const text = `It cannot be filmed until this is right:\n${lines(dark)}`;
      throw new AppError(422, "too_dark", text);
    }
    const [before] = found.assetId ? await services.assets.getMany([found.assetId], ownerId) : [];
    const place = { ownerId, projectId, library: session.library };
    const sounds = await soundsOf(session, film);
    const music = film.music
      ? session.library.find((a) => a.id === film.music)
      : await musicFor(services, place, quoted(film.title), plan, signal);
    const contacts = await contactsFor(services, place, quoted(film.title), plan, signal);
    const rooms = await roomsFor(services, place, quoted(film.title), plan, signal);
    const beds = [music, rooms].filter((bed) => !!bed);
    Object.assign(heard.loudness, (await listen(session, beds, signal)).loudness);
    const isSame = !!before && isFilmed(before, plan);
    const asset = isSame
      ? before
      : await startFilming(services, place, { name, film, voices: heard.voices, before });
    await session.reload();
    const draft = new Draft(session.doc);
    const placed = arrange(draft, {
      ...{
        asset,
        plan,
        title: film.title,
        label: film.label,
        music,
        contacts,
        rooms,
        files: sounds,
      },
      ...{ loudness: heard.loudness, replaces: found.placed },
    });
    const change = await session.edit(`Film "${film.title}"`, draft.ops);
    await scenes.filmed(projectId, name, asset.id, placed);
    await session.reloadFiles();
    const file = session.assets.of(asset.id);
    const silent = mute ? " Some lines have no voice, only captions." : "";
    const text = isSame
      ? `Its pictures are the same as before, so only sound and words were changed.`
      : `Filming ${plan.shots.length} shots, ${sec(plan.seconds * 1000)}s, as file ${file}. It is on the timeline already, and shows its pictures as soon as they are there: a small draft first, all in about ${minutes(session, plan.seconds)}. progress with this file waits for the draft. Then check it with look.`;
    return { text: `${text}${silent} ${change}`, said: `Filming ${quoted(film.title)}` };
  },
});

function minutes({ services }: EditSession, seconds: number) {
  const cores = Math.min(cpus().length, services.config.SCENES_BROWSERS * 3);
  const all = Math.ceil((seconds * 24 * CORE_SECONDS) / cores / 60) + 1;
  return `${all} minutes`;
}

/** How a film that is being made stands, for `progress`. */
export async function filmingState({ services, options }: EditSession, asset: Asset) {
  if (!sceneOf(asset)) return;
  const payload = { assetId: asset.id };
  const job = await services.jobs.unfinished({ type: FILM_JOB, ownerId: options.ownerId, payload });
  if (!job) return;
  const done = `${Math.round(job.progress * 100)}% done`;
  if (job.status === "queued") return "waiting to be filmed";
  return asset.status === "ready"
    ? `the small draft is ready to watch, and the full size goes on by itself, ${done}`
    : `being filmed, ${done}`;
}

async function sceneCalled(session: EditSession, name: string): Promise<Scene> {
  const { ownerId, projectId } = session.options;
  const all = await session.services.scenes.list(ownerId, projectId);
  const found = all.find((one) => one.name === name);
  if (found) return found;
  const names = all.map((one) => one.name).join(", ");
  const text = `There is no scene "${name}". ${names ? `There are: ${names}.` : "Write it with scene."}`;
  throw new AppError(404, "not_found", text);
}

/** Replaces short names of files by their ids, which stay the same. Answers with those not found. */
function nameFiles(session: EditSession, film: FilmInput): string[] {
  const problems: string[] = [];
  const idOf = (where: string, ref: string) => {
    try {
      return session.assets.find(ref);
    } catch (error) {
      problems.push(`${where}: ${(error as Error).message}`);
      return undefined;
    }
  };
  for (const line of linesOf(film))
    if (line.voice) line.voice = idOf(`the voice of "${line.text.slice(0, 30)}"`, line.voice);
  for (const shot of film.shots) {
    shot.sounds = shot.sounds?.flatMap((noise) => {
      if (isReadySound(noise.sound)) return [noise];
      const sound = idOf(`shot ${shot.id}, sound "${noise.sound}" is not in the kit`, noise.sound);
      return sound ? [{ ...noise, sound }] : [];
    });
  }
  if (film.music) film.music = idOf("music", film.music);
  return problems;
}
const isReadySound = (name: string) => Object.hasOwn(MADE, name) || !!findSound(name);

/** All files that lines and noises name, with those that come from the library. */
async function soundsOf(session: EditSession, film: FilmInput) {
  const { services, options, library } = session;
  const { ownerId, projectId } = options;
  const files = new Map(library.map((asset) => [asset.id, asset]));
  for (const name of new Set(film.shots.flatMap((s) => (s.sounds ?? []).map((n) => n.sound)))) {
    // What our code makes lies on the track of contacts, and the rest is a file already.
    const sound = Object.hasOwn(MADE, name) ? undefined : findSound(name);
    if (sound) files.set(name, await services.assets.addSound(ownerId, sound.id, projectId));
  }
  return files;
}

/** Everything that is said: the narration, and what people say in their shots. */
const linesOf = ({ narration = [], shots }: FilmInput) => [
  ...narration,
  ...shots.flatMap((shot) => shot.says ?? []),
];
const speakerOf = ({ who = "narrator" }: { who?: string }) => who;
/** What a voice service is asked for. A usual voice says about 175 words a minute. */
const speedOf = (pace: number) => Math.round(Math.min(1.2, Math.max(0.8, pace / 175)) * 100) / 100;

const voiceIds = (film: FilmInput) => [
  ...new Set(linesOf(film).flatMap((line) => line.voice ?? [])),
];

async function voicesOf(session: EditSession, film: FilmInput): Promise<Heard> {
  const ids = voiceIds(film);
  const ready = session.library.filter((a) => ids.includes(a.id) && a.status === "ready");
  const texts = linesOf(film).flatMap((l) => (l.voice ? [[l.voice, l.text] as const] : []));
  return listen(session, ready, NEVER, Object.fromEntries(texts));
}

async function listen(
  session: EditSession,
  files: Asset[],
  signal: AbortSignal,
  texts?: Record<string, string>,
): Promise<Heard> {
  if (!files.length) return { voices: {}, loudness: {} };
  const work = await newWork(session.services, "voices", session.options);
  try {
    return await listenTo(session.services, files, work, signal, texts);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

/** Waits until the voices are made. One that failed is left out, and its line is made again. */
async function voicesReady(session: EditSession, { name, film }: Scene, signal: AbortSignal) {
  const ids = voiceIds(film);
  const until = Date.now() + patienceMs(session.options) / 2;
  for (;;) {
    const files = await session.services.assets.getMany(ids, session.options.ownerId);
    const failed = ids.filter(
      (id) => (files.find((a) => a.id === id)?.status ?? "failed") === "failed",
    );
    if (failed.length) {
      forget(film, failed);
      const { ownerId, projectId } = session.options;
      await session.services.scenes.save(ownerId, projectId, name, film);
      const text = `The voices of ${failed.length} lines could not be made or were deleted. Call scene_voices to make them again, or film_scene to go on with captions only.`;
      throw new AppError(422, "no_voice", text);
    }
    if (files.every((a) => a.status === "ready")) break;
    if (Date.now() > until) return false;
    await sleep(ASK_EVERY_MS, undefined, { signal });
  }
  await session.reloadFiles();
  return true;
}
function forget(film: FilmInput, ids: string[]) {
  for (const line of linesOf(film)) if (ids.includes(line.voice ?? "")) delete line.voice;
}

/** What the pictures of a shot depend on, to know whether somebody saw them since the last change. */
const lookOf = ({ cast, places, shots }: FilmInput, id: string) => {
  const { sounds: _, says, ...shot } = shots.find((one) => one.id === id)!;
  const said = says?.map(({ who, text, at, unseen }) => [who, text, at, unseen]);
  const shown = JSON.stringify([places[shot.place], shot, said]);
  // Somebody else's new hat does not change this shot.
  const there = Object.entries(cast).filter(([who]) => shown.includes(`"${who}"`));
  return createHash("sha256")
    .update(JSON.stringify([shown, there]))
    .digest("hex");
};

const lines = (all: string[]) => all.map((one) => `- ${one}`).join("\n");

function report({ problems, faults, flaws }: Checked) {
  const stops = [...problems, ...faults];
  const told = [
    stops.length && `It cannot be filmed until this is right:\n${lines(stops)}`,
    flaws.length && `A viewer would notice this. Repair what is not meant:\n${lines(flaws)}`,
  ].filter(Boolean);
  return told.join("\n\n") || "The checks found nothing wrong.";
}

function planText({ plan }: Checked) {
  if (!plan) return "";
  const shots = plan.shots.map(({ id, seconds }) => `${id} ${seconds.toFixed(1)}s`).join(", ");
  return `${plan.shots.length} shots, ${plan.seconds.toFixed(1)}s: ${shots}`;
}

const silentLines = (film: FilmInput) => linesOf(film).filter((line) => !line.voice);

async function canSpeak({ services, options }: EditSession) {
  const providers = new Set(services.generate.models("voice").map((model) => model.provider));
  const has = await Promise.all(
    [...providers].map((p) => p !== "server" && services.ai.hasKey(options.ownerId, p)),
  );
  return has.includes(true);
}

const next = ({ film }: Scene, speaks: boolean) =>
  speaks && silentLines(film).length
    ? "scene_voices with {} for the list of voices, because a voice service is connected. Then scene_look and film_scene."
    : "scene_look, then film_scene.";
