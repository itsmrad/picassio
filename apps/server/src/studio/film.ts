import {
  type AssetRef,
  applyOps,
  CaptionStyle,
  findSound,
  type Op,
  type ProjectDoc,
  type Transition,
} from "@picassio/core";
import type { SpokenWord } from "@picassio/graphics";
import type { Ai } from "../ai/ai.ts";
import { type LanguageModelInfo, tokenCost } from "../ai/catalog.ts";
import type { ProviderId } from "../ai/providers.ts";
import { Assets } from "../assets/service.ts";
import { AppError } from "../errors.ts";
import type { MediaModel } from "../generate/catalog.ts";
import { priceOfCheck } from "../generate/people.ts";
import type { MediaKind } from "../generate/request.ts";
import { type Generate, nearestAspect } from "../generate/service.ts";
import type { Projects } from "../projects/service.ts";
import type { Speech } from "../speech/service.ts";
import type { Voice } from "../speech/voices.ts";
import { alignScript } from "../speech/words.ts";
import { applyStyle } from "../style/apply.ts";
import type { Recipe } from "../style/recipe.ts";
import { type Styles, usable } from "../style/service.ts";
import { plainTitle } from "./artist.ts";
import type { Question } from "./ask.ts";
import { type Piece, timingOf, type Voiced, type VoicePart } from "./assemble.ts";
import type { Script } from "./director.ts";
import {
  canMake,
  castPrompt,
  changePrompt,
  clipPrompt,
  framePrompt,
  nameOf,
  numbered,
  OLD_PICTURE,
  PLACE_NAME,
  placePrompt,
  seenIn,
} from "./medium.ts";
import type { Makers } from "./mode.ts";
import type { Ordered, Orders } from "./orders.ts";
import {
  type Film,
  MOST_SEEN,
  NARRATOR,
  Plan,
  type Scene,
  type StudioRequest,
  WORDS_PER_MINUTE,
  wordsOfAll,
} from "./plan.ts";
import type { NewTask, Run, Runs, RunTask, TaskContext, TaskResult } from "./runs.ts";
import {
  checkShots,
  type Line,
  linesOf,
  type RecreateRequest,
  SPEEDS,
  slotsFor,
  withEditedWords,
  wordsIn,
  wordsPerMinute,
  writeShots,
} from "./shots.ts";

/**
 * The steps of a run that makes a video of the same kind as a reference:
 *
 *   plan -> (person reads it) -> a picture of every character and place -> the first picture of every
 *        shot, from those -> (person looks) -> voices -> clips -> assemble
 *
 * Everybody in a shot comes from the same picture, so they stay the same from shot to shot. The first
 * part, the assembly, and changes to a finished video are shared with `Studio`.
 */

/** Good enough to start with and cheap. Nobody has compared them for each kind of video yet. */
const PICTURES = "fal/muse-image-2";
const CLIPS = "fal/h3-max";
/** An older picture, everyone in the shot, and the place. */
const MOST_GIVEN = MOST_SEEN + 2;

/** shortcut: see `VOICES_AT_ONCE` in `studio.ts`, which this must match. */
const LINES_AT_ONCE = 2;
/** Between two people who speak in one shot. */
const ANSWER_MS = 150;
const TRANSITION_MS = 400;

interface Deps {
  ai: Ai;
  assets: Assets;
  generate: Generate;
  projects: Projects;
  runs: Runs;
  speech: Speech;
  styles: Styles;
  orders: Orders;
}
interface Input {
  request: RecreateRequest;
  setup: { makers: Makers };
}
const inputOf = (run: Run) => run.input as unknown as Input;

/** What needs to be known about a step that is there. */
type Made = Pick<RunTask, "key" | "kind"> & { scenes: string[] };

/** What was recorded of a line in one shot. */
interface Spoken {
  scene: string;
  words: string;
  /** Null when the captions carry the words. */
  asset: AssetRef | null;
  inMs: number;
  durationMs: number;
  /** From the start of this piece. */
  times: SpokenWord[];
  /** False when the line goes on from the shot before, or into the next one. */
  starts: boolean;
  ends: boolean;
}

/** Low when all goes as usual, high when every check thinks as long as it may. */
interface Price {
  low: number;
  high: number;
}

export class Filming {
  private readonly deps: Deps;

  constructor(deps: Deps) {
    this.deps = deps;
    const { runs } = deps;
    runs.handle("reference", (ctx) => this.reference(ctx));
    runs.handle("frame", (ctx) => this.frame(ctx));
    runs.handle("look", (ctx) => this.look(ctx), { gate: true });
    runs.handle("rest", (ctx) => this.rest(ctx));
    runs.handle("line", (ctx) => this.line(ctx), { takesTurns: true });
    runs.handle("clip", (ctx) => this.clip(ctx));
    runs.handle("sound", (ctx) => this.sound(ctx));
  }

  // Before anything is made -------------------------------------------------------------------------

