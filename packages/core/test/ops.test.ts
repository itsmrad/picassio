import { describe, expect, it } from "vitest";
import {
  applyEffects,
  applyOps,
  clipEnd,
  diffDocs,
  emptyProject,
  findClip,
  graphicLengthMs,
  Op,
  OpError,
  type OpInput,
  type ProjectDoc,
  projectDurationMs,
  revertEffects,
} from "../src/index.ts";

const run = (doc: ProjectDoc, ...ops: OpInput[]) =>
  applyOps(
    doc,
    ops.map((op) => Op.parse(op)),
  );

const track = (doc: ProjectDoc, id: string) => doc.tracks.find((t) => t.id === id)!;
const spans = (doc: ProjectDoc, id: string) =>
  track(doc, id).clips.map((c) => [c.id, c.startMs, clipEnd(c)]);

const video = (id: string, startMs: number, durationMs: number, inMs = 0): OpInput => ({
  type: "clip.add",
  trackId: "trk_main",
  clip: { type: "video", id, assetId: "ast_v", startMs, durationMs, inMs },
});

function base() {
  return run(
    emptyProject(),
    {
      type: "asset.add",
      asset: {
        id: "ast_v",
        kind: "video",
        name: "talk.mp4",
        durationMs: 60_000,
        width: 1920,
        height: 1080,
        hasAudio: true,
      },
    },
    {
      type: "asset.add",
      asset: {
        id: "ast_m",
        kind: "audio",
        name: "bed.mp3",
        durationMs: 120_000,
        width: null,
        height: null,
        hasAudio: true,
      },
    },
    video("a", 0, 10_000),
    video("b", 10_000, 10_000, 20_000),
    {
      type: "clip.add",
      trackId: "trk_music",
      clip: { type: "audio", id: "m", assetId: "ast_m", startMs: 0, durationMs: 20_000 },
    },
    {
      type: "clip.add",
      trackId: "trk_captions",
      clip: {
        type: "caption",
        id: "cap",
        startMs: 2000,
        durationMs: 2000,
        words: [
          { text: "hello", startMs: 0, endMs: 800 },
          { text: "there", startMs: 900, endMs: 1900 },
        ],
      },
    },
  );
}

const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    if (error instanceof OpError) return error.code;
    throw error;
  }
  return "no error";
};

describe("range.delete", () => {
  it("removes the first three seconds everywhere and keeps everything in sync", () => {
    const doc = run(base(), { type: "range.delete", startMs: 0, endMs: 3000 });
    expect(spans(doc, "trk_main")).toEqual([
      ["a", 0, 7000],
      ["b", 7000, 17_000],
    ]);
    expect(findClip(doc, "a")!.clip).toMatchObject({ inMs: 3000 });
    // "there" is spoken 2900-3900 on the old timeline, so it now starts at once.
    expect(findClip(doc, "cap")!.clip).toMatchObject({
      startMs: 0,
      durationMs: 1000,
      words: [{ text: "there", startMs: 0, endMs: 900 }],
    });
  });

  it("cuts a clip in two but lets music play on through the cut", () => {
    const doc = run(base(), { type: "range.delete", startMs: 4000, endMs: 6000 });
    expect(spans(doc, "trk_main")).toEqual([
      ["a", 0, 4000],
      ["a_2", 4000, 8000],
      ["b", 8000, 18_000],
    ]);
    expect(findClip(doc, "a_2")!.clip).toMatchObject({ inMs: 6000 });
    expect(spans(doc, "trk_music")).toEqual([["m", 0, 18_000]]);
  });

  it("leaves locked tracks alone", () => {
    const locked = run(base(), {
      type: "track.update",
      trackId: "trk_music",
      patch: { locked: true },
    });
    const doc = run(locked, { type: "range.delete", startMs: 0, endMs: 5000 });
    expect(spans(doc, "trk_music")).toEqual([["m", 0, 20_000]]);
  });
});

