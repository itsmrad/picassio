import { rm } from "node:fs/promises";
import { cpus } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import { findSound } from "@picassio/core";
import { directed, type FilmInput, type FilmPlan, spokenText, WAY_NAMES } from "@picassio/scenes";
import { MADE } from "@picassio/scenes/foley/sounds";
import { kitText } from "@picassio/scenes/kit";
import { mendCamera } from "@picassio/scenes/mend";
import { toldIn, usualPace, wayText } from "@picassio/scenes/ways";
import { z } from "zod";
import type { Asset } from "../../assets/service.ts";
import { AppError } from "../../errors.ts";
import { whatIsReady } from "../../generate/ready.ts";
import { GenerateRequest } from "../../generate/request.ts";
import { openCamera, requireCamera } from "../../scenes/browser.ts";
import { type Change, type Checked, changed, check } from "../../scenes/change.ts";
import { FILM_JOB, isFilmed, sceneOf, startFilming } from "../../scenes/film.ts";
import { hear, repeatMusic } from "../../scenes/hear.ts";
import { arrange } from "../../scenes/place.ts";
import {
  Answer,
  answered,
  FILM_REPAIRED,
  heardIn,
  heardText,
  looked,
  lookOf,
  PACE_TOLD,
  REPAIRS,
  type SeenShots,
  type ShotToSee,
  standing,
  toLookAt,
} from "../../scenes/seen.ts";
import { storySheets } from "../../scenes/sheet.ts";
import { contactsFor, musicFor, roomsFor } from "../../scenes/sounds.ts";
import type { Scene } from "../../scenes/store.ts";
import { type Heard, listenTo } from "../../scenes/voices.ts";
import { withoutDirections } from "../../speech/directions.ts";
import { newWork } from "../../work.ts";
import { Draft } from "../draft.ts";
import type { EditSession } from "../session.ts";
import { sec } from "../time.ts";
import { contained, cutTo, quoted } from "../view.ts";
import { findVoice, refuseWithoutKey, voicesOf as voicesToChoose } from "./making.ts";
import { checkLimit, refuseWhileClosed } from "./plan.ts";
import { defineTool, refuseInReview } from "./tool.ts";
import { ASK_EVERY_MS, forPrice, patienceMs } from "./waiting.ts";

const NEVER = new AbortController().signal;
/** In characters. */
const MAX_SCENE = 200_000;
const MAX_SHOWN = 24_000;
const MAX_KNOWN = 4000;
/** Shots in one look. Programs give up on a tool after a minute, and each shot takes most of a second. */
const MOST_SHOTS = 40;
/** Browsers for looking, on this server at the same time. Each takes several cores for seconds. */
const MOST_LOOKING = 2;
/** What one frame in full size costs, in seconds of one core. */
const CORE_SECONDS = 1.6;

const SceneName = z
  .string()
  .regex(/^[a-z][a-z0-9-]{0,30}$/, "use small letters, digits, and -")
  .default("film")
  .describe(
    "Leave out for the first story and its changes. A new story gets a new name, such as film-2",
  );
const saw = z
  .array(Answer)
  .max(80)
  .optional()
  .describe(
    "What you saw in each shot that scene_look showed you, honestly. Those that say no are repaired before filming",
  );
const parts = z.record(z.string(), z.looseObject({}).nullable()).optional();

