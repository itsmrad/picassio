import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { api, read } from "../lib/api.ts";
import { listen } from "../lib/events.ts";

/** By asset: how many percent of its previews are made, or why they could not be made. */
export type Preparing = Readonly<Record<string, number | string>>;
const NOTHING: Preparing = {};

interface News {
  assetId?: string | null;
  status: string;
  progress: number;
  error?: string | null;
}

const after = (known: Preparing, { assetId, status, progress, error }: News): Preparing => {
  if (!assetId) return known;
  const { [assetId]: _, ...others } = known;
  if (status === "running") return { ...others, [assetId]: Math.floor(progress * 100) };
  return status === "failed" && error ? { ...others, [assetId]: error } : others;
};

export function usePreparing(projectId: string): Preparing {
  const queries = useQueryClient();
  const { data = NOTHING } = useQuery({
    queryKey: ["preparing", projectId],
    queryFn: async () => {
      const query = { type: "asset.ingest" };
      const jobs = await read(api.projects[":id"].jobs.$get({ param: { id: projectId }, query }));
      return jobs.reduceRight(after, NOTHING);
    },
  });
  useEffect(() => {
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
  }, [queries, projectId]);
  return data;
}
