import { createStore, useStore } from "zustand";
import { subscribeWithSelector } from "zustand/middleware";

export interface PlaybackState {
  /** Position in the project. Changes up to 60 times a second: subscribe outside React to follow it. */
  timeMs: number;
  playing: boolean;
  /** 1 is normal, 2 twice as fast, -1 backwards. */
  rate: number;
  /** The preview moves the time while playing. Everyone else asks for a position with `seek`. */
  seek(timeMs: number): void;
  play(rate?: number): void;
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
    rate: 1,
    seek: (timeMs) => set({ timeMs: Math.max(0, timeMs) }),
    play: (rate = 1) => set({ playing: true, rate }),
    pause: () => set({ playing: false }),
    toggle: () => set((s) => ({ playing: !s.playing, rate: 1 })),
  })),
);
export const usePlayback = <T>(select: (state: PlaybackState) => T): T =>
  useStore(playback, select);
