import { type CaptionLook, findClip, type Op, type ProjectDoc } from "@picassio/core";
import { z } from "zod";
import type { ProviderId } from "../ai/providers.ts";
import { type Asset, Assets } from "../assets/service.ts";
import { AppError } from "../errors.ts";
import { type Job, type JobContext, PermanentError } from "../jobs/queue.ts";
import { author, type Project } from "../projects/service.ts";
import type { Services } from "../services.ts";
import { CLIPS_JOB, clipsStopped, makeClips, Shape } from "./clips.ts";
import {
  copyFile,
  copyFileJob,
  copyFileStopped,
  copyMadeBy,
  type FileClip,
  hasFile,
  type Options,
  type Recipe,
  type Swap,
  thousandths,
  useCopies,
  useOriginals,
  withSources,
} from "./copies.ts";
import { CUT_OUT, clipsToCutOut, LONGEST_MS, stretchesOf } from "./cutout.ts";
import {
  Cut,
  checkTalk,
  findHighlights,
  highlightsEstimate,
  makeHighlightProject,
  mustBeVideo,
  SHORTEST_CUT_MS,
  Wishes,
} from "./highlights.ts";
import { lookAt } from "./look.ts";
import { type PublishText, publishEstimate, writePublishText } from "./publish.ts";
import { ASPECTS, type Aspect, clipsToReframe, sourceRange } from "./reframe.ts";
import { MAKE, startOnce } from "./start.ts";
import { type CopyEdit, type Stretch, stretchOf } from "./stored.ts";
import { registerTranslationJobs } from "./translate.ts";
import { CLEAN_VOICE, clipsToClean } from "./voice.ts";

export { CLIPS_JOB, ClipsRequest, estimateClips, newestClips, startClips } from "./clips.ts";

/** What an edit is given to work with. */
export interface SmartContext {
  ownerId: string;
  project: Pick<Project, "doc"> & { id?: string };
  signal: AbortSignal;
  progress: (fraction: number, message?: string) => void;
}
export interface SmartResult {
  ops: Op[];
  /** One sentence for the person who asked. */
  summary: string;
  /** What they may not expect about the result. */
  note?: string;
}
export interface SmartEdit<Input extends z.ZodType = z.ZodType> {
  /** Shown on the button and in the project's history. */
  title: string;
  /** For the chat agent, which picks an edit by what it does. */
  description: string;
  /** Something a person has to know first. Shown next to the button. */
  note?: string;
  input: Input;
  /** The edit mostly waits for other jobs, so many can run at once. */
  waits?: boolean;
  plan: (services: Services, context: SmartContext, input: z.output<Input>) => Promise<SmartResult>;
}
const edit = <Input extends z.ZodType>(value: SmartEdit<Input>) => value;

const reframe = edit({
  title: "Reframe",
  description:
    "Changes the shape of the video, for example from wide to vertical, and keeps the person who is speaking in view. Uses position and scale keyframes, so it can be adjusted or undone.",
  input: z.strictObject({
    aspect: z.enum(Object.keys(ASPECTS) as [Aspect, ...Aspect[]]).default("9:16"),
    people: z
      .enum(["speaker", "split"])
      .default("speaker")
      .describe("With two people far apart: show the one speaking, or both, one above the other"),
  }),
  async plan(services, { ownerId, project, signal, progress }, input) {
    const { doc } = project;
    const main = doc.tracks.find((track) => track.role === "main");
    if (main?.locked && main.clips.length) {
      throw new AppError(409, "locked", `${main.name} is locked. Unlock it, then reframe.`);
    }
    const ranges = new Map<string, { startMs: number; endMs: number }[]>();
    for (const { clip } of clipsToReframe(doc)) {
      ranges.set(clip.assetId, [...(ranges.get(clip.assetId) ?? []), sourceRange(clip)]);
    }
    const total = [...ranges.values()].flat().length;
    const looks = new Map();
    // The first time, this includes downloading the models.
    if (total) progress(0, "Getting ready");
    let done = 0;
    for (const asset of await services.assets.getMany([...ranges.keys()], ownerId)) {
      const seen = [];
      for (const range of ranges.get(asset.id)!) {
        seen.push(
          await lookAt(services, asset, range, {
            place: { ownerId, projectId: project.id },
            signal,
            progress: (part) => progress((done + part) / total, "Finding people"),
          }),
        );
        done++;
      }
      looks.set(asset.id, {
        sights: unique(
          seen.flatMap((s) => s.sights),
          (s) => s.atMs,
        ),
        cuts: unique(
          seen.flatMap((s) => s.cuts),
          (c) => c,
        ),
      });
    }
    const plan = { doc, looks, options: input };
    const { ops, nobody } = await services.smartThread.run("planReframe", plan, signal);
    const where = total === 1 ? "this clip" : `${nobody} of ${total} clips`;
    return {
      ops,
      ...(nobody && { note: `We found nobody in ${where}, so the frame stayed in the middle.` }),
      summary: total
        ? `Reframed ${total === 1 ? "1 clip" : `${total} clips`} to ${input.aspect}.`
        : `Changed the shape to ${input.aspect}.`,
    };
  },
});