  /** Refuses what cannot be made, and chooses who makes the rest. */
  async makers(request: RecreateRequest, ownerId: string): Promise<Makers> {
    const { recipe, pictures, pictureModel, clipModel, styleId } = request.recreate;
    const refuse = (message: string): never => {
      throw new AppError(422, "not_possible", message);
    };
    if (!canMake(recipe.medium))
      refuse(
        recipe.medium === "screen"
          ? "This reference is a recording of a screen. Record your own screen instead."
          : "This reference is made of moving words and drawings. Make yours from a description, without the reference.",
      );
    if (request.media === "none") refuse("Allow pictures or clips. This video is made of them.");
    slotsFor(recipe, request.durationMs);
    if (styleId) await this.deps.styles.get(styleId, ownerId);

    const known = new Set([...recipe.cast, ...recipe.places].map((one) => one.id));
    const stranger = Object.keys(pictures).find((id) => !known.has(id));
    if (stranger) refuse(`There is no character or place called ${stranger}.`);
    const own = [...new Set(Object.values(pictures))];
    const found = await this.deps.assets.getMany(own, ownerId);
    if (found.filter((a) => a.kind === "image" && a.status === "ready").length < own.length)
      refuse("One of your pictures is missing, not ready, or not a picture.");

    const voices = request.voice === "none" ? null : await this.voiceModel(request, ownerId);
    return {
      picture: await this.maker("image", pictureModel ?? PICTURES, !!pictureModel, ownerId),
      clip:
        request.media === "video"
          ? await this.maker("video", clipModel ?? CLIPS, !!clipModel, ownerId)
          : null,
      voice: voices?.id ?? null,
    };
  }

  private model = (id: string) => this.deps.generate.models().find((m) => m.id === id)!;

  /** The wished one, or for pictures another that this person has a key for. */
  private async maker(kind: MediaKind, wish: string, chosen: boolean, ownerId: string) {
    const least = kind === "image" ? MOST_GIVEN : 1;
    const fits = ({ references }: MediaModel) =>
      (references?.image?.max ?? 0) >= least && !references!.video && !references!.image!.min;
    const models = this.deps.generate.models(kind).filter(fits);
    const wished = models.find((m) => m.id === wish);
    if (chosen) {
      if (wished) return wish;
      throw new AppError(422, "not_possible", `${wish} cannot make shots from pictures.`);
    }
    return (await this.withKey([wished!, ...models], ownerId)).id;
  }

  private async withKey<T extends { provider: ProviderId }>(models: T[], ownerId: string) {
    for (const model of models)
      if (await this.deps.ai.hasKey(ownerId, model.provider)) return model;
    return models[0]!;
  }

  private async voiceModel({ voice }: StudioRequest, ownerId: string): Promise<MediaModel> {
    const models = this.deps.generate.models("voice");
    const id = voice !== "none" && voice?.model;
    if (!id) return this.withKey(models, ownerId);
    const found = models.find((m) => m.id === id);
    if (found) return found;
    throw new AppError(422, "unknown_model", `There is no voice model called ${id}.`);
  }

  private voices({ setup, request }: Input): Voice[] {
    if (!setup.makers.voice) return [];
    const { voices = [] } = this.model(setup.makers.voice);
    const speaks = ({ languages }: Voice) => !languages || languages.includes(request.language);
    const fitting = voices.filter(speaks);
    return fitting.length ? fitting : voices;
  }

  /** Writes the shots, and says what making them will cost. */
  async plan(
    question: Pick<Question<unknown>, "ai" | "spend" | "model" | "signal">,
    run: Run,
    about: { maxOutputTokens: number; theme: string },
  ): Promise<Script & { tries: string[][]; review: string }> {
    const input = inputOf(run);
    const { request } = input;
    const script = await writeShots(question, { ...about, request, voices: this.voices(input) });
    const { all, pictures, shot } = await this.price(this.planned(script.plan), input, run.ownerId);
    const { first } = request.recreate;
    const start =
      first === "pictures"
        ? ` You see the pictures first, for ${dollars(pictures)}.`
        : first === "shot"
          ? ` You see one finished shot first, for ${dollars(shot)}.`
          : "";
    const review = `Read the shots and change what you like. Then continue. Everything together costs ${dollars(all)}.${start}`;
    return { ...script, review };
  }

  /** Puts together what a person changed in the shots, and refuses what cannot be made from them. */
  edited(plan: Plan, run: Pick<Run, "plan"> & { tasks: Made[] }): Plan {
    const before = new Map(Plan.parse(run.plan).scenes.map((s) => [s.id, s]));
    if (!plan.film) throw new AppError(422, "invalid", "The characters and places are missing.");
    checkShots(plan);
    const scenes = plan.scenes.map((s) => withEditedWords(before.get(s.id), s));
    const voiced = new Set(run.tasks.filter((t) => t.kind === "line").flatMap((t) => t.scenes));
    for (const [i, { id, narration }] of scenes.entries())
      if (voiced.has(id) && narration !== before.get(id)?.narration)
        throw new AppError(
          409,
          "already_spoken",
          `The voice of shot ${i + 1} is made. Continue, and change its words when the video is finished.`,
        );
    return { ...plan, scenes };
  }

  // What it costs -----------------------------------------------------------------------------------

  /** What a plan orders. */
  private planned({ film, scenes }: Plan): Work {
    const used = this.used(film!, scenes);
    return {
      cast: used.cast.filter((c) => !c.picture).length,
      places: used.places.filter((p) => !p.picture).length,
      shots: scenes.map(({ shot, picture }) => {
        const { cast, place } = seenIn(film!, shot!);
        return {
          given: cast.length + (place ? 1 : 0),
          seen: cast.length,
          ms: shot!.leastMs,
          moves: picture === "video",
          letters: wordsOfAll(shot!.says).length,
          sound: !!shot!.sound && !findSound(shot!.sound),
        };
      }),
    };
  }

