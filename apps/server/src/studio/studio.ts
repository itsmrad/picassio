import { isDeepStrictEqual } from "node:util";
import { type AssetRef, type Op, OpError, type ProjectDoc, SOUNDS, UNTITLED } from "@picassio/core";
import { TEMPLATES, THEMES } from "@picassio/graphics";
import { PLACES } from "@picassio/graphics/scenery";
import { THING_NAMES } from "@picassio/graphics/things";
import { directed } from "@picassio/scenes";
import type { Logger } from "pino";
import { z } from "zod";
import type { Ai } from "../ai/ai.ts";
import { PROVIDERS, type ProviderId } from "../ai/providers.ts";
import { Assets } from "../assets/service.ts";
import { AppError } from "../errors.ts";
import { requireChecker } from "../generate/people.ts";
import type { Generate } from "../generate/service.ts";
import { PermanentError } from "../jobs/queue.ts";
import type { Projects } from "../projects/service.ts";
import type { Speech } from "../speech/service.ts";
import { alignScript } from "../speech/words.ts";
import type { Styles } from "../style/service.ts";
import { type Drawn, drawScenes } from "./artist.ts";
import {
  assemble,
  blockedScene,
  captionStyleFor,
  type LibrarySound,
  type Look,
  type Piece,
  replaceScenes,
  timingOf,
  type Voiced,
  varyLooks,
  withHits,
} from "./assemble.ts";
import {
  assemblePlan,
  checkEdited,
  checkRequest,
  type Menu,
  needsOutline,
  Outline,
  SCRIPT_MAX_TOKENS,
  type Script,
  writeChapter,
  writeOutline,
  writePlan,
} from "./director.ts";
import { clipOf, estimateRun, leastBudget } from "./estimate.ts";
import { Filming } from "./film.ts";
import { chooseSetup, type Setup } from "./mode.ts";
import { type Ordered, Orders } from "./orders.ts";
import {
  Plan,
  type Scene,
  SceneDraft,
  Shot,
  StudioRequest,
  spokenWords,
  WORDS_PER_MINUTE,
} from "./plan.ts";
import { type Finding, review } from "./reviewer.ts";
import type { NewTask, Run, Runs, TaskContext, TaskResult } from "./runs.ts";
import { checkShots, isRecreate, type MakeLike, withEditedWords } from "./shots.ts";

/**
 * Turns a brief into a finished project. Models write the script and fill in the pictures; code
 * times, checks, and assembles them. The steps are tasks of a run, so each result is kept and any
 * scene can be made again by itself.
 *
 *   plan -> (person reads it) -> cast -> voice for each scene -> draw a few scenes at a time
 *        -> assemble -> review -> draw what the reviewer named -> update
 */

/** Saved with the run. */
interface StudioInput {
  request: StudioRequest;
  setup: Setup;
}
const inputOf = (run: Run) => run.input as unknown as StudioInput;

export const SceneChange = z.strictObject({
  id: z.string().max(10),
  /** New words for the narrator. The scene gets a new voice as well. */
  narration: SceneDraft.shape.narration.optional(),
  show: SceneDraft.shape.show.optional(),
  /** What to change about the picture. */
  note: z.string().trim().min(1).max(600).optional(),
  /** Makes the shot move, or stay a picture, in a video made like a reference. A clip costs money. */
  picture: z.enum(["image", "video"]).optional(),
  /** Who says what, in a video made like a reference. Use it when several people speak. */
  says: Shot.shape.says.optional(),
});
export type SceneChange = z.infer<typeof SceneChange>;

/**
 * shortcut: small voice plans refuse a third request at the same time, so nobody gets more than two.
 * Replace it when the server knows the limit of each key.
 */
const VOICES_AT_ONCE = 2;

const READ_IT = "Read the script and change what you like. Then continue.";

export class Studio {
  private readonly deps: {
    ai: Ai;
    assets: Assets;
    generate: Generate;
    log: Logger;
    projects: Projects;
    runs: Runs;
    speech: Speech;
    styles: Styles;
  };
  private readonly orders: Orders;
  /** For videos made like a reference. */
  private readonly filming: Filming;

  constructor(deps: Studio["deps"]) {
    this.deps = deps;
    this.orders = new Orders(deps);
    this.filming = new Filming({ ...deps, orders: this.orders });
    const { runs } = deps;
    runs.handle("plan", (ctx) => this.plan(ctx));
    runs.handle("outline", (ctx) => this.outline(ctx));
    runs.handle("chapter", (ctx) => this.chapter(ctx));
    runs.handle("script", (ctx) => this.script(ctx));
    runs.handle("cast", (ctx) => this.cast(ctx));
    runs.handle("voice", (ctx) => this.voice(ctx), { takesTurns: true });
    runs.handle("draw", (ctx) => this.draw(ctx));
    runs.handle("picture", (ctx) => this.picture(ctx));
    runs.handle("assemble", (ctx) => this.assemble(ctx));
    runs.handle("review", (ctx) => this.review(ctx), { heavy: true });
    runs.handle("update", (ctx) => this.update(ctx));
  }

  // What a person can do --------------------------------------------------------------------------