describe("trim and split", () => {
  it("splits a clip into two halves that play the same source", () => {
    const doc = run(base(), { type: "clip.split", clipId: "b", atMs: 14_000, newClipId: "b2" });
    expect(spans(doc, "trk_main").slice(1)).toEqual([
      ["b", 10_000, 14_000],
      ["b2", 14_000, 20_000],
    ]);
    expect(findClip(doc, "b2")!.clip).toMatchObject({ inMs: 24_000 });
  });

  it("respects speed when working out source time", () => {
    const fast = run(base(), { type: "clip.update", clipId: "b", patch: { speed: 2 } });
    const doc = run(fast, { type: "clip.trim", clipId: "b", edge: "start", toMs: 11_000 });
    expect(findClip(doc, "b")!.clip).toMatchObject({ startMs: 11_000, inMs: 22_000 });
  });

  it("ripples a trim across tracks", () => {
    const doc = run(base(), {
      type: "clip.trim",
      clipId: "a",
      edge: "end",
      toMs: 6000,
      ripple: "all",
    });
    expect(spans(doc, "trk_main")).toEqual([
      ["a", 0, 6000],
      ["b", 6000, 16_000],
    ]);
    expect(projectDurationMs(doc)).toBe(16_000);
  });

  it("ripples a start trim on one track without moving the clip", () => {
    const doc = run(base(), {
      type: "clip.trim",
      clipId: "a",
      edge: "start",
      toMs: 4000,
      ripple: "track",
    });
    expect(spans(doc, "trk_main")).toEqual([
      ["a", 0, 6000],
      ["b", 6000, 16_000],
    ]);
    expect(findClip(doc, "a")!.clip).toMatchObject({ inMs: 4000 });
  });

  it("opens room when a clip grows with ripple", () => {
    const doc = run(base(), {
      type: "clip.trim",
      clipId: "a",
      edge: "end",
      toMs: 12_000,
      ripple: "all",
    });
    expect(spans(doc, "trk_main")).toEqual([
      ["a", 0, 12_000],
      ["b", 12_000, 22_000],
    ]);
  });

  it("will not extend past the end of the source", () => {
    expect(
      code(() => run(base(), { type: "clip.trim", clipId: "b", edge: "end", toMs: 60_000 })),
    ).toBe("out_of_source");
    expect(
      code(() => run(base(), { type: "clip.trim", clipId: "a", edge: "end", toMs: 11_000 })),
    ).toBe("overlap");
  });
});

