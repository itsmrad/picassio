import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { InferResponseType } from "hono/client";
import { useEffect } from "react";
import { api, read } from "../lib/api.ts";
import { listen } from "../lib/events.ts";
import { dropOldAnswer, readAgain } from "../lib/queries.ts";

/** Work that people wait for: where it is, how long it still takes, and what there is to see. */
export type Making = Pick<
  InferResponseType<(typeof api.jobs)[":id"]["$get"], 200>,
  "id" | "type" | "status" | "progress" | "message" | "error" | "result" | "leftMs" | "assetId"
>;

const NOTHING: Making[] = [];
const keyOf = (projectId: string) => ["making", projectId];

/**
 * The work of this person in a project that goes on, the newest first. What has just ended stays in
 * the list with its last status. Everything that shows progress reads it from here.
 */
export function useMakings(projectId: string): Making[] {
  const { data = NOTHING } = useQuery({
    queryKey: keyOf(projectId),
    queryFn: async (): Promise<Making[]> =>
      read(
        api.projects[":id"].jobs.$get({ param: { id: projectId }, query: { unfinished: "true" } }),
      ),
  });
  return data;
}

/** Keeps the list right. Once for each open project. */
export function useMakingEvents(projectId: string) {
  const queries = useQueryClient();
  useEffect(() => {
    const queryKey = keyOf(projectId);
    return listen(
      projectId,
      {
        job: (event) => {
          const news = event as unknown as Making;
          queries.setQueryData<Making[]>(queryKey, (known) => withNews(known ?? NOTHING, news));
          if (!isGoing(news)) dropOldAnswer(queries, queryKey);
        },
      },
      () => void readAgain(queries, queryKey),
    );
  }, [queries, projectId]);
}

/** News of progress have only what changed. */
export function withNews(known: Making[], news: Making): Making[] {
  if (known.some(({ id }) => id === news.id))
    return known.map((one) => (one.id === news.id ? { ...one, ...news } : one));
  return [{ ...EMPTY, ...news }, ...known];
}
const EMPTY = {
  progress: 0,
  message: null,
  error: null,
  result: null,
  leftMs: null,
  assetId: null,
};

export const isGoing = ({ status }: Pick<Making, "status">) =>
  status === "queued" || status === "running";
export const isFilm = ({ type }: Pick<Making, "type">) => type === "scene.film";
export const isAnswer = ({ type }: Pick<Making, "type">) => type === "chat.turn";

/** What has a line of its own. The rest has its own place, or is over before anyone reads of it. */
export const hasLine = (one: Making) =>
  isFilm(one) ||
  one.type.startsWith("generate") ||
  one.type === "asset.link" ||
  (one.type === "asset.ingest" && one.leftMs !== null);

/** Goes on, and the film first. */
export const linesOf = (all: Making[]) =>
  all
    .filter((one) => isGoing(one) && hasLine(one))
    .sort((a, b) => Number(isFilm(b)) - Number(isFilm(a)));

/** What to show where there is room for one: what is made, or else the answer that prepares it. */
export const mainOf = (all: Making[]) =>
  linesOf(all)[0] ?? all.find((one) => isAnswer(one) && isGoing(one));

/** The work on one answer. Other chats of the project can have answers on their way too. */
export const answerOf = (all: Making[], { jobId }: { jobId: string | null }) =>
  all.find((one) => one.id === jobId && isGoing(one));

/** Whether nobody has to wait any more: the film is there, or nothing else is being made. */
export const endsWait = (ended: Making, all: Making[]) => isFilm(ended) || !mainOf(all);

/** "Filming a quick draft". */
export const stepOf = (one: Pick<Making, "type" | "status" | "message">) =>
  one.status === "queued"
    ? "Waiting for its turn"
    : (one.message ?? (isAnswer(one) ? "Reading your project" : "Getting ready"));

const MINUTE = 60_000;
/** "about 4 minutes left", or null when nobody knows. */
export function leftOf(leftMs: number | null | undefined): string | null {
  if (!leftMs) return null;
  if (leftMs < MINUTE) return "less than a minute left";
  const minutes = Math.ceil(leftMs / MINUTE);
  if (minutes < 60) return `about ${minutes} minutes left`;
  const hours = Math.round(minutes / 60);
  return `about ${hours} ${hours === 1 ? "hour" : "hours"} left`;
}

/** An answer in the chat has no measure as a whole, and services outside do not say how far they are. */
const isMeasured = (one: Pick<Making, "type">) => !isAnswer(one) && one.type !== "generate";

/** "40%, about 4 minutes left". */
export const howFar = (one: Pick<Making, "type" | "status" | "progress" | "leftMs">) =>
  [
    isMeasured(one) && one.status === "running" && `${Math.floor(one.progress * 100)}%`,
    leftOf(one.leftMs),
  ]
    .filter(Boolean)
    .join(", ");

/** The pictures that an answer has looked at so far. */
export const stillsOf = ({ result }: Pick<Making, "result">): string[] =>
  Array.isArray(result?.stills) ? (result.stills as string[]) : [];

/** Where in the film the shot begins that is being drawn. */
export const shotOf = ({ result }: Pick<Making, "result">): number =>
  typeof result?.atMs === "number" ? result.atMs : 0;

export const stillUrl = (projectId: string, still: string) =>
  `/api/projects/${projectId}/stills/${still}`;

/** The picture of the shot at a moment of a film that is not there yet. */
export const stillAt = <S extends { atMs: number }>(
  stills: S[] | undefined,
  ms: number,
): S | undefined => stills?.findLast(({ atMs }) => atMs <= ms) ?? stills?.[0];