  async create(ownerId: string, request: StudioRequest, idempotencyKey?: string) {
    // First, so that a viewer is not told to add a key.
    await this.deps.projects.get(request.projectId, ownerId, "edit");
    const setup = await this.checked(ownerId, request);
    const input: StudioInput = { request, setup };
    const { id } = await this.deps.runs.create({
      ownerId,
      projectId: request.projectId,
      input: { ...input },
      budgetUsd: request.budgetUsd,
      maxParallel: request.maxParallel,
      tasks:
        !request.recreate && needsOutline(request)
          ? [{ key: "outline", kind: "outline", title: "Outline" }]
          : [{ key: "plan", kind: "plan", title: "Script" }],
      idempotencyKey,
    });
    const run = await this.deps.runs.get(id, ownerId);
    // As the database keeps it: without the fields that are undefined.
    if (!isDeepStrictEqual(inputOf(run).request, JSON.parse(JSON.stringify(request)))) {
      throw new AppError(409, "key_used", "This idempotency key belongs to another video.");
    }
    return run;
  }

  /** What `create` would probably cost, and how long it would take. Spends nothing. */
  async estimate(ownerId: string, request: StudioRequest) {
    const setup = await this.setup(ownerId, request);
    if (!isRecreate(request)) return estimateRun(request, setup, ownerId, this.deps);
    const lead = await this.deps.ai.describe(ownerId, setup.lead);
    const leastUsd = leastBudget(request, lead);
    return {
      ...{ mode: setup.mode, reason: setup.reason, budgetUsd: request.budgetUsd, leastUsd },
      ...(await this.filming.estimate(request, setup.makers!, lead, leastUsd, ownerId)),
      priceUnknown: !!lead.priceUnknown,
    };
  }

  /** The request for a video like one that was read. The style of that video is used for its captions. */
  private async like(ownerId: string, styleId: string, exampleId: string, asked: MakeLike) {
    const { analysis } = await this.deps.styles.example(styleId, exampleId, ownerId);
    const recipe = analysis?.recipe;
    if (!recipe)
      throw new AppError(409, "no_recipe", "This video has not been read yet. Read it first.");
    const { about, sameStory, cast } = asked.mine;
    if (!about && !sameStory) throw new AppError(422, "invalid", "Say what your video is about.");
    const { language } = recipe.narrator;
    return {
      brief: about.length < 3 ? `The same story again. ${about}` : about,
      ...{ media: asked.clips ? "video" : "images", justMakeIt: asked.justMakeIt },
      budgetUsd: asked.budgetUsd,
      ...(language.length > 1 && { language }),
      recreate: { recipe, sameStory, cast, first: asked.first, styleId },
    };
  }

  async makeLike(
    ownerId: string,
    styleId: string,
    exampleId: string,
    asked: MakeLike,
    idempotencyKey?: string,
  ) {
    const { projects, runs } = this.deps;
    const request = await this.like(ownerId, styleId, exampleId, asked);
    const whole = (projectId: string) => StudioRequest.parse({ projectId, ...request });
    // Refused here, it leaves no empty project behind.
    await this.checked(ownerId, whole(""));
    const before = idempotencyKey && (await runs.startedWith(ownerId, idempotencyKey));
    const start = async (projectId: string) => {
      const run = await this.create(ownerId, whole(projectId), idempotencyKey);
      return { projectId, runId: run.id };
    };
    if (before) {
      try {
        await projects.get(before.projectId, ownerId);
      } catch (problem) {
        if (!(problem instanceof AppError && problem.status === 404)) throw problem;
        const gone = "The project you made from this was deleted. Press again to make a new one.";
        throw new AppError(409, "key_used", gone);
      }
      return start(before.projectId);
    }
    const { id } = await projects.create(ownerId, UNTITLED);
    try {
      return await start(id);
    } catch (problem) {
      const first = idempotencyKey && (await runs.startedWith(ownerId, idempotencyKey));
      if (first && first.projectId === id) throw problem;
      await projects.remove(id, ownerId);
      // The same request came twice at once, and the other one was first.
      if (first) return start(first.projectId);
      throw problem;
    }
  }

  async priceLike(ownerId: string, styleId: string, exampleId: string, asked: MakeLike) {
    const like = await this.like(ownerId, styleId, exampleId, asked);
    // What it costs does not depend on the limit.
    const request = StudioRequest.parse({ projectId: "", ...like, budgetUsd: undefined });
    if (!isRecreate(request)) throw new Error("There is no recipe.");
    const { lead, makers } = await this.chosen(ownerId, request);
    const info = await this.deps.ai.describe(ownerId, lead);
    const least = leastBudget(request, info);
    const price = await this.filming.estimate(request, makers!, info, least, ownerId);
    return {
      ...{ pictures: price.picturesUsd, shot: price.firstShotUsd },
      all: [price.lowUsd, price.highUsd] as const,
      ...{ minutes: price.minutes, parts: price.parts, leastUsd: least },
    };
  }

  private async setup(ownerId: string, request: StudioRequest): Promise<Setup> {
    await this.deps.projects.get(request.projectId, ownerId);
    return this.chosen(ownerId, request);
  }

  /** Refuses what would fail or cost too much, before a project is needed. */
  private async checked(ownerId: string, request: StudioRequest) {
    const setup = await this.chosen(ownerId, request);
    const least = leastBudget(request, await this.deps.ai.describe(ownerId, setup.lead));
    if (request.budgetUsd < least)
      throw new AppError(
        422,
        "budget_too_low",
        `Writing the script can cost up to $${least.toFixed(2)}. Set a budget of at least that.`,
      );
    return setup;
  }

