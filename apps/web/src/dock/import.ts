import { type QueryClient, useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { create } from "zustand";
import { api, read } from "../lib/api.ts";
import { readAgain } from "../lib/queries.ts";
import { type Stuck, useStuck } from "../lib/stuck.ts";
import { lacksPreview } from "../preview/preparing.ts";
import { type Asset, applyAsset, isPreparing, useAssets } from "./assets.ts";
import { isActive } from "./use-smart-jobs.ts";

/** What keeps the files of the open project from getting ready. */
export const useStuckFiles = create<Stuck>()(() => ({ text: null, again: () => {} }));

/** Sees to it that nobody waits for ever for files that do not come. Once for each open project. */
export function useWatchedFiles(projectId: string) {
  const { data = [] } = useAssets(projectId);
  const waiting = data.some(
    (a) => a.status === "processing" || (a.status === "ready" && !a.error && lacksPreview(a)),
  );
  const quick = data.filter(isPreparing).map((a) => a.id);
  const { text, again } = useStuck(waiting, quick.join());
  // `again` does the same each time.
  useEffect(() => useStuckFiles.setState({ text, again }), [text]);
}

const importOf = async (assetId: string) => {
  const query = { type: "asset.ingest" };
  const jobs = await read(api.assets[":id"].jobs.$get({ param: { id: assetId }, query }));
  // The newest comes first.
  return jobs[0] ?? null;
};

/** Whether the server still has a file that it could not prepare, so that it can try again. */
export const useCanPrepareAgain = ({ id, status, source }: Asset) =>
  useQuery({
    queryKey: ["import", id],
    queryFn: () => importOf(id),
    enabled: status === "failed" && source === "upload",
    staleTime: 0,
    // The file fails a moment before its job does, and only then is it known.
    refetchInterval: ({ state }) => !!state.data && isActive(state.data) && 1000,
  }).data?.canRetry ?? false;

/** Lets the server prepare a file again, or make the preview that it could not make. */
export async function prepareAgain(queries: QueryClient, asset: Asset) {
  const job = await importOf(asset.id);
  if (!job) throw new Error("Only the person who added this file can do that.");
  const status = asset.status === "ready" ? "ready" : "processing";
  // Before asking: news of the new try can come sooner than the answer, and has to stay.
  applyAsset(queries, { ...asset, status, error: null });
  try {
    await read(api.jobs[":id"].retry.$post({ param: { id: job.id } }));
  } catch (error) {
    applyAsset(queries, asset);
    void readAgain(queries, ["assets"]);
    throw error;
  }
}
