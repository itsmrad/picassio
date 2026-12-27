import type { AssetRef, Op } from "@picassio/core";
import { z } from "zod";
import { type Asset, Assets } from "../assets/service.ts";
import { AppError } from "../errors.ts";
import { type Job, type JobContext, PermanentError } from "../jobs/queue.ts";
import type { Project } from "../projects/service.ts";
import type { Services } from "../services.ts";
import { Cut, findHighlights, makeHighlightProject } from "./highlights.ts";
import { lookAt } from "./look.ts";
import { ASPECTS, type Aspect, clipsToReframe, reframeOps, sourceRange } from "./reframe.ts";
import { cleanVoice, cleanVoiceOps, clipsToClean, originalVoiceOps } from "./voice.ts";

/** What an edit is given to work with. */
export interface SmartContext {
  ownerId: string;
  project: Pick<Project, "doc">;
  signal: AbortSignal;
  progress: (fraction: number, message?: string) => void;
}
export interface SmartResult {
  ops: Op[];
  /** One sentence for the person who asked. */
  summary: string;
}
export interface SmartEdit<Input extends z.ZodType = z.ZodType> {
  /** Shown on the button and in the project's history. */
  title: string;
  /** For the chat agent, which picks an edit by what it does. */
  description: string;
  input: Input;
  plan: (services: Services, context: SmartContext, input: z.output<Input>) => Promise<SmartResult>;
}
const edit = <Input extends z.ZodType>(value: SmartEdit<Input>) => value;

