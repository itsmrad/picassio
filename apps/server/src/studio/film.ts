import { createHash } from "node:crypto";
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
import { Assets } from "../assets/service.ts";
import { AppError } from "../errors.ts";
import type { MediaModel } from "../generate/catalog.ts";
import { priceOfCheck } from "../generate/people.ts";
import type { GivenPicture, MediaKind } from "../generate/request.ts";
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
  PLACE_NAME,
  placePrompt,
  seenIn,
} from "./medium.ts";
import type { Makers } from "./mode.ts";
import { again, type Ordered, type Orders } from "./orders.ts";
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

/** Used when no free one is there. Nobody has compared them for each kind of video yet. */
const PICTURES = "fal/muse-image-2";
const CLIPS = "fal/h3-max";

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
const inputOf = (run: Pick<Run, "input">) => run.input as unknown as Input;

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

/** The script, and putting it all together. */
const SCRIPT_SECONDS = 60;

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
    const { recipe, cast, pictureModel, clipModel, styleId } = request.recreate;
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

    const stranger = Object.keys(cast).find((id) => !recipe.cast.some((c) => c.id === id));
    if (stranger) refuse(`There is no character called ${stranger}.`);
    const own = [...new Set(Object.values(cast).flatMap((c) => c.pictures))];
    const found = await this.deps.assets.getMany(own, ownerId);
    if (found.filter((a) => a.kind === "image" && a.status === "ready").length < own.length)
      refuse("One of your pictures is missing, not ready, or not a picture.");

    const picture = await this.maker("image", pictureModel, PICTURES, ownerId);
    if (!picture)
      throw new AppError(422, "no_key", "Add a key for a service that makes pictures in Settings.");
    const clip = await this.maker("video", clipModel, CLIPS, ownerId);
    if (!clip && request.media === "video")
      throw new AppError(
        422,
        "no_key",
        "Moving clips need a key for a service that makes them. Add it in Settings, or use pictures only.",
      );
    return {
      ...{ picture, clip },
      voice: request.voice === "none" ? null : await this.voiceModel(request, ownerId),
      sound: await this.withKey(this.deps.generate.models("sfx"), ownerId),
    };
  }

  private model = (id: string) => this.deps.generate.models().find((m) => m.id === id)!;

  /** The chosen one. Otherwise a free one, the usual one, or any other that this person can use. */
  private async maker(
    kind: "image" | "video",
    chosen: string | undefined,
    usual: string,
    ownerId: string,
  ) {
    const { generate } = this.deps;
    const fits = ({ references }: MediaModel) =>
      kind === "image"
        ? !references?.image?.min
        : !references?.video && !references?.image?.min && !!references?.image?.max;
    const models = generate.models(kind).filter((m) => fits(m) && (!m.old || m.id === chosen));
    if (chosen) {
      if (models.some((m) => m.id === chosen)) return chosen;
      throw new AppError(422, "not_possible", `${chosen} cannot make the shots of a video.`);
    }
    const prices = await Promise.all(
      models.map(async ({ id }) => (await generate.price({ kind, model: id, prompt: "a" })).usd),
    );
    const free = models.filter((_, i) => prices[i] === 0);
    return this.withKey([...free, ...models.filter((m) => m.id === usual), ...models], ownerId);
  }

  private async withKey(models: MediaModel[], ownerId: string): Promise<string | null> {
    for (const { id, provider } of models)
      if (await this.deps.ai.hasKey(ownerId, provider)) return id;
    return null;
  }

  /** Without a key for one, the captions carry the words. A person who chose one hears of it. */
  private async voiceModel(
    { voice, language }: StudioRequest,
    ownerId: string,
  ): Promise<string | null> {
    const all = this.deps.generate.models("voice");
    const models = all.filter((m) => !m.languages || m.languages.includes(language.split("-")[0]!));
    const id = voice !== "none" && voice?.model;
    if (!id) return this.withKey(models, ownerId);
    const found = models.filter((m) => m.id === id);
    const other = !found.length && all.find((m) => m.id === id);
    if (other) {
      const text = `${other.label} cannot speak the language of this film. Choose another voice service.`;
      throw new AppError(422, "not_possible", text);
    }
    if (!found.length)
      throw new AppError(422, "unknown_model", `There is no voice model called ${id}.`);
    const usable = await this.withKey(found, ownerId);
    if (usable) return usable;
    throw new AppError(422, "no_key", "This voice needs a key. Add it in Settings.");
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
    const script = await writeShots(question, {
      ...about,
      ...{ request, voices: this.voices(input), makesSounds: !!input.setup.makers.sound },
    });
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
  edited(plan: Plan, run: Pick<Run, "plan" | "input"> & { tasks: Made[] }): Plan {
    const before = new Map(Plan.parse(run.plan).scenes.map((s) => [s.id, s]));
    if (!plan.film) throw new AppError(422, "invalid", "The characters and places are missing.");
    checkShots(plan);
    this.checkClips(plan, inputOf(run));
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

  /** Refuses a moving shot when nobody can make one. */
  checkClips(plan: Plan, { setup }: Input) {
    const { clip } = setup.makers;
    if (clip || !plan.scenes.some((s) => s.picture === "video")) return;
    throw new AppError(
      422,
      "no_key",
      "A moving shot needs a key for a service that makes clips. Add it in Settings, then start a new video.",
    );
  }

  // What it costs -----------------------------------------------------------------------------------

  /** What a plan orders. */
  private planned({ film, scenes }: Plan): Work {
    const used = this.used(film!, scenes);
    return {
      cast: used.cast.map((c) => c.pictures.length),
      places: used.places.length,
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
    const { recipe } = recreate;
    const slots = slotsFor(recipe, durationMs);
    const inUse = (id: string) => slots.some(({ from }) => from.cast.includes(id));
    return {
      cast: recipe.cast
        .filter((c) => inUse(c.id))
        .map((c) => recreate.cast[c.id]?.pictures.length ?? 0),
      places: recipe.places.filter((p) => slots.some(({ from }) => from.place === p.id)).length,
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

  private async price(work: Work, { setup }: Input, ownerId: string) {
    const { ai, generate } = this.deps;
    const { picture, clip, voice, sound } = setup.makers;
    const known = new Map<string, Promise<{ price: Price; check: Price }>>();
    /** One order, with its check for real people. Without the owner, no file is looked for. */
    const one = async (
      kind: MediaKind,
      model: string | null,
      roles: GivenPicture["role"][] = [],
      more: object = {},
      prompt = 1500,
    ) => {
      if (!model) return FREE;
      const input = {
        ...{ kind, model, prompt: "a".repeat(prompt), ...more },
        references: roles.map((role) => ({ assetId: "a", role })),
      };
      const priced = async () => {
        const { usd } = await generate.price(input);
        const checks = { params: {}, referenceAssetIds: [], ...input };
        const { usualUsd, mostUsd } = await priceOfCheck(ai, checks, ownerId);
        return { price: { low: usd, high: usd }, check: { low: usualUsd, high: mostUsd } };
      };
      const key = JSON.stringify([model, roles, more, prompt]);
      const found = known.get(key) ?? priced();
      known.set(key, found);
      return found;
    };
    const roles = this.roles(picture);
    const characters = (count: number) => Array.from({ length: count }, () => "character" as const);
    const sheets = roles
      ? await Promise.all(
          work.cast.map((own) => one("image", picture, characters(Math.min(own, roles)))),
        )
      : [];
    const place = roles ? await one("image", picture) : FREE;
    const shots = await Promise.all(
      work.shots.map(async ({ given, seen, ms, moves, letters, sound: heard }) => ({
        frame: await one("image", picture, characters(Math.min(given, roles))),
        clip:
          clip && moves
            ? await one(
                "video",
                clip,
                ["firstFrame", ...characters(this.withFrame(clip) >= seen ? seen : 0)],
                this.length(clip, ms),
              )
            : FREE,
        voice: letters ? await one("voice", voice, [], {}, letters) : FREE,
        sound: heard ? await one("sfx", sound, [], soundLength(ms)) : FREE,
      })),
    );
    const total = (orders: { price: Price; check: Price }[]) =>
      sum(...orders.flatMap((o) => [o.price, o.check]));
    const places = Array.from({ length: work.places }, () => place);
    const pictures = [...sheets, ...places, ...shots.map((s) => s.frame)];
    const [clips, voices, sounds] = [
      shots.map((s) => s.clip),
      shots.map((s) => s.voice),
      shots.map((s) => s.sound),
    ];
    const rest = [...clips, ...voices, ...sounds];
    const dearest = shots.toSorted((a, b) => b.clip.price.high - a.clip.price.high)[0]!;
    // The shot that is shown first has at most this many people in it, and one place.
    const people = Math.max(...work.shots.map((s) => s.seen));
    const first = sheets.toSorted((a, b) => b.price.high - a.price.high).slice(0, people);
    const priceOf = (orders: typeof pictures) => cents(sum(...orders.map((o) => o.price)).high);
    return {
      pictures: total(pictures),
      rest: total(rest),
      all: total([...pictures, ...rest]),
      shot: total([...first, place, dearest.frame, dearest.clip, dearest.voice, dearest.sound]),
      parts: {
        ...{ pictures: priceOf(pictures), clips: priceOf(clips) },
        ...{ voices: priceOf(voices), sounds: priceOf(sounds) },
        checks: cents(sum(...[...pictures, ...rest].map((o) => o.check)).high),
      },
      made: { pictures: pictures.length, sheets: sheets.length + places.length },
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
    const { all, pictures, shot, parts, made } = await this.price(
      ...([work, { request, setup: { makers } }, ownerId] as const),
    );
    const tokens = { input: 0, cacheRead: 0, cacheWrite: 3000 + work.shots.length * 120 };
    // A guess: no real list of shots has been written yet.
    const script = tokenCost(lead, { ...tokens, output: 2000 + work.shots.length * 250 });
    /** Minutes for so many of them, when as many run side by side as the model and the run allow. */
    const wait = (count: number, model: string | null) => {
      if (!model || !count) return 0;
      const { atOnce = request.maxParallel, seconds } = this.model(model);
      return Math.ceil(count / Math.min(atOnce, request.maxParallel)) * seconds;
    };
    const clips = wait(work.shots.filter((s) => s.moves).length, makers.clip);
    const looks =
      wait(made.sheets, makers.picture) + wait(made.pictures - made.sheets, makers.picture);
    return {
      lowUsd: cents(script * 0.6 + all.low),
      // A clip follows its words, which can take longer than the shot in the reference.
      highUsd: Math.max(leastUsd, cents(script * 2 + all.high * 1.15)),
      minutes: Math.ceil((SCRIPT_SECONDS + looks + clips) / 60),
      shots: work.shots.length,
      // Whoever stops there has paid for the script as well.
      picturesUsd: Math.max(leastUsd, cents(script * 2 + pictures.high)),
      firstShotUsd: Math.max(leastUsd, cents(script * 2 + shot.high)),
      parts: { script: cents(script * 2), ...parts },
    };
  }

  /** How many pictures a model keeps to. With none, words alone say what everybody looks like. */
  private roles = (model: string) => this.model(model).references?.roles ?? 0;
  /** The same for a clip that also has a picture to start on. */
  private withFrame(model: string) {
    const { roles = 0, rolesWithoutFrames } = this.model(model).references ?? {};
    return rolesWithoutFrames ? 0 : roles;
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
  private tasksFor(plan: Plan, scenes: Scene[], have: Made[], makers: Makers) {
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
      })),
      ...used.places.map((p) => ({
        key: `place:${p.id}`,
        title: `Place: ${nameOf(p.id)}`,
        input: { place: p.id },
      })),
    ]
      // A model that keeps to no pictures would never see them.
      .filter(() => this.roles(makers.picture) > 0)
      .map((task) => ({ ...task, kind: "reference" }));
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
        ...(makers.sound && shot!.sound && !findSound(shot!.sound)
          ? [task("sound", "Sound", [])]
          : []),
      ];
    });
    const needed = [...shots.map((t) => t.key), ...scenes.flatMap((s) => linesFor(s.id))];
    const spawn = [...references, ...lines, ...shots].filter((t) => !there.has(t.key));
    return { spawn, needed: [...new Set(needed)] };
  }

  /** After the script: what the person wants to see first, or everything. */
  first(plan: Plan, run: Run): NewTask[] {
    const { request, setup } = inputOf(run);
    const { makers } = setup;
    const { first } = request.recreate;
    if (first === "all") return this.everything(plan, [], makers);
    const { scenes } = plan;
    const stop = (parts: NewTask[], needs: string[]): NewTask[] => [
      ...parts,
      { key: "look", kind: "look", title: "Look at it", needs },
      { key: "rest", kind: "rest", title: "Hand out the rest", needs: ["look"] },
    ];
    if (first === "shot") {
      const moving = scenes.filter((s) => s.picture === "video");
      const withCast = (some: Scene[]) => some.find((s) => s.shot!.cast.length);
      const best = withCast(moving) ?? moving[0] ?? withCast(scenes) ?? scenes[0]!;
      const { spawn, needed } = this.tasksFor(plan, [best], [], makers);
      return stop(spawn, needed);
    }
    const still = scenes.map((s) => ({ ...s, picture: "image" as const }));
    const parts = this.tasksFor(plan, still, [], makers).spawn.filter((t) =>
      ["reference", "frame"].includes(t.kind),
    );
    return stop(
      parts,
      parts.filter((t) => t.kind === "frame").map((t) => t.key),
    );
  }

  private everything(plan: Plan, have: Made[], makers: Makers): NewTask[] {
    const { spawn, needed } = this.tasksFor(plan, plan.scenes, have, makers);
    return [
      ...spawn,
      { key: "assemble", kind: "assemble", title: "Put it together", needs: needed },
    ];
  }

  private async look(ctx: TaskContext): Promise<TaskResult> {
    const { run } = ctx;
    const input = inputOf(run);
    const plan = Plan.parse(run.plan);
    const [frames, clips] = [await this.newest(ctx, "frame"), await this.newest(ctx, "clip")];
    const priceOf = (scenes: Scene[]) =>
      this.price(this.planned({ ...plan, scenes }), input, run.ownerId);
    const { all, rest } = await priceOf(plan.scenes);
    let left = rest;
    if (input.request.recreate.first === "shot") {
      // The one that was made, which need not be the dearest.
      const shown = plan.scenes.filter((s) => frames.has(s.id));
      const paid = shown.length ? (await priceOf(shown)).all : { low: 0, high: 0 };
      left = { low: all.low - paid.low, high: all.high - paid.high };
    }
    const made = [...frames].map(([id, frame]) => {
      const clip = clips.get(id);
      const shown = { asset: frame.asset, failed: frame.failed ?? clip?.failed };
      return [id, shown] as const;
    });
    const notes = this.notes(plan, new Map(made)).map((note) => `${note} `);
    return {
      // A clip follows its words, which can take longer than the shot.
      output: { restUsd: cents(left.high * 1.15) },
      pause: `${notes.join("")}Look at what is made so far. Make a picture again if it is not right. Then continue: the rest usually costs ${left.high < 0.01 ? "less than $0.01" : dollars(left)}.`,
    };
  }

  private async rest({ run }: TaskContext): Promise<TaskResult> {
    const { tasks } = await this.deps.runs.get(run.id, run.ownerId);
    return { spawn: this.everything(Plan.parse(run.plan), tasks, inputOf(run).setup.makers) };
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
    const own = (member?.pictures ?? []).map((assetId) => ({
      ...{ assetId, name, role: "character" as const },
    }));
    const given = own.slice(0, this.roles(inputOf(ctx.run).setup.makers.picture));
    // Square, because several views of a character stand side by side in it.
    const aspect = member ? "1:1" : await this.aspect(ctx);
    try {
      const asset = await this.deps.orders.order(ctx, (id) =>
        this.make(ctx, { prompt, name, aspect, given }, id),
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
    }: { prompt: string; name: string; aspect: string; given: GivenPicture[] },
    id: string,
  ) {
    const { picture } = inputOf(ctx.run).setup.makers;
    const input = {
      ...{ kind: "image" as const, model: picture, name: name.slice(0, 300), aspect },
      prompt,
      ...(given.length && { references: given }),
    };
    return this.deps.generate.makeNow(ctx.spend("image"), input, id, { signal: ctx.signal });
  }

  private async aspect({ run }: TaskContext) {
    const { aspects = ["1:1"] } = this.model(inputOf(run).setup.makers.picture);
    const { canvas } = (await this.deps.projects.get(run.projectId, run.ownerId)).doc;
    return nearestAspect(aspects, canvas.width / canvas.height);
  }

  private async references(ctx: TaskContext) {
    const all = [
      ...(await ctx.outputs<Ordered>("person:")),
      ...(await ctx.outputs<Ordered>("place:")),
    ];
    const made = new Map(all.map(({ key, output }) => [key, output.asset?.id]));
    return {
      person: (id: string) => made.get(`person:${id}`),
      place: (id: string) => made.get(`place:${id}`),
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
    const roles = this.roles(inputOf(ctx.run).setup.makers.picture);
    const last = again(ctx).before ?? (await this.newest(ctx, "frame")).get(id);
    const old = note && roles > 0 && last?.asset?.id;
    const prompt = old ? changePrompt(film, scene, note) : framePrompt(film, noted(scene, note));
    const name = `${id} ${scene.headline}`;
    const aspect = await this.aspect(ctx);
    const given = [
      ...(old ? [{ assetId: old, role: "base" as const }] : []),
      ...charactersOf(seen.cast, person),
      ...pictureOf(seen.place && place(seen.place.id), "place", PLACE_NAME),
      // Faces come before the place when a model takes only a few.
    ].slice(0, roles);
    return this.deps.orders.optional(ctx, (assetId) =>
      this.make(ctx, { prompt, name, aspect, given }, assetId),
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
    const { voice } = input.setup.makers;
    if (!voice) {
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
        model: voice,
        voice: this.voiceOf(film, who, input),
        name: `${parts[0]!.scene} ${text}`.slice(0, 300),
      };
      const checked = ctx.task.input.checked === true;
      const options = { checked, signal: ctx.signal };
      return (await this.deps.speech.say(ctx.spend("voice"), spoken, id, options)).asset;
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
    const cast = charactersOf(seenIn(film, scene.shot!).cast, person);
    const known = this.withFrame(model) >= cast.length ? cast : [];
    const { durationMs } = timingOf((await this.heard(ctx, [scene])).get(id)!);
    const prompt = (note?: string) => clipPrompt(film, noted(scene, note), known.length > 0);
    const input = {
      ...{ kind: "video" as const, model, name: `${id} ${scene.headline}`.slice(0, 300) },
      prompt: prompt(ctx.task.input.note as string | undefined),
      references: [{ assetId: frame.id, role: "firstFrame" as const }, ...known],
      ...this.length(model, durationMs),
    };
    // Its picture was to be made again and could not be, so the clip from before is still right.
    const from = createHash("sha256")
      .update(JSON.stringify({ ...input, prompt: prompt() }))
      .digest("hex");
    const { before, follows } = again(ctx) as {
      before?: Ordered & { from?: string };
      follows?: boolean;
    };
    if (follows && before?.from === from) return { output: before };
    const { output } = await this.deps.orders.optional(ctx, (assetId) =>
      this.deps.generate.makeNow(ctx.spend("video"), input, assetId),
    );
    if (!output?.failed) return { output: { ...output, from } };
    // A clip of another picture would bring back what the person did not like.
    return { output: before?.from === from ? output : { failed: output.failed } };
  }

  private async sound(ctx: TaskContext): Promise<TaskResult> {
    const id = ctx.task.input.scene as string;
    const shot = Plan.parse(ctx.run.plan).scenes.find((s) => s.id === id)?.shot;
    const model = inputOf(ctx.run).setup.makers.sound;
    if (!shot?.sound || !model) return { output: { failed: LEFT_OUT } };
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
    const shots = plan.scenes.flatMap(({ id }, i) =>
      pictures.has(id) ? { number: i + 1, ...pictures.get(id) } : [],
    );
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

/** A picture to hand over, and how the prompt calls what it shows. Nothing when it was not made. */
const pictureOf = (assetId: string | undefined, role: GivenPicture["role"], name: string) =>
  assetId ? [{ assetId, role, name }] : [];
const charactersOf = (cast: { id: string }[], file: (id: string) => string | undefined) =>
  cast.flatMap(({ id }) => pictureOf(file(id), "character", nameOf(id)));

/** What has to be ordered, before or after the shots are written. */
interface Work {
  /** For each character, how many pictures of their own the person gave. */
  cast: number[];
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
const FREE = { price: NONE, check: NONE };
const sum = (...prices: Price[]): Price =>
  prices.reduce((all, p) => ({ low: all.low + p.low, high: all.high + p.high }), NONE);
/** Upwards, but not for the tiny errors of adding: seven times $0.01 is $0.07. */
const cents = (usd: number) => Math.ceil(usd * 100 - 1e-6) / 100;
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
