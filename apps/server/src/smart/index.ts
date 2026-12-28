import { findClip, type Op, type ProjectDoc } from "@picassio/core";
import { z } from "zod";
import { AppError } from "../errors.ts";
import { type Job, type JobContext, PermanentError } from "../jobs/queue.ts";
import type { Project } from "../projects/service.ts";
import type { Services } from "../services.ts";
import { lookAt } from "./look.ts";
import { ASPECTS, type Aspect, clipsToReframe, sourceRange } from "./reframe.ts";

/** What an edit is given to work with. */
export interface SmartContext {
  ownerId: string;
  project: Project;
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
      ops: await services.smartThread.run("planReframe", { doc, looks, options: input }, signal),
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

/** Every one-click edit. The inspector, the chat agent, and the creative engine all use this list. */
export const SMART_EDITS = { reframe } satisfies Record<string, SmartEdit>;
export type SmartEditName = keyof typeof SMART_EDITS;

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

export function registerSmartJobs(services: Services) {
  for (const name of Object.keys(SMART_EDITS)) {
    services.jobs.handle(jobType(name), (context) => runSmartEdit(services, name, context));
  }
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
    const { ops, summary } = await plan(services, context, input.parse(job.payload)).catch(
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
    if (!ops.length) return { summary: summary + left, changed: false };
    try {
      const { revision } = await projects.commit({
        ...{ projectId, ownerId, ops, label: title, author: "user", commitId: job.id },
        onlyAtRevision: project.revision,
      });
      return { summary: summary + left, changed: revision !== project.revision, revision };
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
