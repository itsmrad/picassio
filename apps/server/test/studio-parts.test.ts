import {
  applyOps,
  clipEnd,
  emptyProject,
  findClip,
  findSound,
  Op,
  projectDurationMs,
  SOUNDS,
} from "@picassio/core";
import { resolveTheme } from "@picassio/graphics";
import { expect, test } from "vitest";
import {
  assemble,
  blockedScene,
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

test("one artwork fills two scenes in a row at most, and no scene goes without", () => {
  const graphics = ["title", "title", "compare", "number", ...Array(20).fill("end"), "process"].map(
    (template, i) => ({
      ...piece(`s0${i}`, 1000),
      graphic: { template, theme: "newsprint", content: {} },
    }),
  );
  const art = varyArt(graphics).map(({ graphic }) => resolveTheme(graphic.theme).art);
  expect(art[0]).toBe(resolveTheme("newsprint").art);
  expect(art[1]).toBe(art[0]);
  // It shows only a corner of the artwork, which stays the same through the whole video.
  expect(art[2]).toBe(art[0]);
  expect(art[3]).not.toBe(art[0]);
  expect(art).not.toContain("none");
  // It shows no artwork, so it keeps the theme by name.
  expect(varyArt(graphics).at(-1)!.graphic.theme).toBe("newsprint");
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

test("the first frame shows the first item, and the others keep their time", () => {
  const listed = (id: string) => {
    const { graphic, ...rest } = piece(id, 4000);
    return { ...rest, graphic: { ...graphic, template: "list", beats: [300, 2000] } };
  };
  const doc = emptyProject();
  const pieces = [listed("s01"), listed("s02")];
  const after = applyOps(doc, assemble(doc, "run_1", pieces, look));
  const [first, second] = after.tracks.find((t) => t.role === "main")!.clips;
  expect(first).toMatchObject({ startMs: 0, offsetMs: 800, graphic: { beats: [1100, 2800] } });
  expect(second).toMatchObject({ offsetMs: 0, graphic: { beats: [300, 2000] } });
  // It is still so after the scene was made again.
  const { ops } = replaceScenes(after, "run_1", [pieces[0]!], look);
  const again = findClip(applyOps(after, ops), "run_1_s01_picture")!.clip;
  expect(again).toMatchObject({ offsetMs: 800, graphic: { beats: [1100, 2800] } });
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
    ["s01", "s02"],
  );
  expect(missing).toEqual(["s01"]);
  const after = applyOps(now, ops);
  const third = findClip(after, "run_1_s03_picture")!.clip;
  expect(third).toMatchObject({ name: "Mine", startMs: 4350 + 8350 });
  expect(projectDurationMs(after)).toBe(projectDurationMs(now) + 2000);
  expect(after.markers.at(-1)!.atMs).toBe(third.startMs);
});

const clipsOn = (doc: ReturnType<typeof emptyProject>, role: string) =>
  doc.tracks.filter((t) => t.role === role).flatMap((t) => t.clips);
const three = () => {
  const doc = emptyProject();
  const pieces = [piece("s01", 4000), piece("s02", 6000), piece("s03", 3000)];
  return applyOps(doc, assemble(doc, "run_1", pieces, look));
};

test("a locked effects track stops a scene with a sound of its own, and no other", () => {
  const found = SOUNDS.find((s) => s.kind !== "music")!;
  const hit = { asset: sound("ast_hit", found.durationMs), sound: found };
  const lands = (id: string) =>
    piece(id, 6000, {
      graphic: {
        ...{ template: "number", theme: "newsprint" },
        ...{ content: { value: 40, label: "bends" }, beats: [2000] },
      },
      hit,
    });
  const doc = emptyProject();
  const pieces = [lands("s01"), piece("s02", 6000)];
  let now = applyOps(doc, assemble(doc, "run_1", pieces, look));
  const effects = now.tracks.find((t) => t.role === "sfx")!;
  expect(effects.clips.map((c) => c.id)).toEqual(["run_1_s01_hit"]);
  const lock: Op = { type: "track.update", trackId: effects.id, patch: { locked: true } };
  now = applyOps(now, [lock]);
  expect(blockedScene(now, "run_1", "s01", false)).toBe("is on a locked track");
  expect(blockedScene(now, "run_1", "s02", false)).toBeNull();
  // A sound that is new gets a track that is not locked.
  const after = applyOps(now, replaceScenes(now, "run_1", [lands("s02")], look).ops);
  expect(clipsOn(after, "sfx").map((c) => c.id)).toEqual(["run_1_s01_hit", "run_1_s02_hit"]);
});

test("the picture stays longer when a person's clip leaves no room for a shorter scene", () => {
  const captions = three().tracks.find((t) => t.role === "captions")!;
  const [, , third] = captions.clips;
  const own = { type: "caption" as const, id: "mine", name: "", startMs: 9000 };
  const words = [{ text: "Mine", startMs: 0, endMs: 500 }];
  const now = applyOps(three(), [
    { type: "clip.remove", clipIds: ["run_1_s02_caption1"], ripple: "none" },
    {
      type: "clip.add",
      trackId: captions.id,
      clip: { ...own, durationMs: third!.startMs - 9000, words },
      ripple: "none",
      overwrite: false,
    },
  ]);
  const { ops } = replaceScenes(now, "run_1", [piece("s02", 2000)], look, ["s02"]);
  const after = applyOps(now, ops);
  expect(findClip(after, "mine")!.clip).toEqual(findClip(now, "mine")!.clip);
  expect(clipsOn(after, "main").map((c) => c.startMs)).toEqual([0, 4350, 10_700]);
  expect(clipsOn(after, "main")[1]!.durationMs).toBe(6350);
});

test("longer words away from their picture push the rest, and nothing goes black", () => {
  const start = three();
  const main = start.tracks.find((t) => t.role === "main")!;
  const now = applyOps(start, [
    {
      type: "clip.move",
      overwrite: false,
      moves: [
        { clipId: "run_1_s01_picture", trackId: main.id, startMs: 6350 },
        { clipId: "run_1_s02_picture", trackId: main.id, startMs: 0 },
      ],
    },
  ]);
  const { ops } = replaceScenes(now, "run_1", [piece("s01", 7000)], look, ["s01"]);
  const after = applyOps(now, ops);
  const pictures = clipsOn(after, "main");
  expect(pictures.map((c) => c.id)).toEqual(
    ["s02", "s01", "s03"].map((id) => `run_1_${id}_picture`),
  );
  for (const [i, clip] of pictures.slice(1).entries())
    expect(clip.startMs).toBe(clipEnd(pictures[i]!));
  const [first, second] = clipsOn(after, "voice");
  expect(first).toMatchObject({ startMs: 100, durationMs: 7000 });
  expect(second!.startMs).toBe(4450 + 3000);
});

test("whatever a person moved or added, a scene can be made again and their clips stay", () => {
  // The same numbers each time.
  let seed = 7;
  const random = (below: number) => {
    seed = (seed * 48_271) % 2_147_483_647;
    return seed % below;
  };
  const scenes = ["s01", "s02", "s03", "s04", "s05"];
  let edits = 0;
  for (let round = 0; round < 300; round++) {
    const empty = emptyProject();
    const pieces = scenes.map((id) => piece(id, 2000 + random(5000)));
    let doc = applyOps(empty, assemble(empty, "run_1", pieces, look));
    for (let i = 0; i < 8; i++) {
      const track = doc.tracks[random(doc.tracks.length)]!;
      const clip = track.clips[random(track.clips.length || 1)];
      const at = random(30_000);
      const mine = { id: `mine${i}`, startMs: at, durationMs: 200 + random(3000) };
      const words = [{ text: "Mine", startMs: 0, endMs: 200 }];
      const added =
        track.role === "captions"
          ? { ...mine, type: "caption", words }
          : track.kind === "audio"
            ? { ...mine, type: "audio", assetId: pieces[0]!.voiced.asset!.id, durationMs: 1000 }
            : { ...mine, type: "graphic", graphic: pieces[0]!.graphic };
      const choices = [
        clip && { type: "clip.move", moves: [{ clipId: clip.id, trackId: track.id, startMs: at }] },
        clip && { type: "clip.trim", clipId: clip.id, edge: random(2) ? "end" : "start", toMs: at },
        clip && { type: "clip.remove", clipIds: [clip.id] },
        { type: "clip.add", trackId: track.id, clip: added },
      ];
      try {
        doc = applyOps(doc, [Op.parse(choices[random(4)])]);
        edits++;
      } catch {
        // Not every edit is possible.
      }
    }
    const chosen = scenes.filter(() => random(2));
    const spoken = chosen.filter(() => random(2));
    const again = chosen.map((id) => piece(id, 500 + random(9000)));
    const { ops } = replaceScenes(doc, "run_1", again, look, spoken);
    const after = applyOps(doc, ops);
    for (const { id, durationMs } of doc.tracks.flatMap((t) => t.clips))
      if (id.startsWith("mine"))
        expect([round, findClip(after, id)?.clip.durationMs]).toEqual([round, durationMs]);
  }
  expect(edits).toBeGreaterThan(800);
});

test("captions break after sentences, and inside very long ones", () => {
  const lines = captionLines(spread(`One two. ${"word ".repeat(20)}`, 9000));
  expect(lines.map((l) => l.length)).toEqual([2, 16, 4]);
});
