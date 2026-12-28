import { setTimeout } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import {
  type AssetRef,
  findSound,
  newId,
  type Op,
  OpError,
  type ProjectDoc,
  SOUNDS,
  type Sound,
  UNTITLED,
} from "@picassio/core";
import { TEMPLATES, THEMES } from "@picassio/graphics";
import { PLACES } from "@picassio/graphics/scenery";
import { THING_NAMES } from "@picassio/graphics/things";
import type { Logger } from "pino";
import { z } from "zod";
import type { Ai } from "../ai/ai.ts";
import { PROVIDERS, type ProviderId } from "../ai/providers.ts";
import { type Asset, Assets } from "../assets/service.ts";
import { AppError, reasonFor } from "../errors.ts";
import { findCheckers } from "../generate/people.ts";
import type { Generate } from "../generate/service.ts";
import { PermanentError } from "../jobs/queue.ts";
import type { Projects } from "../projects/service.ts";
import type { Speech } from "../speech/service.ts";
import { alignScript } from "../speech/words.ts";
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
  type Script,
  writeChapter,
  writeOutline,
  writePlan,
} from "./director.ts";
import { clipOf, estimateRun, leastBudget } from "./estimate.ts";
import { chooseSetup, type Setup } from "./mode.ts";
import {
  Plan,
  type Scene,
  SceneDraft,
  type StudioRequest,
  spokenWords,
  WORDS_PER_MINUTE,
} from "./plan.ts";
import { type Finding, review } from "./reviewer.ts";
import type { NewTask, Run, Runs, TaskContext, TaskResult } from "./runs.ts";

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
  };

  constructor(deps: Studio["deps"]) {
    this.deps = deps;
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
    const setup = await this.setup(ownerId, request);
    const least = leastBudget(request, await this.deps.ai.describe(ownerId, setup.lead));
    if (request.budgetUsd < least)
      throw new AppError(
        422,
        "budget_too_low",
        `Writing the script can cost up to $${least.toFixed(2)}. Set a budget of at least that.`,
      );
    const input: StudioInput = { request, setup };
    const { id } = await this.deps.runs.create({
      ownerId,
      projectId: request.projectId,
      input: { ...input },
      budgetUsd: request.budgetUsd,
      maxParallel: request.maxParallel,
      tasks: needsOutline(request)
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
    return estimateRun(request, await this.setup(ownerId, request), ownerId, this.deps);
  }

  private async setup(ownerId: string, request: StudioRequest): Promise<Setup> {
    await this.deps.projects.get(request.projectId, ownerId);
    checkRequest(request, MENU);
    // Otherwise the script would be paid for before anybody hears of it.
    if (request.voice !== "none" || request.media !== "none")
      await findCheckers(this.deps.ai, ownerId);
    await this.checkNarrator(ownerId, request);
    return chooseSetup(request, ownerId, this.deps.ai);
  }

  /** Before the script is paid for: without its key the video could never be finished. */
  private async checkNarrator(ownerId: string, { voice }: StudioRequest) {
    if (voice === "none") return;
    const { ai, generate } = this.deps;
    const { model } = await generate.estimate({ kind: "voice", prompt: "a", ...voice }, ownerId);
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
    checkEdited(plan, inputOf(await this.deps.runs.get(runId, ownerId, "edit")).request, MENU);
    return this.deps.runs.savePlan(runId, ownerId, (now) => {
      if (plan.version !== Plan.parse(now).version)
        throw new AppError(409, "changed_meanwhile", "The script changed. Load it again.");
      return { ...plan, version: plan.version + 1 };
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
    /** Scenes that get another voice, even for the same words. */
    otherVoice: string[] = [],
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
    for (const { id, narration, show, note } of options.scenes) {
      const scene = sceneOf(plan, id);
      if (narration) scene.narration = narration;
      if (show) scene.show = show;
      const { said, placed } = await this.lastVoice(run, id);
      const voice = said !== scene.narration || otherVoice.includes(id);
      if (voice || !placed) spoken.push(id);
      const blocked = blockedScene(doc, run.id, id, voice || !placed);
      if (blocked) {
        const which = sceneTitle(plan, id).replace("s", "S");
        throw new AppError(409, "no_place", `${which} ${blocked}, so it cannot be made again.`);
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
    const voice = done.findLast((t) => t.kind === "voice")!;
    const { output } = await this.deps.runs.task(run.id, run.ownerId, voice.key);
    const first = voice.key === `voice:${scene}`;
    const placed = first || done.indexOf(voice) < done.findLastIndex((t) => t.kind === "update");
    return { said: (output as { said?: string }).said, placed };
  }

  /**
   * Does chosen steps again. Once the video is on the timeline, only what can still be put into it:
   * anything else would be paid for and change nothing.
   */
  async redo(
    runId: string,
    ownerId: string,
    { tasks: keys, budgetUsd }: { tasks: string[]; budgetUsd?: number },
  ) {
    const { projects, runs } = this.deps;
    const run = await runs.get(runId, ownerId, "edit");
    if (!isAssembled(run)) return runs.redo(runId, ownerId, { tasks: keys, budgetUsd });
    const chosen = keys.map((key) => {
      const task = run.tasks.find((t) => t.key === key);
      if (!task) throw new AppError(404, "not_found", `There is no step ${key}.`);
      return task;
    });
    if (chosen.every((t) => ["voice", "draw", "picture"].includes(t.kind))) {
      const scenes = [...new Set(chosen.flatMap((t) => t.scenes))].map((id) => ({ id }));
      const voices = chosen.filter((t) => t.kind === "voice").flatMap((t) => t.scenes);
      return this.redoScenes(runId, ownerId, { scenes, budgetUsd }, voices);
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
    const { tries, ...script } = await writePlan(await this.direction(ctx));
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

  private planned({ run }: TaskContext, { plan, doubts }: Script): TaskResult {
    const review = doubts ?? (inputOf(run).request.justMakeIt ? undefined : READ_IT);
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
    const asset = await this.order(ctx, async (id) => {
      const input = {
        ...voice,
        text: spokenText(plan, scene),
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
    return this.optional(ctx, () =>
      this.order(ctx, (assetId) =>
        this.deps.generate.makeNow(ctx.spend(scene.picture), input, assetId),
      ),
    );
  }

  /** Built-in music in the mood of the script. It costs nothing. */
  private async music({ run }: TaskContext, mood: string): Promise<LibrarySound | undefined> {
    if (!inputOf(run).request.music) return;
    const fitting = SOUNDS.filter((s) => s.kind === "music" && s.group === mood);
    // Another run gets another track, and the same run always the same one.
    const sound = fitting[run.id.charCodeAt(run.id.length - 1) % fitting.length]!;
    return this.fromLibrary(run, sound);
  }

  private async fromLibrary(run: Run, sound: Sound): Promise<LibrarySound> {
    const asset = await this.deps.assets.addSound(run.ownerId, sound.id, run.projectId);
    return { asset: Assets.ref(asset), sound };
  }

  /**
   * Something that is paid for by the piece. Its id is saved before it is ordered, so that a step
   * that is done again, after a crash or a stop, takes that one and does not order another. One that
   * failed after it may have been charged is ordered again only when the person says so.
   */
  private async order(ctx: TaskContext, make: (id: string) => Promise<Asset>): Promise<Asset> {
    const { made, jobId } = (ctx.task.output ?? {}) as { made?: string; jobId?: string };
    const { signal, task } = ctx;
    // A person who continues the run gives the step a new job. A server that starts again does not.
    const again = jobId !== task.jobId;
    // They asked once, so this counts for one order, also when the server starts again meanwhile.
    if (made && again) await ctx.keep({ made, jobId: task.jobId });
    const earlier =
      made &&
      (await this.deps.generate.pickUp(made, ctx.run.ownerId, {
        again,
        signal,
      }));
    if (earlier) return this.ready(ctx, earlier);
    const id = newId("ast");
    await ctx.keep({ made: id, jobId: task.jobId });
    return this.ready(ctx, await make(id));
  }

  /** A new file is measured and copied in the background. Its length is known only after that. */
  private async ready(ctx: TaskContext, made: Asset): Promise<Asset> {
    let asset = made;
    while (asset.status === "processing") {
      await setTimeout(200, undefined, { signal: ctx.signal });
      asset = await this.deps.assets.get(made.id, ctx.run.ownerId);
    }
    // Trying again would pay again.
    if (asset.status === "failed")
      throw new PermanentError(asset.error || "The new file could not be read.");
    return asset;
  }

  /** A video is still good without these, so a failure is noted instead of stopping the run. */
  private async optional(ctx: TaskContext, make: () => Promise<Asset>): Promise<TaskResult> {
    try {
      return { output: { asset: Assets.ref(await make()) } };
    } catch (error) {
      ctx.signal.throwIfAborted();
      // Money is for the person to decide about, and a step that was stopped has no result.
      if (error instanceof AppError && (error.status === 402 || error.code === "stopped"))
        throw error;
      this.deps.log.warn({ err: error, run: ctx.run.id }, "a picture or sound was left out");
      return { output: { failed: reasonFor(error) } };
    }
  }

  // The project -----------------------------------------------------------------------------------

  private async gather(ctx: TaskContext) {
    const { request } = inputOf(ctx.run);
    const plan = Plan.parse(ctx.run.plan);
    const [voices, drawn, made, project] = await Promise.all([
      this.voices(ctx),
      this.drawn(ctx),
      ctx.outputs<{ asset?: AssetRef; failed?: string }>("picture:"),
      this.deps.projects.get(ctx.run.projectId, ctx.run.ownerId),
    ]);
    const pictures = new Map<string, { asset?: AssetRef; failed?: string }>();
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
      ? withHits(varied, await this.fromLibrary(ctx.run, findSound("thud-soft")!))
      : varied;
    const look: Look = {
      captions: request.captions,
      captionStyle: captionStyleFor(request.theme ?? plan.bible.theme, project.doc.canvas),
      transition: { type: "crossfade", durationMs: 400 },
    };
    return { plan, pieces, drawn, pictures, look, project };
  }

  private async assemble(ctx: TaskContext): Promise<TaskResult> {
    const { plan, pieces, drawn, pictures, look } = await this.gather(ctx);
    const music = await this.music(ctx, plan.bible.music);
    const { run } = ctx;
    await this.deps.projects.rename(run.projectId, run.ownerId, plan.title, {
      only: UNTITLED,
    });
    const revision = await this.commitOnce(
      ctx,
      () => run.id,
      `Make "${plan.title}"`,
      // The step was stopped right after it had done this.
      (doc) => (hasClipsOf(doc, run.id) ? [] : assemble(doc, run.id, pieces, look, music)),
    );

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
    const ordered = scenes.filter((id) => task.needs.some((n) => n.startsWith(`picture:${id}:`)));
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

/** A lower third needs footage behind it, and the others need photos. */
const NEED_FILES = ["lowerThird", "photo", "album", "callouts", "beforeAfter"];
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