  /** What the reference would order, before the shots are written. */
  private expected({ recreate, durationMs, media }: RecreateRequest): Work {
    const { recipe, pictures } = recreate;
    const slots = slotsFor(recipe, durationMs);
    const inUse = (id: string, of: "cast" | "places") =>
      !pictures[id] &&
      slots.some(({ from }) => (of === "cast" ? from.cast.includes(id) : from.place === id));
    return {
      cast: recipe.cast.filter((c) => inUse(c.id, "cast")).length,
      places: recipe.places.filter((p) => inUse(p.id, "places")).length,
      shots: slots.map(({ from, leastMs }) => {
        const seen = Math.min(MOST_SEEN, from.cast.length);
        return {
          seen,
          given: seen + (from.place ? 1 : 0),
          ms: leastMs,
          moves: media === "video" && from.moves,
          letters: from.says.length ? wordsIn(leastMs, wordsPerMinute(recipe)) * 6 : 0,
          sound: !!from.sound,
        };
      }),
    };
  }

  private async price(work: Work, { setup, request }: Input, ownerId: string) {
    const { ai, generate } = this.deps;
    const { picture, clip, voice } = setup.makers;
    const known = new Map<string, Promise<Price>>();
    /** One order, with its check for real people. Without the owner, no file is looked for. */
    const one = (kind: MediaKind, model: string, given: number, more: object, prompt = 1500) => {
      const input = {
        ...{ kind, model, prompt: "a".repeat(prompt), ...more },
        referenceAssetIds: Array.from({ length: given }, () => "a"),
      };
      const key = JSON.stringify([model, given, more, prompt]);
      const priced = async () => {
        const { usd } = await generate.price(input);
        const check = await priceOfCheck(ai, { params: {}, ...input }, ownerId);
        return { low: usd + check.usualUsd, high: usd + check.mostUsd };
      };
      const price = known.get(key) ?? priced();
      known.set(key, price);
      return price;
    };
    const references = times(await one("image", picture, 0, {}), work.cast + work.places);
    const shots = await Promise.all(
      work.shots.map(async ({ given, seen, ms, moves, letters, sound }) => ({
        frame: await one("image", picture, given, {}),
        clip:
          clip && moves
            ? await one("video", clip, this.given(clip, seen), this.length(clip, ms))
            : NONE,
        voice: voice && letters ? await one("voice", voice, 0, {}, letters) : NONE,
        sound: sound ? await one("sfx", await this.soundModel(ownerId), 0, soundLength(ms)) : NONE,
      })),
    );
    const pictures = sum(references, ...shots.map((s) => s.frame));
    const rest = sum(...shots.flatMap((s) => [s.clip, s.voice, s.sound]));
    const dearest = shots.toSorted((a, b) => b.clip.high - a.clip.high)[0]!;
    const { cast, places, shots: all } = work;
    const makes = Math.min(cast + places, Math.max(...all.map((s) => s.given)));
    return {
      pictures,
      rest,
      all: sum(pictures, rest),
      shot: sum(
        times(await one("image", picture, 0, {}), makes),
        ...[dearest.frame, dearest.clip, dearest.voice, dearest.sound],
      ),
      request,
    };
  }

  /** The same as `estimateRun`, with the parts that a person can stop after. */
  async estimate(
    request: RecreateRequest,
    makers: Makers,
    lead: LanguageModelInfo,
    leastUsd: number,
    ownerId: string,
  ) {
    const work = this.expected(request);
    const { all, pictures, shot } = await this.price(work, { request, setup: { makers } }, ownerId);
    const tokens = { input: 0, cacheRead: 0, cacheWrite: 3000 + work.shots.length * 120 };
    // A guess: no real list of shots has been written yet.
    const script = tokenCost(lead, { ...tokens, output: 2000 + work.shots.length * 250 });
    const clips = work.shots.filter((s) => s.moves).length;
    // Eight at once, and the slowest part of each.
    const turns = (count: number, model: string | null) =>
      model ? Math.ceil(count / request.maxParallel) * this.model(model).seconds : 0;
    const wait =
      40 +
      turns(1, makers.picture) +
      turns(work.shots.length, makers.picture) +
      turns(clips, makers.clip);
    return {
      lowUsd: cents(script * 0.6 + all.low),
      // A clip follows its words, which can take longer than the shot in the reference.
      highUsd: Math.max(leastUsd, cents(script * 2 + all.high * 1.15)),
      minutes: Math.ceil(wait / 60),
      shots: work.shots.length,
      picturesUsd: cents(pictures.high),
      firstShotUsd: cents(shot.high),
    };
  }

  /** The shape of the reference, unless the person has chosen one or has clips already. */
  shape(run: Run, { canvas, tracks }: ProjectDoc): Op[] {
    const size = SIZES[inputOf(run).request.recreate.recipe.aspect];
    if (!size || !canvas.auto || tracks.some((t) => t.clips.length)) return [];
    return [{ type: "project.update", canvas: { width: size[0], height: size[1] } }];
  }

  // The steps ---------------------------------------------------------------------------------------

  private used(film: Film, scenes: Scene[]) {
    return {
      cast: film.cast.filter((c) => scenes.some((s) => s.shot!.cast.includes(c.id))),
      places: film.places.filter((p) => scenes.some((s) => s.shot!.place === p.id)),
    };
  }

