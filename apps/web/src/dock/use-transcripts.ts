import { type ProjectDoc, type Transcripts, wordsOf } from "@picassio/core";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import type { InferResponseType } from "hono/client";
import { useEffect, useMemo, useRef } from "react";
import { api, read } from "../lib/api.ts";
import { listen } from "../lib/events.ts";
import { talkingAssets } from "./transcript.ts";

type Job = InferResponseType<(typeof api.jobs)[":id"]["$get"], 200>;

const isActive = (job: Job) => job.status === "queued" || job.status === "running";

/** What is said in the project's files, and the work of writing it down. */
export function useTranscripts(projectId: string, doc: ProjectDoc) {
  const queries = useQueryClient();
  const assetIds = talkingAssets(doc);
  const key = assetIds.join();

  const answers = useQueries({
    queries: assetIds.map((id) => ({
      queryKey: ["transcript", id],
      queryFn: async () => (await read(api.assets[":id"].$get({ param: { id } }))).transcript,
      staleTime: Number.POSITIVE_INFINITY,
    })),
  });
  const loaded = answers.map((a) => a.data);
  const transcripts = useMemo<Transcripts>(
    () => new Map(assetIds.flatMap((id, i) => (loaded[i] ? [[id, wordsOf(loaded[i])]] : []))),
    // `loaded` is a new list each time, so its parts are compared instead.
    [key, ...loaded],
  );

  // Files that belong to another project send no events here, so ask while something is running.
  const started = useRef(new Set<string>());
  const jobsKey = ["jobs", projectId, "asset.transcribe"];
  const { data: jobs = [] } = useQuery({
    queryKey: jobsKey,
    queryFn: async () => {
      const here = await read(
        api.projects[":id"].jobs.$get({
          param: { id: projectId },
          query: { type: "asset.transcribe" },
        }),
      );
      const elsewhere = [...started.current].filter((id) => !here.some((job) => job.id === id));
      const others = elsewhere.map((id) => read(api.jobs[":id"].$get({ param: { id } })));
      return [...(await Promise.all(others)), ...here];
    },
    refetchInterval: (query) => (query.state.data?.some(isActive) ? 1500 : false),
  });

  const finished = jobs.filter((job) => job.status === "succeeded").map((job) => job.id);
  const finishedKey = finished.join();
  useEffect(() => {
    if (finishedKey) queries.invalidateQueries({ queryKey: ["transcript"] });
  }, [queries, finishedKey]);
  useEffect(
    () =>
      listen(projectId, {
        // The agent can write things down too.
        asset: (event) => {
          if (event.hasTranscript)
            queries.invalidateQueries({ queryKey: ["transcript", event.id as string] });
        },
      }),
    [queries, projectId],
  );

  const latest = (assetId: string) =>
    jobs
      .filter((job) => job.assetId === assetId)
      .reduce<Job | null>((a, b) => (a && a.createdAt > b.createdAt ? a : b), null);

  const written = (wanted: boolean) =>
    assetIds
      .filter((_, i) => (wanted ? loaded[i] : loaded[i] === null))
      .map((assetId) => {
        const job = latest(assetId);
        return { assetId, job, active: !!job && isActive(job) };
      });

  return {
    transcripts,
    loading: answers.some((a) => a.isPending),
    error: answers.find((a) => a.error)?.error,
    files: assetIds.map((assetId, i) => ({
      assetId,
      loading: answers[i]!.isPending,
      error: answers[i]!.error,
    })),
    /** Files nobody has written down yet, with the last attempt. */
    missing: written(false),
    /** Files whose words are known, with the last attempt. */
    known: written(true),
    /** Rejects with a message for people. */
    async stop(id: string) {
      const job = await read(api.jobs[":id"].cancel.$post({ param: { id } }));
      queries.setQueryData<Job[]>(jobsKey, (known = []) =>
        known.map((k) => (k.id === id ? job : k)),
      );
    },
    /** Starts listening to a file. Rejects with a message for people. */
    async transcribe(assetId: string, language?: string) {
      const job = await read(
        api.generate[":assetId"].transcript.$post({ param: { assetId }, json: { language } }),
      );
      started.current.add(job.id);
      queries.setQueryData<Job[]>(jobsKey, (known = []) => [
        job,
        ...known.filter((k) => k.id !== job.id),
      ]);
    },
  };
}
