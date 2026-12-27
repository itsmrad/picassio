import { setTimeout } from "node:timers/promises";
import { type AssetRef, findSound, type Op, SOUNDS, type Sound } from "@picassio/core";
import { TEMPLATES, THEMES } from "@picassio/graphics";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { Ai } from "../ai/ai.ts";
import { type Asset, Assets } from "../assets/service.ts";
import type { Database } from "../db/client.ts";
import { revisions } from "../db/schema.ts";
import { AppError } from "../errors.ts";
import type { Generate } from "../generate/service.ts";
import type { Projects } from "../projects/service.ts";
import type { Speech } from "../speech/service.ts";
import { alignScript } from "../speech/words.ts";
import { type Drawn, drawScenes } from "./artist.ts";
import {
  assemble,
  captionStyleFor,
  type LibrarySound,
  type Look,
  type Piece,
  replaceScenes,
  timingOf,
  type Voiced,
  varyArt,
  withHits,
} from "./assemble.ts";
import {
  assemblePlan,
  checkRequest,
  type Menu,
  needsOutline,
  Outline,
  type Script,
  writeChapter,
  writeOutline,
  writePlan,
} from "./director.ts";
import { estimateRun } from "./estimate.ts";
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
    database: Database;
    generate: Generate;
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
    runs.handle("voice", (ctx) => this.voice(ctx));
    runs.handle("draw", (ctx) => this.draw(ctx));
    runs.handle("picture", (ctx) => this.picture(ctx));
    runs.handle("assemble", (ctx) => this.assemble(ctx));
    runs.handle("review", (ctx) => this.review(ctx), { heavy: true });
    runs.handle("update", (ctx) => this.update(ctx));
  }

  // What a person can do --------------------------------------------------------------------------

  async create(ownerId: string, request: StudioRequest, idempotencyKey?: string) {
    const setup = await this.setup(ownerId, request);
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
    return this.deps.runs.get(id, ownerId);
  }

  /** What `create` would probably cost, and how long it would take. Spends nothing. */
  async estimate(ownerId: string, request: StudioRequest) {
    return estimateRun(request, await this.setup(ownerId, request), ownerId, this.deps);
  }

  private async setup(ownerId: string, request: StudioRequest): Promise<Setup> {
    await this.deps.projects.get(request.projectId, ownerId);
    checkRequest(request, MENU);
    return chooseSetup(request, this.deps.ai);
  }

  /** Saves a script that a person edited, before the scenes are made. */
  async savePlan(runId: string, ownerId: string, plan: Plan) {
    if (new Set(plan.scenes.map((s) => s.id)).size < plan.scenes.length)
      throw new AppError(422, "invalid", "Two scenes have the same id.");
    return this.deps.runs.savePlan(runId, ownerId, (now) => {
      if (plan.version !== Plan.parse(now).version)
        throw new AppError(409, "changed_meanwhile", "The script changed. Load it again.");
      return { ...plan, version: plan.version + 1 };
    });
  }

  /** Makes some scenes of a finished video again and exchanges them on the timeline. */
  async redoScenes(
    runId: string,
    ownerId: string,
    options: { scenes: SceneChange[]; budgetUsd?: number },
  ) {
    const run = await this.deps.runs.get(runId, ownerId);
    if (!run.plan) throw new AppError(409, "not_finished", "Wait until this run has finished.");
    const plan = Plan.parse(run.plan);
    const round = run.tasks.filter((t) => t.kind === "update").length + 1;
    const again = (key: string) => `${key}:${round}`;
    const tasks: NewTask[] = [];
    for (const { id, narration, show, note } of options.scenes) {
      const scene = plan.scenes.find((s) => s.id === id);
      if (!scene) throw new AppError(404, "not_found", `There is no scene ${id}.`);
      const voice = narration && narration !== scene.narration;
      if (narration) scene.narration = narration;
      if (show) scene.show = show;
      const title = `Redo ${sceneTitle(plan, id)}`;
      if (voice)
        tasks.push({ key: again(`voice:${id}`), kind: "voice", title, input: { scene: id } });
      tasks.push({
        key: again(`draw:${id}`),
        kind: "draw",
        title,
        needs: voice ? [again(`voice:${id}`)] : [],
        input: { scenes: [id], notes: note ? { [id]: note } : {} },
      });
    }
    tasks.push(
      updateTask(
        round,
        options.scenes.map((s) => s.id),
        tasks,
      ),
    );
    return this.deps.runs.extend(runId, ownerId, {
      tasks,
      budgetUsd: options.budgetUsd,
      plan: { ...plan, version: plan.version + 1 },
    });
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
  private async cast({ run }: TaskContext): Promise<TaskResult> {
    const { setup } = inputOf(run);
    const plan = Plan.parse(run.plan);
    const voices: NewTask[] = plan.scenes.map(({ id }, index, all) => ({
      key: `voice:${id}`,
      kind: "voice",
      title: `Voice, ${sceneTitle(plan, id)}`,
      needs: index < VOICES_AT_ONCE ? [] : [`voice:${all[index - VOICES_AT_ONCE]!.id}`],
      input: { scene: id },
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
      return { output: { asset: null, words: spread(narration, durationMs), durationMs } };
    }
    const { asset: made, words: heard } = await this.deps.speech.say(ctx.spend("voice"), {
      ...request.voice,
      text: pronounce(narration, plan.bible.say),
      language: request.language,
      name: `${scene.id} ${scene.headline}`,
    });
    const asset = await this.ready(ctx, made);
    const durationMs = asset.durationMs!;
    // The captions show the script, not the spelling that the voice was given.
    const words = heard.length ? alignScript(heard, narration) : spread(narration, durationMs);
    return { output: { asset: Assets.ref(asset), words, durationMs } };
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
    return this.optional(ctx, () =>
      this.deps.generate.makeNow(ctx.spend(scene.picture), {
        kind: scene.picture as "image" | "video",
        prompt: drawn.prompt!,
        name: `${id} ${scene.headline}`.slice(0, 300),
        ...(scene.picture === "video" && {
          durationMs: Math.min(8000, Math.max(5000, durationMs)),
          params: { sound: false },
        }),
      }),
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

  /** A new file is measured and copied in the background. Its length is known only after that. */
  private async ready(ctx: TaskContext, made: Asset): Promise<Asset> {
    let asset = made;
    while (asset.status === "processing") {
      await setTimeout(200, undefined, { signal: ctx.signal });
      asset = await this.deps.assets.get(made.id, ctx.run.ownerId);
    }
    if (asset.status === "failed")
      throw new AppError(502, "bad_file", asset.error ?? "The new file could not be read.");
    return asset;
  }

  /** A video is still good without these, so a failure is noted instead of stopping the run. */
  private async optional(ctx: TaskContext, make: () => Promise<Asset>): Promise<TaskResult> {
    try {
      return { output: { asset: Assets.ref(await this.ready(ctx, await make())) } };
    } catch (error) {
      ctx.signal.throwIfAborted();
      // The person decides whether to raise the budget.
      if (error instanceof AppError && error.code === "run_limit") throw error;
      return { output: { failed: (error as Error).message } };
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
    const pictures = new Map(made.map(({ key, output }) => [key.split(":")[1]!, output]));
    const varied: Piece[] = varyArt(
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
    const { plan, pieces, drawn, pictures, look, project } = await this.gather(ctx);
    const music = await this.music(ctx, plan.bible.music);
    const { run } = ctx;
    const ops = () => assemble(project.doc, run.id, pieces, look, music);
    await this.commitOnce(run, run.id, `Make "${plan.title}"`, ops);

    const failed = [...pictures.entries()].filter(([, p]) => p.failed);
    const plainOnes = [...drawn.values()].filter((d) => d.by === "fallback").map((d) => d.scene);
    const notes = [
      failed.length &&
        `${count(failed.length, "scene uses", "scenes use")} motion graphics because the picture could not be made: ${failed[0]![1].failed}`,
      plainOnes.length &&
        `${count(plainOnes.length, "scene is", "scenes are")} only a title: ${plainOnes.map((id) => sceneTitle(plan, id)).join(", ")}. Describe what you want there and make it again.`,
    ].filter((n) => typeof n === "string");
    return { note: notes.join(" ") || undefined };
  }

  /** Commits once, even when the server stops right after it and the task runs again. */
  private async commitOnce(run: Run, groupId: string, label: string, ops: () => Op[]) {
    const { database, projects } = this.deps;
    const [done] = await database.db
      .select({ revision: revisions.revision })
      .from(revisions)
      .where(and(eq(revisions.projectId, run.projectId), eq(revisions.groupId, groupId)))
      .limit(1);
    if (done) return;
    const { projectId, ownerId } = run;
    await projects.commit({ projectId, ownerId, ops: ops(), label, author: "agent", groupId });
  }

  /** Someone who did not make the video looks at it, and names the scenes to do again. */
  private async review(ctx: TaskContext): Promise<TaskResult> {
    const { setup } = inputOf(ctx.run);
    const { plan, pieces, drawn, project } = await this.gather(ctx);
    const findings: Finding[] = await review(
      { ai: this.deps.ai, spend: ctx.spend("review"), model: setup.reviewer!, signal: ctx.signal },
      {
        plan,
        drawn: pieces.filter((p) => !p.picture).map((p) => drawn.get(p.scene.id)!),
        timings: new Map(pieces.map((p) => [p.scene.id, timingOf(p.voiced, p.graphic)])),
        canvas: project.doc.canvas,
      },
    );
    if (!findings.length) return { output: { findings } };
    const scenes = findings.map((f) => f.id);
    const notes = Object.fromEntries(findings.map((f) => [f.id, `${f.problem} ${f.change}`]));
    const redraw: NewTask = {
      key: "draw:review",
      kind: "draw",
      title: `Improve ${scenes.map((id) => sceneTitle(plan, id)).join(", ")}`,
      input: { scenes, notes },
    };
    return {
      output: { findings },
      spawn: [redraw, updateTask(1, scenes, [redraw])],
    };
  }

  private async update(ctx: TaskContext): Promise<TaskResult> {
    const { pieces, look, project } = await this.gather(ctx);
    const wanted = ctx.task.input.scenes as string[];
    const chosen = pieces.filter((p) => wanted.includes(p.scene.id));
    let missing: string[] = [];
    const ops = () => {
      const result = replaceScenes(project.doc, ctx.run.id, chosen, look);
      missing = result.missing;
      return result.ops;
    };
    const label = `Change ${count(chosen.length, "scene", "scenes")}`;
    await this.commitOnce(ctx.run, `${ctx.run.id}:${ctx.task.key}`, label, ops);
    const { message } = ctx.run;
    const lost =
      missing.length && "Scenes that are locked or no longer on the timeline stayed as they are.";
    return { note: [message, lost].filter(Boolean).join(" ") || undefined };
  }
}

const updateTask = (round: number, scenes: string[], needs: NewTask[]): NewTask => ({
  key: `update:${round}`,
  kind: "update",
  title: "Put the changes in",
  needs: needs.map((t) => t.key),
  input: { scenes },
});

/** A lower third needs footage behind it, and the others need photos. */
const NEED_FILES = ["lowerThird", "photo", "album", "callouts", "beforeAfter"];
const CHOICE = Object.values(TEMPLATES).filter((t) => !NEED_FILES.includes(t.id));
const MENU: Menu = {
  templates: CHOICE.map((t) => `- ${t.id}: ${t.useFor}`).join("\n"),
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