  private async chosen(ownerId: string, request: StudioRequest): Promise<Setup> {
    checkRequest(request, MENU);
    // Otherwise the script would be paid for before anybody hears of it.
    if (request.voice !== "none" || request.media !== "none")
      await requireChecker(this.deps.ai, ownerId);
    if (!isRecreate(request)) {
      await this.checkNarrator(ownerId, request);
      return chooseSetup(request, ownerId, this.deps.ai);
    }
    const makers = await this.filming.makers(request, ownerId);
    const { lead } = request.models;
    const single = { ...request, mode: "single" as const, models: { lead, reviewer: null } };
    const reason = "One model writes all shots, so that the story holds together.";
    return { ...(await chooseSetup(single, ownerId, this.deps.ai)), reason, makers };
  }

  /** Before the script is paid for: without its key the video could never be finished. */
  private async checkNarrator(ownerId: string, { voice, language }: StudioRequest) {
    if (voice === "none") return;
    const { ai, generate } = this.deps;
    const words = { kind: "voice" as const, prompt: "a", params: { language } };
    const { model } = await generate.estimate({ ...words, ...voice }, ownerId);
    const provider = model.split("/")[0] as ProviderId;
    if (await ai.hasKey(ownerId, provider)) return;
    const { label } = PROVIDERS[provider];
    throw new AppError(
      422,
      "no_key",
      `The narrator needs a key for ${label}. Add it in Settings, or turn the narrator off.`,
    );
  }

  /** Saves a script that a person edited, before the scenes are made. */
  async savePlan(runId: string, ownerId: string, plan: Plan) {
    const run = await this.deps.runs.get(runId, ownerId, "edit");
    const { request } = inputOf(run);
    // Whoever makes one shot of such a video move has chosen to pay for it.
    checkEdited(plan, isRecreate(request) ? { media: "video" } : request, MENU);
    const edited = isRecreate(request) ? this.filming.edited(plan, run) : plan;
    return this.deps.runs.savePlan(runId, ownerId, (now) => {
      if (plan.version !== Plan.parse(now).version)
        throw new AppError(409, "changed_meanwhile", "The script changed. Load it again.");
      return { ...edited, version: plan.version + 1 };
    });
  }

  /** Continues a run. Whoever stopped it has seen what is on the timeline by then. */
  async resume(
    runId: string,
    ownerId: string,
    options: { version?: number; budgetUsd?: number } = {},
  ) {
    const { runs } = this.deps;
    const input = isAssembled(await runs.get(runId, ownerId, "edit")) ? SEEN : undefined;
    return runs.resume(runId, ownerId, { ...options, input });
  }

  /** Makes some scenes of a finished video again and exchanges them on the timeline. */
  async redoScenes(
    runId: string,
    ownerId: string,
    options: { scenes: SceneChange[]; budgetUsd?: number },
    /** Scenes that get another voice, even for the same words, and shots that keep their picture. */
    { otherVoice = [], onlyClip = [] }: { otherVoice?: string[]; onlyClip?: string[] } = {},
  ) {
    const { projects, runs } = this.deps;
    const run = await runs.get(runId, ownerId, "edit");
    if (!isAssembled(run))
      throw new AppError(409, "not_finished", "Wait until this video is finished.");
    const plan = Plan.parse(run.plan);
    const { doc } = await projects.get(run.projectId, ownerId);
    if (new Set(options.scenes.map((s) => s.id)).size < options.scenes.length)
      throw new AppError(422, "invalid", "Name each scene once.");
    const rounds = run.tasks.map((t) => Number(t.key.match(/:(\d+)$/)?.[1] ?? 0));
    const round = Math.max(0, ...rounds) + 1;
    const tasks: NewTask[] = [];
    const spoken: string[] = [];
    for (const { id, narration, show, note, says, picture: moves } of options.scenes) {
      const scene = sceneOf(plan, id);
      const before = structuredClone(scene);
      if (narration) scene.narration = narration;
      if (show) scene.show = show;
      if (scene.shot) {
        if (says) scene.shot.says = says;
        if (moves) scene.picture = moves;
        Object.assign(scene, withEditedWords(before, scene));
      } else if (says || moves)
        throw new AppError(422, "invalid", "This is only for videos made like a reference.");
      const { said, placed } = await this.lastVoice(run, id);
      const voice = said !== scene.narration || otherVoice.includes(id);
      if (voice || !placed) spoken.push(id);
      const blocked = blockedScene(doc, run.id, id, voice || !placed);
      if (blocked) {
        const which = sceneTitle(plan, id).replace("s", "S");
        throw new AppError(409, "no_place", `${which} ${blocked}, so it cannot be made again.`);
      }
      if (plan.film) {
        const picture = !!show || !!note || !voice;
        // The picture that is there starts the clip, or takes its place again.
        const switched = !!moves && moves !== before.picture && !show && !note;
        const keep = switched || (onlyClip.includes(id) && !show);
        const how = { round, voice, picture: picture || switched, onlyClip: keep, note };
        tasks.push(...this.filming.again(plan, scene, how));
        continue;
      }
      const title = `Redo ${sceneTitle(plan, id)}`;
      const add = (kind: string, needs: NewTask[], input: NewTask["input"]) => {
        const task = { key: `${kind}:${id}:${round}`, kind, title, needs: keysOf(needs), input };
        tasks.push(task);
        return task;
      };
      const words = voice ? [add("voice", [], { scene: id })] : [];
      const drawing = add("draw", words, { scenes: [id], notes: note ? { [id]: note } : {} });
      // A picture that a model made still fits when only the words are new.
      if (scene.picture !== "graphic" && (show || note || !voice))
        add("picture", [drawing], { scene: id });
    }
    if (plan.film) {
      checkShots(plan);
      this.filming.checkClips(plan, run.input as never);
    }
    const ids = options.scenes.map((s) => s.id);
    return runs.extend(runId, ownerId, {
      tasks: [...tasks, updateTask(String(round), ids, tasks, spoken)],
      budgetUsd: options.budgetUsd,
      plan: { ...plan, version: plan.version + 1 },
    });
  }

