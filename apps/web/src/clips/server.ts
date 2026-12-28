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
/** A part of a long video that works as a short clip. */
export interface Moment {
  /** Where it plays in the long video. */
  startMs: number;
  endMs: number;
  /** What is left out in between. */
  without?: { startMs: number; endMs: number }[];
  /** Words that were misheard, and what was said. */
  fixes?: { heard: string; write: string }[];
  title: string;
}
/** What the server needs to make a project of it. Without `without`, what was left out comes back. */
export const cutOf = ({ startMs, endMs, title, without, fixes }: Moment) => ({
  ...{ startMs, endMs, title },
  ...(without && { without }),
  ...(fixes && { fixes }),
});
export const lengthOf = ({ startMs, endMs, without = [] }: Moment) =>
  without.reduce((ms, gone) => ms - (gone.endMs - gone.startMs), endMs - startMs);

export interface MadeClip extends Moment {
  /** How long its project plays, once the pauses are out. */
  lengthMs?: number;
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

export const makeClips = (json: ClipRequest) => read(api.smart.clips.$post({ json }));
export const clipsPrice = (json: ClipRequest) => read(api.smart.clips.estimate.$post({ json }));

/** What was asked for lately, newest first. */
export const useRuns = () =>
  useQuery({ queryKey: ["clips"], queryFn: () => read(api.smart.clips.$get()) });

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
