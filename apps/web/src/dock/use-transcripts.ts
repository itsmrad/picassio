import { type ProjectDoc, type Transcripts, wordsOf } from "@picassio/core";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import type { InferResponseType } from "hono/client";
import { useEffect, useMemo } from "react";
import { useEditorStore } from "../editor/store.ts";
import { type ApiError, api, read } from "../lib/api.ts";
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
      const known = queries.getQueryData<Job[]>(jobsKey) ?? [];
      const others = known
        .filter(({ id, assetId }) => !here.some((j) => j.id === id || j.assetId === assetId))
        .map(({ id }) => read(api.jobs[":id"].$get({ param: { id } })));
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
    missing: assetIds
      .filter((_, i) => loaded[i] === null)
      .map((assetId) => {
        const job = latest(assetId);
        return { assetId, job, active: !!job && isActive(job) };
      }),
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
      // A list asked for earlier does not know this one.
      await queries.cancelQueries({ queryKey: jobsKey });
      queries.setQueryData<Job[]>(jobsKey, (known = []) => [
        job,
        ...known.filter((k) => k.id !== job.id),
      ]);
    },
  };
}

export const AUTOMATIC = "auto";

/** What it costs to write these files down, before anything is paid. `language` can be `AUTOMATIC`. */
export function useWriteDown(
  { missing, transcribe }: Pick<ReturnType<typeof useTranscripts>, "missing" | "transcribe">,
  language: string,
) {
  const editor = useEditorStore();
  const waiting = missing.filter((m) => !m.active);
  const spoken = language === AUTOMATIC ? undefined : language;
  const estimates = useQueries({
    queries: waiting.map(({ assetId }) => ({
      queryKey: ["transcript-price", assetId, language],
      queryFn: () =>
        read(
          api.generate[":assetId"].transcript.estimate.$post({
            param: { assetId },
            json: { language: spoken },
          }),
        ),
      enabled: !!language,
      retry: false,
      // A key added in another tab changes who listens, and the price.
      refetchOnWindowFocus: "always" as const,
      refetchInterval: ({ state }: { state: { error: Error | null } }) =>
        (state.error as ApiError | null)?.code === "not_ready" && 2000,
    })),
  });
  const files = waiting.map(({ assetId }, i) => ({ assetId, ...estimates[i]! }));
  const priced = files.flatMap(({ assetId, data, error }) =>
    data && !error ? [{ assetId, ...data }] : [],
  );
  // What holds for every file is said once.
  const problems = new Set(files.map((f) => f.error?.message));
  const [problem] = problems;
  return {
    files,
    priced,
    usd: priced.reduce((sum, p) => sum + p.usd, 0),
    seconds: priced.reduce((sum, p) => sum + p.seconds, 0),
    refused: problems.size === 1 ? problem : undefined,
    asking: estimates.some((e) => e.isFetching),
    /** Says whether all of them started. */
    async start() {
      try {
        for (const { assetId } of priced) await transcribe(assetId, spoken);
        return true;
      } catch (error) {
        editor.getState().say((error as Error).message, "error");
        return false;
      }
    },
  };
}
