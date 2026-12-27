import { useStore } from "zustand";
import { persist, subscribeWithSelector } from "zustand/middleware";
import { createStore } from "zustand/vanilla";

/** How the preview plays and what it draws over the picture. Not part of the project. */
interface PreviewOptions {
  /** Start again at the end, or at the end of the range. */
  loop: boolean;
  /** Part of the timeline to play again and again. */
  range: { startMs: number; endMs: number } | null;
  /** Lines around the area that social apps leave uncovered. */
  guides: boolean;
}

export const options = createStore<PreviewOptions>()(
  subscribeWithSelector(
    persist((): PreviewOptions => ({ loop: false, range: null, guides: false }), {
      name: "picassio.preview",
      partialize: ({ guides }) => ({ guides }) as PreviewOptions,
    }),
  ),
);
export const useOptions = <T>(select: (state: PreviewOptions) => T): T => useStore(options, select);

/** What the player is waiting for, for the screen. */
export const status = createStore<{ waiting: boolean }>()(() => ({ waiting: false }));
export const useStatus = <T>(select: (state: { waiting: boolean }) => T): T =>
  useStore(status, select);