  /** The words of a scene's newest voice, and whether that one is on the timeline. */
  private async lastVoice(run: Awaited<ReturnType<Runs["get"]>>, scene: string) {
    const done = run.tasks.filter((t) => t.status === "succeeded" && t.scenes.includes(scene));
    const voice = done.findLast((t) => t.kind === "voice" || t.kind === "line");
    // A shot in which nobody speaks.
    if (!voice) return { said: "", placed: true };
    const first = !/:\d+$/.test(voice.key);
    const placed = first || done.indexOf(voice) < done.findLastIndex((t) => t.kind === "update");
    if (voice.kind === "line")
      return { said: await this.filming.said(run, voice.key, scene), placed };
    const { output } = await this.deps.runs.task(run.id, run.ownerId, voice.key);
    return { said: (output as { said?: string }).said, placed };
  }

  /**
   * Does chosen steps again. Once the video is on the timeline, only what can still be put into it:
   * anything else would be paid for and change nothing.
   */
  async redo(
    runId: string,
    ownerId: string,
    /** `note` says what to change about the picture or clip of a shot. */
    { tasks: keys, budgetUsd, note }: { tasks: string[]; budgetUsd?: number; note?: string },
  ) {
    const { projects, runs } = this.deps;
    const run = await runs.get(runId, ownerId, "edit");
    const kinds = new Set(run.tasks.filter((t) => keys.includes(t.key)).map((t) => t.kind));
    if (note && [...kinds].some((kind) => kind !== "frame" && kind !== "clip"))
      throw new AppError(422, "invalid", "A note is only for the picture or the clip of a shot.");
    if (!isAssembled(run))
      return runs.redo(runId, ownerId, {
        ...{ tasks: keys, budgetUsd },
        input: note ? { note } : undefined,
      });
    const chosen = keys.map((key) => {
      const task = run.tasks.find((t) => t.key === key);
      if (!task) throw new AppError(404, "not_found", `There is no step ${key}.`);
      return task;
    });
    if (chosen.every((t) => AGAIN.includes(t.kind))) {
      const scenes = [...new Set(chosen.flatMap((t) => t.scenes))].map((id) => ({ id, note }));
      const of = (...some: string[]) =>
        chosen.filter((t) => some.includes(t.kind)).flatMap((t) => t.scenes);
      const pictures = of("frame");
      return this.redoScenes(...([runId, ownerId, { scenes, budgetUsd }] as const), {
        otherVoice: of("voice", "line"),
        onlyClip: of("clip").filter((id) => !pictures.includes(id)),
      });
    }
    const { doc } = await projects.get(run.projectId, ownerId);
    const there = hasClipsOf(doc, run.id);
    const [{ kind }, more] = [chosen[0]!, chosen.length > 1];
    if (more || !(there ? kind === "review" : kind === "assemble"))
      throw new AppError(
        409,
        "finished",
        there
          ? "This video is finished. Make its scenes again, or start a new video."
          : "This video is not on the timeline any more. Do the step that puts it together again.",
      );
    const input = there ? SEEN : undefined;
    return runs.redo(runId, ownerId, { tasks: keys, budgetUsd, input });
  }

  // The script ------------------------------------------------------------------------------------

  private async direction({ run, signal, spend }: TaskContext) {
    const { request, setup } = inputOf(run);
    const { doc } = await this.deps.projects.get(run.projectId, run.ownerId);
    return {
      ai: this.deps.ai,
      spend: spend("script"),
      model: setup.lead,
      signal,
      menu: MENU,
      request,
      canvas: doc.canvas,
    };
  }

  private async plan(ctx: TaskContext): Promise<TaskResult> {
    const direction = await this.direction(ctx);
    if (direction.request.recreate) {
      const theme = direction.request.theme ?? Object.keys(THEMES)[0]!;
      const about = { maxOutputTokens: SCRIPT_MAX_TOKENS, theme };
      const { tries, review, ...script } = await this.filming.plan(direction, ctx.run, about);
      const shape = (doc: ProjectDoc) => this.filming.shape(ctx.run, doc);
      await this.commitOnce(ctx, () => ctx.run.id, "Take the shape of the reference", shape);
      return { ...this.planned(ctx, script, review), output: { tries } };
    }
    const { tries, ...script } = await writePlan(direction);
    return { ...this.planned(ctx, script), output: { tries } };
  }

