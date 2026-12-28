import { queryOptions, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import type { InferResponseType } from "hono/client";
import { useEffect } from "react";
import { ApiError, api, read } from "../lib/api.ts";
import { listen } from "../lib/events.ts";
import { readAgain } from "../lib/queries.ts";
import type { FieldInfo, Values } from "./fields.ts";

const one = api.styles[":id"];
const example = one.examples[":exampleId"];
export type Style = Omit<InferResponseType<typeof one.$get, 200>, "values"> & { values: Values };
export type Example = Style["examples"][number];
export type Analysis = NonNullable<InferResponseType<typeof example.$get, 200>["analysis"]>;
/** A style's change: values the person sets, and fields that should follow the videos again. */
export type Change = { name?: string; chosen?: Values; release?: string[] };

export const useStyles = () =>
  useQuery({ queryKey: ["styles"], queryFn: () => read(api.styles.$get()) });

/** Styles to start from. */
export const usePresets = () =>
  useQuery({
    queryKey: ["style-presets"],
    queryFn: async () => (await read(api.styles.presets.$get())) as unknown as Preset[],
    staleTime: Number.POSITIVE_INFINITY,
  });
interface Preset {
  id: string;
  name: string;
  about: string;
  values: Values;
  parts: Style["parts"];
}

/** Stands in the address for the id of a style that has no videos and values yet. */
export const NEW_STYLE = "new";
export const isSaved = (id: string) => id.startsWith("sty_");

/** What the page of a style shows before it is saved: an empty one, or a ready-made one. */
export function draftOf(id: string, presets: Preset[] = []): Style | null {
  const preset = presets.find((p) => p.id === id);
  if (!preset && id !== NEW_STYLE) return null;
  const { name, values, parts } = preset ?? { name: "My style", values: {}, parts: [] };
  return {
    ...{ id, name, values, parts, preset: preset?.id ?? null },
    ...{ measured: {}, chosen: {}, examples: [], createdAt: "", updatedAt: "" },
  };
}

export const useFieldList = () =>
  useQuery({
    queryKey: ["style-fields"],
    queryFn: async () => (await read(api.styles.fields.$get())) as unknown as FieldInfo[],
    staleTime: Number.POSITIVE_INFINITY,
  });

/** One style, kept up to date while its videos are watched. */
export function useStyle(id: string) {
  const queries = useQueryClient();
  useEffect(() => {
    const refresh = () => void readAgain(queries, ["style", id]);
    return listen(
      null,
      {
        style: (event) => event.id === id && refresh(),
        job(event) {
          if (event.type === "style.example" || queries.getQueryData(["job", event.id])) {
            queries.setQueryData(["job", event.id], event);
          }
          if (["running", "succeeded", "failed", "cancelled"].includes(event.status as string)) {
            const known = queries.getQueryData<Style>(["style", id]);
            const waits = known?.examples.find((e) => e.jobId === event.id);
            if (waits && (event.status !== "running" || waits.status === "waiting")) refresh();
          }
        },
      },
      refresh,
    );
  }, [queries, id]);
  return useQuery({
    queryKey: ["style", id],
    enabled: isSaved(id),
    queryFn: async () => (await read(one.$get({ param: { id } }))) as Style,
  });
}

export const useJob = (id: string) =>
  useQuery({
    queryKey: ["job", id],
    enabled: !!id,
    queryFn: async () => {
      const job = await read(api.jobs[":id"].$get({ param: { id } }));
      const { status, progress, message, error } = job;
      return { status, progress, message, error };
    },
  });

export const analysisOf = (styleId: string, video?: Example) =>
  queryOptions({
    queryKey: ["style-example", video?.id, video?.canRetry, video?.hasRecipe],
    enabled: video?.status === "ready",
    queryFn: () => read(example.$get({ param: { id: styleId, exampleId: video!.id } })),
    staleTime: Number.POSITIVE_INFINITY,
  });

/** The shots and small pictures of each video that has been watched. */
export function useAnalyses(style: Pick<Style, "id" | "examples">): Map<string, Analysis> {
  return useQueries({
    queries: style.examples.filter((e) => e.status === "ready").map((e) => analysisOf(style.id, e)),
    combine: (results) =>
      new Map(results.flatMap(({ data }) => (data?.analysis ? [[data.id, data.analysis]] : []))),
  });
}

/** Does some work with the id of a style, which is saved first when it is not yet. */
export type Saved = <T>(work: (id: string) => Promise<T>) => Promise<T>;
export const createStyle = (json: { name: string; preset?: string }) =>
  read(api.styles.$post({ json }));
export const changeStyle = (id: string, json: Change) => read(one.$patch({ param: { id }, json }));
export const removeStyle = (id: string) => read(one.$delete({ param: { id } }));

export type Part = Style["parts"][number]["part"];
/** What an edit did for one part. `why` is said when it was left alone, `done` when it was changed. */
export interface PartReport {
  part: Part;
  name: string;
  result: "closer" | "changed" | "same" | "left";
  why: string | null;
  done: string | null;
}
interface Applied {
  changes: number;
  parts: PartReport[];
  notes: string[];
}
type Job = InferResponseType<(typeof api.jobs)[":id"]["$get"], 200>;

export const applyStyle = (id: string, projectId: string, parts: Part[]) =>
  read(one.apply.$post({ param: { id }, json: { projectId, parts } }));
export const undoApply = (projectId: string, jobId: string) =>
  read(api.projects[":id"].undo.$post({ param: { id: projectId }, json: { groupId: jobId } }));
export const stopJob = async (id: string) => {
  await read(api.jobs[":id"].cancel.$post({ param: { id } }));
};

const applyJob = (jobId: string | undefined) =>
  queryOptions({
    queryKey: ["style-apply", jobId],
    queryFn: async () => {
      const job = await read(api.jobs[":id"].$get({ param: { id: jobId! } }));
      return job as Omit<Job, "result"> & { result: Applied | null };
    },
  });

/** The same work after its dialog was closed. Asks now and then, on any page. */
export const useApplyEnd = (jobId: string) =>
  useQuery({ ...applyJob(jobId), staleTime: 0, refetchInterval: 3000 });

/** The work of `applyStyle`, kept up to date. Its news comes with the project's. */
export function useApply(work: { jobId: string; projectId: string } | null) {
  const queries = useQueryClient();
  const { jobId, projectId } = work ?? {};
  useEffect(() => {
    if (!jobId || !projectId) return;
    const key = applyJob(jobId).queryKey;
    return listen(
      projectId,
      {
        job(event) {
          if (event.id !== jobId) return;
          // An older answer still on its way would hide the end, and no more news follows it.
          if (event.status !== "queued" && event.status !== "running")
            return void readAgain(queries, key);
          queries.setQueryData(key, (known) => known && { ...known, ...(event as object) });
        },
      },
      () => void readAgain(queries, key),
    );
  }, [queries, jobId, projectId]);
  return useQuery({
    ...applyJob(jobId),
    enabled: !!jobId,
    // The news may be cut off too, so nothing else would say how it went.
    refetchInterval: ({ state }) =>
      (state.errorUpdateCount && !state.data) || state.error ? 5000 : false,
  });
}

export const addExample = (
  id: string,
  from: ({ assetId: string } | { url: string }) & { recipe?: boolean },
) => read(one.examples.$post({ param: { id }, json: from }));
export const retryExample = (id: string, exampleId: string) =>
  read(example.retry.$post({ param: { id, exampleId } }));
export const removeExample = (id: string, exampleId: string) =>
  read(example.$delete({ param: { id, exampleId } }));

// shortcut: a reload ends the upload. Use the library's uploader once it accepts references.
/** Sends a video to learn from. It stays out of the library, and is deleted after it is watched. */
export async function uploadReference(
  file: File,
  onSent: (part: number) => void,
  signal: AbortSignal,
) {
  const { asset, partBytes } = await read(
    api.assets.$post({
      json: { name: file.name, mime: file.type, sizeBytes: file.size, reference: true },
    }),
  );
  for (let sent = 0, tries = 0; sent < file.size; ) {
    const response = await fetch(`/api/assets/${asset.id}/upload?offset=${sent}`, {
      method: "PUT",
      body: file.slice(sent, sent + partBytes),
      signal,
    }).catch(() => null);
    if (signal.aborted) {
      await read(api.assets[":id"].$delete({ param: { id: asset.id } })).catch(() => {});
      return null;
    }
    if (response?.ok) {
      sent += Math.min(partBytes, file.size - sent);
      tries = 0;
      onSent(sent / file.size);
      continue;
    }
    if ((response && response.status < 500) || ++tries > 5) {
      throw new ApiError(response?.status ?? 0, "upload", "The upload stopped. Add it again.");
    }
    await new Promise((done) => setTimeout(done, 1000 * tries));
    sent = (await read(api.assets[":id"].upload.$get({ param: { id: asset.id } }))).received;
  }
  await read(api.assets[":id"].upload.finish.$post({ param: { id: asset.id } }));
  return asset.id;
}
