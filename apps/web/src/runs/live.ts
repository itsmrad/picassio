import type { Run, Task } from "./server.ts";

export interface RunEvent {
  id: string;
  status: Run["status"];
  message: string | null;
  budgetUsd: number;
  spentUsd: number;
  total: number;
  done: number;
  changed: Array<Pick<Task, "key" | "kind" | "title" | "status" | "error" | "jobId">>;
}
export interface JobEvent {
  id: string;
  progress: number;
  message: string | null;
}

const TITLES: Record<Run["status"], string> = {
  active: "Making your video",
  review: "Your script is ready",
  paused: "Paused",
  succeeded: "Your video is ready",
  failed: "Something did not work",
  cancelled: "Stopped",
};
/** Whose limit it was. The message of the run says what to do. */
const STOPPED: Record<NonNullable<Run["pausedBy"]>, string> = {
  run_limit: "Stopped at your spending limit",
  key_limit: "Stopped at the limit of your API key",
  platform_limit: "Stopped at this server's allowance",
  your_limit: "Stopped at your limit for the month",
  first_part: "The first part is ready",
  no_credit: "Your balance at a provider is empty",
};
export const runTitle = ({ status, pausedBy }: Pick<Run, "status" | "pausedBy">) =>
  status === "paused" && pausedBy ? STOPPED[pausedBy] : TITLES[status];

/** Puts an event into a run. `complete` is false when the run has to be read again. */
export function applyRun(run: Run, event: RunEvent): { run: Run; complete: boolean } {
  const { changed, total, done, ...now } = event;
  const news = new Map(changed.map((task) => [task.key, task]));
  const tasks = run.tasks.map((task) => {
    const change = news.get(task.key);
    if (!change) return task;
    // A new job starts from nothing.
    const again = change.jobId !== task.jobId && { progress: 0, message: null };
    return { ...task, ...change, ...again };
  });
  // Steps were added or removed, an event was missed, or it stopped: then the plan may be new, a
  // limit has a reason, and an older answer still on its way would hide the last news.
  const complete =
    tasks.length === total &&
    tasks.filter((t) => t.status === "succeeded").length === done &&
    (now.status === run.status || now.status === "active");
  const pausedBy = now.status === "paused" ? run.pausedBy : null;
  return { run: { ...run, ...now, pausedBy, tasks }, complete };
}

export function applyJob(run: Run, { id, progress, message }: JobEvent): Run {
  if (!run.tasks.some((t) => t.jobId === id)) return run;
  return {
    ...run,
    tasks: run.tasks.map((t) => (t.jobId === id ? { ...t, progress, message } : t)),
  };
}

/** `ready`: made, but not on the timeline yet. */
export type SceneState = "waiting" | "working" | "ready" | "done" | "failed";

/**
 * How far one scene is. Several steps can make it, and one step can make several scenes. All scenes
 * reach the timeline together, and scenes that were made again are exchanged together.
 */
export function sceneState(run: Run, sceneId: string): { state: SceneState; task?: Task } {
  const mine = run.tasks.filter((t) => t.scenes.includes(sceneId));
  const failed = mine.find((t) => t.status === "failed");
  if (failed) return { state: "failed", task: failed };
  const started = mine.find((t) => t.status === "started");
  if (started) return { state: "working", task: started };
  const isDone = (t: Task) => t.status === "succeeded";
  const making = mine.filter((t) => t.kind !== "update");
  if (!making.length || !making.every(isDone)) return { state: "waiting" };
  const placing = run.tasks.filter(
    (t) => t.kind === "assemble" || (t.kind === "update" && mine.includes(t)),
  );
  return { state: placing.length && placing.every(isDone) ? "done" : "ready" };
}