describe("other operations", () => {
  it("overwrites what is in the way, keeping both ends of a longer clip", () => {
    const doc = run(base(), {
      type: "clip.move",
      moves: [{ clipId: "b", trackId: "trk_main", startMs: 5000 }],
      overwrite: true,
    });
    expect(spans(doc, "trk_main")).toEqual([
      ["a", 0, 5000],
      ["b", 5000, 15_000],
    ]);
    const added = run(base(), {
      type: "clip.add",
      trackId: "trk_main",
      overwrite: true,
      clip: { type: "text", id: "t", text: "Hi", startMs: 2000, durationMs: 1000 },
    });
    expect(spans(added, "trk_main").slice(0, 3)).toEqual([
      ["a", 0, 2000],
      ["t", 2000, 3000],
      ["a_2", 3000, 10_000],
    ]);
  });

  it("gives every cut piece its own id, however often a clip is cut", () => {
    const doc = run(
      base(),
      { type: "range.delete", startMs: 8000, endMs: 8500 },
      { type: "range.delete", startMs: 6000, endMs: 6500 },
      { type: "range.delete", startMs: 7000, endMs: 7200 },
    );
    const ids = track(doc, "trk_main").clips.map((c) => c.id);
    expect(ids).toEqual(["a", "a_3", "a_4", "a_2", "b"]);
  });

  it("reorders clips and closes gaps", () => {
    const doc = run(base(), { type: "clip.reorder", clipId: "b", index: 0 });
    expect(spans(doc, "trk_main")).toEqual([
      ["b", 0, 10_000],
      ["a", 10_000, 20_000],
    ]);
  });

  it("swaps two clips in one move", () => {
    const doc = run(base(), {
      type: "clip.move",
      moves: [
        { clipId: "a", trackId: "trk_main", startMs: 10_000 },
        { clipId: "b", trackId: "trk_main", startMs: 0 },
      ],
    });
    expect(spans(doc, "trk_main")).toEqual([
      ["b", 0, 10_000],
      ["a", 10_000, 20_000],
    ]);
  });

  it("merges nested fields on update and rejects unknown ones", () => {
    const doc = run(base(), {
      type: "clip.update",
      clipId: "a",
      patch: { transform: { scale: 1.2 } },
    });
    expect(findClip(doc, "a")!.clip).toMatchObject({ transform: { scale: 1.2, x: 0.5 } });
    expect(
      code(() => run(base(), { type: "clip.update", clipId: "a", patch: { volume: 3 } })),
    ).toBe("invalid");
    expect(
      code(() =>
        run(base(), { type: "clip.update", clipId: "a", patch: { transform: { scale: 999 } } }),
      ),
    ).toBe("invalid");
  });

  it("accepts keyframes on a clip that had none", () => {
    const doc = run(base(), {
      type: "clip.update",
      clipId: "a",
      patch: {
        transform: {
          keyframes: {
            scale: [
              { atMs: 0, value: 1 },
              { atMs: 5000, value: 1.2 },
            ],
          },
        },
      },
    });
    expect(findClip(doc, "a")!.clip).toMatchObject({
      transform: { keyframes: { scale: [{ value: 1 }, { value: 1.2 }] } },
    });
  });

  it("detaches sound from a video", () => {
    const doc = run(base(), {
      type: "clip.detachAudio",
      clipId: "b",
      newClipId: "bs",
      trackId: "trk_voice",
    });
    expect(findClip(doc, "b")!.clip).toMatchObject({ muted: true });
    expect(findClip(doc, "bs")!.clip).toMatchObject({
      type: "audio",
      startMs: 10_000,
      inMs: 20_000,
    });
  });

  it("refuses the wrong track, missing things, locked tracks, and assets in use", () => {
    expect(
      code(() =>
        run(base(), {
          type: "clip.move",
          moves: [{ clipId: "a", trackId: "trk_voice", startMs: 0 }],
        }),
      ),
    ).toBe("wrong_track");
    expect(code(() => run(base(), { type: "clip.remove", clipIds: ["nope"] }))).toBe("not_found");
    expect(code(() => run(base(), { type: "asset.remove", assetId: "ast_v" }))).toBe("in_use");
    expect(
      code(() =>
        run(
          base(),
          { type: "track.update", trackId: "trk_main", patch: { locked: true } },
          { type: "clip.remove", clipIds: ["a"] },
        ),
      ),
    ).toBe("locked");
  });

  it("closes one gap when clips that play together are removed", () => {
    const sound = (id: string, startMs: number, durationMs: number): OpInput => ({
      type: "clip.add",
      trackId: "trk_voice",
      clip: { type: "audio", id, assetId: "ast_v", startMs, durationMs },
    });
    const doc = run(base(), sound("a2", 0, 10_000), sound("b2", 10_000, 10_000));
    const pair = run(doc, { type: "clip.remove", clipIds: ["a", "a2"], ripple: "all" });
    expect(spans(pair, "trk_main")).toEqual([["b", 0, 10_000]]);
    expect(spans(pair, "trk_voice")).toEqual([["b2", 0, 10_000]]);
    // The short clip must not cut the long one in two and leave its second half behind.
    const inside = run(base(), sound("s", 2000, 1000), {
      type: "clip.remove",
      clipIds: ["a", "s"],
      ripple: "all",
    });
    expect(spans(inside, "trk_main")).toEqual([["b", 0, 10_000]]);
  });

  it("removes only what was asked for when a clip is named twice", () => {
    const doc = run(base(), { type: "clip.remove", clipIds: ["a", "a"] });
    expect(spans(doc, "trk_main")).toEqual([["b", 10_000, 20_000]]);
  });

  it("cuts the beginning of music when its start is trimmed with ripple", () => {
    const doc = run(base(), {
      type: "clip.trim",
      clipId: "m",
      edge: "start",
      toMs: 2000,
      ripple: "all",
    });
    expect(findClip(doc, "m")!.clip).toMatchObject({ startMs: 0, durationMs: 18_000, inMs: 2000 });
  });

  it("does not let a patch reach the prototype of every object", () => {
    const patch = JSON.parse('{"transform":{"keyframes":{"__proto__":{"toString":"x"}}}}');
    const original = Object.prototype.toString;
    const result = code(() => run(base(), { type: "clip.update", clipId: "a", patch }));
    const now = Object.prototype.toString;
    Object.prototype.toString = original;
    expect(now).toBe(original);
    expect(result).toBe("invalid");
  });

  it("refuses captions on a track of clips, and ids used twice", () => {
    const captions: OpInput = { type: "captions.set", trackId: "trk_main", clips: [] };
    expect(code(() => run(base(), captions))).toBe("wrong_track");
    const marker = { id: "m", name: "Intro", atMs: 0 };
    const markers = [marker, { ...marker, atMs: 5000 }];
    expect(code(() => run(base(), { type: "markers.set", markers }))).toBe("duplicate_id");
    const title = { type: "text" as const, id: "t", text: "Hi", durationMs: 1000 };
    const clips = [
      { ...title, startMs: 0 },
      { ...title, startMs: 2000 },
    ];
    const track = { id: "new", kind: "visual" as const, role: "overlay" as const, name: "New" };
    expect(code(() => run(base(), { type: "track.add", track: { ...track, clips } }))).toBe(
      "duplicate_id",
    );
  });

  it("applies all operations or none", () => {
    const doc = base();
    const before = JSON.stringify(doc);
    expect(() =>
      run(doc, { type: "clip.remove", clipIds: ["a"] }, { type: "clip.remove", clipIds: ["zzz"] }),
    ).toThrow(OpError);
    expect(JSON.stringify(doc)).toBe(before);
  });
});

