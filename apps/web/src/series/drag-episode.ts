import { type PointerEvent, useRef, useState } from "react";
import type { Episode, Move } from "./server.ts";

const START_PX = 4;
/** So near the edge of the page, the list scrolls under the pointer. */
const EDGE_PX = 56;
const SCROLL_PX = 12;

export type Place = Pick<Move, "season" | "before">;

/** Where an episode would go if it was let go here, by the rows that are on the page. */
function placeAt(list: HTMLElement, y: number, moving: string): Place | null {
  const seasons = [...list.querySelectorAll<HTMLElement>("[data-season]")];
  const under = seasons.find((one) => one.getBoundingClientRect().bottom > y) ?? seasons.at(-1);
  if (!under) return null;
  const rows = [...under.querySelectorAll<HTMLElement>("[data-episode]")];
  const next = rows.find((row) => {
    const { top, height } = row.getBoundingClientRect();
    return row.dataset.episode !== moving && top + height / 2 > y;
  });
  return { season: Number(under.dataset.season), before: next?.dataset.episode ?? null };
}

/** Moves an episode with the pointer, by its handle. Escape puts it back. */
export function useEpisodeDrag(onMove: (move: Move) => void) {
  const list = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ id: string; place: Place } | null>(null);

  const start = (episode: Episode) => (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    const handle = event.currentTarget;
    const page = handle.closest("main")!;
    const from = event.clientY;
    let y = from;
    let place: Place | null = null;
    handle.setPointerCapture(event.pointerId);

    const show = () => {
      if (!place && Math.abs(y - from) < START_PX) return;
      place = placeAt(list.current!, y, episode.id);
      setDrag(place && { id: episode.id, place });
    };
    const scroll = setInterval(() => {
      const { top, bottom } = page.getBoundingClientRect();
      const step = y < top + EDGE_PX ? -SCROLL_PX : y > bottom - EDGE_PX ? SCROLL_PX : 0;
      if (!place || !step) return;
      page.scrollBy(0, step);
      show();
    }, 16);
    const ended = new AbortController();
    const { signal } = ended;
    const end = (keep: boolean) => {
      clearInterval(scroll);
      ended.abort();
      setDrag(null);
      if (keep && place) onMove({ episode, ...place });
    };
    const follow = (moved: globalThis.PointerEvent) => {
      y = moved.clientY;
      show();
    };
    handle.addEventListener("pointermove", follow, { signal });
    handle.addEventListener("pointerup", () => end(true), { signal });
    handle.addEventListener("pointercancel", () => end(false), { signal });
    window.addEventListener("keydown", ({ key }) => key === "Escape" && end(false), { signal });
  };
  return { list, drag, start };
}
