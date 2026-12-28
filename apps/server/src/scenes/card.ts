import { parseGraphic } from "@picassio/graphics";
import { type Film, type FilmPlan, FPS } from "@picassio/scenes";
import type { Draft } from "../agent/draft.ts";

const LONGEST_MS = 7000;
/** Dark on white, as such posts are. */
const PAPER = {
  name: "paper",
  colors: { base: { bg: "#ffffff", surface: "#ffffff", ink: "#14171a", accent: "#2f6fe4" } },
  fonts: {
    display: { family: "Montserrat", weight: 800 },
    text: { family: "Montserrat", weight: 700 },
  },
  shape: { radius: 44 },
};

/**
 * The post that opens a story told over a run: the first sentence, for as long as it is spoken.
 * Answers with how long it stays, in milliseconds.
 */
export function addCard(
  draft: Draft,
  plan: FilmPlan,
  at: number,
  own: () => string,
  card: NonNullable<Film["card"]>,
): number {
  const parsed = parseGraphic({
    ...{ template: "post", variant: "still", theme: PAPER, ground: "none" },
    content: { name: card.name, text: card.text },
  });
  if (!parsed.ok) return 0;
  const count = card.text.split(/\s+/).length;
  const words = plan.sound.lines.flatMap((line) => line.words);
  const spoken = words[Math.min(count, words.length) - 1]?.to ?? 3;
  const last = words[count]?.from ?? spoken + 0.3;
  // It goes with a cut, if there is one near.
  const cut = plan.shots.map(({ from }) => from / FPS).find((time) => time >= spoken - 0.05);
  const until = cut !== undefined && cut < spoken + 0.6 ? cut : last;
  const durationMs = Math.min(LONGEST_MS, Math.round(until * 1000));
  const track = draft.trackFor("overlay", at, durationMs);
  draft.do({
    type: "clip.add",
    trackId: track.id,
    clip: {
      ...{ type: "graphic", id: own(), startMs: at, durationMs },
      graphic: parsed.spec as unknown as Record<string, unknown>,
    },
  });
  return durationMs;
}