  /** Everything that some shots need, except what the run already has. */
  private tasksFor(plan: Plan, scenes: Scene[], have: Made[]) {
    const film = plan.film!;
    const there = new Set(have.map((t) => t.key));
    const title = (what: string, id: string) =>
      `${what}, shot ${plan.scenes.findIndex((s) => s.id === id) + 1}`;
    const used = this.used(film, scenes);
    const references: NewTask[] = [
      ...used.cast.map((c) => ({
        key: `person:${c.id}`,
        title: `Character: ${nameOf(c.id)}`,
        input: { person: c.id },
        own: c.picture,
      })),
      ...used.places.map((p) => ({
        key: `place:${p.id}`,
        title: `Place: ${nameOf(p.id)}`,
        input: { place: p.id },
        own: p.picture,
      })),
    ].flatMap(({ own, ...task }) => (own ? [] : [{ ...task, kind: "reference" }]));
    const made = new Set(references.map((t) => t.key));
    const needsOf = ({ shot }: Scene) =>
      [...shot!.cast.map((id) => `person:${id}`), `place:${shot!.place}`].filter((k) =>
        made.has(k),
      );

    const spoken = new Set(have.filter((t) => t.kind === "line").flatMap((t) => t.scenes));
    const mine = new Set(scenes.map((s) => s.id));
    const lines = lineTasks(
      linesOf(plan.scenes, spoken).filter((l) => l.parts.some((p) => mine.has(p.scene))),
      (scene) => title("Voice", scene),
    );
    const linesFor = (id: string) => [
      ...have.filter((t) => t.kind === "line" && t.scenes.includes(id)).map((t) => t.key),
      ...lines.filter((t) => (t.input!.scenes as string[]).includes(id)).map((t) => t.key),
    ];
    const shots = scenes.flatMap((scene): NewTask[] => {
      const { id, shot, picture } = scene;
      const task = (kind: string, what: string, needs: string[]): NewTask => ({
        ...{ key: `${kind}:${id}`, kind, title: title(what, id), needs, input: { scene: id } },
      });
      return [
        task("frame", "Picture", needsOf(scene)),
        ...(picture === "video"
          ? [task("clip", "Clip", [`frame:${id}`, ...needsOf(scene), ...linesFor(id)])]
          : []),
        ...(shot!.sound && !findSound(shot!.sound) ? [task("sound", "Sound", [])] : []),
      ];
    });
    const needed = [...shots.map((t) => t.key), ...scenes.flatMap((s) => linesFor(s.id))];
    const spawn = [...references, ...lines, ...shots].filter((t) => !there.has(t.key));
    return { spawn, needed: [...new Set(needed)] };
  }

  /** After the script: what the person wants to see first, or everything. */
  first(plan: Plan, run: Run): NewTask[] {
    const { first } = inputOf(run).request.recreate;
    if (first === "all") return this.everything(plan, []);
    const { scenes } = plan;
    const stop = (parts: NewTask[], needs: string[]): NewTask[] => [
      ...parts,
      { key: "look", kind: "look", title: "Look at it", needs },
      { key: "rest", kind: "rest", title: "Hand out the rest", needs: ["look"] },
    ];
    if (first === "shot") {
      const moving = scenes.filter((s) => s.picture === "video");
      const best = moving.find((s) => s.shot!.cast.length) ?? moving[0] ?? scenes[0]!;
      const { spawn, needed } = this.tasksFor(plan, [best], []);
      return stop(spawn, needed);
    }
    const still = scenes.map((s) => ({ ...s, picture: "image" as const }));
    const parts = this.tasksFor(plan, still, []).spawn.filter((t) =>
      ["reference", "frame"].includes(t.kind),
    );
    return stop(
      parts,
      parts.filter((t) => t.kind === "frame").map((t) => t.key),
    );
  }

  private everything(plan: Plan, have: Made[]): NewTask[] {
    const { spawn, needed } = this.tasksFor(plan, plan.scenes, have);
    return [
      ...spawn,
      { key: "assemble", kind: "assemble", title: "Put it together", needs: needed },
    ];
  }

  private async look({ run }: TaskContext): Promise<TaskResult> {
    const input = inputOf(run);
    const price = await this.price(this.planned(Plan.parse(run.plan)), input, run.ownerId);
    const left =
      input.request.recreate.first === "shot"
        ? { low: price.all.low - price.shot.low, high: price.all.high - price.shot.low }
        : price.rest;
    return {
      review: `Look at what is made so far. Make a picture again if it is not right. Then continue: the rest costs ${dollars(left)}.`,
    };
  }

  private async rest({ run }: TaskContext): Promise<TaskResult> {
    const { tasks } = await this.deps.runs.get(run.id, run.ownerId);
    return { spawn: this.everything(Plan.parse(run.plan), tasks) };
  }