/** Clips from the same file share stored parts, so the same moment can come up twice. */
function unique<T>(items: T[], time: (item: T) => number): T[] {
  return [...new Map(items.map((item) => [time(item), item])).entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, item]) => item);
}

const cleanVoiceEdit = edit({
  title: "Clean voice",
  description:
    "Lowers background noise and hum in speech and evens out its loudness. Music and sound effects in the same recording are removed too. Each clip plays a cleaned copy of its file. on: false goes back to the original.",
  note: "Removes music too. People who talk at the same time can get quieter.",
  waits: true,
  input: z.strictObject({
    on: z.boolean().default(true).describe("false brings the original sound back"),
    clipIds: z.array(z.string()).max(5000).optional().describe("Leave out for every voice"),
  }),
  async plan(services, { ownerId, project, signal, progress }, { on, clipIds }) {
    const { doc, id: projectId = null } = project;
    if (!on) {
      return takeBack(services, ownerId, doc, clipIds, {
        edit: "cleanVoice",
        done: "Brought back the original sound.",
        gone: "The original file was deleted, so its sound cannot come back.",
        others: "The background is back too. Cut out the people again if you want it gone.",
      });
    }
    const clips = clipsToClean(doc, clipIds);
    const known = await withSources(
      services,
      ownerId,
      clips.map((clip) => clip.assetId),
    );
    const { todo, skipped } = stillToDo(clips, known, "cleanVoice");
    if (!todo.length) {
      return { ops: [], summary: "There is no voice left to clean.", note: skipped };
    }
    const files = [...Map.groupBy(todo, (clip) => clip.assetId)].map(([assetId, clips]) => ({
      asset: known.get(assetId)!,
      stretch: null,
      clips,
    }));
    const { swaps } = await copyAll(services, CLEAN_VOICE, files, {
      place: { ownerId, projectId },
      signal,
      progress: (part) => progress(part, "Cleaning the voice"),
    });
    return {
      ops: useCopies(doc, swaps),
      summary: `Cleaned the voice in ${clipCount(swaps.length)}.`,
      note: skipped,
    };
  },
});

const cutOut = edit({
  title: "Remove background",
  description:
    "Takes away what is behind the people in a video or picture, so that lower tracks or the project's background show there. Each clip plays a copy of the part it shows. on: false brings the background back.",
  note: `Takes a few minutes, for up to ${LONGEST_MS / 1000} seconds of a clip.`,
  waits: true,
  input: z.strictObject({
    on: z.boolean().default(true).describe("false brings the background back"),
    clipIds: z.array(z.string()).min(1).max(100).describe("Videos or pictures with people in them"),
  }),
  async plan(services, { ownerId, project, signal, progress }, { on, clipIds }) {
    const { doc, id: projectId = null } = project;
    if (!on) {
      return takeBack(services, ownerId, doc, clipIds, {
        edit: "cutOut",
        done: "Brought back the background.",
        gone: "The original file was deleted, so its background cannot come back.",
        others: "The original sound is back too. Clean the voice again if you want it clean.",
      });
    }
    const clips = clipsToCutOut(doc, clipIds);
    const known = await withSources(
      services,
      ownerId,
      clips.map((clip) => clip.assetId),
    );
    const { todo, skipped } = stillToDo(clips, known, "cutOut");
    if (!todo.length) {
      return { ops: [], summary: "There is no background left to remove.", note: skipped };
    }
    const files = [...Map.groupBy(todo, (clip) => clip.assetId)].flatMap(([assetId, clips]) => {
      const asset = known.get(assetId)!;
      return stretchesOf(clips, asset.fps).map((one) => ({ asset, ...one }));
    });
    progress(0, "Getting ready");
    const { swaps, problem } = await copyAll(services, CUT_OUT, files, {
      place: { ownerId, projectId },
      signal,
      progress: (part) => progress(part, "Cutting out the people"),
    });
    const left = todo.length - swaps.length;
    const same = left ? `${clipCount(left)} stayed the same. ${problem}` : undefined;
    return {
      ops: useCopies(doc, swaps),
      summary: `Removed the background in ${clipCount(swaps.length)}.`,
      note: [same, skipped].filter(Boolean).join(" ") || undefined,
    };
  },
});