const reframe = edit({
  title: "Reframe",
  description:
    "Changes the shape of the video, for example from wide to vertical, and keeps the person who is speaking in view. Uses position and scale keyframes, so it can be adjusted or undone.",
  input: z.object({
    aspect: z.enum(Object.keys(ASPECTS) as [Aspect, ...Aspect[]]).default("9:16"),
    people: z
      .enum(["speaker", "split"])
      .default("speaker")
      .describe("With two people far apart: show the one speaking, or both, one above the other"),
  }),
  async plan(services, { ownerId, project, signal, progress }, input) {
    const { doc } = project;
    const ranges = new Map<string, { startMs: number; endMs: number }[]>();
    for (const { clip } of clipsToReframe(doc)) {
      ranges.set(clip.assetId, [...(ranges.get(clip.assetId) ?? []), sourceRange(clip)]);
    }
    const total = [...ranges.values()].flat().length;
    const looks = new Map();
    let done = 0;
    for (const asset of await services.assets.getMany([...ranges.keys()], ownerId)) {
      const seen = [];
      for (const range of ranges.get(asset.id)!) {
        seen.push(
          await lookAt(services, asset, range, {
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
    return {
      ops: reframeOps(doc, looks, input),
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
    "Removes background noise and hum from speech and evens out its loudness. Music and sound effects in the same recording are removed too. The original sound stays, muted, and can be brought back with on: false.",
  input: z.object({
    on: z.boolean().default(true).describe("false brings the original sound back"),
    clipIds: z.array(z.string()).max(5000).optional().describe("Leave out for every voice"),
  }),
  async plan(services, { ownerId, project: { doc }, signal, progress }, { on, clipIds }) {
    const { assets } = services;
    if (!on) {
      const used = await assets.getMany(Object.keys(doc.assets), ownerId);
      const from = new Map(used.map((a) => [a.id, a.source === "edited" && a.generation?.from]));
      const originals = new Map<string, AssetRef>();
      const ids = [...from.values()].filter((id) => typeof id === "string");
      for (const original of await assets.getMany(ids, ownerId)) {
        for (const [id, origin] of from) {
          if (origin === original.id) originals.set(id, Assets.ref(original));
        }
      }
      const ops = originalVoiceOps(doc, originals, clipIds);
      return { ops, summary: ops.length ? "Brought back the original sound." : "Nothing to undo." };
    }

    const clips = clipsToClean(doc, clipIds);
    const sources = await assets.getMany([...new Set(clips.map((c) => c.assetId))], ownerId);
    const todo = sources.filter((asset) => asset.source !== "edited");
    if (!todo.length) return { ops: [], summary: "There is no voice left to clean." };
    const cleaned = new Map<string, AssetRef>();
    let problem: PermanentError | undefined;
    for (const [i, asset] of todo.entries()) {
      const report = (part: number) => progress((i + part) / todo.length, "Cleaning the voice");
      try {
        const clean = await cleanVoice(services, asset, { signal, progress: report });
        cleaned.set(asset.id, Assets.ref(clean));
      } catch (error) {
        // A clip without a voice should not stop the others.
        if (!(error instanceof PermanentError)) throw error;
        problem = error;
      }
    }
    if (!cleaned.size && problem) throw problem;
    const count = clips.filter((clip) => cleaned.has(clip.assetId)).length;
    return {
      ops: cleanVoiceOps(doc, clips, cleaned),
      summary: `Cleaned the voice in ${count === 1 ? "1 clip" : `${count} clips`}.`,
    };
  },
});

/** Every one-click edit. The inspector, the chat agent, and the creative engine all use this list. */
export const SMART_EDITS = { reframe, cleanVoice: cleanVoiceEdit } satisfies Record<
  string,
  SmartEdit
>;
export type SmartEditName = keyof typeof SMART_EDITS;

const FIND = "highlights.find";
const MAKE = "highlights.project";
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
  aspect: reframe.input.shape.aspect,
  clips: z.array(Cut).min(1).max(20),
});

function mustBeVideo({ kind, status }: Asset) {
  if (kind !== "video") throw new AppError(400, "invalid", "Clips can only be made from a video.");
  if (status !== "ready") {
    throw new AppError(409, "not_ready", "This video is still being prepared. Try again shortly.");
  }
}

/** Finds the best short clips in a long video. The job's result is `{ highlights }`. */
export async function startHighlights(
  { ai, assets, jobs }: Services,
  { ownerId, assetId }: { ownerId: string; assetId: string },
): Promise<Job> {
  mustBeVideo(await assets.get(assetId, ownerId));
  // Says at once that a key is missing, instead of in a failed job.
  await ai.keyFor(ownerId, "anthropic");
  return jobs.enqueue({ type: FIND, ownerId, payload: { assetId } });
}

/** Makes each clip its own project, one job per clip. A job's result is `{ projectId }`. */
export async function startHighlightProjects(
  { assets, jobs }: Services,
  ownerId: string,
  { assetId, aspect, clips }: z.output<typeof HighlightProjects>,
): Promise<Job[]> {
  const asset = await assets.get(assetId, ownerId);
  mustBeVideo(asset);
  if (clips.some((clip) => clip.startMs >= asset.durationMs!)) {
    throw new AppError(400, "invalid", "A clip starts after the end of the video.");
  }
  return Promise.all(
    clips.map((clip) => jobs.enqueue({ type: MAKE, ownerId, payload: { assetId, aspect, clip } })),
  );
}

export function registerSmartJobs(services: Services) {
  for (const [name, { title }] of Object.entries(SMART_EDITS)) {
    services.jobs.handle(jobType(name), async ({ job, signal, progress }: JobContext) => {
      const projectId = job.projectId!;
      const { revision: baseRevision } = await services.projects.get(projectId, job.ownerId);
      const { ops, summary } = await planSmartEdit(services, name, {
        projectId,
        ownerId: job.ownerId,
        input: job.payload,
        signal,
        progress,
      });
      signal.throwIfAborted();
      if (!ops.length) return { summary, changed: false };
      const { revision } = await services.projects.commit({
        projectId,
        ownerId: job.ownerId,
        ops,
        label: title,
        author: "user",
        baseRevision,
      });
      return { summary, changed: revision !== baseRevision, revision };
    });
  }

  services.jobs.handle(FIND, async ({ job, signal, progress }) => {
    const asset = await services.assets.get(job.payload.assetId as string, job.ownerId);
    progress(0.1, "Reading what is said");
    return { highlights: await findHighlights(services, asset, { ownerId: job.ownerId, signal }) };
  });

  services.jobs.handle(MAKE, async ({ job, signal, progress }) => {
    const { ownerId } = job;
    const { assetId, aspect, clip } = job.payload as { assetId: string; aspect: Aspect; clip: Cut };
    const asset = await services.assets.get(assetId, ownerId);
    const project = await makeHighlightProject(services, asset, clip, {
      ownerId,
      signal,
      reframe: async (doc) => {
        const context = { ownerId, project: { doc }, signal, progress };
        return (await reframe.plan(services, context, reframe.input.parse({ aspect }))).ops;
      },
    });
    return { projectId: project.id };
  });
}
