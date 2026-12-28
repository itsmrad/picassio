import { describe, expect, it } from "vitest";
import {
  applyEffects,
  applyOps,
  Clip,
  type ClipOf,
  captionLook,
  clipEnd,
  diffDocs,
  emptyProject,
  findClip,
  graphicLengthMs,
  MAX_OPS,
  Op,
  OpError,
  type OpInput,
  type ProjectDoc,
  projectDurationMs,
  readOps,
  revertEffects,
  SAFE,
  safeCaptionY,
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

  it("keeps a title whole, and as long as before while there is room", () => {
    const title = (id: string, startMs: number, durationMs: number): OpInput => ({
      type: "clip.add",
      trackId: "trk_overlay",
      clip: { type: "text", id, text: id, startMs, durationMs },
    });
    const after = (cut: [number, number], ...titles: OpInput[]) =>
      spans(
        run(base(), ...titles, { type: "range.delete", startMs: cut[0], endMs: cut[1] }),
        "trk_overlay",
      );
    const pause: [number, number] = [3000, 5000];
    expect(after(pause, title("t", 2000, 3500))).toEqual([["t", 2000, 5500]]);
    // The next title, and the end of the video, are in the way.
    expect(after(pause, title("t", 2000, 3500), title("u", 6000, 1000))).toEqual([
      ["t", 2000, 4000],
      ["u", 4000, 5000],
    ]);
    expect(after([18_000, 19_500], title("t", 17_000, 3000))).toEqual([["t", 17_000, 18_500]]);
    // One that already ran past the end of the video does not run further past it.
    expect(after([18_000, 19_500], title("t", 17_500, 3000))).toEqual([["t", 17_500, 19_000]]);
    // A long one stays in step with its scene.
    expect(after(pause, title("t", 1000, 9000))).toEqual([["t", 1000, 8000]]);
    // Cut at an edge, it belongs partly to what is gone.
    expect(after(pause, title("t", 4000, 3000))).toEqual([["t", 3000, 5000]]);
    // A voice with no pictures has an end too.
    const voiceOnly = run(
      base(),
      { type: "clip.remove", clipIds: ["a", "b"] },
      {
        type: "clip.add",
        trackId: "trk_voice",
        clip: { type: "audio", id: "v", assetId: "ast_m", startMs: 0, durationMs: 60_000 },
      },
      title("t", 5000, 3000),
      { type: "range.delete", startMs: 6000, endMs: 7900 },
    );
    expect(spans(voiceOnly, "trk_overlay")).toEqual([["t", 5000, 8000]]);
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

  it("does not drift when a fast or slow clip is cut many times", () => {
    for (const speed of [0.5, 1.5]) {
      let doc = run(base(), { type: "clip.update", clipId: "b", patch: { speed } });
      for (let i = 1; i < 30; i++) {
        const clipId = i === 1 ? "b" : `b${i - 1}`;
        const atMs = 10_000 + i * 333;
        doc = run(doc, { type: "clip.split", clipId, atMs, newClipId: `b${i}` });
        const { clip } = findClip(doc, `b${i}`)!;
        expect((clip as ClipOf<"video">).inMs).toBeCloseTo(20_000 + i * 333 * speed, 2);
      }
      // A piece can grow back over all that was cut from it.
      const last = findClip(doc, "b29")!.clip;
      doc = run(doc, { type: "clip.remove", clipIds: ["b28"] });
      const toMs = last.startMs - 333;
      doc = run(doc, { type: "clip.trim", clipId: "b29", edge: "start", toMs });
      expect((findClip(doc, "b29")!.clip as ClipOf<"video">).inMs).toBeCloseTo(
        20_000 + 28 * 333 * speed,
        2,
      );
    }
  });

  it("never starts a slow clip before its file does", () => {
    const patch = { speed: 0.1, inMs: 0 };
    const doc = run(base(), { type: "clip.update", clipId: "b", patch });
    const { startMs } = findClip(doc, "b")!.clip;
    // Four milliseconds here are less than half a millisecond of the file.
    const trim = { type: "clip.trim", clipId: "b", edge: "start", toMs: startMs - 4 } as const;
    expect(() => run(doc, { ...trim, ripple: "all" })).toThrow("at most 0 ms earlier");
  });

  it("says where a clip starts in whole milliseconds", () => {
    const patch = { speed: 2, inMs: 58_234.5 };
    const update = { type: "clip.update", clipId: "b", patch } as const;
    expect(() => run(base(), update)).toThrow(/From 5823[45] ms/);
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

  it("keeps how a clip begins when its start is trimmed", () => {
    const transitionIn = { type: "crossfade" as const, durationMs: 500 };
    for (const ripple of ["none", "track", "all"] as const) {
      const doc = run(
        base(),
        { type: "clip.update", clipId: "b", patch: { transitionIn, fadeInMs: 400 } },
        { type: "clip.trim", clipId: "b", edge: "start", toMs: 12_000, ripple },
      );
      expect(findClip(doc, "b")!.clip).toMatchObject({
        durationMs: 8000,
        transitionIn,
        fadeInMs: 400,
      });
    }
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

  it("cuts a long clip around several that land on it at once", () => {
    const title = (id: string, startMs: number): OpInput => ({
      type: "clip.add",
      trackId: "trk_overlay",
      clip: { type: "text", id, text: id, startMs, durationMs: 1000 },
    });
    const doc = run(base(), title("x", 0), title("y", 2000), {
      type: "clip.move",
      moves: [
        { clipId: "y", trackId: "trk_main", startMs: 6000 },
        { clipId: "x", trackId: "trk_main", startMs: 2000 },
      ],
      overwrite: true,
    });
    expect(spans(doc, "trk_overlay")).toEqual([]);
    expect(spans(doc, "trk_main")).toEqual([
      ["a", 0, 2000],
      ["x", 2000, 3000],
      ["a_3", 3000, 6000],
      ["y", 6000, 7000],
      ["a_2", 7000, 10_000],
      ["b", 10_000, 20_000],
    ]);
    expect(findClip(doc, "a_2")!.clip).toMatchObject({ inMs: 7000 });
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

  it("removes a colour with the usual settings, changes one of them, and puts it back", () => {
    const before = base();
    const set = (doc: ProjectDoc, removeColor: object | null) =>
      run(doc, { type: "clip.update", clipId: "a", patch: { removeColor } });
    const removed = (doc: ProjectDoc) => (findClip(doc, "a")!.clip as ClipOf<"video">).removeColor;
    expect(removed(before)).toBeNull();
    const on = set(before, { color: "#1020ff" });
    expect(removed(on)).toEqual({ color: "#1020ff", amount: 0.4, softness: 0.5, spill: 1 });
    const softer = set(on, { softness: 0.9 });
    expect(removed(softer)).toEqual({ color: "#1020ff", amount: 0.4, softness: 0.9, spill: 1 });
    expect(() => set(on, { amount: 2 })).toThrow(OpError);
    expect(removed(set(softer, null))).toBeNull();
    expect(revertEffects(on, diffDocs(before, on)).doc).toEqual(before);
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

  it("lets new captions reuse the ids they replace, but no other id in the project", () => {
    const set = (...ids: string[]) =>
      run(base(), {
        type: "captions.set",
        trackId: "trk_captions",
        clips: ids.map((id, i) => ({
          type: "caption",
          id,
          startMs: i * 1000,
          durationMs: 1000,
          words: [{ text: "word", startMs: 0, endMs: 900 }],
        })),
      });
    expect(spans(set("cap", "new"), "trk_captions")).toEqual([
      ["cap", 0, 1000],
      ["new", 1000, 2000],
    ]);
    expect(code(() => set("new", "a"))).toBe("duplicate_id");
    expect(code(() => set("new", "new"))).toBe("duplicate_id");
    const text = { type: "text" as const, id: "a", text: "Hi", startMs: 0, durationMs: 1000 };
    const extra = { id: "extra", kind: "visual" as const, role: "overlay" as const, name: "Extra" };
    const add: OpInput = { type: "track.add", track: { ...extra, clips: [text] } };
    expect(code(() => run(base(), add))).toBe("duplicate_id");
  });

  it("remembers that nobody chose the shape, until someone does", () => {
    const doc = emptyProject({ auto: true });
    const update = (canvas: Partial<ProjectDoc["canvas"]>) =>
      run(doc, { type: "project.update", canvas });
    expect(update({ background: "#ffffff" }).canvas.auto).toBe(true);
    expect(update({ width: 1080, height: 1920, auto: true }).canvas.auto).toBe(true);
    const chosen = update({ width: 1080, height: 1920 });
    expect(chosen.canvas.auto).toBe(false);
    expect(revertEffects(chosen, diffDocs(doc, chosen)).doc.canvas).toEqual(doc.canvas);
  });

  it("never lets an automatic shape replace a chosen one", () => {
    const fits: OpInput = {
      type: "project.update",
      canvas: { width: 1080, height: 1920, auto: true, background: "#ffffff" },
    };
    const chosen = run(emptyProject({ auto: true }), {
      type: "project.update",
      canvas: { width: 1080, height: 1080 },
    });
    for (const doc of [chosen, emptyProject()]) {
      expect(run(doc, fits).canvas).toEqual({ ...doc.canvas, background: "#ffffff" });
    }
    const undecided = emptyProject({ auto: true });
    const fitted = run(undecided, fits);
    expect(fitted.canvas).toMatchObject({ width: 1080, height: 1920, auto: true });
    const undone = revertEffects(fitted, diffDocs(undecided, fitted)).doc;
    expect(undone.canvas).toEqual(undecided.canvas);
    expect(revertEffects(undone, diffDocs(fitted, undone)).doc.canvas).toEqual(fitted.canvas);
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

it("undo is refused when it would show another part of a clip that was cut by hand since", () => {
  const before = base();
  const after = run(before, { type: "range.delete", startMs: 0, endMs: 1000 });
  const effects = diffDocs(before, after);
  const [clip] = track(after, "trk_main").clips;
  const split = run(after, { type: "clip.split", clipId: clip!.id, atMs: 500, newClipId: "new" });
  expect(() => revertEffects(split, effects)).toThrow("are in the way");
  const louder = run(after, { type: "clip.update", clipId: clip!.id, patch: { gainDb: 3 } });
  expect(track(revertEffects(louder, effects).doc, "trk_main").clips[0]).toMatchObject({
    ...track(before, "trk_main").clips[0],
    gainDb: 3,
  });
});

it("undo removes a field that was not there before, also after storing as JSON", () => {
  const before = emptyProject();
  const after = structuredClone(before);
  Object.assign(after.tracks[0]!, { note: "new" });
  const stored = JSON.parse(JSON.stringify(diffDocs(before, after)));
  expect(revertEffects(after, stored)).toEqual({ doc: before, kept: 0 });
});

it("undo takes 0 and -0 as the same, because storing as JSON loses the sign", () => {
  const before = run(base(), { type: "clip.remove", clipIds: ["a"] });
  const after = run(before, { type: "clip.update", clipId: "b", patch: { startMs: -0 } });
  expect(findClip(after, "b")!.clip.startMs).toBe(-0);
  const stored = JSON.parse(JSON.stringify(diffDocs(before, after)));
  expect(revertEffects(after, stored)).toEqual({ doc: before, kept: 0 });
});

/** A title with keyframes is still cut in two when time inside it is deleted. */
const animated = { keyframes: { opacity: [{ atMs: 0, value: 0.5 }] } };

describe("a title cut in two plays its exit once, at the end of the second piece", () => {
  const title: OpInput = {
    type: "clip.add",
    trackId: "trk_overlay",
    clip: {
      type: "text",
      id: "t",
      text: "Hi",
      startMs: 0,
      durationMs: 4000,
      animateOut: "fade",
      transform: animated,
    },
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

describe("long lists of operations", () => {
  const text = (id: string, startMs: number, durationMs: number) => ({
    type: "text" as const,
    id,
    text: id,
    startMs,
    durationMs,
  });
  const many = (count: number, everyMs: number, durationMs: number) =>
    run(emptyProject(), {
      type: "track.add",
      track: {
        id: "many",
        kind: "visual",
        role: "overlay",
        name: "Many",
        clips: Array.from({ length: count }, (_, i) => text(`t${i}`, i * everyMs, durationMs)),
      },
    });
  const moveAll = (doc: ProjectDoc, trackId: string, byMs: number, overwrite: boolean): Op => ({
    type: "clip.move",
    moves: track(doc, "many").clips.map((c) => ({
      clipId: c.id,
      trackId,
      startMs: c.startMs + byMs,
    })),
    overwrite,
  });
  /** Far above what it takes, and far below what one slow step per clip would take. */
  const quickly = (doc: ProjectDoc, ops: Op[]) => {
    const from = performance.now();
    const next = applyOps(doc, ops);
    expect(performance.now() - from).toBeLessThan(2000);
    return next;
  };

  const HOUR = 3_600_000;
  /** An hour of speech in clips of the same length, with 2,250 captions over it. */
  const talk = (clips: number) => {
    const durationMs = HOUR / clips;
    const asset = { id: "talk", name: "talk.mp4", kind: "video" as const, durationMs: HOUR };
    return run(
      emptyProject(),
      { type: "asset.add", asset: { ...asset, width: 1920, height: 1080, hasAudio: true } },
      {
        type: "captions.set",
        trackId: "trk_captions",
        clips: Array.from({ length: 2250 }, (_, i) => ({
          type: "caption",
          id: `c${i}`,
          startMs: i * 1600,
          durationMs: 1600,
          words: [{ text: "word", startMs: 0, endMs: 1500 }],
        })),
      },
      ...Array.from({ length: clips }, (_, i): OpInput => {
        const at = i * durationMs;
        const clip = { id: `v${i}`, assetId: "talk", startMs: at, inMs: at, durationMs };
        return { type: "clip.add", trackId: "trk_main", clip: { type: "video", ...clip } };
      }),
    );
  };

  it("cuts a thousand fillers out of an hour, in any order", () => {
    const cuts = Array.from({ length: 1000 }, (_, i) =>
      Op.parse({ type: "range.delete", startMs: i * 3000 + 700, endMs: i * 3000 + 1000 }),
    );
    for (const ops of [cuts, cuts.toReversed()]) {
      const next = quickly(talk(1), ops);
      const { clips } = track(next, "trk_main");
      expect(projectDurationMs(next)).toBe(HOUR - 1000 * 300);
      expect(new Set(clips.map((c) => c.id)).size).toBe(clips.length);
      expect(clips.length).toBeGreaterThan(900);
    }
  });

  it("gives every cut in an hour a transition", () => {
    const transitionIn = { type: "crossfade", durationMs: 500 };
    const ops = Array.from({ length: 1199 }, (_, i) =>
      Op.parse({ type: "clip.update", clipId: `v${i + 1}`, patch: { transitionIn } }),
    );
    const { clips } = track(quickly(talk(1200), ops), "trk_main");
    expect(clips.filter((c) => "transitionIn" in c && c.transitionIn)).toHaveLength(1199);
  });

  it("moves 5,000 clips at once, with and without cutting what is in the way", () => {
    const doc = many(5000, 100, 100);
    for (const overwrite of [false, true]) {
      const next = quickly(doc, [moveAll(doc, "trk_overlay", 50, overwrite)]);
      expect(track(next, "trk_overlay").clips).toHaveLength(5000);
      expect(track(next, "many").clips).toEqual([]);
    }
  });

  it("cuts one clip into thousands of pieces, each with its own id", () => {
    const doc = run(many(2400, 20, 5), {
      type: "clip.add",
      trackId: "trk_main",
      clip: text("long", 0, 48_000),
    });
    const next = quickly(doc, [moveAll(doc, "trk_main", 5, true)]);
    expect(new Set(track(next, "trk_main").clips.map((c) => c.id)).size).toBe(4801);
  });

  it("takes 5,000 captions beside 5,000 clips, in a new track too", () => {
    const clips = Array.from({ length: 5000 }, (_, i) => ({
      type: "caption" as const,
      id: `c${i}`,
      startMs: i * 100,
      durationMs: 100,
      words: [{ text: "word", startMs: 0, endMs: 90 }],
    }));
    const extra = { id: "more", kind: "visual", role: "captions", name: "More", clips };
    for (const op of [
      { type: "captions.set", trackId: "trk_captions", clips },
      { type: "track.add", track: extra },
    ]) {
      const next = quickly(many(5000, 100, 100), [Op.parse(op)]);
      expect(next.tracks.flatMap((t) => t.clips)).toHaveLength(10_000);
    }
  });

  it("gives the same result as one operation at a time", () => {
    const ops: OpInput[] = [
      { type: "range.delete", startMs: 6000, endMs: 6500 },
      { type: "clip.split", clipId: "a", atMs: 2000, newClipId: "a_3" },
      { type: "range.delete", startMs: 1000, endMs: 1200 },
      { type: "clip.remove", clipIds: ["a_2"], ripple: "all" },
      { type: "range.delete", startMs: 4000, endMs: 4100 },
      { type: "clip.add", trackId: "trk_main", clip: text("t", 500, 300), overwrite: true },
      { type: "clip.trim", clipId: "b", edge: "end", toMs: 9000, ripple: "all" },
      { type: "clip.update", clipId: "b", patch: { name: "End" } },
    ];
    expect(run(base(), ...ops)).toEqual(ops.reduce((doc, op) => run(doc, op), base()));
  });

  it("hands back the same object for everything it left alone, and freezes the rest", () => {
    const doc = base();
    const rename = (name: string): OpInput => ({
      type: "clip.update",
      clipId: "a",
      patch: { name },
    });
    const next = run(doc, rename("1"), rename("2"), rename("3"), rename("4"));
    expect(findClip(next, "a")!.clip).toMatchObject({ name: "4" });
    expect(findClip(next, "b")!.clip).toBe(findClip(doc, "b")!.clip);
    expect(track(next, "trk_music")).toBe(track(doc, "trk_music"));
    expect(next.assets).toBe(doc.assets);
    expect(next.audio).toBe(doc.audio);
    expect(Object.isFrozen(findClip(next, "a")!.clip)).toBe(true);
    expect(findClip(doc, "a")!.clip).not.toMatchObject({ name: "4" });
  });

  it("hands back the same project when a move over other clips changes nothing", () => {
    const doc = base();
    const { startMs } = findClip(doc, "b")!.clip;
    const moves = [{ clipId: "b", trackId: "trk_main", startMs }];
    expect(run(doc, { type: "clip.move", moves, overwrite: true })).toBe(doc);
  });

  it("puts clips in order when a project is restored, so that cuts find them", () => {
    const doc = many(3, 1000, 1000);
    const saved = structuredClone(doc);
    track(saved, "many").clips.reverse();
    const cut: OpInput = { type: "range.delete", startMs: 2200, endMs: 2500 };
    const restored = run(emptyProject(), { type: "doc.restore", doc: saved });
    expect(run(restored, cut).tracks).toEqual(run(doc, cut).tracks);
  });

  it("can apply the same operations again after markers moved", () => {
    const ops = [
      { type: "markers.set" as const, markers: [{ id: "m", atMs: 5000, name: "Here" }] },
      { type: "range.delete" as const, startMs: 1000, endMs: 2000 },
    ].map((op) => Op.parse(op));
    const once = applyOps(base(), ops);
    expect(once.markers).toMatchObject([{ atMs: 4000 }]);
    expect(applyOps(base(), ops)).toEqual(once);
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

describe("the first captions of a track", () => {
  const TALL = { width: 1080, height: 1920 };
  const clip = (id: string, startMs = 0) => ({
    type: "caption" as const,
    id,
    startMs,
    durationMs: 500,
    words: [{ text: "Hello", startMs: 0, endMs: 400 }],
  });
  const set: OpInput = { type: "captions.set", trackId: "trk_captions", clips: [clip("c")] };
  const add: OpInput = { type: "clip.add", trackId: "trk_captions", clip: clip("c") };
  const style = (doc: ProjectDoc) => track(doc, "trk_captions").captionStyle!;

  it("get a place that phone apps leave free, whoever adds them", () => {
    const suited = captionLook({ canvas: TALL }, "classic");
    expect(suited.y).toBeLessThan(0.65);
    for (const op of [set, add]) expect(style(run(emptyProject(TALL), op))).toEqual(suited);
    // The shape that counts is the one it has by then.
    const canvas: OpInput = { type: "project.update", canvas: TALL };
    expect(style(run(emptyProject(), canvas, set))).toEqual(suited);
    expect(style(run(emptyProject(), set)).y).toBe(0.8);
  });

  it("keep a style that was chosen, and captions that are there stay in place", () => {
    const captionStyle = { ...captionLook({ canvas: TALL }, "bold"), y: 0.9 };
    const chosen: OpInput = {
      type: "track.update",
      trackId: "trk_captions",
      patch: { captionStyle },
    };
    expect(style(run(emptyProject(TALL), chosen, set))).toEqual(captionStyle);

    const placed = run(emptyProject(), set, { type: "project.update", canvas: TALL });
    const more: OpInput = { type: "clip.add", trackId: "trk_captions", clip: clip("d", 500) };
    const again: OpInput = { ...set, clips: [clip("e")] };
    for (const op of [more, again]) expect(style(run(placed, op)).y).toBe(0.8);
  });

  it("suit the picture again after its shape changed while there were none", () => {
    const shape = (width: number, height: number): OpInput => ({
      type: "project.update",
      canvas: { width, height },
    });
    const none: OpInput = { ...set, clips: [] };
    const wide = run(emptyProject(TALL), set, none, shape(1920, 1080), set);
    expect(style(wide)).toEqual(captionLook({ canvas: wide.canvas }, "classic"));
    const tall = run(emptyProject(), set, none, shape(1080, 1920), set);
    expect(style(tall)).toEqual(captionLook({ canvas: TALL }, "classic"));
  });

  it("all move together, also those that had a height of their own", () => {
    const own = { ...clip("d", 500), y: 0.2 };
    const placed = run(emptyProject(TALL), { ...set, clips: [clip("c"), own] });
    const heights = (doc: ProjectDoc) =>
      track(doc, "trk_captions").clips.map((one) => (one.type === "caption" ? one.y : 0));
    const styled = (patch: object): OpInput => ({
      type: "track.update",
      trackId: "trk_captions",
      patch: { captionStyle: { ...style(placed), ...patch } },
    });
    expect(heights(run(placed, styled({ highlight: "box" })))).toEqual([undefined, 0.2]);
    expect(heights(run(placed, styled({ y: 0.4 })))).toEqual([undefined, undefined]);
  });

  it("move into the free area, also when they are too large for it", () => {
    const large = { ...captionLook({ canvas: TALL }, "classic").text, size: 0.6 };
    expect(safeCaptionY({ y: 0.8, text: large })).toBe(SAFE.top);
  });

  it("give the old style back when they are undone", () => {
    const before = emptyProject(TALL);
    const after = run(before, set);
    expect(revertEffects(after, diffDocs(before, after)).doc).toEqual(before);
  });
});

describe("a project that can always be read again", () => {
  const title = (id: string, startMs: number, durationMs: number, trackId = "trk_overlay") =>
    ({
      type: "clip.add",
      trackId,
      clip: { type: "text", id, text: "Hi", startMs, durationMs },
    }) satisfies OpInput;

  it("refuses the clip, the track, and the hour that would be too many", () => {
    const clips = Array.from({ length: 5000 }, (_, i) => ({
      ...title(`t${i}`, i * 10, 10).clip,
      transform: animated,
    }));
    const more = { id: "more", kind: "visual", role: "overlay", name: "More" } as const;
    const full = run(emptyProject(), { type: "track.add", track: { ...more, clips } });
    expect(code(() => run(full, title("last", 90_000, 10, "more")))).toBe("invalid");
    expect(code(() => run(full, { type: "range.delete", startMs: 3, endMs: 6 }))).toBe("invalid");

    const add = (i: number): OpInput => ({ type: "track.add", track: { ...more, id: `m${i}` } });
    const tracks = run(emptyProject(), ...Array.from({ length: 95 }, (_, i) => add(i)));
    expect(code(() => run(tracks, add(95)))).toBe("invalid");

    const day = run(emptyProject(), title("day", 86_000_000, 86_400_000));
    const again: OpInput = { type: "clip.duplicate", clipId: "day", newClipId: "day_2" };
    expect(code(() => run(day, again))).toBe("invalid");
  });

  it("refuses an undo that would bring back too many markers", () => {
    const set = (doc: ProjectDoc, name: string, count: number) => {
      const markers = Array.from({ length: count }, (_, i) => ({ id: name + i, atMs: i, name }));
      return run(doc, { type: "markers.set", markers });
    };
    const before = set(emptyProject(), "a", 600);
    const removed = set(before, "a", 0);
    const effects = diffDocs(before, removed);
    expect(code(() => revertEffects(set(removed, "b", 600), effects))).toBe("invalid");
  });

  it("refuses a whole project with clips that overlap or share an id", () => {
    const restore = (...clips: ReturnType<typeof title>[]) => {
      const doc = structuredClone(emptyProject());
      track(doc, "trk_overlay").clips = clips.map((op) => Clip.parse(op.clip));
      return code(() => run(emptyProject(), { type: "doc.restore", doc }));
    };
    expect(restore(title("a", 0, 1000), title("b", 500, 1000))).toBe("overlap");
    expect(restore(title("a", 0, 1000), title("a", 1000, 1000))).toBe("duplicate_id");
  });

  it("says in plain words why it cannot read an edit", () => {
    const clips = Array.from({ length: 5001 }, (_, i) => ({
      ...{ type: "caption" as const, id: `c${i}`, startMs: i * 10, durationMs: 10 },
      words: [{ text: "so", startMs: 0, endMs: 10 }],
    }));
    const captions = (count: number): OpInput[] => [
      { type: "captions.set", trackId: "trk_captions", clips: clips.slice(0, count) },
    ];
    expect(readOps(captions(5000))).toHaveLength(1);
    expect(() => readOps(captions(5001))).toThrow("One edit can hold 5000 parts");
    expect(code(() => readOps(captions(5001)))).toBe("invalid");

    const [cue] = clips;
    const words = Array.from({ length: 1000 }, () => cue!.words[0]!);
    const long: OpInput = { type: "captions.set", trackId: "t", clips: [{ ...cue!, words }] };
    expect(() => readOps([long])).toThrow("One of the values is not possible");
    expect(() => readOps([title("a", -1, 1000)])).toThrow("One of the values is not possible");
  });

  it("says when one edit has too many operations", () => {
    const cuts = (count: number): OpInput[] =>
      Array(count).fill({ type: "range.delete", startMs: 0, endMs: 100 });
    expect(readOps(cuts(MAX_OPS))).toHaveLength(MAX_OPS);
    expect(() => readOps(cuts(MAX_OPS + 1))).toThrow("Do it in smaller parts.");
    expect(code(() => readOps(cuts(MAX_OPS + 1)))).toBe("invalid");
  });
});

it("moves the later scenes when something is inserted at the very start", () => {
  const markers = [
    { id: "one", atMs: 0, name: "Start" },
    { id: "two", atMs: 5000, name: "Middle" },
  ];
  const doc = run(
    base(),
    { type: "markers.set", markers },
    {
      type: "clip.add",
      trackId: "trk_main",
      clip: { type: "text", id: "intro", text: "Hi", startMs: 0, durationMs: 3000 },
      ripple: "all",
    },
  );
  expect(doc.markers.map((m) => m.atMs)).toEqual([0, 8000]);
});

it("takes the marker of a scene away with the scene, and brings it back on undo", () => {
  const markers = [
    { id: "one", atMs: 0, name: "Start" },
    { id: "two", atMs: 10_000, name: "Middle" },
    { id: "three", atMs: 20_000, name: "End" },
  ];
  const before = run(base(), video("c", 20_000, 5000), { type: "markers.set", markers });
  const left = (...ops: OpInput[]) => run(before, ...ops).markers.map((m) => [m.id, m.atMs]);
  const remove = (...clipIds: string[]): OpInput => ({
    type: "clip.remove",
    clipIds,
    ripple: "all",
  });
  const cut = (startMs: number, endMs: number): OpInput => ({
    type: "range.delete",
    startMs,
    endMs,
  });

  const [one, two, three] = [
    ["one", 0],
    ["two", 10_000],
    ["three", 20_000],
  ];
  expect(left(remove("a"))).toEqual([
    ["two", 0],
    ["three", 10_000],
  ]);
  expect(left(remove("b"))).toEqual([one, ["three", 10_000]]);
  expect(left(remove("c"))).toEqual([one, two]);
  expect(left(remove("a", "b"))).toEqual([["three", 0]]);
  // A scene of which something is left keeps its marker.
  expect(left(cut(10_000, 12_000))).toEqual([one, two, ["three", 18_000]]);
  expect(left(cut(8000, 12_000))).toEqual([one, ["two", 8000], ["three", 16_000]]);
  expect(left(cut(20_000, 21_000))).toEqual([one, two, three]);

  const after = run(before, remove("b"));
  expect(revertEffects(after, diffDocs(before, after)).doc.markers).toEqual(before.markers);
});

it("undo puts a removed track back in its place, also after another was added", () => {
  const before = base();
  const removed = run(before, { type: "track.remove", trackId: "trk_main" });
  const track = { id: "trk_new", kind: "visual", role: "overlay", name: "New" } as const;
  const now = run(removed, { type: "track.add", track });
  const { doc } = revertEffects(now, diffDocs(before, removed));
  expect(doc.tracks.map((t) => t.id)).toEqual([...before.tracks.map((t) => t.id), "trk_new"]);
});

it("keeps an image that a graphic still shows", () => {
  const size = { durationMs: null, width: 10, height: 10, hasAudio: false };
  const before = base();
  const added = run(
    before,
    { type: "asset.add", asset: { id: "ast_i", kind: "image", name: "photo.png", ...size } },
    {
      type: "clip.add",
      trackId: "trk_overlay",
      clip: {
        ...{ type: "graphic", id: "g", startMs: 0, durationMs: 3000 },
        graphic: { template: "photo", content: { items: [{ image: "ast_i" }] } },
      },
    },
  );
  expect(code(() => run(added, { type: "asset.remove", assetId: "ast_i" }))).toBe("in_use");
  const edited = run(added, { type: "clip.update", clipId: "g", patch: { name: "Mine" } });
  const { doc } = revertEffects(edited, diffDocs(before, added));
  expect(findClip(doc, "g")).not.toBeNull();
  expect(doc.assets.ast_i).toBeDefined();
});