/** The clips that this edit has not changed yet. One whose file is gone does not stop the others. */
function stillToDo(clips: FileClip[], known: Map<string, Asset>, edit: CopyEdit) {
  const there = clips.filter((clip) => known.has(clip.assetId));
  const gone = clips.length - there.length;
  return {
    todo: there.filter((clip) => !copyMadeBy(known, clip.assetId, edit)),
    skipped: gone ? `Skipped ${clipCount(gone)}, because the file is gone.` : undefined,
  };
}

const clipCount = (count: number) => (count === 1 ? "1 clip" : `${count} clips`);

/** Makes each copy, one after another, and says which clips play it. */
async function copyAll(
  services: Services,
  recipe: Recipe,
  files: { asset: Asset; stretch: Stretch | null; clips: FileClip[] }[],
  {
    place,
    signal,
    progress,
  }: Required<Options> & { place: { ownerId: string; projectId: string | null } },
) {
  const swaps: Swap[] = [];
  let problem: PermanentError | undefined;
  for (const [i, { asset, stretch, clips }] of files.entries()) {
    const report = (part: number) => progress((i + part) / files.length);
    try {
      const made = await copyFile(
        services,
        recipe,
        // The copy of somebody else's file belongs to whoever asks for it, and stays in the project.
        asset.ownerId === place.ownerId ? asset : { ...asset, ...place },
        stretch,
        { signal, progress: report },
      );
      const copy = Assets.ref(made);
      const has = stretchOf(made);
      for (const clip of clips) {
        const moved = has && clip.type !== "image";
        const inMs = moved && Math.max(0, thousandths(clip.inMs - has.startMs));
        swaps.push({ clip, asset: copy, ...(typeof inMs === "number" && { inMs }) });
      }
    } catch (error) {
      // One file without a voice or a person should not stop the others.
      if (!(error instanceof PermanentError)) throw error;
      problem = error;
    }
  }
  if (!swaps.length && problem) throw problem;
  return { swaps, problem: problem?.message };
}

/** Clips play the file from before an edit again. */
async function takeBack(
  services: Services,
  ownerId: string,
  doc: ProjectDoc,
  clipIds: string[] | undefined,
  say: { edit: CopyEdit; done: string; gone: string; others: string },
): Promise<SmartResult> {
  const clips = doc.tracks
    .filter((track) => !track.locked)
    .flatMap((track) => track.clips.filter(hasFile))
    .filter((clip) => !clipIds?.length || clipIds.includes(clip.id));
  const { edit } = say;
  const { ops, found, others } = await useOriginals(services, ownerId, { doc, clips, edit });
  if (found && !ops.length) throw new PermanentError(say.gone);
  return {
    ops,
    summary: ops.length ? say.done : "Nothing to undo.",
    ...(others && { note: say.others }),
  };
}

/** Every one-click edit. The inspector, the chat agent, and the creative engine all use this list. */
export const SMART_EDITS = { reframe, cleanVoice: cleanVoiceEdit, cutOut } satisfies Record<
  string,
  SmartEdit
>;
export type SmartEditName = keyof typeof SMART_EDITS;

const FIND = "highlights.find";
const PUBLISH = "publish.write";
const jobType = (name: string) => `smart.${name}`;

function find(name: string): SmartEdit {
  if (!Object.hasOwn(SMART_EDITS, name)) {
    throw new AppError(404, "not_found", `There is no edit called ${name}.`);
  }
  return SMART_EDITS[name as SmartEditName] as unknown as SmartEdit;
}

/**
 * Works out an edit without changing the project. For callers that commit the operations themselves,
 * such as the chat agent, which keeps one turn in one undo step.
 */
export async function planSmartEdit(
  services: Services,
  name: string,
  request: Omit<SmartContext, "project"> & { projectId: string; input: unknown },
): Promise<SmartResult> {
  const { projectId, input, ...context } = request;
  const { input: schema, plan } = find(name);
  const project = await services.projects.get(projectId, context.ownerId);
  return plan(services, { ...context, project }, schema.parse(input));
}

