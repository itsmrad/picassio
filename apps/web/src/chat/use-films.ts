import { useQuery } from "@tanstack/react-query";
import { api, read } from "../lib/api.ts";
import type { Turn } from "./types.ts";

export const { setup } = api.films;
export const KEY = ["film-setup"];
/** What a person does outside, such as opening Docker, shows here without a reload. */
const [WHILE_BUILDING, WHILE_MISSING] = [1500, 5000];

/** Whether films can be made on this computer. Undefined where they are not offered, or not `wanted`. */
export function useFilms(wanted: boolean) {
  const { data } = useQuery({
    enabled: wanted,
    queryKey: KEY,
    queryFn: () => read(setup.$get()),
    refetchInterval: ({ state: { data } }) =>
      data?.offered && !data.ready && (data.building ? WHILE_BUILDING : WHILE_MISSING),
  });
  return wanted && data?.offered ? data : undefined;
}
export type Films = NonNullable<ReturnType<typeof useFilms>>;

/** The last answer ended because films could not be made: all such reasons of the server end so. */
export const waitsForFilms = (turn: Turn | undefined) =>
  !!turn?.parts.some((part) => part.type === "step" && part.why?.endsWith("Then say go on."));