  private async outline(ctx: TaskContext): Promise<TaskResult> {
    const outline = await writeOutline(await this.direction(ctx));
    const key = (index: number) => `chapter:${String(index + 1).padStart(2, "0")}`;
    return {
      output: outline,
      // Each chapter is written by someone who has read the ones before it.
      spawn: [
        ...outline.chapters.map((chapter, index) => ({
          key: key(index),
          kind: "chapter",
          title: `Chapter ${index + 1}: ${chapter.title}`,
          needs: index ? [key(index - 1)] : [],
          input: { index },
        })),
        {
          key: "script",
          kind: "script",
          title: "Script",
          needs: [key(outline.chapters.length - 1)],
        },
      ],
    };
  }

  private async written(ctx: TaskContext) {
    const [outline] = await ctx.outputs<Outline>("outline");
    const chapters = await ctx.outputs<{ scenes: SceneDraft[] }>("chapter:");
    return {
      outline: Outline.parse(outline!.output),
      chapters: chapters.map((c) => c.output.scenes),
    };
  }

  private async chapter(ctx: TaskContext): Promise<TaskResult> {
    const { outline, chapters } = await this.written(ctx);
    const { index } = ctx.task.input as { index: number };
    const direction = await this.direction(ctx);
    return { output: await writeChapter(direction, outline, index, chapters.slice(0, index)) };
  }

  private async script(ctx: TaskContext): Promise<TaskResult> {
    const { outline, chapters } = await this.written(ctx);
    const { request } = inputOf(ctx.run);
    return this.planned(ctx, assemblePlan(outline, chapters, { menu: MENU, request }));
  }

  private planned({ run }: TaskContext, { plan, doubts }: Script, readIt = READ_IT): TaskResult {
    const review = doubts ?? (inputOf(run).request.justMakeIt ? undefined : readIt);
    // A script that is written again must not pass for the one a person has read.
    const version = run.plan ? Plan.parse(run.plan).version + 1 : plan.version;
    return {
      plan: { ...plan, version },
      spawn: [{ key: "cast", kind: "cast", title: "Hand out the scenes" }],
      review,
    };
  }

  /** Splits the work, once the person is happy with the script. */
  private async cast({ run, spend }: TaskContext): Promise<TaskResult> {
    const { request, setup } = inputOf(run);
    const plan = Plan.parse(run.plan);
    if (request.voice !== "none") {
      const script = plan.scenes.map((scene) => spokenText(plan, scene)).join("\n\n");
      try {
        await this.deps.generate.checkScript(spend("voice"), request.voice ?? {}, script);
      } catch (error) {
        if (!(error instanceof AppError && error.code === "real_person")) throw error;
        return { review: `${error.message} Change the script, then continue.`, unfinished: true };
      }
    }
    if (plan.film) return { spawn: this.filming.first(plan, run) };
    const voices: NewTask[] = plan.scenes.map(({ id }, index, all) => ({
      key: `voice:${id}`,
      kind: "voice",
      title: `Voice, ${sceneTitle(plan, id)}`,
      needs: index < VOICES_AT_ONCE ? [] : [`voice:${all[index - VOICES_AT_ONCE]!.id}`],
      input: { scene: id, checked: true },
    }));
    const draws: NewTask[] = shareOut(plan.scenes, setup.scenesPerCall).map((ids, index, all) => ({
      key: `draw:${ids[0]}`,
      kind: "draw",
      title: `Picture, ${ids.map((id) => sceneTitle(plan, id)).join(", ")}`,
      needs: [
        ...ids.map((id) => `voice:${id}`),
        ...(setup.inOrder && index ? [`draw:${all[index - 1]![0]}`] : []),
      ],
      input: { scenes: ids },
    }));
    const pictures: NewTask[] = plan.scenes
      .filter((s) => s.picture !== "graphic")
      .map(({ id }) => ({
        key: `picture:${id}`,
        kind: "picture",
        title: `Generated picture, ${sceneTitle(plan, id)}`,
        needs: [draws.find((d) => (d.input!.scenes as string[]).includes(id))!.key],
        input: { scene: id },
      }));
    const parts = [...draws, ...pictures].map((t) => t.key);
    return {
      spawn: [
        ...voices,
        ...draws,
        ...pictures,
        { key: "assemble", kind: "assemble", title: "Put it together", needs: parts },
        ...(setup.reviewer
          ? [{ key: "review", kind: "review", title: "Watch it", needs: ["assemble"] }]
          : []),
      ],
    };
  }

  // The scenes ------------------------------------------------------------------------------------

  private async voice(ctx: TaskContext): Promise<TaskResult> {
    const { request } = inputOf(ctx.run);
    const plan = Plan.parse(ctx.run.plan);
    const scene = sceneOf(plan, ctx.task.input.scene as string);
    const { narration } = scene;
    if (request.voice === "none") {
      const durationMs = Math.round((spokenWords(narration) / WORDS_PER_MINUTE) * 60_000);
      const words = spread(narration, durationMs);
      return { output: { asset: null, words, durationMs, said: narration } };
    }
    const { voice } = request;
    const at = plan.scenes.indexOf(scene);
    const around = (step: number) => {
      const next = plan.scenes[at + step];
      return next && spokenText(plan, next);
    };
    const asset = await this.orders.order(ctx, async (id) => {
      const input = {
        ...voice,
        text: directed(spokenText(plan, scene), scene),
        before: around(-1),
        after: around(1),
        language: request.language,
        name: `${scene.id} ${scene.headline}`,
      };
      const checked = ctx.task.input.checked === true;
      return (await this.deps.speech.say(ctx.spend("voice"), input, id, checked)).asset;
    });
    const heard = asset.transcript?.words ?? [];
    const durationMs = asset.durationMs!;
    // The captions show the script, not the spelling that the voice was given.
    const words = heard.length ? alignScript(heard, narration) : spread(narration, durationMs);
    return { output: { asset: Assets.ref(asset), words, durationMs, said: narration } };
  }