/** Of the newest stories, enough of each to see its shape. */
const MOST_TOLD = 6;
const MAX_TOLD = 700;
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
    if (input.way) {
      const told = (await scenes.list(ownerId, projectId))
        .slice(0, MOST_TOLD)
        .map(({ name, film }) => `${name}: ${cutTo(toldIn(film), MAX_TOLD)}`);
      const before = told.length && `STORIES OF THIS PROJECT\n${contained(told.join("\n"))}`;
      return { text: [wayText(input.way), before].filter(Boolean).join("\n\n") };
    }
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
    "Write a film with blocky 3D toy figures, or change it. Free, and no video service is needed. Read scene_kit first. Send only what is new or different: cast, places, and shots are kept by name, and a shot by its id. It answers with everything that is wrong. Send a new story in parts, or it gets too long: first cast and places, then the whole narration with the first five or six shots, then the others, and the score last.",
  input: z.object({
    scene: SceneName,
    title: z.string().max(80).optional(),
    way: z
      .enum(WAY_NAMES)
      .optional()
      .describe("How it is told, chosen in scene_kit. town if not given"),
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
    saw,
  }),
  does: "edit",
  async run(session, { scene: name, saw = [], ...change }) {
    const { scenes } = session.services;
    const { ownerId, projectId } = session.options;
    const [old, known] = await Promise.all([
      scenes.get(ownerId, projectId, name),
      scenes.known(ownerId, projectId),
    ]);
    // They are about the shots as they were until now.
    const unheard = old && saw.length ? (await keepAnswers(session, old, saw)).problems : [];
    if (!old || change.start_over) change.way ??= "town";
    const made = changed(old?.film, change as Change, known);
    const isOtherPace =
      !!old && made.film.pace !== old.film.pace && linesOf(made.film).some((line) => line.voice);
    const problems = [...made.problems, ...nameFiles(session, made.film)];
    if (JSON.stringify(made.film).length > MAX_SCENE) {
      throw new AppError(422, "too_large", "This scene is too large. Use fewer parts and shots.");
    }
    let saved = await scenes.save(ownerId, projectId, name, made.film, change.start_over);
    const heard = await voicesOf(session, saved.film);
    let checked = check(saved.film, heard.voices);
    const mended = mend(saved, checked);
    await scenes.keepSeen(ownerId, projectId, name, mended.seen);
    if (mended.told.length) {
      saved = await scenes.save(ownerId, projectId, name, mended.film);
      checked = check(saved.film, heard.voices);
    }
    return {
      text: [
        problems.length &&
          `These parts were NOT saved. Send them again, corrected:\n${lines(problems)}`,
        notCounted(unheard),
        mended.told.length &&
          `Two repairs did not help these shots, so the server chose another camera. Keep it:\n${lines(mended.told)}`,
        isOtherPace &&
          "The voices that are there keep their old pace. Call scene_voices with again: true for the new one, and tell the user the price.",
        report(checked),
        planText(checked),
        !problems.length &&
          !checked.problems.length &&
          !checked.faults.length &&
          `Next: ${await next(session, saved)}`,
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
    'Speak the lines of a scene that have no voice yet. The mouths move with it, and shots without "seconds" become as long as their lines. The voices of this server are free, speak English only, and do not act out a feeling. A connected voice service costs the user a few cents for a short film, so tell them the price. First list them with {}, and give each speaker one of their own that fits their age, temper, and language. Whoever has spoken in this project keeps their voice, above all the narrator. How a line is said stands in the scene: its feeling and pace. Whisper a few words at most: a long whisper turns into hiss. Without voices the film has captions only.',
  input: z.object({
    scene: SceneName,
    voices: z
      .record(z.string(), z.string().max(100))
      .describe('Who speaks with which voice, such as {"ivy":"Alice"}. {} lists the voices'),
    model: z.string().max(100).optional().describe("Only if the user names one"),
    again: z
      .boolean()
      .default(false)
      .describe("Speak lines anew that have a voice: for another voice, or after a change of pace"),
  }),
  does: "generate",
  async run(session, input) {
    const { generate, scenes } = session.services;
    const { ownerId, projectId } = session.options;
    const { film, name } = await sceneCalled(session, input.scene);
    const ask = (prompt: string, title: string) =>
      GenerateRequest.parse({ kind: "voice", prompt, name: title, model: input.model, projectId });
    const ready = (await whatIsReady(session.services, ownerId)).voice;
    if (!Object.keys(input.voices).length) {
      const { text } = voicesToChoose(ready, input.model);
      const known = voicesSoFar(session, await scenes.list(ownerId, projectId));
      return { text: [ready.problem, text, known].filter(Boolean).join("\n") };
    }
    refuseWhileClosed(session);
    if (ready.problem) throw new AppError(422, "no_key", ready.problem);
    refuseWithoutKey(ready, input.model);
    const wanted = linesOf(film).filter(
      (line) => (input.again || !line.voice) && Object.hasOwn(input.voices, speakerOf(line)),
    );
    if (!wanted.length)
      return {
        text: "Every line of these speakers has a voice already. To make them anew, send again: true.",
      };
    const why = await whyMute(session, film);
    if (why && !input.model) throw new AppError(422, "no_key", why);
    // Read whole, because one line alone does not tell whose words it quotes.
    const script = wanted.map((line) => `${speakerOf(line)}: ${spokenText(line.text)}`);
    const whole = { kind: "voice" as const, prompt: script.join("\n\n"), params: {} };
    const check = (await generate.priceOfCheck(whole, ownerId)).mostUsd;
    const all = linesOf(film);
    const priced = async (line: (typeof wanted)[number]) => {
      const text = spokenText(line.text);
      const title = `${speakerOf(line)}: ${text.slice(0, 60)}`;
      const { feeling, pace: how } = line;
      const request = ask(directed(text, { feeling, pace: how }), title);
      const pace = film.pace ?? (film.way && usualPace(film.way));
      const own = all.filter((other) => speakerOf(other) === speakerOf(line));
      const [before, after] = [-1, 1].map((step) => own[own.indexOf(line) + step]?.text);
      request.params = {
        ...(pace && { speed: speedOf(pace) }),
        ...(before && { before: quiet(before) }),
        ...(after && { after: quiet(after) }),
      };
      Object.assign(request, findVoice(ready, input.model, input.voices[speakerOf(line)]!));
      return { line, request, price: await generate.price(request, ownerId) };
    };
    const requests: Awaited<ReturnType<typeof priced>>[] = [];
    for (const line of wanted) requests.push(await priced(line));
    refuseSameVoice(session, all, requests);
    /** Refuses when these cost more than is left, with a button to go on. */
    const limited = (some: typeof requests, more = 0) => {
      const sum = (of: "usd" | "mostUsd") => some.reduce((all, { price }) => all + price[of], more);
      const what = `${some.length === 1 ? "1 voice" : `${some.length} voices`} for ${quoted(film.title)}`;
      const model = some[0]!.price.model;
      const next = { kind: "voice" as const, count: some.length, what, usd: sum("usd"), model };
      return checkLimit(session, next, sum("mostUsd"));
    };
    await limited(requests, check);
    const usd = requests.reduce((all, one) => all + one.price.usd, 0);
    // Free voices cost nothing, but a paid model that reads their words does.
    const price = forPrice(usd + check);
    const spend = { ownerId, projectId, purpose: "voice", ...session.mediaSpend };
    await generate.checkScript(spend, requests[0]!.request, whole.prompt);
    try {
      for (const [i, { line, request }] of requests.entries()) {
        const asset = await generate.start(spend, request, undefined, true).catch(async (error) => {
          // Another order at the same moment took what was left.
          if (error instanceof AppError && error.code === "run_limit")
            await limited(requests.slice(i));
          throw error;
        });
        session.library.unshift(asset);
        line.voice = asset.id;
      }
    } finally {
      // Those that were started are paid for, also when a later one was refused.
      await scenes.save(ownerId, projectId, name, film);
    }
    return {
      text: `Making ${wanted.length} voices ${price}. film_scene waits for them and fits the shots to them.`,
      said: `Making ${wanted.length} voices ${price}`,
    };
  },
});

/** People with a scene being drawn to look at. */
const looking = new Set<string>();

export const sceneLook = defineTool({
  name: "scene_look",
  title: "Looking at the scene",
  description:
    "See each shot of a scene before it is filmed: three frames, before, at, and after what happens, under the words that are spoken in it. Always look after writing or changing it. Would somebody without sound know the sentence from the picture? Is each face whole, does the thing that is told really happen, is each thing that is named there and not under a hand or the words, does the last one show how it ended, is anything cut off, empty, or strange? Then answer for each shot in saw of your next scene or film_scene. It shows all new and changed shots in one call.",
  input: z.object({
    scene: SceneName,
    shots: z
      .array(z.string())
      .max(80)
      .optional()
      .describe("Leave out for those that you have not judged yet. Up to 4 are shown larger"),
    saw,
  }),
  does: "read",
  async run(session, input, signal = NEVER) {
    const { config, scenes } = session.services;
    const { ownerId, projectId } = session.options;
    const found = await sceneCalled(session, input.scene);
    const { film, name } = found;
    const heard = await voicesOf(session, film);
    const checked = check(film, heard.voices);
    const { plan } = checked;
    if (!plan) throw new AppError(422, "bad_scene", report(checked));
    const kept = await keepAnswers(session, found, input.saw ?? [], plan);
    const toSee = shotsToSee(film, plan);
    const all = toLookAt(kept.seen, toSee, input.shots);
    if (!all.length) {
      const ids = plan.shots.map((shot) => shot.id).join(", ");
      throw new AppError(422, "unknown_ref", `There is no such shot. There are: ${ids}.`);
    }
    if (looking.has(ownerId)) {
      throw new AppError(429, "one_at_a_time", "Ask for all shots in one call.");
    }
    if (looking.size >= MOST_LOOKING) {
      throw new AppError(429, "busy", "The server is drawing for others. Try again in 20 seconds.");
    }
    looking.add(ownerId);
    // A program that waits too long gets nothing at all.
    const until = Date.now() + patienceMs(session.options) / 2;
    try {
      const camera = await openCamera(config, signal);
      const drawn = await storySheets(
        camera,
        plan,
        film,
        toSee.map((shot) => shot.heard),
        all.slice(0, MOST_SHOTS),
        until,
      ).finally(camera.close);
      const chosen = all.slice(0, drawn.shown);
      const now = chosen.map((i) => toSee[i]!);
      const seen: SeenShots = Object.fromEntries(
        now.map(({ id, look }) => [id, looked(kept.seen[id], look, drawn.dark.get(id))]),
      );
      await scenes.keepSeen(ownerId, projectId, name, seen);
      // Dark at the last look, changed since, and still dark.
      const lit = brighter(
        film,
        now.flatMap(({ id }) => (found.seen[id]?.dark && drawn.dark.has(id) ? [id] : [])),
      );
      if (lit.ids.length) await scenes.save(ownerId, projectId, name, lit.film);
      return {
        text: [
          notCounted(kept.problems),
          lit.ids.length &&
            `These shots were still too dark, so the server gave them more light: ${lit.ids.join(", ")}. Look at them again.`,
          `Each shot stands under its words, with the frames before, at, and after what happens. In [ ] is what is said during this shot. Captions and sound words are as the viewer sees them: they must hide no face and nothing that the shot is about.\n${contained(now.map(({ id, heard }) => `${id}: ${heardText(heard)}`).join("\n"))}`,
          all.length > chosen.length &&
            `Not shown yet: ${all
              .slice(chosen.length)
              .map((i) => toSee[i]!.id)
              .join(", ")}. Send saw for the shots above, then call scene_look again.`,
          'Judge each one as somebody without sound: {"shot","sees","tells","fix"} in saw. If tells is no, repair it with scene and look again.',
          drawn.notes.length && `The light:\n${lines(drawn.notes)}`,
          report(checked),
        ]
          .filter(Boolean)
          .join("\n\n"),
        said: `Looked at ${chosen.length} shots`,
        images: drawn.pictures.map((data, i) => ({
          mime: "image/jpeg",
          data,
          caption: i ? "More:" : "Shots:",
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
    "Film a scene and put it on the timeline with its voices, captions, effects, and music. After a change it takes the place of the last film, and only shots that changed are filmed again. Look at it with scene_look first, and answer in saw what each shot shows. It goes on in the background: first a small draft, then full size.",
  input: z.object({
    scene: SceneName,
    saw,
    captions_only: z
      .boolean()
      .default(false)
      .describe("Only if the user wants no voices, or none speaks the language"),
  }),
  does: "edit",
  async run(session, input, signal = NEVER) {
    refuseInReview(session);
    const { services } = session;
    const { scenes } = services;
    const { ownerId, projectId } = session.options;
    const found = await sceneCalled(session, input.scene);
    const { film, name } = found;
    const answers = input.saw?.length ? await keepAnswers(session, found, input.saw) : undefined;
    const mute = silentLines(film).length;
    const why = input.captions_only ? null : await whyMute(session, film);
    if (mute && !input.captions_only && !why) {
      const text = `${mute} lines have no voice yet. Make them with scene_voices. Only if no voice there speaks their language, use captions_only, and tell the user that a voice service added in Settings can speak them.`;
      throw new AppError(409, "no_voice", text);
    }
    if (!(await voicesReady(session, found, signal))) {
      return { text: "The voices are still being made. Call film_scene again." };
    }
    const heard = await voicesOf(session, film);
    const checked = check(film, heard.voices);
    const { plan } = checked;
    if (!plan || checked.faults.length) throw new AppError(422, "bad_scene", report(checked));
    const seen = answers?.seen ?? found.seen;
    if (checked.pace.length && !seen[PACE_TOLD]) {
      await scenes.keepSeen(ownerId, projectId, name, { [PACE_TOLD]: { look: "" } });
      const text = `${paceText(checked)}\nRepair this with scene. If the user wants it as it is, call film_scene again and tell them.`;
      throw new AppError(409, "not_told_well", text);
    }
    const toSee = shotsToSee(film, plan);
    const state = standing(seen, toSee);
    refuseUnlessSeen(seen, toSee, state, answers?.problems ?? []);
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
    // One repair of a finished film, and then the user decides.
    const isLast = !!seen[FILM_REPAIRED]?.bad || !!(before && sceneOf(before)?.broken?.length);
    const asset = isSame
      ? before
      : await startFilming(services, place, { name, film, voices: heard.voices, before, isLast });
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
    const wrong = await heardWrong(session, plan, placed, signal).catch((error) => {
      if (signal.aborted) throw error;
      services.log.warn({ err: error }, "a film could not be listened to");
      return undefined;
    });
    await scenes.filmed(projectId, name, asset.id, placed);
    const faults = { [FILM_REPAIRED]: { look: "", bad: wrong?.length ?? 0 } };
    await scenes.keepSeen(ownerId, projectId, name, faults);
    const file = session.assets.of(asset.id);
    const silent = why
      ? ` ${toldWhy(why)}`
      : mute
        ? " Some lines have no voice, only captions."
        : "";
    const text = isSame
      ? `Its pictures are the same as before, so only sound and words were changed.`
      : `Filming ${plan.shots.length} shots, ${sec(plan.seconds * 1000)}s, as file ${file}. It is on the timeline already, and shows its pictures as soon as they are there: a small draft first, all in about ${minutes(session, plan.seconds)}. progress with this file waits for the draft. Then check it with look.`;
    const pace = checked.pace.length
      ? ` Tell the user in one sentence what of this is still so:\n${lines(checked.pace)}\n`
      : "";
    const honest = weakText(seen, toSee, state);
    const sound = !wrong
      ? " It is on the timeline, but could not be listened to. Check it with look when it is ready."
      : wrong.length
        ? ` The server listened to it, and this is wrong:\n${lines(wrong)}\n${whatNow("it", isLast)}\n`
        : " The server listened to it: there is sound from start to end, and each line is whole.";
    return {
      text: `${text}${silent}${sound}${honest}${pace} ${change}`,
      said: `Filming ${quoted(film.title)}`,
    };
  },
});

const whatNow = (what: string, isLast = false) =>
  isLast
    ? "It was repaired once already. Do not film again: tell the user what is wrong"
    : `Repair ${what} and film again, once`;

/** Listens to a film on the timeline. Music that is too short is played again until the end. */
async function heardWrong(
  session: EditSession,
  plan: FilmPlan,
  placed: string[],
  signal: AbortSignal,
) {
  const film = () => ({ doc: session.doc, plan, placed, library: session.library });
  const draft = new Draft(session.doc);
  const added = repeatMusic(draft, film());
  if (added.length) await session.edit("Play the music until the end", draft.ops);
  placed.push(...added);
  const { services, options } = session;
  return (await hear(services, options, film(), signal)).wrong;
}

function minutes({ services }: EditSession, seconds: number) {
  const cores = Math.min(cpus().length, services.config.SCENES_BROWSERS * 3);
  const all = Math.ceil((seconds * 24 * CORE_SECONDS) / cores / 60) + 1;
  return `${all} minutes`;
}

/** How a film that is being made stands, for `progress`. */
export async function filmingState({ services, options }: EditSession, asset: Asset) {
  const scene = sceneOf(asset);
  if (!scene) return;
  const payload = { assetId: asset.id };
  const job = await services.jobs.unfinished({ type: FILM_JOB, ownerId: options.ownerId, payload });
  const seen = !scene.broken
    ? ""
    : scene.broken.length
      ? `. A viewer would see this:\n${lines(scene.broken)}\n${whatNow("these shots with scene", scene.isLast)}`
      : ". The server watched every frame: nothing is black, frozen, or cut in the wrong place";
  if (!job) {
    if (asset.status !== "ready" || asset.error) return;
    return `ready in full size, ${sec(asset.durationMs ?? 0)}s long${seen}`;
  }
  const done = `${Math.round(job.progress * 100)}% done`;
  if (job.status === "queued") return "waiting to be filmed";
  return asset.status === "ready"
    ? `the small draft is ready to watch, and the full size goes on by itself, ${done}${seen}`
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
/** Only its words, for a line that is not said now. */
const quiet = (text: string) => withoutDirections(spokenText(text));
type Spoken = ReturnType<typeof linesOf>[number];
const speakerOf = ({ who = "narrator" }: { who?: string }) => who;
/** The voice that a finished line was made with. */
const voiceOf = ({ library }: EditSession, { voice }: { voice?: string | undefined }) => {
  const made = library.find((asset) => asset.id === voice)?.generation?.request;
  return made as Pick<GenerateRequest, "model" | "voice"> | undefined;
};

/** One person can have several voices in a service, such as one for stories and one for news. */
function voiceNamed({ services }: EditSession, { model, voice }: Partial<GenerateRequest>) {
  const { voices = [] } = services.generate.models("voice").find((m) => m.id === model) ?? {};
  const found = voices.find((one) => one.id === voice);
  // Those who speak the same languages could stand in for each other.
  const others = voices.filter((one) => one.languages?.join() === found?.languages?.join());
  const name = found?.name ?? voice ?? "";
  return { name, choice: new Set(others.map((one) => one.name)).size };
}

/** Who has spoken in this project, so that a series keeps its narrator and its people. */
function voicesSoFar(session: EditSession, scenes: Scene[]) {
  const known = new Map<string, string>();
  for (const line of scenes.flatMap(({ film }) => linesOf(film))) {
    const made = voiceOf(session, line);
    if (made) known.set(speakerOf(line), voiceNamed(session, made).name);
  }
  const all = [...known].map(([who, name]) => `${who}: ${name}`).join(", ");
  return all && `Who has spoken in this project already, and keeps that voice: ${all}`;
}

/** Two people never sound alike, and nobody changes their voice in the middle of a film. */
function refuseSameVoice(
  session: EditSession,
  lines: Spoken[],
  asked: { line: Spoken; request: GenerateRequest }[],
) {
  const cast = new Map<string, string>();
  for (const line of lines) {
    const made = asked.find((one) => one.line === line)?.request ?? voiceOf(session, line);
    if (!made) continue;
    const who = speakerOf(line);
    const { name, choice } = voiceNamed(session, made);
    const before = cast.get(who);
    if (before && before !== name) {
      const text = `${who} would speak as ${before} and as ${name} in one film. Use the same voice, or send again: true to speak all lines of ${who} anew.`;
      throw new AppError(422, "two_voices", text);
    }
    const [twin] = [...cast].find(([other, theirs]) => other !== who && theirs === name) ?? [];
    if (twin && choice > cast.size) {
      const text = `${twin} and ${who} would both sound like ${name}. Give each a voice of their own that fits their age and temper.`;
      throw new AppError(422, "same_voice", text);
    }
    cast.set(who, name);
  }
}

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

const shotsToSee = (film: FilmInput, plan: FilmPlan): ShotToSee[] =>
  heardIn(plan).map((heard, i) => {
    const { id } = plan.shots[i]!;
    return { id, heard, look: lookOf(film, plan, i, heard) };
  });

/** Keeps what was answered about the shots as they are now. */
async function keepAnswers(
  session: EditSession,
  { film, name, seen }: Scene,
  answers: Answer[],
  known?: FilmPlan,
) {
  if (!answers.length) return { seen, problems: [] };
  const plan = known ?? check(film, (await voicesOf(session, film)).voices).plan;
  if (!plan) return { seen, problems: [] };
  const all = answered(seen, shotsToSee(film, plan), answers);
  const { ownerId, projectId } = session.options;
  await session.services.scenes.keepSeen(ownerId, projectId, name, all.seen);
  return all;
}
/** After this many tries at the same shot the server repairs what numbers can: the distance and the angle. */
const TRIES = 2;
function mend({ film, seen }: Scene, { plan, faults }: Checked) {
  const now: SeenShots = {};
  const told: string[] = [];
  if (!plan) return { film, seen: now, told };
  const shots = film.shots.map((shot) => {
    const old = seen[shot.id];
    const isWrong = faults.some((one) => one.startsWith(`shot ${shot.id}:`));
    const wrong = isWrong ? (old?.wrong ?? 0) + 1 : 0;
    if (wrong !== (old?.wrong ?? 0)) now[shot.id] = { ...(old ?? { look: "" }), wrong };
    const camera = wrong > TRIES ? mendCamera(plan, shot.id) : undefined;
    if (!camera) return shot;
    told.push(`${shot.id}: size ${camera.size}, angle ${Math.round(camera.angle)}`);
    const { from, to, look, lookTo, over, glimpse, ...rest } = shot.camera ?? {};
    return { ...shot, camera: { ...rest, ...camera } };
  });
  return { film: { ...film, shots }, seen: now, told };
}

/** As much as the schema lets a shot have. */
const MOST_LIGHT = 2.5;
function brighter(film: FilmInput, dark: string[]) {
  const ids: string[] = [];
  const shots = film.shots.map((shot) => {
    const light = shot.brightness ?? 1;
    if (!dark.includes(shot.id) || light >= MOST_LIGHT) return shot;
    ids.push(shot.id);
    return { ...shot, brightness: Math.min(MOST_LIGHT, light * 1.5) };
  });
  return { film: { ...film, shots }, ids };
}

const notCounted = (problems: string[]) =>
  problems.length && `These answers in saw do NOT count:\n${lines(problems)}`;

const aboutShots = (seen: SeenShots, shots: ShotToSee[], ids: string[]) =>
  lines(
    shots
      .filter(({ id }) => ids.includes(id))
      .map(({ id, heard }) => {
        const { sees, fix } = seen[id]!;
        return contained(`${id}: ${heardText(heard)} You saw: ${sees} To change: ${fix}`);
      }),
  );

/** A film goes out only when each shot was seen as it is, and shows what is said. */
function refuseUnlessSeen(
  seen: SeenShots,
  shots: ShotToSee[],
  { unseen, unanswered, dark, toRepair }: ReturnType<typeof standing>,
  problems: string[],
) {
  if (unseen.length) {
    const text = `You have not seen these shots since they last changed: ${unseen.join(", ")}. Look at them with scene_look, and repair what is wrong.`;
    throw new AppError(409, "look_first", text);
  }
  if (dark.length) {
    const text = `It cannot be filmed until this is right:\n${lines(dark.map((id) => seen[id]!.dark!))}`;
    throw new AppError(422, "too_dark", text);
  }
  if (toRepair.length) {
    const text = `These shots do not show their sentence:\n${aboutShots(seen, shots, toRepair)}\nRepair them with scene: show the thing itself happening, not a sign of it. Then look at them again. After ${REPAIRS} repairs a shot is filmed as it is.`;
    throw new AppError(409, "not_shown", text);
  }
  if (unanswered.length) {
    const text = [
      notCounted(problems),
      `Say in saw what you see in these shots, and whether it tells their sentence: ${unanswered.join(", ")}.`,
    ];
    throw new AppError(409, "say_what_you_see", text.filter(Boolean).join("\n"));
  }
}

function weakText(
  seen: SeenShots,
  shots: ShotToSee[],
  { weak, partly }: ReturnType<typeof standing>,
) {
  const told = [
    weak.length &&
      `Tell the user honestly that these shots still do not show their sentence:\n${aboutShots(seen, shots, weak)}\n`,
    partly.length && `These shots show theirs only in part: ${partly.join(", ")}. Say so.`,
  ];
  return told
    .filter(Boolean)
    .map((one) => ` ${one}`)
    .join("");
}

const lines = (all: string[]) => all.map((one) => `- ${one}`).join("\n");

const paceText = ({ pace }: Pick<Checked, "pace">) =>
  `The way that it is told needs this:\n${lines(pace)}`;

function report({ problems, faults, flaws, pace }: Checked) {
  const stops = [...problems, ...faults];
  const told = [
    stops.length && `It cannot be filmed until this is right:\n${lines(stops)}`,
    pace.length && paceText({ pace }),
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

/** What the user lacks for voices. Null: nothing, or every line has one. */
const whyMute = async ({ services, options }: EditSession, film: FilmInput) => {
  const said = silentLines(film).map(({ text }) => text);
  return said.length ? services.generate.whyNoVoice(options.ownerId, said.join(" ")) : null;
};
const toldWhy = (why: string) =>
  `No voice can be made, so the film has captions only. Tell the user why: ${why}`;

async function next(session: EditSession, { film }: Scene) {
  const why = await whyMute(session, film);
  if (why) return `scene_look, then film_scene. ${toldWhy(why)}`;
  return silentLines(film).length
    ? "scene_look. Then scene_voices: {} lists the voices. Then film_scene."
    : "scene_look, then film_scene.";
}
