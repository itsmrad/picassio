import { type ProjectDoc, type Transcripts, wordsOf } from "@picassio/core";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import type { InferResponseType } from "hono/client";
import { useEffect, useMemo } from "react";
import { useEditorStore } from "../editor/store.ts";
import { type ApiError, api, read } from "../lib/api.ts";
import { listen } from "../lib/events.ts";
import { AUTOMATIC } from "./languages.ts";
import { talkingAssets } from "./transcript.ts";

type Job = InferResponseType<(typeof api.jobs)[":id"]["$get"], 200>;

const isActive = (job: Job) => job.status === "queued" || job.status === "running";

const query = { type: "asset.transcribe" };
const listOf = (projectId: string) => ["jobs", projectId, query.type];

/** What is said in the project's files, and the work of writing it down. */
export function useTranscripts(projectId: string, doc: ProjectDoc) {
  const queries = useQueryClient();
  const jobsKey = listOf(projectId);
  return useSaid(projectId, talkingAssets(doc), jobsKey, async () => {
    const here = await read(api.projects[":id"].jobs.$get({ param: { id: projectId }, query }));
    // A file of another project has its job there.
    const known = queries.getQueryData<Job[]>(jobsKey) ?? [];
    const elsewhere = known.filter(({ id }) => !here.some((job) => job.id === id));
    const others = elsewhere.map((job) =>
      isActive(job) ? read(api.jobs[":id"].$get({ param: { id: job.id } })) : job,
    );
    return [...(await Promise.all(others)), ...here];
  });
}

/**
 * The same for one file, which may belong to another project or to none. Looks again each time it is
 * shown, so that nobody pays for words that arrived meanwhile.
 */
export function useTranscriptOf(projectId: string, assetId: string) {
  const readJobs = () => read(api.assets[":id"].jobs.$get({ param: { id: assetId }, query }));
  return useSaid(projectId, [assetId], ["asset-jobs", assetId, query.type], readJobs, true);
}

function useSaid(
  projectId: string,
  assetIds: string[],
  jobsKey: string[],
  readJobs: () => Promise<Job[]>,
  fresh = false,
) {
  const queries = useQueryClient();
  const key = assetIds.join();

  const answers = useQueries({
    queries: assetIds.map((id) => ({
      queryKey: ["transcript", id],
      queryFn: async () => (await read(api.assets[":id"].$get({ param: { id } }))).transcript,
      staleTime: Number.POSITIVE_INFINITY,
      refetchOnMount: fresh ? ("always" as const) : true,
    })),
  });
  const loaded = answers.map((a) => a.data);
  const transcripts = useMemo<Transcripts>(
    () => new Map(assetIds.flatMap((id, i) => (loaded[i] ? [[id, wordsOf(loaded[i])]] : []))),
    // `loaded` is a new list each time, so its parts are compared instead.
    [key, ...loaded],
  );

  // Files that belong to another project send no events here, so ask while something is running.
  const {
    data: jobs = [],
    isPending,
    error: unread,
  } = useQuery({
    queryKey: jobsKey,
    queryFn: readJobs,
    refetchOnMount: fresh ? "always" : true,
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
    loading:
      answers.some((a) => a.isPending || (fresh && !a.data && a.isFetching)) ||
      (fresh && isPending),
    error: answers.find((a) => a.error)?.error ?? (fresh && isPending ? unread : undefined),
    refetch: () =>
      Promise.all(
        [["transcript"], jobsKey].map((queryKey) => queries.refetchQueries({ queryKey })),
      ),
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
      // Captions follows it in the project's list, also for a file of another project.
      for (const queryKey of fresh ? [jobsKey, listOf(projectId)] : [jobsKey]) {
        // An answer still on its way does not know this one.
        await queries.cancelQueries({ queryKey });
        queries.setQueryData<Job[]>(queryKey, (known = []) => [
          job,
          ...known.filter((k) => k.id !== job.id),
        ]);
        // The list may not have been read yet, and then this is not all of it.
        queries.invalidateQueries({ queryKey });
      }
    },
  };
}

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
      let all = true;
      for (const { assetId } of priced) {
        try {
          await transcribe(assetId, spoken);
        } catch (error) {
          all = false;
          editor.getState().say((error as Error).message, "error");
          // Somebody else may be writing down this file, and not the next one.
          if ((error as ApiError).code !== "already_running") break;
        }
      }
      return all;
    },
  };
}
