import type { AssetRef, OpInput } from "@picassio/core";
import { TEMPLATES } from "@picassio/graphics";

const CUTS = 300;
const CUT_MS = 2000;
const WORDS = "So this is how we make a long video feel light to edit".split(" ");

/** Ten minutes: 500 clips from files, 400 captions with 2,000 words, and 60 graphics. */
export function bigProject(assets: Record<"counter" | "tall" | "tone", AssetRef>): OpInput[] {
  const add = (trackId: string, clip: object) => ({ type: "clip.add", trackId, clip }) as OpInput;
  const times = <T>(count: number, make: (i: number) => T) =>
    Array.from({ length: count }, (_, i) => make(i));
  const graphics = Object.values(TEMPLATES);
  return [
    {
      type: "track.add",
      track: { id: "trk_graphics", kind: "visual", role: "overlay", name: "Graphics" },
      index: 2,
    },
    ...times(CUTS, (i) =>
      add("trk_main", {
        type: "video",
        id: `main${i}`,
        assetId: assets.counter.id,
        startMs: i * CUT_MS,
        durationMs: CUT_MS,
        inMs: (i % 9) * CUT_MS,
      }),
    ),
    ...times(100, (i) =>
      add("trk_overlay", {
        type: "video",
        id: `over${i}`,
        assetId: assets.tall.id,
        startMs: i * 6000,
        durationMs: 3000,
        transform: { scale: 0.3 },
      }),
    ),
    ...times(100, (i) =>
      add(i % 2 ? "trk_voice" : "trk_music", {
        type: "audio",
        id: `sound${i}`,
        assetId: assets.tone.id,
        startMs: i * 6000,
        durationMs: 5000,
      }),
    ),
    ...times(60, (i) => {
      const template = graphics[i % graphics.length]!;
      return add("trk_graphics", {
        type: "graphic",
        id: `graphic${i}`,
        startMs: i * 10_000 + 5000,
        durationMs: 4000,
        graphic: { template: template.id, theme: "signal", content: template.example },
      });
    }),
    {
      type: "captions.set",
      trackId: "trk_captions",
      clips: times(400, (i) => ({
        type: "caption" as const,
        id: `caption${i}`,
        startMs: i * 1500,
        durationMs: 1500,
        words: times(5, (n) => ({
          text: WORDS[(i * 5 + n) % WORDS.length]!,
          startMs: n * 300,
          endMs: n * 300 + 280,
        })),
      })),
    },
  ];
}
