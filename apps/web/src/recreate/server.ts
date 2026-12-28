import type { Recipe } from "@picassio/server/recipe";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { read } from "../lib/api.ts";
import type { First, Mine, Recreation } from "./recipe.ts";

/** The only file that knows how the server spells recreations. */

// shortcut: written by hand until the routes are in main, then `api.recreations` types them.
const ask = <T>(path: string, method = "GET", json?: unknown): Promise<T> =>
  read<T>(
    fetch(`/api/recreations${path}`, {
      method,
      ...(json !== undefined && {
        headers: { "content-type": "application/json" },
        body: JSON.stringify(json),
      }),
    }),
  );

export const useRecreations = () =>
  useQuery({
    queryKey: ["recreations"],
    queryFn: () => ask<Pick<Recreation, "id" | "name" | "status" | "updatedAt">[]>(""),
  });

const keyOf = (id: string) => ["recreation", id];
export const useRecreation = (id: string) =>
  useQuery({
    queryKey: keyOf(id),
    queryFn: () => ask<Recreation>(`/${id}`),
    refetchInterval: ({ state }) => (state.data?.status === "reading" ? 1000 : false),
  });

/** Shows a change at once. The server's answer takes its place, also when it refuses. */
export function useChange(id: string) {
  const queries = useQueryClient();
  return async (change: { recipe?: Recipe; mine?: Mine }) => {
    queries.setQueryData<Recreation>(keyOf(id), (old) => old && { ...old, ...change });
    try {
      queries.setQueryData(keyOf(id), await ask<Recreation>(`/${id}`, "PATCH", change));
    } catch (error) {
      await queries.invalidateQueries({ queryKey: keyOf(id) });
      throw error;
    }
  };
}

export const addVideo = (from: { url: string } | { assetId: string }) =>
  ask<{ id: string }>("", "POST", from);
export const readAgain = (id: string) => ask<Recreation>(`/${id}/retry`, "POST", {});
export const make = (id: string, json: { first: First; budgetUsd: number }) =>
  ask<{ projectId: string }>(`/${id}/make`, "POST", json);
export const pictureOf = (id: string, shotId: string) => `/api/recreations/${id}/shots/${shotId}`;
