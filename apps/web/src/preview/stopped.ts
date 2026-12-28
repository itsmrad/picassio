import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { InferResponseType } from "hono/client";
import { useEffect } from "react";
import type { Asset } from "../dock/assets.ts";
import { api, read } from "../lib/api.ts";
import { listen } from "../lib/events.ts";

type Job = InferResponseType<(typeof api.projects)[":id"]["jobs"]["$get"], 200>[number];

/** By asset id: why making a file's preview has ended without one. */
export type Stopped = Record<string, string>;

/** Asks only while a file has no preview, so a project whose files are complete costs nothing. */
export function useStopped(projectId: string, assets: Asset[] | undefined): Stopped | undefined {
  const queries = useQueryClient();
  const enabled = !!assets?.some((asset) => asset.status === "ready" && lacksPreview(asset));
  const { data } = useQuery({
    queryKey: ["jobs", projectId, "asset.ingest"],
    queryFn: () =>
      read(
        api.projects[":id"].jobs.$get({
          param: { id: projectId },
          query: { type: "asset.ingest" },
        }),
      ),
    select: reasons,
    enabled,
  });
  useEffect(() => {
    if (!enabled) return;
    const again = () =>
      void queries.invalidateQueries({ queryKey: ["jobs", projectId, "asset.ingest"] });
    const ended = (status: unknown) => status === "failed" || status === "cancelled";
    return listen(
      projectId,
      // The kind of job takes the place of the kind of event.
      { job: (event) => event.type === "asset.ingest" && ended(event.status) && again() },
      again,
    );
  }, [queries, projectId, enabled]);
  return data;
}

export const lacksPreview = ({ kind, files }: Asset) =>
  !files.includes(kind === "image" ? "original" : "proxy");

function reasons(jobs: Job[]): Stopped {
  const stopped: Stopped = {};
  const seen = new Set<string>();
  // The newest comes first, and only the last attempt counts.
  for (const { assetId, status, error } of jobs) {
    if (!assetId || seen.has(assetId)) continue;
    seen.add(assetId);
    if (status === "failed") stopped[assetId] = error ?? "Upload it again.";
    if (status === "cancelled") stopped[assetId] = "Making it was cancelled.";
  }
  return stopped;
}
