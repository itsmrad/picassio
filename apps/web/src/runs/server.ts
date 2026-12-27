import type { Plan, StudioRequest } from "@picassio/server/plan";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { InferResponseType } from "hono/client";
import { useEffect } from "react";
import { api, read } from "../lib/api.ts";
import { listen } from "../lib/events.ts";
import { applyJob, applyRun, type JobEvent, type RunEvent } from "./live.ts";

/** The only file that knows how the server spells runs. */

const one = api.runs[":id"];
type Loaded = InferResponseType<typeof one.$get, 200>;
export type Task = Loaded["tasks"][number] & {
  /** The scenes this step makes. */
  scenes?: string[];
};
export type Run = Omit<Loaded, "tasks" | "plan"> & { tasks: Task[]; plan: Plan | null };
export type Request = (typeof StudioRequest)["_input"];
export interface Estimate {
  lowUsd: number;
  highUsd: number;
  minutes: number;
}

/** The newest run of a project, kept up to date while it works. null when there is none. */
export function useRun(projectId: string) {
  const queries = useQueryClient();
  const list = useQuery({
    queryKey: ["runs", projectId],
    queryFn: () => read(api.runs.$get({ query: { projectId } })),
  });
  const id = list.data?.[0]?.id;
  const run = useQuery({
    queryKey: ["run", id],
    enabled: !!id,
    queryFn: async () => (await read(one.$get({ param: { id: id! } }))) as unknown as Run,
  });
  useEffect(() => {
    const reload = (key: string, of: string) =>
      void queries.invalidateQueries({ queryKey: [key, of] });
    const refresh = () => {
      reload("runs", projectId);
      if (id) reload("run", id);
    };
    return listen(
      projectId,
      {
        run(event) {
          const change = event as unknown as RunEvent;
          if (change.id !== id) return reload("runs", projectId);
          const known = queries.getQueryData<Run>(["run", id]);
          if (!known) return;
          const next = applyRun(known, change);
          queries.setQueryData(["run", id], next.run);
          if (!next.complete) reload("run", id);
        },
        job: (event) =>
          queries.setQueryData<Run>(
            ["run", id],
            (known) => known && applyJob(known, event as unknown as JobEvent),
          ),
      },
      refresh,
    );
  }, [queries, projectId, id]);
  return { run: run.data ?? null, loading: list.isPending || (!!id && run.isPending) };
}

/**
 * Routes the server does not have in its typed client yet.
 * shortcut: the shapes are agreed but not checked, use `api.runs` when its next part is on main.
 */
const send = <T>(method: string, path: string, json: unknown, headers = {}) =>
  read<T>(
    fetch(`/api/runs${path}`, {
      method,
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(json),
    }),
  );

export const estimate = (request: Request) => send<Estimate>("POST", "/estimate", request);
/** Asking twice with the same key starts one run. */
export const start = (request: Request, key: string) =>
  send<{ id: string }>("POST", "", request, { "idempotency-key": key });
/** The answer has the version to send with the next change. */
export const savePlan = (id: string, plan: Plan) => send<Run>("PUT", `/${id}/plan`, plan);
export const redoScene = (id: string, scene: { id: string; note?: string }, budgetUsd: number) =>
  send<Run>("POST", `/${id}/scenes`, { scenes: [scene], budgetUsd });

export const stop = (id: string) => read(one.cancel.$post({ param: { id } }));
/** Approves the plan, or continues after a stop, a failure, or the spending limit. */
export const resume = (id: string, budgetUsd?: number) =>
  read(one.resume.$post({ param: { id }, json: { budgetUsd } }));