describe("undoing one change after later edits", () => {
  const change = (doc: ProjectDoc, ...ops: OpInput[]) => {
    const next = run(doc, ...ops);
    return { next, effects: diffDocs(doc, next) };
  };

  it("keeps newer values and reverses the rest", () => {
    const agent = change(
      base(),
      { type: "clip.update", clipId: "a", patch: { transform: { scale: 1.5 } } },
      { type: "clip.update", clipId: "b", patch: { transform: { scale: 1.5 } } },
    );
    const user = run(agent.next, {
      type: "clip.update",
      clipId: "a",
      patch: { transform: { scale: 2 } },
    });
    const { doc, kept } = revertEffects(user, agent.effects);
    expect(kept).toBe(1);
    expect(findClip(doc, "a")!.clip).toMatchObject({ transform: { scale: 2 } });
    expect(findClip(doc, "b")!.clip).toMatchObject({ transform: { scale: 1 } });
  });

  it("does not delete something the user has worked on since", () => {
    const agent = change(base(), {
      type: "clip.add",
      trackId: "trk_overlay",
      clip: { type: "text", id: "title", text: "Hello", startMs: 0, durationMs: 3000 },
    });
    const untouched = revertEffects(agent.next, agent.effects);
    expect(findClip(untouched.doc, "title")).toBeNull();
    const edited = run(agent.next, { type: "clip.update", clipId: "title", patch: { text: "Hi" } });
    expect(findClip(revertEffects(edited, agent.effects).doc, "title")).not.toBeNull();
  });

  it("keeps the media and the track that kept clips need", () => {
    const agent = change(
      base(),
      {
        type: "asset.add",
        asset: {
          id: "ast_new",
          kind: "image",
          name: "logo.png",
          durationMs: null,
          width: 10,
          height: 10,
          hasAudio: false,
        },
      },
      {
        type: "track.add",
        track: { id: "trk_new", kind: "visual", role: "overlay", name: "Logo" },
      },
      {
        type: "clip.add",
        trackId: "trk_new",
        clip: { type: "image", id: "logo", assetId: "ast_new", startMs: 0, durationMs: 3000 },
      },
    );
    const moved = run(agent.next, {
      type: "clip.move",
      moves: [{ clipId: "logo", trackId: "trk_new", startMs: 1000 }],
    });
    const { doc, kept } = revertEffects(moved, agent.effects);
    expect(spans(doc, "trk_new")).toEqual([["logo", 1000, 4000]]);
    expect(doc.assets.ast_new).toBeDefined();
    expect(kept).toBeGreaterThan(0);
  });

  it("keeps a value for all of a group, once a person has set it", () => {
    const scale = (doc: ProjectDoc, value: number) =>
      change(doc, { type: "clip.update", clipId: "a", patch: { transform: { scale: value } } });
    const first = scale(base(), 1.5);
    const second = scale(first.next, 2);
    // By hand, back to the value between the two steps of the agent.
    let doc = scale(second.next, 1.5).next;
    const held = new Set<string>();
    let kept = 0;
    for (const { effects } of [second, first]) {
      const result = revertEffects(doc, effects, held);
      doc = result.doc;
      kept += result.kept;
    }
    expect(findClip(doc, "a")!.clip).toMatchObject({ transform: { scale: 1.5 } });
    expect(kept).toBe(1);
  });

  it("does not put a clip on a track that is now for something else", () => {
    const text: OpInput = {
      type: "clip.add",
      trackId: "trk_overlay",
      clip: { type: "text", id: "title", text: "Hello", startMs: 0, durationMs: 3000 },
    };
    const removed = change(run(base(), text), { type: "clip.remove", clipIds: ["title"] });
    const now = run(removed.next, {
      type: "track.update",
      trackId: "trk_overlay",
      patch: { role: "captions" },
    });
    expect(() => revertEffects(now, removed.effects)).toThrow("only captions");
  });

  it("refuses when a clip would run past the end of its source", () => {
    const doc = run(base(), { type: "clip.remove", clipIds: ["a"] }, video("c", 0, 5000, 55_000));
    const agent = change(doc, { type: "clip.update", clipId: "c", patch: { inMs: 0 } });
    const user = run(agent.next, {
      type: "clip.update",
      clipId: "c",
      patch: { durationMs: 9000 },
    });
    expect(code(() => revertEffects(user, agent.effects))).toBe("out_of_source");
  });

  it("refuses when a later edit took the space", () => {
    const agent = change(base(), { type: "clip.remove", clipIds: ["b"] });
    const user = run(agent.next, video("c", 12_000, 5000));
    expect(code(() => revertEffects(user, agent.effects))).toBe("overlap");
  });
});