  private async voices(ctx: TaskContext): Promise<Map<string, Voiced>> {
    const done = await ctx.outputs<Voiced>("voice:");
    // Later ones are newer, so they win.
    return new Map(done.map(({ key, output }) => [key.split(":")[1]!, output]));
  }

  private async drawn(ctx: TaskContext): Promise<Map<string, Drawn>> {
    const latest = new Map<string, Drawn>();
    for (const { output } of await ctx.outputs<{ drawn: Drawn[] }>("draw:"))
      for (const drawn of output.drawn) {
        // A new version that came out as a plain title is worse than what was there.
        if (drawn.by !== "fallback" || !latest.has(drawn.scene)) latest.set(drawn.scene, drawn);
      }
    return latest;
  }

  private async draw(ctx: TaskContext): Promise<TaskResult> {
    const { request, setup } = inputOf(ctx.run);
    const { scenes, notes } = ctx.task.input as {
      scenes: string[];
      notes?: Record<string, string>;
    };
    const plan = Plan.parse(ctx.run.plan);
    const { doc } = await this.deps.projects.get(ctx.run.projectId, ctx.run.ownerId);
    const voices = await this.voices(ctx);
    const output = await drawScenes(scenes, {
      ai: this.deps.ai,
      spend: ctx.spend("scenes"),
      signal: ctx.signal,
      model: setup.scenes,
      strong: setup.lead,
      plan,
      brief: request.brief,
      language: request.language,
      theme: request.theme ?? plan.bible.theme,
      canvas: doc.canvas,
      captions: request.captions,
      timings: new Map([...voices].map(([id, voiced]) => [id, timingOf(voiced)])),
      earlier: [...(await this.drawn(ctx)).values()],
      notes,
    });
    return { output };
  }

  /** A picture or clip from a model. When that fails, the scene keeps its graphic. */
  private async picture(ctx: TaskContext): Promise<TaskResult> {
    const id = ctx.task.input.scene as string;
    const scene = sceneOf(Plan.parse(ctx.run.plan), id);
    const drawn = (await this.drawn(ctx)).get(id);
    const durationMs = timingOf((await this.voices(ctx)).get(id)!, drawn?.graphic).durationMs;
    if (!drawn?.prompt || scene.picture === "graphic") return { output: { failed: "no prompt" } };
    const input = {
      kind: scene.picture as "image" | "video",
      prompt: drawn.prompt,
      name: `${id} ${scene.headline}`.slice(0, 300),
      ...(scene.picture === "video" && clipOf(durationMs)),
    };
    return this.orders.optional(ctx, (assetId) =>
      this.deps.generate.makeNow(ctx.spend(scene.picture), input, assetId, {
        signal: ctx.signal,
      }),
    );
  }

  /** Built-in music in the mood of the script. It costs nothing. */
  private async music({ run }: TaskContext, mood: string): Promise<LibrarySound | undefined> {
    if (!inputOf(run).request.music) return;
    const fitting = SOUNDS.filter((s) => s.kind === "music" && s.group === mood);
    // Another run gets another track, and the same run always the same one.
    const sound = fitting[run.id.charCodeAt(run.id.length - 1) % fitting.length]!;
    return this.orders.fromLibrary(run, sound);
  }

  // The project -----------------------------------------------------------------------------------

  private async gather(ctx: TaskContext) {
    const { request } = inputOf(ctx.run);
    const plan = Plan.parse(ctx.run.plan);
    if (plan.film) return this.gatherShots(ctx, plan);
    const [voices, drawn, made, project] = await Promise.all([
      this.voices(ctx),
      this.drawn(ctx),
      ctx.outputs<{ asset?: AssetRef; failed?: string }>("picture:"),
      this.deps.projects.get(ctx.run.projectId, ctx.run.ownerId),
    ]);
    const pictures = new Map<string, Ordered>();
    for (const { key, output } of made) {
      const id = key.split(":")[1]!;
      // One that could not be made leaves the one from before.
      pictures.set(id, { ...pictures.get(id), failed: undefined, ...output });
    }
    const varied: Piece[] = varyLooks(
      plan.scenes.map((scene) => ({
        scene,
        graphic: drawn.get(scene.id)!.graphic,
        voiced: voices.get(scene.id)!,
        picture: pictures.get(scene.id)?.asset,
      })),
    );
    const pieces = request.music
      ? withHits(varied, await this.orders.named(ctx.run, "hit-deep"))
      : varied;
    const look: Look = {
      captions: request.captions,
      captionStyle: captionStyleFor(request.theme ?? plan.bible.theme, project.doc.canvas),
      transition: { type: "crossfade", durationMs: 400 },
    };
    return { plan, pieces, drawn, pictures, look, project };
  }

