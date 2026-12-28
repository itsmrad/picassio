import { projectDurationMs } from "@picassio/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { InferResponseType } from "hono/client";
import { useEffect } from "react";
import { useEditorStore } from "../editor/store.ts";
import { api, read } from "../lib/api.ts";
import { listen } from "../lib/events.ts";
import { dropOldAnswer, readAgain } from "../lib/queries.ts";
import { type Asset, refOf, useAssets } from "./assets.ts";
import { clock } from "./clock.ts";
import { generationOf } from "./kept-draft.ts";
import { placeAsset } from "./place.ts";
import { placeTake } from "./place-take.ts";

export type Job = InferResponseType<(typeof api.jobs)[":id"]["$get"], 200>;

/** The latest work on each asset that is made here, by asset id. */
export function useMaking(projectId: string): Map<string, Job> {
  const queries = useQueryClient();
  const { data: jobs = [] } = useQuery({
    queryKey: ["jobs", projectId, "generate"],
    queryFn: () =>
      read(
        api.projects[":id"].jobs.$get({ param: { id: projectId }, query: { type: "generate" } }),
      ),
  });
  useEffect(() => {
    const queryKey = ["jobs", projectId, "generate"];
    const again = () => void readAgain(queries, queryKey);
    return listen(
      projectId,
      {
        job: (event) => {
          // The kind of job takes the place of the kind of event.
          if (event.type?.split(".")[0] !== "generate") return;
          const known = queries.getQueryData<Job[]>(queryKey);
          if (!known?.some((job) => job.id === event.id))
            // Progress comes often, and must not keep a slow first read from ever arriving.
            return event.status === "running" ? queries.invalidateQueries({ queryKey }) : again();
          queries.setQueryData<Job[]>(
            queryKey,
            known.map((job) => (job.id === event.id ? ({ ...job, ...event } as Job) : job)),
          );
          if (event.status !== "running") dropOldAnswer(queries, queryKey);
        },
      },
      again,
    );
  }, [queries, projectId]);

  const latest = new Map<string, Job>();
  for (const job of jobs) {
    const assetId = job.assetId!;
    const other = latest.get(assetId);
    if (!other || other.createdAt < job.createdAt) latest.set(assetId, job);
  }
  return latest;
}

/** The kind of track a sound made here belongs on. */
export function soundRole(asset: Asset) {
  const kind = generationOf(asset)?.request.kind;
  return kind === "voice" || kind === "music" || kind === "sfx" ? kind : undefined;
}

interface Place {
  atMs: number;
  /** Spoken to the video, so it has to start exactly there. */
  isTake?: boolean;
}

/** What goes on the timeline when it is ready, and where. Kept in the window, through a reload. */
const placesOf = (projectId: string) => {
  const key = `picassio.places.${projectId}`;
  return {
    read: () => JSON.parse(sessionStorage.getItem(key) ?? "{}") as Record<string, Place>,
    write: (places: Record<string, Place>) => sessionStorage.setItem(key, JSON.stringify(places)),
  };
};

export function placeWhenReady(projectId: string, assetId: string, place: Place) {
  const places = placesOf(projectId);
  places.write({ ...places.read(), [assetId]: place });
}

/** Works for as long as the project is open. Leaves the selection and the playhead alone. */
export function usePlacing(projectId: string) {
  const editor = useEditorStore();
  const { data: assets } = useAssets(projectId);
  useEffect(() => {
    const places = placesOf(projectId);
    for (const [assetId, { atMs, isTake }] of Object.entries(places.read())) {
      const asset = assets?.find((a) => a.id === assetId);
      if (asset?.status !== "ready") continue;
      const { [assetId]: _, ...rest } = places.read();
      places.write(rest);
      const { doc, commit, say } = editor.getState();
      // Over what is there, so that nothing moves while someone works.
      const picture = asset.kind !== "audio" && projectDurationMs(doc) > 0 ? "overlay" : undefined;
      const { ops } = isTake
        ? placeTake(doc, refOf(asset), atMs)
        : placeAsset(doc, refOf(asset), atMs, soundRole(asset) ?? picture);
      if (commit(`Add ${asset.name}`, ops)) say(`Added to the timeline at ${clock(atMs)}.`);
    }
  }, [assets, editor, projectId]);
}