describe("invariants", () => {
  // Small deterministic generator, so a failure can be replayed from its seed.
  const rng = (seed: number) => () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };

  it("keeps tracks sorted, free of overlaps, and undoable under random edits", () => {
    let accepted = 0;
    for (let seed = 1; seed <= 150; seed++) {
      const random = rng(seed);
      const int = (max: number) => Math.floor(random() * max);
      let doc = base();
      for (let step = 0; step < 25; step++) {
        const clips = doc.tracks.flatMap((t) => t.clips);
        if (!clips.length) break;
        const clip = clips[int(clips.length)]!;
        const n = `n${seed}x${step}`;
        const ripple = (["none", "track", "all"] as const)[int(3)]!;
        const start = int(20_000);
        const ops: OpInput[] = [
          {
            type: "clip.split",
            clipId: clip.id,
            atMs: clip.startMs + int(clip.durationMs),
            newClipId: n,
          },
          {
            type: "clip.trim",
            clipId: clip.id,
            edge: random() < 0.5 ? "start" : "end",
            toMs: clip.startMs + int(clip.durationMs * 1.3),
            ripple,
          },
          {
            type: "clip.move",
            moves: [{ clipId: clip.id, trackId: doc.tracks[int(5)]!.id, startMs: start }],
            overwrite: random() < 0.5,
          },
          { type: "clip.duplicate", clipId: clip.id, newClipId: n },
          { type: "clip.remove", clipIds: [clip.id], ripple },
          {
            type: "range.delete",
            startMs: start,
            endMs: start + 1 + int(4000),
          },
          { type: "clip.reorder", clipId: clip.id, index: int(4) },
        ];
        const op = Op.parse(ops[int(ops.length)]);
        let result: ProjectDoc;
        try {
          result = applyOps(doc, [op]);
        } catch (error) {
          if (error instanceof OpError) continue;
          throw new Error(`seed ${seed} step ${step} ${JSON.stringify(op)}`, { cause: error });
        }
        accepted++;
        const effects = JSON.parse(JSON.stringify(diffDocs(doc, result)));
        expect(applyEffects(doc, effects)).toEqual(result);
        expect(revertEffects(result, effects)).toEqual({ doc, kept: 0 });
        doc = result;
        const ids = doc.tracks.flatMap((t) => t.clips.map((c) => c.id));
        expect(new Set(ids).size, `duplicate ids, seed ${seed} ${JSON.stringify(op)}`).toBe(
          ids.length,
        );
        for (const t of doc.tracks) {
          t.clips.forEach((c, i) => {
            const where = `seed ${seed} step ${step} ${JSON.stringify(op)}`;
            expect(c.durationMs, where).toBeGreaterThan(0);
            expect(c.startMs, where).toBeGreaterThanOrEqual(0);
            if (i) expect(c.startMs, where).toBeGreaterThanOrEqual(clipEnd(t.clips[i - 1]!));
            if (c.type === "video" || c.type === "audio") {
              expect(c.inMs + c.durationMs * c.speed, where).toBeLessThanOrEqual(
                doc.assets[c.assetId]!.durationMs! + 2,
              );
            }
          });
        }
      }
    }
    expect(accepted).toBeGreaterThan(500);
    // Thousands of edits: about 2 seconds, and more on a busy machine.
  }, 20_000);
});