  /** What somebody, or a place, looks like in every shot. */
  private async reference(ctx: TaskContext): Promise<TaskResult> {
    const { person, place } = ctx.task.input as { person?: string; place?: string };
    const plan = Plan.parse(ctx.run.plan);
    const film = plan.film!;
    const member = film.cast.find((c) => c.id === person);
    const where = film.places.find((p) => p.id === place);
    if (!member && !where) return { output: { failed: LEFT_OUT } };
    const prompt = member ? castPrompt(film, member) : placePrompt(film, where!);
    const name = nameOf((member ?? where!).id);
    // Square, because several views of a character stand side by side in it.
    const aspect = member ? "1:1" : await this.aspect(ctx);
    try {
      const asset = await this.deps.orders.order(ctx, (id) =>
        this.make(ctx, { prompt, name, aspect, given: [] }, id),
      );
      return { output: { asset: Assets.ref(asset), prompt } };
    } catch (error) {
      // Every shot is made from this one, so the video does not go on without it.
      if (!(error instanceof AppError && ["real_person", "refused"].includes(error.code)))
        throw error;
      return {
        review: `${error.message} Change how ${member ? `"${nameOf(member.id)}"` : `"${nameOf(where!.id)}"`} looks, then continue.`,
        unfinished: true,
      };
    }
  }

  private make(
    ctx: TaskContext,
    {
      prompt,
      name,
      aspect,
      given,
    }: { prompt: string; name: string; aspect: string; given: Given[] },
    id: string,
  ) {
    const { picture } = inputOf(ctx.run).setup.makers;
    const input = {
      ...{ kind: "image" as const, model: picture, name: name.slice(0, 300), aspect },
      prompt: numbered(
        given.map((g) => g.name),
        prompt,
      ),
      referenceAssetIds: given.map((g) => g.id),
    };
    return this.deps.generate.makeNow(ctx.spend("image"), input, id);
  }

  private async aspect({ run }: TaskContext) {
    const { aspects = ["1:1"] } = this.model(inputOf(run).setup.makers.picture);
    const { canvas } = (await this.deps.projects.get(run.projectId, run.ownerId)).doc;
    return nearestAspect(aspects, canvas.width / canvas.height);
  }

  private async references(ctx: TaskContext) {
    const { film } = Plan.parse(ctx.run.plan);
    const all = [
      ...(await ctx.outputs<Ordered>("person:")),
      ...(await ctx.outputs<Ordered>("place:")),
    ];
    const made = new Map(all.map(({ key, output }) => [key, output.asset?.id]));
    return {
      person: (id: string) =>
        film!.cast.find((c) => c.id === id)?.picture ?? made.get(`person:${id}`),
      place: (id: string) =>
        film!.places.find((p) => p.id === id)?.picture ?? made.get(`place:${id}`),
    };
  }

  /** The first picture of a shot. With a note, the last one is changed instead of made anew. */
  private async frame(ctx: TaskContext): Promise<TaskResult> {
    const { scene: id, note } = ctx.task.input as { scene: string; note?: string };
    const plan = Plan.parse(ctx.run.plan);
    const film = plan.film!;
    const scene = plan.scenes.find((s) => s.id === id);
    if (!scene) return { output: { failed: LEFT_OUT } };
    const { person, place } = await this.references(ctx);
    const seen = seenIn(film, scene.shot!);
    const given = [
      ...seen.cast.map((c) => ({ id: person(c.id), name: nameOf(c.id) })),
      ...(seen.place ? [{ id: place(seen.place.id), name: PLACE_NAME }] : []),
    ];
    const old = note && (await this.newest(ctx, "frame")).get(id)?.asset?.id;
    const prompt = old ? changePrompt(film, scene, note) : framePrompt(film, noted(scene, note));
    const name = `${id} ${scene.headline}`;
    const aspect = await this.aspect(ctx);
    const files = [...(old ? [{ id: old, name: OLD_PICTURE }] : []), ...given].filter(isThere);
    return this.deps.orders.optional(ctx, (assetId) =>
      this.make(ctx, { prompt, name, aspect, given: files }, assetId),
    );
  }

  /** The newest file of each shot. A new try that failed leaves the file from before. */
  private async newest(ctx: TaskContext, kind: "frame" | "clip" | "sound") {
    const files = new Map<string, Ordered>();
    for (const { key, output } of await ctx.outputs<Ordered>(`${kind}:`)) {
      const id = key.split(":")[1]!;
      files.set(id, { ...files.get(id), failed: undefined, ...output });
    }
    return files;
  }

  /** The words of one line. Speaking it in one breath, a sentence does not stumble over a cut. */
  private async line(ctx: TaskContext): Promise<TaskResult> {
    const input = inputOf(ctx.run);
    const { request } = input;
    const { who, parts } = ctx.task.input as unknown as Line;
    const plan = Plan.parse(ctx.run.plan);
    const film = plan.film!;
    const text = parts.map((p) => p.words).join(" ");
    if (request.voice === "none") {
      const count = text.split(/\s+/).length;
      const durationMs = Math.round((count / film.wordsPerMinute) * 60_000);
      return { output: { parts: cutLine(parts, spreadWords(text, durationMs), durationMs, null) } };
    }
    const speed = Math.min(
      SPEEDS.max,
      Math.max(SPEEDS.min, film.wordsPerMinute / WORDS_PER_MINUTE),
    );
    const asset = await this.deps.orders.order(ctx, async (id) => {
      const spoken = {
        ...{ text, language: request.language, speed: Math.round(speed * 100) / 100 },
        model: input.setup.makers.voice!,
        voice: this.voiceOf(film, who, input),
        name: `${parts[0]!.scene} ${text}`.slice(0, 300),
      };
      const checked = ctx.task.input.checked === true;
      return (await this.deps.speech.say(ctx.spend("voice"), spoken, id, checked)).asset;
    });
    const heard = asset.transcript?.words ?? [];
    const durationMs = asset.durationMs!;
    const words = heard.length ? alignScript(heard, text) : spreadWords(text, durationMs);
    return { output: { parts: cutLine(parts, words, durationMs, Assets.ref(asset)) } };
  }

