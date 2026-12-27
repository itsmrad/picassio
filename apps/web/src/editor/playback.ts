import { createStore, useStore } from "zustand";
import { subscribeWithSelector } from "zustand/middleware";

export interface PlaybackState {
  /** Position in the project. Changes up to 60 times a second: subscribe outside React to follow it. */
  timeMs: number;
  playing: boolean;
  /** The preview moves the time while playing. Everyone else asks for a position with `seek`. */
  seek(timeMs: number): void;
  play(): void;
  pause(): void;
  toggle(): void;
}

/**
 * One per open editor, apart from the project so that playing does not redraw panels.
 * `playback.subscribe((s) => s.timeMs, moveThePlayhead)`
 */
export const playback = createStore<PlaybackState>()(
  subscribeWithSelector((set) => ({
    timeMs: 0,
    playing: false,
    seek: (timeMs) => set({ timeMs: Math.max(0, timeMs) }),
    play: () => set({ playing: true }),
    pause: () => set({ playing: false }),
    toggle: () => set((s) => ({ playing: !s.playing })),
  })),
);
export const usePlayback = <T>(select: (state: PlaybackState) => T): T =>
  useStore(playback, select);