/** Starts an edit in the background. The project changes when the job succeeds. */
export async function startSmartEdit(
  { jobs, projects }: Services,
  name: string,
  request: { ownerId: string; projectId: string; input: unknown },
): Promise<Job> {
  const parsed = find(name).input.safeParse(request.input);
  if (!parsed.success) throw new AppError(400, "invalid", z.prettifyError(parsed.error));
  await projects.get(request.projectId, request.ownerId);
  return jobs.enqueue({
    type: jobType(name),
    ownerId: request.ownerId,
    projectId: request.projectId,
    payload: parsed.data as Record<string, unknown>,
  });
}

export const HighlightProjects = z.object({
  assetId: z.string().max(64),
  ...Shape.shape,
  clips: z.array(Cut).min(1).max(20),
});

export const HighlightsRequest = Wishes.extend({ assetId: z.string().max(64) });
type HighlightsRequest = z.output<typeof HighlightsRequest>;

/** What finding highlights would cost. Nothing is started. */
export async function estimateHighlights(
  services: Services,
  ownerId: string,
  { assetId, ...wishes }: HighlightsRequest,
) {
  const asset = await services.assets.get(assetId, ownerId);
  await checkTalk(services, asset);
  return highlightsEstimate(services, asset, wishes);
}

/** Finds the best short clips in a long video. The job's result is `{ highlights }`. */
export async function startHighlights(
  services: Services,
  ownerId: string,
  payload: HighlightsRequest,
): Promise<Job> {
  const { ai, assets } = services;
  const asset = await assets.get(payload.assetId, ownerId);
  const projectId = await assets.placeToEdit(asset, ownerId);
  await checkTalk(services, asset);
  // Says at once that a key is missing, instead of in a failed job.
  await ai.keyFor(ownerId, "anthropic");
  return startOnce(services, {
    ...{ type: FIND, ownerId, projectId },
    payload,
    // The second try is only for a server that stopped in the middle.
    maxAttempts: 2,
  });
}

/** What writing the text to publish with would cost. Nothing is started. */
export async function estimatePublishText(
  services: Services,
  ownerId: string,
  { projectId, model }: { projectId: string; model: string },
) {
  const project = await services.projects.get(projectId, ownerId);
  return publishEstimate(services, project, { ownerId, model });
}

/** Writes the text to publish a video with. The job's result is a `PublishText`. */
export async function startPublishText(
  services: Services,
  ownerId: string,
  payload: { projectId: string; model: string },
): Promise<Job> {
  await services.projects.get(payload.projectId, ownerId, "edit");
  await estimatePublishText(services, ownerId, payload);
  await services.ai.keyFor(ownerId, payload.model.split("/")[0] as ProviderId);
  return startOnce(services, {
    ...{ type: PUBLISH, ownerId, projectId: payload.projectId, payload },
    // Someone is waiting for it.
    priority: 20,
    maxAttempts: 2,
  });
}

/** Keeps a text that was written in the chat where the others are, so that Export shows it. */
export function keepPublishText(
  { jobs }: Services,
  { ownerId, projectId }: { ownerId: string; projectId: string },
  written: PublishText,
): Promise<Job> {
  return jobs.enqueue({ type: PUBLISH, ownerId, projectId, payload: { written }, priority: 20 });
}

/** Makes each clip its own project, one job per clip. A job's result is `{ projectId, note? }`. */
export async function startHighlightProjects(
  services: Services,
  ownerId: string,
  { assetId, aspect, captionStyle, clips }: z.output<typeof HighlightProjects>,
): Promise<Job[]> {
  const asset = await services.assets.get(assetId, ownerId);
  mustBeVideo(asset);
  if (clips.some(({ startMs }) => asset.durationMs! - startMs < SHORTEST_CUT_MS)) {
    throw new AppError(400, "invalid", "A clip has to start at least a second before the end.");
  }
  return Promise.all(
    clips.map((clip) =>
      startOnce(services, {
        type: MAKE,
        ownerId,
        payload: { assetId, aspect, captionStyle, clip },
      }),
    ),
  );
}