  private async gatherShots(ctx: TaskContext, plan: Plan) {
    const { projectId, ownerId } = ctx.run;
    const project = await this.deps.projects.get(projectId, ownerId);
    const { pieces, pictures } = await this.filming.pieces(ctx, plan);
    const look: Look = {
      captions: inputOf(ctx.run).request.captions,
      captionStyle: this.filming.captionStyle(project.doc.canvas),
      transition: null,
    };
    return { plan, pieces, drawn: new Map<string, Drawn>(), pictures, look, project };
  }

  private async assemble(ctx: TaskContext): Promise<TaskResult> {
    const { plan, pieces, drawn, pictures, look } = await this.gather(ctx);
    const { run } = ctx;
    const recipe = inputOf(run).request.recreate?.recipe;
    const silent = recipe && !recipe.music.present;
    const music = silent ? undefined : await this.music(ctx, plan.bible.music);
    const styled = recipe && (await this.filming.styled(run));
    await this.deps.projects.rename(run.projectId, run.ownerId, plan.title, {
      only: UNTITLED,
    });
    const revision = await this.commitOnce(
      ctx,
      () => run.id,
      `Make "${plan.title}"`,
      // The step was stopped right after it had done this.
      (doc) => {
        if (hasClipsOf(doc, run.id)) return [];
        const ops = assemble(doc, run.id, pieces, look, music);
        return styled ? styled(doc, ops) : ops;
      },
    );
    if (plan.film) {
      const note = this.filming.notes(plan, pictures).join(" ") || undefined;
      return { output: { revision }, note };
    }

    const failed = [...pictures.entries()].filter(([, p]) => p.failed);
    const plainOnes = [...drawn.values()].filter((d) => d.by === "fallback").map((d) => d.scene);
    const notes = [
      failed.length &&
        `${count(failed.length, "scene uses", "scenes use")} motion graphics because the picture could not be made: ${failed[0]![1].failed}`,
      plainOnes.length &&
        `${count(plainOnes.length, "scene is", "scenes are")} only a title: ${plainOnes.map((id) => sceneTitle(plan, id)).join(", ")}. Describe what you want there and make it again.`,
    ].filter((n) => typeof n === "string");
    return { output: { revision }, note: notes.join(" ") || undefined };
  }

  /**
   * Commits once, even when the server stops right after it and the step runs again. When a person
   * changes the project at the same moment, the edit is worked out again from what they made. One undo
   * takes back a group, and `groupAt` names it for the revision that is changed.
   */
  private async commitOnce(
    { run, task }: TaskContext,
    groupAt: (revision: number) => string,
    label: string,
    opsFor: (doc: ProjectDoc) => Op[],
  ): Promise<number | undefined> {
    const { projects } = this.deps;
    const { projectId, ownerId } = run;
    const commitId = `${run.id}:${task.key}:${task.jobId}`;
    for (let tries = 1; ; tries++) {
      const saved = await projects.savedAs(projectId, commitId);
      if (saved) return saved;
      const { doc, revision } = await projects.get(projectId, ownerId);
      try {
        const ops = opsFor(doc);
        if (!ops.length) return;
        const how = {
          label,
          groupId: groupAt(revision),
          commitId,
          author: "agent",
          onlyAtRevision: revision,
        } as const;
        return (await projects.commit({ projectId, ownerId, ops, ...how })).revision;
      } catch (error) {
        if (error instanceof OpError)
          throw new PermanentError(
            "There is no room for it on the timeline. Move your own clips away from these scenes, then try again.",
            { cause: error },
          );
        const changed = error instanceof AppError && error.code === "changed_meanwhile";
        if (!changed || tries === COMMIT_TRIES) throw error;
      }
    }
  }

  /** Someone who did not make the video looks at it, and names the scenes to do again. */
  private async review(ctx: TaskContext): Promise<TaskResult> {
    const { setup } = inputOf(ctx.run);
    const { plan, pieces, drawn, project } = await this.gather(ctx);
    const found: Finding[] = await review(
      { ai: this.deps.ai, spend: ctx.spend("review"), model: setup.reviewer!, signal: ctx.signal },
      {
        plan,
        drawn: pieces.filter((p) => !p.picture).map((p) => drawn.get(p.scene.id)!),
        timings: new Map(pieces.map((p) => [p.scene.id, timingOf(p.voiced, p.graphic)])),
        canvas: project.doc.canvas,
      },
    );
    // Nothing is made for a scene that has to stay as it is.
    const { doc } = await this.deps.projects.get(ctx.run.projectId, ctx.run.ownerId);
    const findings = found.filter((f) => !blockedScene(doc, ctx.run.id, f.id, false));
    const note = findings.length < found.length ? STAYED : undefined;
    if (!findings.length) return { output: { findings }, note };
    const scenes = findings.map((f) => f.id);
    const notes = Object.fromEntries(findings.map((f) => [f.id, `${f.problem} ${f.change}`]));
    const redraw: NewTask = {
      key: "draw:review",
      kind: "draw",
      title: `Improve ${scenes.map((id) => sceneTitle(plan, id)).join(", ")}`,
      input: { scenes, notes },
    };
    const change = updateTask("review", scenes, [redraw]);
    const { seen } = ctx.task.input;
    return {
      output: { findings },
      note,
      spawn: [redraw, { ...change, input: { ...change.input, withVideo: !seen } }],
    };
  }

