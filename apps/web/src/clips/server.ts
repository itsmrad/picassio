import type { CaptionLook } from "@picassio/core";
import { type QueryClient, useQuery } from "@tanstack/react-query";
import type { Shape } from "../dock/smart-edits.tsx";
import type { Job } from "../dock/use-generated.ts";
import { isActive } from "../dock/use-smart-jobs.ts";
import { api, read } from "../lib/api.ts";

export type ClipLength = "auto" | "short" | "medium" | "long";
/** What a person chooses before clips are made. Left out, the server decides. */
export interface ClipRequest {
  assetId: string;
  aspect: Shape;
  about?: string;
  length: ClipLength;
  count?: number;
  captionStyle: CaptionLook;
  language?: string;
}

/** Each from 0 to 100. */
export interface Scores {
  hook: number;
  flow: number;
  value: number;
  share: number;
}
export interface MadeClip {
  /** Where it plays in the long video. */
  startMs: number;
  endMs: number;
  title: string;
  reason: string;
  score: number;
  scores?: Scores;
  projectId?: string;
  /** What to know about how it went. */
  note?: string;
  /** Why it did not become a project. */
  problem?: string;
}
export interface ClipsMade {
  aspect: Shape;
  clips: MadeClip[];
}

// shortcut: not checked against the server's types, use `api.smart.clips` once it has the routes
const ask = <T>(path: string, json?: object) =>
  read<T>(
    fetch(`/api/${path}`, {
      ...(json && {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(json),
      }),
    }),
  );
export const makeClips = (request: ClipRequest) => ask<Job>("smart/clips", request);
export const clipsPrice = (request: ClipRequest) =>
  ask<{ usd: number; seconds: number }>("smart/clips/estimate", request);
export const fetchLink = (url: string) =>
  ask<{ asset: { id: string } }>("assets/from-link", { url });

/** What was asked for lately, newest first. */
export const useRuns = () =>
  useQuery({ queryKey: ["clips"], queryFn: () => ask<Job[]>("smart/clips") });

const runKey = (id: string) => ["clips", id];
export const useRun = (id: string) =>
  useQuery({
    queryKey: runKey(id),
    queryFn: () => read(api.jobs[":id"].$get({ param: { id } })),
    refetchInterval: ({ state }) => !!state.data && isActive(state.data) && 1500,
  });
export async function setRun(queries: QueryClient, job: Job) {
  // An answer still on its way does not know this one.
  await queries.cancelQueries({ queryKey: runKey(job.id) });
  queries.setQueryData(runKey(job.id), job);
}

/** The long video. It can still be on its way. */
export const useVideo = (id: string | null) =>
  useQuery({
    queryKey: ["asset", id],
    queryFn: () => read(api.assets[":id"].$get({ param: { id: id! } })),
    enabled: id !== null,
    refetchInterval: ({ state }) =>
      !!state.data && !["ready", "failed"].includes(state.data.status) && 1500,
  });
export type LongVideo = NonNullable<ReturnType<typeof useVideo>["data"]>;