export function registerSmartJobs(services: Services) {
  const { jobs, spending } = services;
  registerTranslationJobs(services);
  for (const name of Object.keys(SMART_EDITS)) {
    const { waits } = find(name);
    jobs.handle(jobType(name), (context) => runSmartEdit(services, name, context), {
      waits,
      perPerson: 1,
    });
  }
  for (const recipe of [CLEAN_VOICE, CUT_OUT]) {
    jobs.handle(recipe.type, (context) => copyFileJob(services, recipe, context), {
      perPerson: 1,
      long: recipe === CUT_OUT,
      stopped: (job) => copyFileStopped(services, recipe, job),
    });
  }

  const findClips = async ({ job, signal, progress }: JobContext) => {
    // The worker that had this job before may have died in the middle of a call.
    if (job.attempts > 1) await spending.closeJobs(job.id);
    const asset = await services.assets.get(job.payload.assetId as string, job.ownerId);
    progress(0.1, "Reading what is said");
    const wishes = Wishes.parse(job.payload);
    return { highlights: await findHighlights(services, asset, { job, signal, wishes }) };
  };
  jobs.handle(FIND, findClips, {
    perPerson: 1,
    stopped: (job) => spending.closeJobs(job.id),
  });

  const writeText = async ({ job, signal, progress }: JobContext) => {
    if (job.payload.written) return { ...(job.payload.written as PublishText) };
    if (job.attempts > 1) await spending.closeJobs(job.id);
    const project = await services.projects.get(job.projectId!, job.ownerId);
    progress(0.1, "Writing");
    return { ...(await writePublishText(services, project, { job, signal })) };
  };
  jobs.handle(PUBLISH, writeText, {
    waits: true,
    perPerson: 1,
    stopped: (job) => spending.closeJobs(job.id),
  });

  const makeProject = async ({ job, signal, progress }: JobContext) => {
    const { ownerId } = job;
    const { assetId, aspect, captionStyle, clip } = job.payload as {
      assetId: string;
      aspect: Aspect;
      /** Missing in a job from before it could be chosen. */
      captionStyle?: CaptionLook;
      clip: Cut;
    };
    const asset = await services.assets.get(assetId, ownerId);
    let note: string | undefined;
    const project = await makeHighlightProject(services, asset, clip, {
      ...{ job, signal, captionStyle },
      reframe: async (doc) => {
        const context = { ownerId, project: { doc }, signal, progress };
        const plan = await reframe.plan(services, context, reframe.input.parse({ aspect }));
        note = plan.note;
        return plan.ops;
      },
    });
    return { projectId: project.id, note };
  };
  jobs.handle(MAKE, makeProject, { perPerson: 1 });
  jobs.handle(CLIPS_JOB, (context) => makeClips(services, context), {
    ...{ waitsForJobs: true, perPerson: 2 },
    stopped: (job) => clipsStopped(services, job),
  });
}

const TRIES = 5;

/** Plans and saves an edit. A person may go on editing meanwhile, so it can take several tries. */
async function runSmartEdit(
  services: Services,
  name: string,
  { job, signal, progress }: JobContext,
) {
  const { projects } = services;
  const { title, input, plan } = find(name);
  const ownerId = job.ownerId;
  const projectId = job.projectId!;
  // A worker that stopped right after saving leaves the job unfinished.
  const saved = await projects.savedAs(projectId, job.id);
  if (saved) return { summary: `${title}: done.`, changed: true, revision: saved };
  let first: { doc: ProjectDoc; ops: Op[] } | undefined;
  for (let i = 0; i < TRIES; i++) {
    const project = await projects.get(projectId, ownerId);
    const context = { ownerId, project, signal, progress };
    const { ops, summary, note } = await plan(services, context, input.parse(job.payload)).catch(
      (error: unknown) => {
        const locked = error instanceof AppError && error.code === "locked";
        throw locked ? new PermanentError(error.message) : error;
      },
    );
    signal.throwIfAborted();
    first ??= { doc: project.doc, ops };
    const { some, all } = removedSince(first, project.doc);
    if (all) throw new PermanentError("The clip was removed while this was running.");
    const left = some
      ? ` Left out ${some === 1 ? "1 clip that was" : `${some} clips that were`} removed meanwhile.`
      : "";
    if (!ops.length) return { summary: summary + left, note, changed: false };
    try {
      const { revision } = await projects.commit({
        ...{ projectId, ownerId, ops, label: title, author: author(), commitId: job.id },
        onlyAtRevision: project.revision,
      });
      return { summary: summary + left, note, changed: revision !== project.revision, revision };
    } catch (error) {
      // What was found in the files is stored, so planning again is quick.
      if (!(error instanceof AppError) || error.code !== "changed_meanwhile") throw error;
    }
  }
  throw new PermanentError("The project kept changing. Try again when you have stopped editing.");
}

/** Clips the first plan was going to change that are not in the project any more. */
function removedSince(first: { doc: ProjectDoc; ops: Op[] }, now: ProjectDoc) {
  const planned = new Set(first.ops.flatMap((op) => (op.type === "clip.update" ? op.clipId : [])));
  const clips = [...planned].filter((id) => findClip(first.doc, id));
  const some = clips.filter((id) => !findClip(now, id)).length;
  return { some, all: some > 0 && some === clips.length };
}