  /** Everybody keeps one voice. Whoever has none gets one that nobody else was given. */
  private voiceOf(film: Film, who: string, input: Input): string | undefined {
    const { voice } = input.request;
    const own = voice !== "none" && voice?.voice;
    if (who === NARRATOR && own) return own;
    const given = [film.narratorVoice, ...film.cast.map((c) => c.voice)];
    const index = who === NARRATOR ? 0 : film.cast.findIndex((c) => c.id === who) + 1;
    if (given[index]) return given[index];
    const free = this.voices(input).filter((v) => !given.includes(v.id) && v.id !== own);
    return free[index % Math.max(1, free.length)]?.id;
  }

  /** What is heard in each shot, and how long that makes it. */
  private async heard(ctx: TaskContext, scenes: Scene[]): Promise<Map<string, Voiced>> {
    const lines = await ctx.outputs<{ parts: Spoken[] }>("line:");
    const spoken = lines.flatMap(({ key, output }) =>
      output.parts.map((part) => ({ ...part, round: Number(key.split(":")[2] ?? 0) })),
    );
    return new Map(
      scenes.map(({ id, shot }) => {
        // Words that were taken out are not heard any more.
        const mine = shot!.says.length ? spoken.filter((p) => p.scene === id) : [];
        const last = Math.max(...mine.map((p) => p.round));
        return [
          id,
          voicedOf(
            mine.filter((p) => p.round === last),
            shot!.leastMs,
          ),
        ];
      }),
    );
  }

  /** How many pictures a clip starts from. Some models take only the one to start on. */
  private given(model: string, seen: number) {
    return Math.min(1 + seen, this.model(model).references!.image!.max);
  }

  /** As long as the shot. What is over is cut off, and a clip that is too short plays slower. */
  private length(model: string, ms: number) {
    const { min, max } = this.model(model).durationMs!;
    return { durationMs: Math.min(max, Math.max(min, Math.ceil(ms))), params: { sound: false } };
  }

  /** The moving shot, from its picture. When it cannot be made, the picture stays, with a slow zoom. */
  private async clip(ctx: TaskContext): Promise<TaskResult> {
    const id = ctx.task.input.scene as string;
    const plan = Plan.parse(ctx.run.plan);
    const film = plan.film!;
    const scene = plan.scenes.find((s) => s.id === id);
    const frame = (await this.newest(ctx, "frame")).get(id)?.asset;
    if (!scene || !frame) return { output: { failed: scene ? "it has no picture" : LEFT_OUT } };
    const model = inputOf(ctx.run).setup.makers.clip!;
    const { person } = await this.references(ctx);
    const cast = seenIn(film, scene.shot!)
      .cast.map((c) => ({ id: person(c.id), name: nameOf(c.id) }))
      .filter(isThere);
    // The frame to start on is not counted among the numbered ones.
    const known = cast.length > 0 && this.given(model, cast.length) > cast.length ? cast : [];
    const { durationMs } = timingOf((await this.heard(ctx, [scene])).get(id)!);
    const input = {
      ...{ kind: "video" as const, model, name: `${id} ${scene.headline}`.slice(0, 300) },
      prompt: numbered(
        known.map((c) => c.name),
        clipPrompt(film, noted(scene, ctx.task.input.note as string | undefined), known.length > 0),
      ),
      referenceAssetIds: [frame.id, ...known.map((c) => c.id)],
      ...this.length(model, durationMs),
    };
    return this.deps.orders.optional(ctx, (assetId) =>
      this.deps.generate.makeNow(ctx.spend("video"), input, assetId),
    );
  }

  private async soundModel(ownerId: string) {
    return (await this.withKey(this.deps.generate.models("sfx"), ownerId)).id;
  }

  private async sound(ctx: TaskContext): Promise<TaskResult> {
    const id = ctx.task.input.scene as string;
    const shot = Plan.parse(ctx.run.plan).scenes.find((s) => s.id === id)?.shot;
    if (!shot?.sound) return { output: { failed: LEFT_OUT } };
    const model = await this.soundModel(ctx.run.ownerId);
    const input = { kind: "sfx" as const, model, prompt: shot.sound, name: shot.sound };
    return this.deps.orders.optional(ctx, (assetId) =>
      this.deps.generate.makeNow(
        ctx.spend("sound"),
        { ...input, ...soundLength(shot.leastMs) },
        assetId,
      ),
    );
  }

  // The project -------------------------------------------------------------------------------------

