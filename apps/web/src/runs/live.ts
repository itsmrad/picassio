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
  // Steps were added or removed, an event was missed, or the plan may be new.
  const complete =
    tasks.length === total &&
    tasks.filter((t) => t.status === "succeeded").length === done &&
    (now.status !== "review" || run.status === "review");
  return { run: { ...run, ...now, tasks }, complete };
}

export function applyJob(run: Run, { id, progress, message }: JobEvent): Run {
  if (!run.tasks.some((t) => t.jobId === id)) return run;
  return {
    ...run,
    tasks: run.tasks.map((t) => (t.jobId === id ? { ...t, progress, message } : t)),
  };
}

export type SceneState = "waiting" | "working" | "done" | "failed";

/** How far one scene is. Several steps can make it, and one step can make several scenes. */
export function sceneState(run: Run, sceneId: string): { state: SceneState; task?: Task } {
  const mine = run.tasks.filter((t) => t.scenes?.includes(sceneId));
  const failed = mine.find((t) => t.status === "failed");
  if (failed) return { state: "failed", task: failed };
  const started = mine.find((t) => t.status === "started");
  if (started) return { state: "working", task: started };
  const done = mine.length ? mine.every((t) => t.status === "succeeded") : false;
  return { state: done || run.status === "succeeded" ? "done" : "waiting" };
}
