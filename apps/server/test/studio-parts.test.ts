import {
  applyOps,
  clipEnd,
  emptyProject,
  findClip,
  findSound,
  type Op,
  projectDurationMs,
} from "@picassio/core";
import { resolveTheme } from "@picassio/graphics";
import { expect, test } from "vitest";
import {
  assemble,
  captionLines,
  captionStyleFor,
  type Piece,
  replaceScenes,
  timingOf,
  varyArt,
} from "../src/studio/assemble.ts";
import { Scene, SceneDraft } from "../src/studio/plan.ts";
import { pronounce, shareOut, spread } from "../src/studio/studio.ts";

const draft = (narration: string, extra = {}) =>
  SceneDraft.parse({
    narration,
    headline: "Point",
    show: "A thing",
    templates: ["title"],
    ...extra,
  });
const scene = (id: string, extra = {}) =>
  Scene.parse({ ...draft(`Words of ${id} are here.`), id, chapter: 0, ...extra });

test("one artwork fills two scenes at most, and corners stay empty", () => {
  const graphics = ["title", "title", "compare", "number", "process"].map((template, i) => ({
    ...piece(`s0${i}`, 1000),
    graphic: { template, theme: "newsprint", content: {} },
  }));
  const art = varyArt(graphics).map(({ graphic }) => resolveTheme(graphic.theme).art);
  expect(art[0]).toBe(resolveTheme("newsprint").art);
  expect(art[1]).toBe(art[0]);
  expect(art[2]).toBe("none");
  expect(art[3]).not.toBe(art[0]);
  // It shows no artwork, so it keeps the theme by name.
  expect(varyArt(graphics)[4]!.graphic.theme).toBe("newsprint");
});

test("captions take their colours from the theme and keep clear of the edge", () => {
  const theme = resolveTheme("newsprint");
  const wide = captionStyleFor("newsprint", { width: 1920, height: 1080 });
  expect(wide.text.color).toContain(theme.colors.base.ink);
  expect(wide.text.stroke?.color).toContain(theme.colors.base.bg);
  const tall = captionStyleFor("newsprint", { width: 1080, height: 1920 });
  expect(tall.y).toBeLessThan(wide.y);
});

test("scenes that continue each other stay with one worker", () => {
  const scenes = ["s01", "s02", "s03", "s04", "s05"].map((id, i) =>
    scene(id, { continues: i === 2 }),
  );
  expect(shareOut(scenes, 2)).toEqual([
    ["s01", "s02", "s03"],
    ["s04", "s05"],
  ]);
});

test("names are respelled for the voice only as whole words", () => {
  const say = [{ word: "Io", as: "eye-oh" }];
  expect(pronounce("Io orbits. Iota does not.", say)).toBe("eye-oh orbits. Iota does not.");
});

const sound = (id: string, durationMs: number) => ({
  id,
  kind: "audio" as const,
  name: id,
  durationMs,
  width: null,
  height: null,
  hasAudio: true,
});
const piece = (id: string, durationMs: number, extra: Partial<Piece> = {}): Piece => ({
  scene: scene(id),
  graphic: { template: "title", theme: "newsprint", content: { title: id } },
  voiced: {
    asset: sound(`ast_${id}_${durationMs}`, durationMs),
    words: spread(`Words of ${id} are here.`, durationMs),
    durationMs,
  },
  ...extra,
});
const look = { captions: true, transition: null };

test("scenes follow each other with their voices and captions", () => {
  const doc = emptyProject();
  const after = applyOps(
    doc,
    assemble(doc, "run_1", [piece("s01", 4000), piece("s02", 6000)], look),
  );
  const clips = (role: string) => after.tracks.find((t) => t.role === role)!.clips;
  expect(clips("main").map((c) => [c.startMs, c.durationMs])).toEqual([
    [0, 4350],
    [4350, 6350],
  ]);
  expect(clips("voice").map((c) => c.startMs)).toEqual([100, 4450]);
  expect(clips("captions")).toHaveLength(2);
  expect(after.markers.map((m) => m.atMs)).toEqual([0, 4350]);
});

test("a scene waits for a last item that is named late", () => {
  const { voiced, graphic } = piece("s01", 4000);
  const late = { ...graphic, template: "list", beats: [500, 3900] };
  expect(timingOf(voiced, graphic).durationMs).toBe(4350);
  expect(timingOf(voiced, late).durationMs).toBe(5300);
});

test("music repeats until the video ends", () => {
  const doc = emptyProject();
  const track = findSound("easy-stroll")!;
  const music = { asset: sound("ast_m", track.durationMs), sound: track };
  const after = applyOps(doc, assemble(doc, "run_1", [piece("s01", 119_650)], look, music));
  const clips = after.tracks.find((t) => t.role === "music")!.clips;
  expect(clips.map((c) => c.startMs)).toEqual([0, 56_499, 112_498]);
  expect(clipEnd(clips.at(-1)!)).toBe(projectDurationMs(after));
});

test("a new version of a scene moves what follows and keeps a person's changes", () => {
  const doc = emptyProject();
  const pieces = [piece("s01", 4000), piece("s02", 6000), piece("s03", 3000)];
  let now = applyOps(doc, assemble(doc, "run_1", pieces, look));
  const byHand: Op[] = [
    { type: "clip.update", clipId: "run_1_s03_picture", patch: { name: "Mine" } },
    { type: "clip.remove", clipIds: ["run_1_s01_picture"], ripple: "none" },
  ];
  now = applyOps(now, byHand);
  const { ops, missing } = replaceScenes(
    now,
    "run_1",
    [piece("s01", 9000), piece("s02", 8000)],
    look,
  );
  expect(missing).toEqual(["s01"]);
  const after = applyOps(now, ops);
  const third = findClip(after, "run_1_s03_picture")!.clip;
  expect(third).toMatchObject({ name: "Mine", startMs: 4350 + 8350 });
  expect(projectDurationMs(after)).toBe(projectDurationMs(now) + 2000);
  expect(after.markers.at(-1)!.atMs).toBe(third.startMs);
});

test("captions break after sentences, and inside very long ones", () => {
  const lines = captionLines(spread(`One two. ${"word ".repeat(20)}`, 9000));
  expect(lines.map((l) => l.length)).toEqual([2, 16, 4]);
});