  /** Every shot with what belongs to it. */
  async pieces(ctx: TaskContext, plan: Plan) {
    const { request } = inputOf(ctx.run);
    const heard = await this.heard(ctx, plan.scenes);
    const [frames, clips, sounds] = await Promise.all([
      this.newest(ctx, "frame"),
      this.newest(ctx, "clip"),
      this.newest(ctx, "sound"),
    ]);
    const pictures = new Map<string, Ordered>();
    const pieces: Piece[] = [];
    for (const scene of plan.scenes) {
      const { id, shot, picture: wanted } = scene;
      const [frame, clip] = [frames.get(id), clips.get(id)];
      const picture = (wanted === "video" && clip?.asset) || frame?.asset;
      const failed = frame?.failed ?? (wanted === "video" ? clip?.failed : undefined);
      pictures.set(id, { asset: picture, failed });
      const voiced = heard.get(id)!;
      const named = findSound(shot!.sound);
      const sound = named
        ? (await this.deps.orders.fromLibrary(ctx.run, named)).asset
        : sounds.get(id)?.asset;
      pieces.push({
        ...{ scene, voiced, picture, sound },
        // Something is there to make again when its picture could not be made.
        ...(!picture && {
          graphic: plainTitle(scene, { theme: plan.bible.theme, captions: request.captions }),
        }),
        transitionIn: transitionOf(scene, timingOf(voiced).durationMs),
      });
    }
    return { pieces, pictures };
  }

  /** Which shots are not as planned, for the person. */
  notes(plan: Plan, pictures: Map<string, Ordered>): string[] {
    const shots = plan.scenes.map(({ id }, i) => ({ number: i + 1, ...pictures.get(id) }));
    const list = (some: typeof shots) => some.map((s) => s.number).join(", ");
    const empty = shots.filter((s) => !s.asset);
    const still = shots.filter((s) => s.asset && s.failed);
    return [
      empty.length &&
        `Only a title, because the picture could not be made: shot ${list(empty)}. ${empty[0]!.failed ?? ""}`,
      still.length &&
        `Not as planned, because a part could not be made: shot ${list(still)}. ${still[0]!.failed}`,
    ].filter((n) => typeof n === "string");
  }

  /** Large captions above the buttons that phones show over a tall video. */
  captionStyle({ width, height }: { width: number; height: number }) {
    return CaptionStyle.parse({
      y: height > width ? 0.64 : 0.8,
      wordsPerCue: height > width ? 3 : 6,
    });
  }

  /**
   * The captions, lettering, and music level of the learned style, in the same edit as the shots. The
   * shots, cuts, and pauses already follow the recipe, so the parts that would cut again stay out.
   * shortcut: the project does not record this as an applied style, so applying the same style later
   * takes these settings for the person's own. Record it when somebody does that.
   */
  async styled(run: Run): Promise<(doc: ProjectDoc, ops: Op[]) => Op[]> {
    const { styleId } = inputOf(run).request.recreate;
    if (!styleId) return (_, ops) => ops;
    const { values, guesses } = usable(await this.deps.styles.get(styleId, run.ownerId));
    return (doc, ops) =>
      ops.length
        ? [
            ...ops,
            ...applyStyle(applyOps(doc, ops), values, {
              guesses,
              parts: ["captions", "titles", "music"],
            }),
          ]
        : ops;
  }

  /** The words that a shot was last spoken with. `key` is one of the steps that spoke them. */
  async said(run: Awaited<ReturnType<Runs["get"]>>, key: string, scene: string): Promise<string> {
    const { runs } = this.deps;
    const mine = run.tasks.filter(
      (t) => t.kind === "line" && t.scenes.includes(scene) && roundOf(t.key) === roundOf(key),
    );
    const made = await Promise.all(mine.map((t) => runs.task(run.id, run.ownerId, t.key)));
    const parts = made.flatMap((t) => (t.output as unknown as { parts?: Spoken[] })?.parts ?? []);
    return parts.flatMap((p) => (p.scene === scene ? [p.words] : [])).join(" ");
  }

  /** The steps that make one shot of a finished video again. */
  again(
    plan: Plan,
    scene: Scene,
    how: { round: number; voice: boolean; picture: boolean; onlyClip: boolean; note?: string },
  ): NewTask[] {
    const { id } = scene;
    const { round, note } = how;
    const title = `Redo shot ${plan.scenes.findIndex((s) => s.id === id) + 1}`;
    const lines = how.voice ? lineTasks(linesOf([scene]), () => title, round) : [];
    const task = (kind: string, needs: NewTask[], input = {}): NewTask => ({
      ...{ key: `${kind}:${id}:${round}`, kind, title, needs: needs.map((t) => t.key) },
      input: { scene: id, ...input },
    });
    const frame = how.picture && !how.onlyClip ? [task("frame", [], note ? { note } : {})] : [];
    const clip =
      how.picture && scene.picture === "video"
        ? [task("clip", [...frame, ...lines], how.onlyClip && note ? { note } : {})]
        : [];
    return [...lines, ...frame, ...clip];
  }
}

/** A picture that is handed over, and how the prompt calls what it shows. */
interface Given {
  id: string;
  name: string;
}
const isThere = (given: { id?: string; name: string }): given is Given => !!given.id;

/** What has to be ordered, before or after the shots are written. */
interface Work {
  cast: number;
  places: number;
  shots: {
    /** Pictures that its first picture is made from. */
    given: number;
    seen: number;
    ms: number;
    moves: boolean;
    letters: number;
    sound: boolean;
  }[];
}

/** Null for a reference in an odd shape: the project keeps its own. */
const SIZES: Record<Recipe["aspect"], [number, number] | null> = {
  "16:9": [1920, 1080],
  "9:16": [1080, 1920],
  "1:1": [1080, 1080],
  "4:5": [1080, 1350],
  other: null,
};

const LEFT_OUT = "it is no longer in the script";

