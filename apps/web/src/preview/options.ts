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
  /** Screen pixels for each project pixel. `null` fits the picture to the space. */
  zoom: number | null;
  /** The only track to hear, without muting the others in the project. */
  solo: string | null;
  /** The clip in which a colour is being pointed at. It then shows alone, as it was filmed. */
  picking: string | null;
}

/** What starts afresh with every project. */
const FRESH = { loop: false, range: null, zoom: null, solo: null, picking: null };

export const options = createStore<PreviewOptions>()(
  subscribeWithSelector(
    persist((): PreviewOptions => ({ ...FRESH, guides: false }), {
      name: "picassio.preview",
      partialize: ({ guides }) => ({ guides }) as PreviewOptions,
    }),
  ),
);
export const useOptions = <T>(select: (state: PreviewOptions) => T): T => useStore(options, select);

export const startAfresh = () => options.setState(FRESH);

/** What the screen says about the player. */
interface PlayerStatus {
  waiting: boolean;
  /** Why a clip at the playhead cannot be shown or heard. */
  problem: string | null;
}
export const status = createStore<PlayerStatus>()(() => ({ waiting: false, problem: null }));
export const useStatus = <T>(select: (state: PlayerStatus) => T): T => useStore(status, select);
