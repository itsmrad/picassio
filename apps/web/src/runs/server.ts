import type { Plan, StudioRequest } from "@picassio/server/plan";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { InferResponseType } from "hono/client";
import { useEffect } from "react";
import { type ApiError, api, read } from "../lib/api.ts";
import { listen } from "../lib/events.ts";
import { readAgain } from "../lib/queries.ts";
import { applyJob, applyRun, type JobEvent, type RunEvent } from "./live.ts";

/** The only file that knows how the server spells runs. */

const one = api.runs[":id"];
type Loaded = InferResponseType<typeof one.$get, 200>;
export type Task = Loaded["tasks"][number];
export type Run = Omit<Loaded, "plan"> & { plan: Plan | null };
export type Request = (typeof StudioRequest)["_input"];

/** The plan is saved as plain data, in the shape that `Plan` describes. */
const asRun = (run: unknown) => run as Run;

export const runKey = (id: string | undefined) => ["run", id];
export const getRun = async (id: string) => asRun(await read(one.$get({ param: { id } })));

/** The newest run of a project, kept up to date while it works. null when there is none. */
export function useRun(projectId: string) {
  const queries = useQueryClient();
  const list = useQuery({
    queryKey: ["runs", projectId],
    queryFn: () => read(api.runs.$get({ query: { projectId } })),
  });
  const id = list.data?.[0]?.id;
  const run = useQuery({
    queryKey: runKey(id),
    enabled: !!id,
    queryFn: () => getRun(id!),
  });
  useEffect(() => {
    const reloadRun = () => void (id && readAgain(queries, runKey(id)));
    const reloadList = () => void readAgain(queries, ["runs", projectId]);
    return listen(
      projectId,
      {
        run(event) {
          const change = event as unknown as RunEvent;
          if (change.id !== id) return reloadList();
          const known = queries.getQueryData<Run>(runKey(id));
          if (!known) return reloadRun();
          const next = applyRun(known, change);
          queries.setQueryData(runKey(id), next.run);
          if (!next.complete) reloadRun();
        },
        job: (event) =>
          queries.setQueryData<Run>(
            runKey(id),
            (known) => known && applyJob(known, event as unknown as JobEvent),
          ),
      },
      () => {
        reloadList();
        reloadRun();
      },
    );
  }, [queries, projectId, id]);
  const failed = [list, run].find((q) => q.error && q.data === undefined);
  return {
    run: run.data ?? null,
    loading: list.isPending || (!!id && run.isPending),
    /** Only when there is nothing to show. */
    error: failed?.error?.message ?? null,
    again: () => void failed?.refetch(),
  };
}

export const estimate = (json: Request) => read(api.runs.estimate.$post({ json }));
/** Asking twice with the same key starts one run. */
export const start = (json: Request, key: string) =>
  read(api.runs.$post({ json }, { headers: { "idempotency-key": key } }));
/** The answer has the version to send with the next change. */
export const savePlan = async (id: string, plan: Plan) =>
  asRun(await read(one.plan.$put({ param: { id }, json: plan })));
export const redoScene = async (
  id: string,
  scene: { id: string; note?: string },
  budgetUsd: number,
) => asRun(await read(one.scenes.$post({ param: { id }, json: { scenes: [scene], budgetUsd } })));

/** Makes the picture of a shot again while the person looks at the first part. */
export const redoPicture = async (
  id: string,
  { id: scene, note }: { id: string; note?: string },
  budgetUsd: number,
) =>
  asRun(
    await read(
      one.redo.$post({ param: { id }, json: { tasks: [`frame:${scene}`], note, budgetUsd } }),
    ),
  );

/** The id of the file that a step made, if it made one. */
export async function madeBy(id: string, key: string): Promise<string | null> {
  const { output } = await read(one.tasks[":key"].$get({ param: { id, key } }));
  return (output as { asset?: { id: string } } | null)?.asset?.id ?? null;
}

/** The most that the rest costs, once the first part is there. */
export async function restUsd(id: string): Promise<number | undefined> {
  const { output } = await read(one.tasks[":key"].$get({ param: { id, key: "look" } }));
  return (output as { restUsd?: number } | null)?.restUsd;
}

export const stop = async (id: string) => asRun(await read(one.cancel.$post({ param: { id } })));
/**
 * Approves the script, or continues after a stop, a failure, or a limit. To approve, `version` is
 * the script on the screen.
 */
export const resume = async (id: string, json: { version?: number; budgetUsd?: number }) =>
  asRun(await read(one.resume.$post({ param: { id }, json })));

/** Somebody else changed or approved the script, so what is on the screen is old. */
export const isOutdated = (error: unknown) => (error as ApiError).status === 409;
