import { emptyProject } from "@picassio/core";
import { runFilm } from "@picassio/scenes/run/tell";
import { twoFilm } from "@picassio/scenes/two/tell";
import { expect, test } from "vitest";
import { Draft } from "../src/agent/draft.ts";
import type { Asset } from "../src/assets/service.ts";
import { check } from "../src/scenes/change.ts";
import { arrange } from "../src/scenes/place.ts";

/** What lies over the picture of the films whose shots are chosen by code. */

const asset = {
  id: "asset_film",
  kind: "video",
  name: "Film",
  mime: "video/mp4",
  durationMs: 60_000,
  width: 1080,
  height: 1920,
  hasAudio: false,
} as Asset;
function placed(film: Parameters<typeof check>[0]) {
  const { plan } = check(film);
  const draft = new Draft(emptyProject({ width: 1080, height: 1920, fps: 24 }));
  const files = new Map();
  const { title, card } = check(film).film!;
  arrange(draft, {
    ...{ asset, plan: plan!, title, loudness: {}, files, replaces: [] },
    ...(card && { card }),
  });
  const clips = draft.doc.tracks.flatMap((track) => track.clips);
  return {
    plan: plan!,
    captions: clips.filter((clip) => clip.type === "caption"),
    graphics: clips.filter((clip) => clip.type === "graphic"),
  };
}

test("a story over a run opens with a post, and its captions begin when that is gone", () => {
  const { graphics, captions } = placed(
    runFilm({
      ...{ title: "Two names", runner: { hair: "short" } },
      lines: [
        { text: "My neighbour has fed my cat for three years under another name." },
        { text: "My cat is called Miso. He got rounder." },
        { text: "So I followed him, three doors down." },
        { text: "Now he eats twice, and answers to neither of us." },
      ],
    }),
  );
  expect(graphics).toHaveLength(1);
  const [post] = graphics;
  expect(post).toMatchObject({ startMs: 0 });
  expect(post!.durationMs).toBeGreaterThan(2000);
  expect(captions[0]!.startMs).toBeGreaterThanOrEqual(post!.durationMs - 200);
  expect(captions[0]!.words[0]!.text).toMatch(/^My/);
  // Large, few words at a time, and always at the same height.
  expect(Math.max(...captions.map(({ words }) => words.length))).toBeLessThanOrEqual(2);
  expect(new Set(captions.map(({ y }) => y)).size).toBe(1);
});

test("captions leave the board of two who explain free", () => {
  const { captions, graphics, plan } = placed(
    twoFilm({
      title: "Interest",
      cast: { max: { kind: "person", head: "fox" }, bo: { kind: "person", head: "bear" } },
      lines: [
        { who: "max", text: "I only paid the minimum.", board: { big: "₹10,000" } },
        { who: "bo", text: "It grows three percent a month." },
        { who: "max", text: "So the shoes had babies?" },
        { who: "bo", text: "You owe fourteen thousand now.", board: { list: ["Pay all of it"] } },
      ],
    }),
  );
  expect(graphics).toEqual([]);
  const first = captions.filter(({ startMs }) => startMs < plan.shots[0]!.seconds * 1000);
  expect(first.length).toBeGreaterThan(0);
  for (const { y } of first) expect(y).toBeGreaterThan(0.6);
});
