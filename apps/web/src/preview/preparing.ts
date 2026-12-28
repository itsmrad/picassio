import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import type { Asset } from "../dock/assets.ts";
import { api, read } from "../lib/api.ts";
import { listen } from "../lib/events.ts";

/** By asset id: how many percent of its preview are made, to a tenth. */
export type Preparing = Readonly<Record<string, number>>;
const NOTHING: Preparing = {};

interface News {
  assetId?: string | null;
  status: string;
  progress: number;
}

/** Asks only while a file has no preview, so a project whose files are complete costs nothing. */
export function usePreparing(projectId: string, assets: Asset[] | undefined): Preparing {
  const queries = useQueryClient();
  const enabled = !!assets?.some((a) => a.status === "ready" && !a.error && lacksPreview(a));
  const { data } = useQuery({
    queryKey: ["preparing", projectId],
    queryFn: async () => {
      const query = { type: "asset.ingest" };
      const jobs = await read(api.projects[":id"].jobs.$get({ param: { id: projectId }, query }));
      // The newest comes first, and only the last attempt counts.
      return jobs.reduceRight(after, NOTHING);
    },
    enabled,
    staleTime: 0,
  });
  useEffect(() => {
    if (!enabled) return;
    const queryKey = ["preparing", projectId];
    return listen(
      projectId,
      {
        job: (event) => {
          // The kind of job takes the place of the kind of event.
          if (event.type !== "asset.ingest") return;
          const news = event as unknown as News;
          queries.setQueryData<Preparing>(queryKey, (known) => after(known ?? NOTHING, news));
        },
      },
      () => void queries.invalidateQueries({ queryKey }),
    );
  }, [queries, projectId, enabled]);
  return data ?? NOTHING;
}

export const lacksPreview = ({ kind, files }: Asset) =>
  !files.includes(kind === "image" ? "original" : "proxy");

function after(known: Preparing, { assetId, status, progress }: News): Preparing {
  if (!assetId) return known;
  const { [assetId]: _, ...others } = known;
  return status === "running" ? { ...others, [assetId]: Math.floor(progress * 1000) / 10 } : others;
}
