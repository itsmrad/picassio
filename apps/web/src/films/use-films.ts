import type { OpInput } from "@picassio/core";
import { type QueryClient, useQuery, useQueryClient } from "@tanstack/react-query";
import type { InferResponseType } from "hono/client";
import { useEffect } from "react";
import { useAssets } from "../dock/assets.ts";
import { type Editor, useEditor, useEditorStore } from "../editor/store.ts";
import { api, read } from "../lib/api.ts";
import { listen } from "../lib/events.ts";
import { readAgain } from "../lib/queries.ts";

const film = api.projects[":id"].films;
const shotPath = film[":filmId"].shots[":shotId"];
export type Film = InferResponseType<typeof film.$get, 200>[number];
export type Shot = Film["shots"][number];
/** Where a shot is. */
export interface ShotAt {
  projectId: string;
  filmId: string;
  shotId: string;
}
const keyOf = (projectId: string) => ["films", projectId];
const paramOf = ({ projectId, filmId, shotId }: ShotAt) => ({ id: projectId, filmId, shotId });

/** The films of the project with their shots, the newest first. */
export function useFilms(): Film[] {
  const projectId = useEditor((s) => s.projectId);
  const { data } = useQuery({
    queryKey: keyOf(projectId),
    queryFn: () => read(film.$get({ param: { id: projectId } })),
  });
  return data ?? [];
}

/** Keeps them right while the project is open. */
export function useFilmNews() {
  const projectId = useEditor((s) => s.projectId);
  const revision = useEditor((s) => s.revision);
  const queries = useQueryClient();
  useEffect(() => {
    const again = () => void readAgain(queries, keyOf(projectId));
    return listen(projectId, { films: again }, again);
  }, [projectId, queries]);
  // Which version of a shot counts is what the timeline shows, so an undo changes it too.
  useEffect(() => {
    if (queries.getQueryData<Film[]>(keyOf(projectId))?.length)
      void readAgain(queries, keyOf(projectId));
  }, [revision, projectId, queries]);
}

/** The address of a page that plays the shot. */
export const addressOf = async (at: ShotAt) =>
  (await read(shotPath.play.$post({ param: paramOf(at) }))).url;

export type Change = Partial<Parameters<typeof shotPath.change.$post>[0]["json"]>;
let lastChange: Promise<unknown> = Promise.resolve();

/** Saves other words or colours. One after the other, because each is a change to the last one. */
export function changeShot(queries: QueryClient, at: ShotAt, change: Change): Promise<void> {
  const next = lastChange.then(async () => {
    const films = queries.getQueryData<Film[]>(keyOf(at.projectId));
    const shot = films
      ?.find(({ id }) => id === at.filmId)
      ?.shots.find(({ id }) => id === at.shotId);
    if (!shot?.hash) return;
    const json = { hash: shot.hash, words: [], colours: [], ...change };
    try {
      await read(shotPath.change.$post({ param: paramOf(at), json }));
    } finally {
      await readAgain(queries, keyOf(at.projectId));
    }
  });
  lastChange = next.catch(() => {});
  return next;
}

/** Films the shot as it is now. It takes its place on the timeline when it is ready. */
export async function filmShot(queries: QueryClient, at: ShotAt) {
  const { assetId } = await read(shotPath.film.$post({ param: paramOf(at) }));
  const waiting = waitingIn(at.projectId);
  waiting.write({ ...waiting.read(), [assetId]: at });
  await Promise.all([
    readAgain(queries, keyOf(at.projectId)),
    readAgain(queries, ["assets", at.projectId]),
  ]);
}

/** Shots that are being filmed for this window. Kept through a reload. */
const waitingIn = (projectId: string) => {
  const key = `picassio.filming.${projectId}`;
  return {
    read: () => JSON.parse(sessionStorage.getItem(key) ?? "{}") as Record<string, ShotAt>,
    write: (shots: Record<string, ShotAt>) => sessionStorage.setItem(key, JSON.stringify(shots)),
  };
};

/** The server finds the place on the timeline as it was saved, so nothing may still be on its way. */
const saved = (editor: Editor) =>
  new Promise<void>((resolve) => {
    if (editor.getState().status === "saved") return resolve();
    const stop = editor.subscribe(({ status }) => {
      if (status !== "saved") return;
      stop();
      resolve();
    });
  });
let lastPlaced: Promise<unknown> = Promise.resolve();

/**
 * Shows this version of a shot on the timeline. It is an edit of the person's own, so undo takes it back.
 * `back` also gives up changes that were not filmed.
 */
export function useVersions() {
  const editor = useEditorStore();
  const queries = useQueryClient();
  return (at: ShotAt, assetId: string, label: string, back = false): Promise<boolean> => {
    const next = lastPlaced.then(async () => {
      await saved(editor);
      const json = { assetId, back };
      const { ops } = await read(shotPath.place.$post({ param: paramOf(at), json }));
      const isDone = !ops.length || editor.getState().commit(label, ops as OpInput[]);
      await saved(editor);
      await readAgain(queries, keyOf(at.projectId));
      return isDone;
    });
    lastPlaced = next.catch(() => {});
    return next;
  };
}

/** Works for as long as the project is open. */
export function usePlacingShots(projectId: string) {
  const editor = useEditorStore();
  const show = useVersions();
  const { data: assets } = useAssets(projectId);

  useEffect(() => {
    const waiting = waitingIn(projectId);
    for (const [assetId, at] of Object.entries(waiting.read())) {
      const asset = assets?.find(({ id }) => id === assetId);
      if (asset?.status !== "ready" && asset?.status !== "failed") continue;
      const { [assetId]: _, ...rest } = waiting.read();
      waiting.write(rest);
      const { say } = editor.getState();
      const sorry = (text?: string | null) =>
        say(text || "The shot could not be filmed. Try again.", "error");
      if (asset.status === "failed") sorry(asset.error);
      else
        show(at, assetId, "Film a shot").then(
          (isDone) => isDone && say("The new shot is on the timeline."),
          (error: Error) => sorry(error.message),
        );
    }
  }, [assets, editor, projectId]);
}
