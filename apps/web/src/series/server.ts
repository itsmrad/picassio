import { UNTITLED } from "@picassio/core/ids";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { InferResponseType } from "hono/client";
import { api, read } from "../lib/api.ts";
import { LIST } from "../pages/project-list.ts";
import { toast } from "../ui/toast.tsx";

const ofProject = api.projects[":id"].series;
const one = api.series[":id"];
type SeriesList = InferResponseType<typeof ofProject.$get, 200>;
export type Series = SeriesList["series"][number];
export type Episode = Series["episodes"][number];

/** Below the list of projects, so that whatever makes that one old makes these old too. */
const keyOf = (projectId: string) => [...LIST, projectId, "series"];

export const useSeriesOf = (projectId: string) =>
  useQuery({
    queryKey: keyOf(projectId),
    queryFn: () => read(ofProject.$get({ param: { id: projectId } })),
  });

export const useOneSeries = (id: string | null) =>
  useQuery({
    queryKey: [...LIST, "one-series", id],
    queryFn: () => read(one.$get({ param: { id: id! } })),
    enabled: !!id,
  });

/** The page with the series of a project. With an episode, it opens where that is. */
export const seriesPath = (projectId: string, episodeId?: string) =>
  `/project/${projectId}/series${episodeId ? `#${episodeId}` : ""}`;

export const nameOf = ({ name }: Pick<Episode, "name">) =>
  name === UNTITLED ? "Untitled episode" : name;

/** "episode 2", or "season 1, episode 2" when there are several seasons. */
export const placeOf = ({ season, episodeNo }: Episode, all: Episode[]) =>
  `${all.some((other) => other.season !== season) ? `season ${season}, ` : ""}episode ${episodeNo}`;

export function seasonsOf(episodes: Episode[]) {
  const seasons = new Map<number, Episode[]>();
  for (const episode of episodes)
    seasons.set(episode.season, [...(seasons.get(episode.season) ?? []), episode]);
  return [...seasons].map(([season, episodes]) => ({ season, episodes }));
}

export interface Move {
  episode: Episode;
  season: number;
  /** The one that comes after it, or null for the end of the season. */
  before: string | null;
}

/**
 * The episodes as they will be, until the server says so. The numbers of a season stay the ones it
 * has, because those that are missing may belong to episodes in the bin.
 */
export function moved(episodes: Episode[], { episode, season, before }: Move): Episode[] {
  const others = episodes.filter((one) => one.id !== episode.id);
  const at = others.findIndex((one) => one.id === before);
  const later = others.findIndex((one) => one.season > season);
  const end = later < 0 ? others.length : later;
  const order = others.toSpliced(at < 0 ? end : at, 0, { ...episode, season });
  return seasonsOf(order).flatMap(({ season, episodes: now }) => {
    const numbers = episodes.filter((one) => one.season === season).map((one) => one.episodeNo);
    return now.map((one, i) => ({
      ...one,
      episodeNo: numbers[i] ?? (numbers.at(-1) ?? 0) + i - numbers.length + 1,
    }));
  });
}

const complain = (error: Error) => toast(error.message, { kind: "error" });

/** Changes to series and their episodes. Each resolves to whether it worked. */
export function useSeriesActions() {
  const queries = useQueryClient();
  const act = async (request: () => Promise<unknown>) => {
    const worked = await request().then(
      () => true,
      (error) => {
        complain(error);
        return false;
      },
    );
    await queries.cancelQueries({ queryKey: LIST });
    const refreshed = queries.invalidateQueries({ queryKey: LIST });
    // Not waited for: without a connection it would only end when that is back.
    if (worked) await refreshed;
    return worked;
  };
  const param = (id: string) => ({ param: { id } });
  const project = api.projects[":id"];
  const restore = (id: string) => act(() => read(one.restore.$post(param(id))));
  const restoreEpisode = (id: string) => act(() => read(project.restore.$post(param(id))));
  const binned = (name: string, undo: () => void) =>
    toast(`"${name}" is in the bin.`, { action: { label: "Undo", run: undo } });
  return {
    restore,
    create: (projectId: string, name: string) =>
      act(() => read(ofProject.$post({ ...param(projectId), json: { name } }))),
    rename: ({ id }: Series, name: string) =>
      act(() => read(one.$patch({ ...param(id), json: { name } }))),
    remove: async ({ id, name }: Series) => {
      const worked = await act(() => read(one.$delete(param(id))));
      if (worked) binned(name, () => void restore(id));
      return worked;
    },
    renameEpisode: ({ id }: Episode, name: string) =>
      act(() => read(project.$patch({ ...param(id), json: { name } }))),
    removeEpisode: async (episode: Episode) => {
      const worked = await act(() => read(project.$delete(param(episode.id))));
      if (worked) binned(nameOf(episode), () => void restoreEpisode(episode.id));
      return worked;
    },
  };
}

/** Adds an empty episode. Resolves once the list has it. */
export function useAddEpisode(seriesId: string) {
  const queries = useQueryClient();
  return useMutation({
    mutationFn: async (season?: number) => {
      const made = await read(one.episodes.$post({ param: { id: seriesId }, json: { season } }));
      await queries.cancelQueries({ queryKey: LIST });
      await queries.invalidateQueries({ queryKey: LIST });
      return made;
    },
    onError: complain,
  });
}

/** Moves an episode. The list changes at once, and moves are sent one after the other. */
export function useMoveEpisode(projectId: string, seriesId: string) {
  const queries = useQueryClient();
  const queryKey = keyOf(projectId);
  const mutationKey = ["move", seriesId];
  return useMutation({
    mutationKey,
    scope: { id: `move ${seriesId}` },
    onMutate: async (move: Move) => {
      await queries.cancelQueries({ queryKey: LIST });
      queries.setQueryData<SeriesList>(
        queryKey,
        (list) =>
          list && {
            ...list,
            series: list.series.map((one) =>
              one.id === seriesId ? { ...one, episodes: moved(one.episodes, move) } : one,
            ),
          },
      );
    },
    mutationFn: ({ episode, season, before }: Move) =>
      read(
        one.episodes[":episodeId"].move.$post({
          param: { id: seriesId, episodeId: episode.id },
          json: { season, before },
        }),
      ),
    onError: complain,
    onSettled: () => {
      // An answer from between two moves would put the second one back for a moment.
      if (queries.isMutating({ mutationKey }) > 1) return;
      void queries.invalidateQueries({ queryKey: LIST });
    },
  });
}