it("undo removes a field that was not there before, also after storing as JSON", () => {
  const before = emptyProject();
  const after = structuredClone(before);
  Object.assign(after.tracks[0]!, { note: "new" });
  const stored = JSON.parse(JSON.stringify(diffDocs(before, after)));
  expect(revertEffects(after, stored)).toEqual({ doc: before, kept: 0 });
});

describe("a title cut in two plays its exit once, at the end of the second piece", () => {
  const title: OpInput = {
    type: "clip.add",
    trackId: "trk_overlay",
    clip: { type: "text", id: "t", text: "Hi", startMs: 0, durationMs: 4000, animateOut: "fade" },
  };
  const cover: OpInput = {
    type: "clip.add",
    trackId: "trk_overlay",
    clip: { type: "text", id: "over", text: "New", startMs: 1000, durationMs: 1000 },
    overwrite: true,
  };
  it.each<[string, OpInput]>([
    ["split", { type: "clip.split", clipId: "t", atMs: 2000, newClipId: "t_2" }],
    ["range delete", { type: "range.delete", startMs: 1000, endMs: 2000 }],
    ["overwrite", cover],
  ])("%s", (_, op) => {
    const doc = run(base(), title, op);
    expect(findClip(doc, "t")!.clip).toMatchObject({ animateOut: "none" });
    expect(findClip(doc, "t_2")!.clip).toMatchObject({ animateOut: "fade", offsetMs: 2000 });
  });
});

describe("graphics", () => {
  const graphic = { type: "graphic", id: "g", startMs: 0, durationMs: 6000, graphic: {} } as const;
  const doc = run(emptyProject(), { type: "clip.add", trackId: "trk_overlay", clip: graphic });
  const timing = (d: ProjectDoc) =>
    track(d, "trk_overlay").clips.map((c) =>
      c.type === "graphic" ? [c.offsetMs, c.durationMs, graphicLengthMs(c)] : [],
    );

  it("keep their timing when they are split or trimmed", () => {
    const split = run(doc, { type: "clip.split", clipId: "g", atMs: 3000, newClipId: "h" });
    expect(timing(split)).toEqual([
      [0, 3000, 6000],
      [3000, 3000, 6000],
    ]);
    const cut = run(doc, { type: "clip.trim", clipId: "g", edge: "end", toMs: 2000 });
    expect(timing(cut)).toEqual([[0, 2000, 6000]]);
    const back = run(cut, { type: "clip.trim", clipId: "g", edge: "end", toMs: 6000 });
    expect(timing(back)).toEqual([[0, 6000, 6000]]);
  });

  it("hold a cut-off end when it is pulled longer, whatever made the cut", () => {
    const over = { type: "graphic", id: "over", startMs: 2000, durationMs: 1000, graphic: {} };
    const pull = (d: ProjectDoc) => {
      const last = track(d, "trk_overlay").clips.at(-1)!;
      const toMs = clipEnd(last) + 3000;
      return timing(run(d, { type: "clip.trim", clipId: last.id, edge: "end", toMs })).at(-1);
    };
    const cuts = [
      { type: "range.delete", startMs: 2000, endMs: 3000 },
      { type: "clip.add", trackId: "trk_overlay", overwrite: true, clip: over },
      { type: "clip.trim", clipId: "g", edge: "start", toMs: 3000 },
    ];
    for (const cut of cuts)
      expect(pull(run(doc, cut as never)), cut.type).toEqual([3000, 6000, 6000]);
  });

  it("get a new length when their duration is set or they are pulled longer", () => {
    const set = run(doc, { type: "clip.update", clipId: "g", patch: { durationMs: 4000 } });
    expect(timing(set)).toEqual([[0, 4000, 4000]]);
    const longer = run(doc, { type: "clip.trim", clipId: "g", edge: "end", toMs: 8000 });
    expect(timing(longer)).toEqual([[0, 8000, 8000]]);
  });
});