  private async update(ctx: TaskContext): Promise<TaskResult> {
    const { pieces, pictures, look } = await this.gather(ctx);
    const { run, task } = ctx;
    const { scenes, spoken, withVideo, seen } = task.input as {
      scenes: string[];
      spoken: string[];
      withVideo?: boolean;
      seen?: boolean;
    };
    const [made] = await ctx.outputs<{ revision?: number }>("assemble");
    // What the first reviewer changes belongs to making the video, so one undo takes back both. Once
    // the person has continued it or edited it, they undo only the review.
    const groupAt = (revision: number) =>
      withVideo && !seen && revision === made?.output.revision
        ? run.id
        : `${run.id}:${task.key}:${task.jobId}`;
    const chosen = pieces.filter((p) => scenes.includes(p.scene.id));
    let missing: string[] = [];
    const label = `Change ${count(chosen.length, "scene", "scenes")}`;
    await this.commitOnce(ctx, groupAt, label, (doc) => {
      const result = replaceScenes(doc, run.id, chosen, look, spoken);
      missing = result.missing;
      return result.ops;
    });
    const ordered = scenes.filter((id) =>
      task.needs.some((n) => PICTURE_OF.test(n) && n.split(":")[1] === id),
    );
    const failed = ordered.map((id) => pictures.get(id)?.failed).find(Boolean);
    const notes = [
      run.message,
      missing.length && !run.message?.includes(STAYED) && STAYED,
      failed && `A new picture could not be made: ${failed}`,
    ];
    return { note: notes.filter(Boolean).join(" ") || undefined };
  }
}

/** Told to steps that change a video which its person already knows. */
const SEEN = { seen: true };
const STAYED = "Scenes that are locked or no longer on the timeline stayed as they are.";

const PICTURE_OF = /^(picture|frame|clip):/;
/** Steps that a finished video can take the results of. */
const AGAIN = ["voice", "draw", "picture", "line", "frame", "clip"];

/** Edits of a person that can come between, one after another, before a step gives up. */
const COMMIT_TRIES = 8;

const isAssembled = ({ tasks }: Awaited<ReturnType<Runs["get"]>>) =>
  tasks.some((t) => t.kind === "assemble" && t.status === "succeeded");

const hasClipsOf = (doc: ProjectDoc, runId: string) =>
  doc.tracks.some((t) => t.clips.some((c) => c.id.startsWith(`${runId}_s`)));

const keysOf = (tasks: NewTask[]) => tasks.map((t) => t.key);

const updateTask = (
  round: string,
  scenes: string[],
  needs: NewTask[],
  spoken: string[] = [],
): NewTask => ({
  key: `update:${round}`,
  kind: "update",
  title: "Put the changes in",
  needs: keysOf(needs),
  input: { scenes, spoken },
});

/** A lower third needs footage behind it, a drawing is made in the chat, and the others need photos. */
const NEED_FILES = ["lowerThird", "photo", "album", "callouts", "beforeAfter", "drawing"];
const CHOICE = Object.values(TEMPLATES).filter((t) => !NEED_FILES.includes(t.id));
const MENU: Menu = {
  templates: `${CHOICE.map((t) => `- ${t.id}: ${t.useFor}`).join("\n")}

# What can be drawn
- "travel" moves one of these and nothing else: ${THING_NAMES.join(", ")}.
- "fill" has water or coins in a jar. "crowd" and "dialogue" have people.
- The places behind them are ${PLACES.join(", ")}, and a room for "dialogue".
- The others draw words, figures, and boxes, some with a small icon.`,
  templateIds: new Set(CHOICE.map((t) => t.id)),
  themes: Object.values(THEMES)
    .map((t) => `- ${t.name}: ${t.goodFor}`)
    .join("\n"),
  themeNames: new Set(Object.keys(THEMES)),
};

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const sceneTitle = (plan: Plan, id: string) =>
  `scene ${plan.scenes.findIndex((s) => s.id === id) + 1}`;

function sceneOf(plan: Plan, id: string): Scene {
  const scene = plan.scenes.find((s) => s.id === id);
  if (!scene) throw new AppError(404, "not_found", `There is no scene ${id}.`);
  return scene;
}

/** What the voice is given to read. */
const spokenText = (plan: Plan, { narration }: Scene) => pronounce(narration, plan.bible.say);

/** Groups of neighbouring scenes. A scene that continues another goes to the same person. */
export function shareOut(scenes: Scene[], size: number): string[][] {
  const groups: string[][] = [];
  for (const scene of scenes) {
    const group = groups.at(-1);
    const room = group && (group.length < size || (scene.continues && group.length < size + 2));
    if (room) group.push(scene.id);
    else groups.push([scene.id]);
  }
  return groups;
}

/** Swaps names for a spelling that the voice gets right. */
export const pronounce = (text: string, say: Plan["bible"]["say"]) =>
  say.reduce((spoken, { word, as }) => {
    const exact = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return spoken.replace(new RegExp(`(?<![\\p{L}\\p{N}])${exact}(?![\\p{L}\\p{N}])`, "gu"), as);
  }, text);

/** Times for words that nobody has listened to: longer words take longer. */
export function spread(text: string, durationMs: number) {
  const words = text.split(/\s+/).filter(Boolean);
  const total = words.reduce((sum, w) => sum + w.length + 2, 0);
  let at = 0;
  return words.map((word) => {
    const startMs = Math.round(at);
    at += ((word.length + 2) / total) * durationMs;
    return { text: word, startMs, endMs: Math.round(at) };
  });
}