const NONE: Price = { low: 0, high: 0 };
const sum = (...prices: Price[]): Price =>
  prices.reduce((all, p) => ({ low: all.low + p.low, high: all.high + p.high }), NONE);
const times = ({ low, high }: Price, count: number): Price => ({
  low: low * count,
  high: high * count,
});
const cents = (usd: number) => Math.ceil(usd * 100) / 100;
const dollars = ({ low, high }: Price) => {
  const [from, to] = [cents(Math.max(0, low)).toFixed(2), cents(Math.max(0, high)).toFixed(2)];
  return from === to ? `about $${to}` : `$${from} to $${to}`;
};

const soundLength = (ms: number) => ({ durationMs: Math.min(5000, Math.max(1000, ms)) });

const roundOf = (key: string) => Number(key.split(":")[2] ?? 0);

/** A shot with something to mind in it, for a picture that is made anew. */
const noted = (scene: Scene, note?: string): Scene =>
  note ? { ...scene, show: `${scene.show} ${note}` } : scene;

/** Two in one shot get their own names: `line:s02` and `line:s02-2`. */
function lineTasks(lines: Line[], title: (scene: string) => string, round?: number): NewTask[] {
  const started = new Map<string, number>();
  const tasks: NewTask[] = [];
  for (const { who, parts } of lines) {
    const first = parts[0]!.scene;
    const count = (started.get(first) ?? 0) + 1;
    started.set(first, count);
    const before = tasks[tasks.length - LINES_AT_ONCE];
    tasks.push({
      key: ["line", count > 1 ? `${first}-${count}` : first, round].filter(Boolean).join(":"),
      kind: "line",
      title: title(first),
      needs: before ? [before.key] : [],
      input: {
        ...{ who, parts, scenes: [...new Set(parts.map((p) => p.scene))] },
        // The whole script was read for real people at once. Words that came later are read alone.
        checked: round === undefined,
      },
    });
  }
  return tasks;
}

/** Without directions for the voice, such as "[whispers]". */
const heardWords = (text: string) =>
  text
    .replace(/\[[^\]]*\]/g, " ")
    .split(/\s+/)
    .filter(Boolean);

/** Times for words that nobody has listened to: longer words take longer. */
function spreadWords(text: string, durationMs: number): SpokenWord[] {
  const words = heardWords(text);
  const total = words.reduce((all, w) => all + w.length + 2, 0);
  let at = 0;
  return words.map((word) => {
    const startMs = Math.round(at);
    at += ((word.length + 2) / total) * durationMs;
    return { text: word, startMs, endMs: Math.round(at) };
  });
}

/** Cuts a recording where the words of the next shot begin. */
export function cutLine(
  parts: Line["parts"],
  words: SpokenWord[],
  durationMs: number,
  asset: AssetRef | null,
): Spoken[] {
  let index = 0;
  const firsts = parts.map((part) => {
    const first = index;
    index += heardWords(part.words).length;
    return first;
  });
  const cuts = firsts.map((first, i) =>
    i ? Math.min(durationMs, Math.round(words[first]?.startMs ?? durationMs)) : 0,
  );
  return parts.map(({ scene, words: said }, i) => {
    const inMs = cuts[i]!;
    const endMs = Math.max(inMs, cuts[i + 1] ?? Math.round(durationMs));
    const mine = words.slice(firsts[i]!, firsts[i + 1] ?? words.length);
    const from = (ms: number) => Math.min(endMs, Math.max(inMs, Math.round(ms))) - inMs;
    return {
      ...{ scene, words: said, asset, inMs, durationMs: endMs - inMs },
      times: mine.map((w) => ({ text: w.text, startMs: from(w.startMs), endMs: from(w.endMs) })),
      ...{ starts: i === 0, ends: i === parts.length - 1 },
    };
  });
}

const SENTENCE_ENDS = /[.!?…।]["'”’)]*$/;

/**
 * Lays the pieces of a shot after each other. A shot lasts as long as in the reference, or as its
 * words take. In the middle of a sentence it ends with its last word, so that the voice goes on.
 */
export function voicedOf(spoken: Spoken[], leastMs: number): Voiced {
  if (!spoken.length)
    return { asset: null, words: [], durationMs: 0, headMs: 0, tailMs: 0, leastMs };
  const parts: VoicePart[] = [];
  const words: SpokenWord[] = [];
  let at = 0;
  for (const [i, { asset, inMs, durationMs, times: heard }] of spoken.entries()) {
    if (i) at += ANSWER_MS;
    if (asset && durationMs) parts.push({ asset, inMs, startMs: at, durationMs });
    words.push(...heard.map((w) => ({ ...w, startMs: w.startMs + at, endMs: w.endMs + at })));
    at += durationMs;
  }
  const last = spoken.at(-1)!;
  const runsOn = !last.ends && !SENTENCE_ENDS.test(last.words.trim());
  return {
    ...{ asset: null, parts, words, durationMs: at },
    ...(!spoken[0]!.starts && { headMs: 0 }),
    ...(!last.ends && { tailMs: 0 }),
    ...(!runsOn && { leastMs }),
  };
}

/** No longer than half the shot that it opens. */
function transitionOf({ shot }: Scene, durationMs: number): Transition | undefined {
  if (!shot || shot.into === "cut") return undefined;
  const length = Math.min(TRANSITION_MS, Math.floor(durationMs / 2));
  return length < 50 ? undefined : { type: shot.into, durationMs: length };
}
