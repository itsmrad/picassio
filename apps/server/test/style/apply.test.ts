import {
  applyOps,
  type Clip,
  captionCues,
  clipEnd,
  emptyProject,
  newCaptionStyle,
  Op,
  type ProjectDoc,
  projectDurationMs,
  spokenWords,
  Track,
} from "@picassio/core";
import { parseGraphic } from "@picassio/graphics";
import { FONT_NAMES } from "@picassio/render";
import { describe, expect, test } from "vitest";
import { applyStyle, planStyle, type StyleContext } from "../../src/style/apply.ts";
import { readCorrections } from "../../src/style/corrections.ts";
import { distance } from "../../src/style/distance.ts";
import { measure, type StyleValues } from "../../src/style/fields.ts";
import { graded, gradeFor } from "../../src/style/grade.ts";
import { captionStyleFor, themeFor } from "../../src/style/make.ts";
import type { Part } from "../../src/style/parts.ts";
import { PRESETS, presetProblems, presetValues } from "../../src/style/presets.ts";
import { usable } from "../../src/style/service.ts";

const TALK = 40_000;
const asset = (id: string, kind: "video" | "audio" | "image", durationMs: number | null) => ({
  ...{ id, kind, name: id, durationMs, hasAudio: kind !== "image" },
  ...{ width: kind === "audio" ? null : 1920, height: kind === "audio" ? null : 1080 },
});

/** One long take of talking, three silent shots after it, a title, a graphic, and music. */
function project(canvas: Partial<ProjectDoc["canvas"]> = {}): ProjectDoc {
  const doc = emptyProject(canvas);
  doc.assets = Object.fromEntries(
    [
      asset("talk", "video", TALK),
      asset("broll", "video", 30_000),
      asset("song", "audio", 90_000),
    ].map((a) => [a.id, a]),
  );
  const put = (id: string, clips: unknown[]) => {
    const i = doc.tracks.findIndex((t) => t.id === id);
    doc.tracks[i] = Track.parse({ ...doc.tracks[i], clips });
  };
  put("trk_main", [
    { type: "video", id: "a", assetId: "talk", startMs: 0, durationMs: TALK },
    ...[0, 1, 2, 3].map((n) => ({
      ...{ type: "video", id: `b${n}`, assetId: "broll", startMs: TALK + n * 4000 },
      ...{ durationMs: 4000, inMs: [20_000, 3000, 12_000, 0][n] },
    })),
  ]);
  put("trk_overlay", [
    { type: "text", id: "t", startMs: 1000, durationMs: 2000, text: "Hello" },
    {
      ...{ type: "graphic", id: "g", startMs: 5000, durationMs: 4000 },
      graphic: { template: "title", theme: "signal", content: { title: "One idea" } },
    },
  ]);
  put("trk_music", [
    { type: "audio", id: "m", assetId: "song", startMs: 0, durationMs: TALK + 16_000 },
  ]);
  return doc;
}

/** Five words, then a pause that is short, or long after every third group. */
const spoken = (() => {
  const words = [];
  let at = 200;
  for (let n = 0; at < TALK - 3000; n++) {
    for (const text of ["this", "is", "how", "it", "works."]) {
      words.push({ text, startMs: at, endMs: at + 280 });
      at += 300;
    }
    at += n % 3 === 2 ? 2000 : 250;
  }
  return words;
})();
const look = {
  brightness: 0.45,
  contrast: 0.7,
  saturation: 0.2,
  warmth: 0.02,
  vignette: 0,
  grain: 0.05,
};
const context: StyleContext = {
  transcripts: new Map([["talk", spoken]]),
  looks: new Map([
    ["talk", look],
    ["broll", look],
  ]),
  levels: new Map([
    ["talk", -20],
    ["song", -14],
  ]),
};
const fast = presetValues("fast-talking-head");
const calm = presetValues("quiet-documentary");
const loud = presetValues("loud-challenge");

const track = (doc: ProjectDoc, id: string) => doc.tracks.find((t) => t.id === id)!;
const main = (doc: ProjectDoc) => track(doc, "trk_main").clips;
const scaleOf = (clip: Clip) => ("transform" in clip ? clip.transform.scale : 0);

describe("applying a style", () => {
  test("every preset gives operations that a project accepts", () => {
    expect(presetProblems()).toEqual([]);
    for (const { id, values } of PRESETS) {
      for (const canvas of [{}, { width: 1080, height: 1920 }]) {
        const doc = project(canvas);
        const ops = applyStyle(doc, values, context);
        expect(ops.length, id).toBeGreaterThan(5);
        const after = applyOps(
          doc,
          ops.map((op) => Op.parse(op)),
        );
        expect(projectDurationMs(after), id).toBeGreaterThan(20_000);
      }
    }
  });

  test("long pauses get as short as the style's, and the words stay", () => {
    const { doc } = planStyle(project(), fast, { ...context, parts: ["pauses", "captions"] });
    expect(projectDurationMs(doc)).toBeLessThan(projectDurationMs(project()) - 5000);
    const said = track(doc, "trk_captions").clips.flatMap((c) =>
      c.type === "caption" ? c.words : [],
    );
    expect(said).toHaveLength(spoken.length);
  });

  test("one take gets the style's rhythm, by framing, between words", () => {
    const parts = ["shots"] as const;
    const { doc } = planStyle(project(), fast, { ...context, parts });
    const pieces = main(doc).filter((c) => c.type === "video" && c.assetId === "talk");
    const usual = fast["pace.shotMs"]!;
    expect(pieces.length).toBeGreaterThan((TALK / usual) * 0.7);
    expect(pieces.length).toBeLessThan((TALK / usual) * 1.4);
    pieces.slice(1).forEach((clip, i) => {
      expect(clip.startMs).toBe(clipEnd(pieces[i]!));
      expect(scaleOf(clip)).not.toBe(scaleOf(pieces[i]!));
    });
    const midWord = pieces
      .slice(1)
      .filter((c) => spoken.some((w) => c.startMs > w.startMs + 40 && c.startMs < w.endMs - 40));
    expect(midWord).toHaveLength(0);
  });

  test("cuts that are there already get the closer framing, also when no shot is long", () => {
    // Somebody who pauses after every two seconds.
    const talk = Array.from({ length: 70 }, (_, i) => {
      const startMs = i * 300 + Math.floor(i / 7) * 700;
      return { text: "word", startMs, endMs: startMs + 280 };
    });
    const about = { ...context, transcripts: new Map([["talk", talk]]) };
    const doc = project();
    track(doc, "trk_main").clips = [{ ...main(doc)[0]!, durationMs: 27_300 }];
    track(doc, "trk_overlay").clips = [];
    const { doc: once, made, parts } = planStyle(doc, fast, about);
    const scales = main(once).map(scaleOf);
    expect(scales.length).toBeGreaterThan(8);
    expect(scales).toEqual(scales.map((_, i) => (i % 2 ? 1.18 : 1)));
    const shots = parts.find((p) => p.part === "shots");
    const near = scales.filter((s) => s > 1).length;
    expect(shots).toMatchObject({ result: "changed", done: `${near} closer framings added` });

    // Again, it does not get closer still. A style without them takes them back.
    expect(planStyle(once, fast, { ...about, made }).ops).toEqual([]);
    const after = main(planStyle(once, calm, { ...about, made }).doc);
    expect(after.map(scaleOf)).toEqual(after.map(() => 1));

    // One that someone framed by hand stays.
    const { id } = main(once)[3]!;
    const edited = applyOps(once, [
      { type: "clip.update", clipId: id, patch: { transform: { scale: 1.4 } } },
    ]);
    for (const { id: name, values } of PRESETS) {
      const later = main(planStyle(edited, values, { ...about, made, parts: ["shots"] }).doc);
      expect(scaleOf(later.find((c) => c.id === id)!), name).toBe(1.4);
    }
  });

  test("closer framings of an earlier style go when the next one says nothing about them", () => {
    const parts = ["shots"] as const;
    const near = (doc: ProjectDoc) => main(doc).filter((c) => scaleOf(c) > 1).length;
    const stayed: string[] = [];
    let tried = 0;
    for (const { id, values } of PRESETS) {
      const first = planStyle(project(), values, { ...context, parts });
      if (!near(first.doc)) continue;
      for (const { id: name, values: next } of PRESETS) {
        const { "zoom.punchesPerMin": _, "cuts.jump": __, ...silent } = next;
        tried++;
        const { doc } = planStyle(first.doc, silent, { ...context, parts, made: first.made });
        if (near(doc)) stayed.push(`${id}, then ${name}`);
      }
    }
    expect(tried).toBeGreaterThan(10);
    expect(stayed).toEqual([]);
  });

  test("a closer framing also goes from under a slow zoom that stays", () => {
    const parts = ["shots"] as const;
    // What shows: the keyframes of a zoom replace the size of the shot.
    const widest = (clip: Clip) => {
      const zoom = "transform" in clip ? (clip.transform.keyframes.scale ?? []) : [];
      return zoom.length ? Math.min(...zoom.map((k) => k.value)) : scaleOf(clip);
    };
    const near = (doc: ProjectDoc) => main(doc).filter((c) => widest(c) > 1.001);
    const zooms = (doc: ProjectDoc) =>
      main(doc).filter((c) => "transform" in c && c.transform.keyframes.scale?.length).length;
    const zooming: StyleValues = { "zoom.driftShare": 0.2, "zoom.drift": 2 };
    const first = planStyle(project(), { ...fast, ...zooming }, { ...context, parts });
    const count = near(first.doc).length;
    expect(count).toBeGreaterThan(3);

    // The same pace and zooms, but whole takes again would be further from it, so the cuts stay.
    const { "zoom.punchesPerMin": _, "cuts.jump": __, ...wide } = { ...fast, ...zooming };
    const next = planStyle(first.doc, wide, { ...context, parts, made: first.made });
    expect(near(next.doc)).toEqual([]);
    expect(zooms(next.doc)).toBe(zooms(first.doc));
    expect(next.parts[0]!.done).toBe(`${count} closer framings removed`);

    // The zooms are still known as the style's, and one set by hand stays as it was.
    const none = { ...wide, "zoom.driftShare": 0 };
    expect(zooms(planStyle(next.doc, none, { ...context, parts, made: next.made }).doc)).toBe(0);
    const mine = near(first.doc)[0]!;
    const scale = [
      { atMs: 0, value: 1.5, ease: "linear" as const },
      { atMs: mine.durationMs, value: 2, ease: "linear" as const },
    ];
    const patch = { transform: { keyframes: { scale } } };
    const edited = applyOps(first.doc, [{ type: "clip.update", clipId: mine.id, patch }]);
    const after = planStyle(edited, wide, { ...context, parts, made: first.made });
    expect(near(after.doc)).toEqual([main(edited).find((c) => c.id === mine.id)]);
    expect(after.parts[0]!.done).toBe(`${count - 1} closer framings removed`);
  });

  test("cuts by hand do not bring more closer framings than the style has", () => {
    const values: StyleValues = { "pace.shotMs": 2000, "zoom.punchesPerMin": 2, "cuts.jump": 0.1 };
    const cuts = Array.from({ length: 19 }, (_, i) => ({
      ...{ type: "clip.split" as const, clipId: "a", atMs: TALK - (i + 1) * 2000 },
      newClipId: `cut${i}`,
    }));
    const { doc } = planStyle(applyOps(project(), cuts), values, { ...context, parts: ["shots"] });
    const near = main(doc).filter((c) => scaleOf(c) > 1);
    const talk = main(doc).filter((c) => c.type === "video" && c.assetId === "talk");
    const changes = talk.filter((c, i) => i && scaleOf(c) !== scaleOf(talk[i - 1]!));
    expect(near.length).toBeGreaterThan(0);
    expect(changes.length).toBeLessThanOrEqual(3);
  });

  test("a part that is not measured is never said to be like the style", () => {
    for (const { id, values } of PRESETS) {
      const { doc, made } = planStyle(project(), values, context);
      for (const p of planStyle(doc, values, { ...context, made }).parts) {
        if (p.result === "same") expect(p.before, `${id} ${p.part}`).not.toBeNull();
        else expect(p.why, `${id} ${p.part}`).toBeTruthy();
      }
    }
  });

  test("a take is not split more often than the style itself jumps", () => {
    const values: StyleValues = { "pace.shotMs": 2000, "zoom.punchesPerMin": 2, "cuts.jump": 0.1 };
    const { doc, notes } = planStyle(project(), values, { ...context, parts: ["shots"] });
    const pieces = main(doc).filter((c) => c.type === "video" && c.assetId === "talk");
    expect([2, 3]).toContain(pieces.length);
    expect(notes.join(" ")).toContain("add more footage");
  });

  test("another style starts from the whole takes again", () => {
    const parts = ["shots"] as const;
    const { doc: once, made } = planStyle(project(), fast, { ...context, parts });
    const twice = planStyle(once, calm, { ...context, parts, made }).doc;
    expect(main(twice).map((c) => [c.id, c.startMs, c.durationMs])).toEqual(
      main(project()).map((c) => [c.id, c.startMs, c.durationMs]),
    );
    expect(
      main(twice).filter((c) => "transform" in c && c.transform.keyframes.scale?.length),
    ).toHaveLength(3);
    const same = planStyle(once, fast, { ...context, parts, made }).doc;
    expect(main(same).length).toBe(main(once).length);
  });

  describe("slow zooms of an earlier style", () => {
    const parts = ["shots"] as const;
    const zoomed = (doc: ProjectDoc) =>
      main(doc).filter((c) => "transform" in c && c.transform.keyframes.scale?.length);
    const firsts = PRESETS.map(({ id, values }) => ({
      id,
      first: planStyle(project(), values, { ...context, parts }),
    })).filter(({ first }) => zoomed(first.doc).length);
    const nexts: Array<[string, StyleValues]> = [
      ...PRESETS.map(({ id, values }): [string, StyleValues] => {
        const { "zoom.driftShare": _, ...silent } = values;
        return [id, silent];
      }),
      ["only a shot length", { "pace.shotMs": 4000 }],
    ];

    test("go when the next style says nothing about them, or wants none", () => {
      expect(firsts.length).toBeGreaterThan(3);
      const stayed: string[] = [];
      for (const { id, first } of firsts) {
        for (const [name, silent] of nexts) {
          for (const style of [silent, { ...silent, "zoom.driftShare": 0 }]) {
            const next = planStyle(first.doc, style, { ...context, parts, made: first.made });
            const { result } = next.parts[0]!;
            if (zoomed(next.doc).length || result !== "changed")
              stayed.push(`${id}, then ${name} (${style["zoom.driftShare"]}): ${result}`);
          }
        }
      }
      expect(stayed).toEqual([]);
    });

    test("go too when someone set a strong zoom by hand, and that one stays", () => {
      for (const { id, first } of firsts) {
        const mine = main(first.doc).at(-1)!;
        const scale = [
          { atMs: 0, value: 1, ease: "linear" as const },
          { atMs: mine.durationMs, value: 3, ease: "linear" as const },
        ];
        const patch = { transform: { keyframes: { scale } } };
        const doc = applyOps(first.doc, [{ type: "clip.update", clipId: mine.id, patch }]);
        for (const [name, silent] of nexts) {
          const style = { ...silent, "zoom.driftShare": 0 };
          const next = planStyle(doc, style, { ...context, parts, made: first.made });
          const left = zoomed(next.doc).map((c) => c.id);
          expect(left, `${id}, then ${name}`).toEqual([mine.id]);
        }
      }
    });
  });

  test("a silent demonstration stays, and so does what someone placed in a pause", () => {
    const quiet = spoken.filter((w) => w.endMs < 10_000 || w.startMs > 25_000);
    const transcripts = new Map([["talk", quiet]]);
    const doc = project();
    const [pause] = quiet.flatMap((w, i) =>
      (quiet[i + 1]?.startMs ?? 0) - w.endMs > 1500 ? [w.endMs + 700] : [],
    );
    const title = { ...track(doc, "trk_overlay").clips[0]!, startMs: pause!, durationMs: 400 };
    const shown = { ...title, id: "shown", startMs: 12_000, durationMs: 9000 };
    track(doc, "trk_overlay").clips = [title, shown];
    for (const { id, values } of PRESETS) {
      const parts = ["pauses"] as const;
      const { doc: after, notes, parts: reports } = planStyle(doc, values, { transcripts, parts });
      const titles = track(after, "trk_overlay").clips;
      expect(
        titles.map((c) => c.durationMs),
        id,
      ).toEqual([400, 9000]);
      const said = [...notes, reports[0]!.why].join(" ");
      expect(said, id).toContain("1 silent part longer than 4 seconds stayed");
    }
    const { notes, parts } = planStyle(doc, fast, { transcripts, parts: ["pauses"] });
    expect([...notes, parts[0]!.why].join(" ")).toContain("1 pause stayed, because a title");
  });

  test("a picture shown in a pause of a voiceover stays", () => {
    const doc = project();
    const pictures = main(doc).filter((c) => c.id !== "a");
    const lone = spoken.findIndex((w, i) => (spoken[i + 1]?.startMs ?? 0) - w.endMs > 1500);
    const gap = [spoken[lone]!.endMs, spoken[lone + 1]!.startMs] as const;
    const edges = [0, gap[0] + 700, gap[1] - 700, TALK];
    track(doc, "trk_main").clips = pictures.slice(0, 3).map((c, i) => ({
      ...c,
      ...{ startMs: edges[i]!, durationMs: edges[i + 1]! - edges[i]! },
    }));
    const voice = { type: "audio", id: "v", assetId: "talk", startMs: 0, durationMs: TALK };
    doc.tracks.push(
      Track.parse({ id: "trk_v", name: "Voice", kind: "audio", role: "voice", clips: [voice] }),
    );
    for (const { id, values } of PRESETS) {
      const { doc: after } = planStyle(doc, values, { ...context, parts: ["pauses"] });
      const shown = new Map(main(after).map((c) => [c.id, c.durationMs]));
      expect([...shown.keys()], id).toEqual(expect.arrayContaining(["b0", "b1", "b2"]));
      expect(shown.get("b1"), id).toBe(edges[2]! - edges[1]!);
    }
    const { notes, parts } = planStyle(doc, fast, { ...context, parts: ["pauses"] });
    expect(parts[0]!.result).toBe("closer");
    expect(notes.join(" ")).toContain("1 pause stayed");
  });

  test("filler words that came back are not said to be gone", () => {
    const filler = { text: "um", language: "en" };
    const um = spoken.map((w, i) => (i % 5 === 2 && i < 40 ? { ...w, ...filler } : w));
    const cut = { ...context, transcripts: new Map([["talk", um]]), parts: ["pauses"] as const };
    expect(planStyle(project(), fast, cut).notes.join(" ")).toContain('such as "uh" went too');

    const even = um.map((w, i) => ({ ...w, startMs: i * 500, endMs: i * 500 + 350 }));
    const same = { ...cut, transcripts: new Map([["talk", even]]) };
    const values: StyleValues = { "voice.pauseMs": 150, "voice.longPauseMs": 150 };
    const { ops, notes } = planStyle(project(), values, same);
    expect(ops).toEqual([]);
    expect(notes.join(" ")).not.toContain("went too");
  });

  test("applying again keeps what was changed by hand since, and says so", () => {
    const first = planStyle(project(), fast, context);
    const pieces = main(first.doc).filter((c) => c.id.includes("~"));
    const [muted, zoomed, graded, faded] = [
      pieces[1]!,
      pieces[3]!,
      pieces[5]!,
      main(first.doc).at(-1)!,
    ];
    const keys = [
      { atMs: 0, value: 1, ease: "linear" as const },
      { atMs: 500, value: 1.6, ease: "linear" as const },
    ];
    const gray = { saturation: -1, contrast: 0.3 };
    const edited = applyOps(first.doc, [
      { type: "clip.update", clipId: muted.id, patch: { muted: true } },
      {
        ...{ type: "clip.update", clipId: zoomed.id },
        patch: { transform: { keyframes: { scale: keys } } },
      },
      { type: "clip.update", clipId: graded.id, patch: { color: gray } },
      {
        ...{ type: "clip.update", clipId: faded.id },
        patch: { transitionIn: { type: "fadeBlack", durationMs: 700 } },
      },
    ]);
    // As the database gives it back.
    const { made } = JSON.parse(JSON.stringify(first));
    for (const { id, values } of PRESETS) {
      const { doc, notes } = planStyle(edited, values, { ...context, made });
      const after = new Map(main(doc).map((c) => [c.id, c]));
      expect(after.get(muted.id), id).toMatchObject({ muted: true });
      expect(after.get(zoomed.id), id).toMatchObject({
        transform: { keyframes: { scale: keys } },
      });
      expect(after.get(graded.id), id).toMatchObject({ color: gray });
      expect(after.get(faded.id), id).toMatchObject({ transitionIn: { type: "fadeBlack" } });
      expect(notes.join(" "), id).toContain("Kept as you set it by hand: ");
    }
  });

  test("captions, titles, graphics, and music someone changed stay, and are named", () => {
    const styled = planStyle(project(), fast, context);
    const starts = [
      { doc: project(), made: {} },
      // As the database gives it back, with the fields in another order.
      { doc: styled.doc, made: JSON.parse(JSON.stringify(styled.made)) },
    ];
    for (const { doc, made } of starts) {
      const { captionStyle } = track(doc, "trk_captions");
      const edited = applyOps(doc, [
        {
          ...{ type: "track.update", trackId: "trk_captions" },
          patch: { captionStyle: { ...captionStyle!, y: 0.33 } },
        },
        { type: "clip.update", clipId: "t", patch: { style: { font: "Caveat", weight: 400 } } },
        {
          ...{ type: "clip.update", clipId: "g" },
          patch: { graphic: { template: "title", theme: { ...themeFor(calm), name: "Mine" } } },
        },
        { type: "track.update", trackId: "trk_music", patch: { gainDb: -21 } },
        { type: "project.update", ducking: { amountDb: -3 } },
      ]);
      const clip = (doc: ProjectDoc, id: string) =>
        track(doc, "trk_overlay").clips.find((c) => c.id === id);
      for (const { id, values } of PRESETS) {
        const { doc: after, notes } = planStyle(edited, values, { ...context, made });
        expect(track(after, "trk_captions").captionStyle!.y, id).toBe(0.33);
        expect(clip(after, "t"), id).toMatchObject({ style: { font: "Caveat", weight: 400 } });
        expect(clip(after, "g"), id).toMatchObject({ graphic: { theme: { name: "Mine" } } });
        // A pause cut under the graphic has made two pieces of it.
        expect(notes.join(" "), id).toMatch(/1 title, [12] graphic/);
        if (!values["music.on"]) continue;
        expect(track(after, "trk_music").gainDb, id).toBe(-21);
        expect(after.audio.ducking.amountDb, id).toBe(-3);
        expect(notes.join(" "), id).toContain("1 music level");
      }

      const off = applyOps(doc, [
        { type: "track.update", trackId: "trk_music", patch: { muted: true } },
        { type: "track.update", trackId: "trk_captions", patch: { hidden: true } },
      ]);
      const { doc: after, notes } = planStyle(off, fast, { ...context, made });
      expect(track(after, "trk_music").muted).toBe(true);
      expect(track(after, "trk_captions").hidden).toBe(true);
      expect(notes.join(" ")).toMatch(/1 hidden caption track, .*1 muted music track/);
    }
  });

  test("another style replaces the captions, titles, graphics, and music of the one before", () => {
    const { doc, made } = planStyle(project(), fast, context);
    const shuffled = JSON.parse(JSON.stringify(doc), (_, value) =>
      value && typeof value === "object" && !Array.isArray(value)
        ? Object.fromEntries(Object.entries(value).reverse())
        : value,
    );
    const next = planStyle(shuffled, loud, { ...context, made });
    const direct = planStyle(project(), loud, context).doc;
    const looks = ({ tracks, audio }: ProjectDoc) => [
      tracks.map((t) => [t.muted, t.hidden, t.captionStyle?.highlight, t.captionStyle?.text.font]),
      tracks.flatMap((t) => t.clips.map((c) => (c.type === "text" ? c.style.font : ""))).join(""),
      audio.ducking.amountDb,
    ];
    expect(looks(next.doc)).toEqual(looks(direct));
    expect(next.notes.join(" ")).not.toContain("by hand");
  });

  test("captions nobody has styled take the style, also on a phone's picture", () => {
    const [tall, wide] = [
      { width: 1080, height: 1920 },
      { width: 1920, height: 1080 },
    ];
    // The last one was turned after its captions were added.
    for (const [canvas, then] of [
      [tall, tall],
      [wide, wide],
      [tall, wide],
    ] as const) {
      const bare = project(canvas);
      const captionStyle = newCaptionStyle(bare, track(bare, "trk_captions"));
      const captioned = applyOps(bare, [
        { type: "track.update", trackId: "trk_captions", patch: { captionStyle } },
        {
          type: "captions.set",
          trackId: "trk_captions",
          clips: captionCues(spokenWords(bare, context.transcripts!), 4),
        },
      ]);
      const doc = { ...captioned, canvas: { ...captioned.canvas, ...then } };
      for (const { id, values } of PRESETS) {
        const { doc: after, notes } = planStyle(doc, values, context);
        const { captionStyle: look, hidden } = track(after, "trk_captions");
        if (values["captions.on"]) expect(look, id).not.toEqual(captionStyle);
        else expect(hidden, id).toBe(true);
        expect(notes.join(" "), id).not.toContain("by hand");
      }
    }
  });

  test("after a style is undone, another one still sets everything", () => {
    const undone = project();
    const { made } = planStyle(undone, fast, context);
    for (const { id, values } of PRESETS) {
      const next = planStyle(undone, values, { ...context, made });
      const direct = planStyle(undone, values, context);
      expect(next.notes, id).toEqual(direct.notes);
      expect(next.parts, id).toEqual(direct.parts);
      const themes = ({ doc }: typeof next) =>
        track(doc, "trk_overlay").clips.flatMap((c) =>
          c.type === "graphic" ? [c.graphic.theme] : [],
        );
      expect(themes(next), id).toEqual(themes(direct));
    }
  });

  test("zooms do not add up when a piece is cut by hand and the style comes again", () => {
    const parts = ["shots"] as const;
    const first = planStyle(project(), fast, { ...context, parts });
    const near = first.doc.tracks.flatMap((t) => t.clips.filter((c) => scaleOf(c) > 1.05));
    const [close] = near.sort((a, b) => b.durationMs - a.durationMs);
    const atMs = Math.round(close!.startMs + close!.durationMs / 2);
    const cut = applyOps(first.doc, [
      { type: "clip.split", clipId: close!.id, atMs, newClipId: "mine" },
    ]);
    const quicker = { ...fast, "pace.shotMs": 400, "zoom.punchesPerMin": 90 };
    const again = planStyle(cut, quicker, { ...context, parts, made: first.made }).doc;
    expect(main(again).length).toBeGreaterThan(main(cut).length);
    expect(Math.max(...main(again).map(scaleOf))).toBeCloseTo(Math.max(...near.map(scaleOf)), 3);
  });

  test("odd values and a very long video still give a plan that a project accepts", () => {
    const odd: StyleValues = { "cuts.mix": {}, "pace.shotMs": 1, "zoom.punchesPerMin": 60 };
    const plan = planStyle(project(), odd, context);
    expect(
      applyOps(
        project(),
        plan.ops.map((op) => Op.parse(op)),
      ),
    ).toEqual(plan.doc);

    const longMs = 40 * 60_000;
    const doc = project();
    doc.assets.talk = { ...doc.assets.talk!, durationMs: longMs };
    const take = { ...main(doc)[0]!, durationMs: longMs };
    doc.tracks = doc.tracks.map((t) => (t.role === "main" ? { ...t, clips: [take] } : t));
    const words = Array.from({ length: 6500 }, (_, i) => ({
      ...{ text: i % 9 ? "word" : "end.", startMs: i * 360, endMs: i * 360 + 300 },
    }));
    const transcripts = new Map([["talk", words]]);
    const values = { ...loud, "captions.wordsPerCue": 1 };
    let made = {};
    let current = doc;
    for (const _ of ["first", "again"]) {
      const from = process.cpuUsage();
      const long = planStyle(current, values, { ...context, transcripts, made });
      // Work of the processor, because other programs may use it at the same time.
      expect(process.cpuUsage(from).user / 1000).toBeLessThan(5000);
      for (const op of long.ops) Op.parse(op);
      const captions = track(long.doc, "trk_captions").clips;
      expect(captions.length).toBeLessThanOrEqual(5000);
      expect(captions.at(-1)!.startMs).toBeGreaterThan(longMs * 0.9);
      ({ made, doc: current } = long);
    }
  }, 60_000);

  test("transitions follow the style's mix, and a jump in one take stays a cut", () => {
    const values: StyleValues = {
      "cuts.mix": { cut: 0.5, crossfade: 0.5 },
      "cuts.transitionMs": 900,
    };
    const { doc } = planStyle(project(), values, { parts: ["transitions"] });
    const used = main(doc).map((c) => ("transitionIn" in c ? c.transitionIn : null));
    expect(used.filter(Boolean)).toHaveLength(2);
    expect(used.find(Boolean)).toEqual({ type: "crossfade", durationMs: 900 });
  });

  test("captions, titles, and graphics take the look", () => {
    const { doc } = planStyle(project(), loud, context);
    const captions = track(doc, "trk_captions");
    expect(captions.captionStyle).toMatchObject({ highlight: "pop", wordsPerCue: 2, y: 0.74 });
    expect(captions.captionStyle!.text).toMatchObject({ font: "Anton", uppercase: true });
    expect(captions.clips.length).toBeGreaterThan(20);
    const [title, graphic] = track(doc, "trk_overlay").clips;
    expect(title).toMatchObject({ style: { font: "Anton" } });
    expect(parseGraphic((graphic as { graphic: unknown }).graphic).ok).toBe(true);
  });

  test("captions someone corrected keep their words", () => {
    const doc = planStyle(project(), fast, { ...context, parts: ["captions"] }).doc;
    const [cue] = track(doc, "trk_captions").clips;
    if (cue?.type !== "caption") throw new Error("no caption");
    const words = cue.words.map((w, i) => (i ? w : { ...w, text: "THAT" }));
    const edited = applyOps(doc, [{ type: "clip.update", clipId: cue.id, patch: { words } }]);
    const again = planStyle(edited, loud, context).doc;
    expect(JSON.stringify(track(again, "trk_captions").clips)).toContain("THAT");
  });

  test("music ends up below the voice by what the style says", () => {
    const { doc } = planStyle(project(), fast, context);
    const { gainDb } = track(doc, "trk_music");
    const underSpeech = -14 + gainDb + doc.audio.ducking.amountDb;
    expect(-20 - underSpeech).toBeCloseTo(fast["music.underVoiceDb"]!, 0);
  });

  test("what was not measured clearly is left alone, and said", () => {
    const measured = {
      "captions.on": measure(false, 0.6),
      "pace.shotMs": measure(900, 0.4),
      "zoom.punchesPerMin": measure(20, 0.75),
      "look.kind": measure<"filmed">("filmed", 0.42),
      "color.brightness": measure(0.9, 0.9),
    } as const;
    const { values, guesses } = usable({ preset: null, chosen: {}, measured });
    expect(guesses).toEqual({ "pace.shotMs": 900, "look.kind": "filmed" });
    const { doc, notes, parts } = planStyle(project(), values, { ...context, guesses });
    expect(main(doc)).toEqual(main(project()));
    // There are no captions to take away.
    expect(track(doc, "trk_captions")).toEqual(track(project(), "trk_captions"));
    expect(notes.join(" ")).toContain("not say it clearly:");
    expect(parts.find((p) => p.part === "color")).toMatchObject({
      ...{ result: "left", why: "The videos do not show this clearly.", after: null },
    });
    // Asked for by name, the guess is used.
    const asked = planStyle(project(), values, { ...context, guesses, parts: ["color"] });
    expect(asked.parts).toMatchObject([{ part: "color", result: "closer" }]);
    // Nothing the style did, so nothing to learn from.
    expect(readCorrections(project(), {}, context.looks)).toEqual({});

    const chosen = { "pace.shotMs": 900 };
    expect(usable({ preset: null, chosen, measured }).guesses).toEqual({ "look.kind": "filmed" });
    const preset = usable({ preset: "loud-challenge", chosen: {}, measured });
    expect(preset.guesses).toEqual({});
    expect(preset.values["pace.shotMs"]).toBe(loud["pace.shotMs"]);
  });

  test("says for each part whether it came closer, and takes back what did not", () => {
    const { parts } = planStyle(project(), fast, context);
    const result = Object.fromEntries(parts.map((p) => [p.part, p.result]));
    expect(result).toMatchObject({ pauses: "closer", shots: "changed", captions: "closer" });
    for (const p of parts) if (p.result === "closer") expect(p.after!).toBeLessThan(p.before!);

    // Two of three changes of scene are cuts already, so one more crossfade is one too many.
    const doc = project();
    const near = { "cuts.mix": { cut: 0.8, crossfade: 0.2 }, "cuts.transitionMs": 900 };
    const first = planStyle(doc, near, { parts: ["transitions"] });
    const again = planStyle(first.doc, near, { parts: ["transitions"] });
    for (const { result, before, after } of [...first.parts, ...again.parts]) {
      if (result !== "left") expect(after!).toBeLessThanOrEqual(before! + 0.01);
    }
  });

  test("shots and titles say what was done, not that it is closer", () => {
    const parts = ["shots", "titles"] as const;
    const first = planStyle(project(), fast, { ...context, parts });
    const added = main(first.doc).length - main(project()).length;
    const near = main(first.doc).filter((c) => scaleOf(c) > 1).length;
    expect(first.parts).toMatchObject([
      {
        result: "changed",
        done: `${added} cuts added, ${near} closer framings added`,
        before: null,
        after: null,
      },
      { result: "changed", done: "1 title changed, 1 graphic changed", before: null },
    ]);
    const { made } = first;
    const [next] = planStyle(first.doc, calm, { ...context, parts: ["shots"], made }).parts;
    expect(next!.done).toBe(
      `${added} cuts removed, ${near} closer framings removed, 3 slow zooms added`,
    );
  });

  test("captions and music that a style turns off are named, with the way back", () => {
    const { doc, made } = planStyle(project(), fast, context);
    const silent = { "captions.on": false, "music.on": false };
    const { doc: after, parts } = planStyle(doc, silent, { ...context, made });
    expect([track(after, "trk_captions").hidden, track(after, "trk_music").muted]).toEqual([
      true,
      true,
    ]);
    const done = Object.fromEntries(parts.map((p) => [p.part, p.done]));
    expect(done.captions).toMatch(/captions are hidden.*"Show Captions" in the timeline/);
    expect(done.music).toMatch(/music is off.*"Unmute Music" in the timeline/);
    // Without captions there is nothing to miss.
    const [none] = planStyle(project(), silent, { ...context, parts: ["captions"] }).parts;
    expect(none).toMatchObject({ result: "same", done: null });
  });

  test("the same style again changes nothing, and says so", () => {
    for (const { id, values } of PRESETS) {
      const { doc, made } = planStyle(project(), values, context);
      const again = planStyle(doc, values, { ...context, made });
      expect(again.ops, id).toEqual([]);
      expect(
        again.parts.filter((p) => !["same", "left"].includes(p.result)),
        id,
      ).toEqual([]);
    }
  });

  test("a part that could not be changed never counts as like the style, and says why", () => {
    const locked = "What is on a locked track stays as it is.";
    const lock = (id: string) => (doc: ProjectDoc) => {
      track(doc, id).locked = true;
    };
    const empty = (id: string) => (doc: ProjectDoc) => {
      track(doc, id).clips = [];
    };
    const none = () => {};
    const { transcripts, looks } = context;
    const cases: Array<[Part, string, (doc: ProjectDoc) => void, StyleContext]> = [
      ["pauses", "The speech is not written down yet.", none, { looks }],
      ["pauses", "A locked track would fall out of step.", lock("trk_music"), context],
      ["shots", locked, lock("trk_main"), context],
      ["shots", "There is no footage yet.", empty("trk_main"), context],
      ["transitions", locked, lock("trk_main"), context],
      ["color", locked, lock("trk_main"), context],
      ["color", "the footage was not measured", none, { transcripts }],
      ["captions", "Their track is locked.", lock("trk_captions"), context],
      ["captions", "once the speech is written down", none, {}],
      ["titles", locked, lock("trk_overlay"), context],
      ["titles", "There are no titles or graphics yet.", empty("trk_overlay"), context],
      ["music", locked, lock("trk_music"), context],
      ["music", "Add a track to get its sound.", empty("trk_music"), context],
      ["music", "the sound was not measured", none, { transcripts }],
    ];
    for (const [part, why, change, known] of cases) {
      const doc = project();
      change(doc);
      const style = part === "color" ? loud : fast;
      const first = planStyle(doc, style, { ...known, parts: [part] });
      // What can be done is done the first time, so all that is left is the reason.
      const { made } = first;
      const again = planStyle(first.doc, style, { ...known, made, parts: [part] });
      expect(first.parts[0]!.result, `${part}: ${why}`).not.toBe("same");
      expect([first.parts[0]!.why, ...first.notes].join(" "), part).toContain(why);
      expect(again.parts[0], part).toMatchObject({ result: "left" });
      expect(again.parts[0]!.why, part).toContain(why);
      expect(again.notes, part).toEqual([]);
      expect(again.ops, part).toEqual([]);
    }

    // What a style leaves open is not the same as being like it.
    const bare: Array<[Part, StyleValues]> = [
      ["color", { "look.kind": "filmed" }],
      ["music", { "music.underVoiceDb": 15 }],
      ["titles", { "color.palette": ["#101820", "#f2aa4c", "#ffffff"] }],
    ];
    for (const [part, style] of bare) {
      const doc = project();
      const overlay = track(doc, "trk_overlay");
      overlay.clips = overlay.clips.filter((c) => c.type === "text");
      const { parts } = planStyle(doc, style, { ...context, parts: [part] });
      expect(parts, part).toMatchObject([{ result: "left" }]);
      expect(parts[0]!.why, part).toContain("The style does not say");
    }
  });

  test("music set by hand is not mistaken for the style's", () => {
    for (const { id, values } of PRESETS) {
      const about = (patch: object) => {
        const doc = applyOps(project(), [{ type: "track.update", trackId: "trk_music", patch }]);
        return planStyle(doc, values, { ...context, parts: ["music"] }).parts[0]!;
      };
      for (const gainDb of [-30, -20, -14, -7, 3, 8]) {
        const { result, why } = about({ gainDb });
        expect(result, `${id} ${gainDb}`).not.toBe("same");
        if (result === "left") expect(why).toBe("You set this by hand, so it stays.");
      }
    }
  });

  test("pauses that all have to stay are left, with every reason", () => {
    const talk = [0, 7000, 14_000, 16_000, 18_000].flatMap((from) =>
      ["one", "two", "three."].map((text, i) => ({
        ...{ text, startMs: from + i * 300, endMs: from + i * 300 + 280 },
      })),
    );
    const doc = project();
    track(doc, "trk_main").clips = [{ ...main(doc)[0]!, durationMs: 19_000 }];
    const title = track(doc, "trk_overlay").clips[0]!;
    track(doc, "trk_overlay").clips = [15_100, 17_100].map((startMs, i) => ({
      ...{ ...title, id: `t${i}`, startMs, durationMs: 700 },
    }));
    const transcripts = new Map([["talk", talk]]);
    for (const { id, values } of PRESETS) {
      const plan = planStyle(doc, values, { transcripts, parts: ["pauses"] });
      expect(plan.ops, id).toEqual([]);
      expect(plan.parts[0]!.result, id).toBe("left");
      expect(plan.parts[0]!.why, id).toContain("2 silent parts longer than 4 seconds stayed");
    }
    const [report] = planStyle(doc, fast, { transcripts, parts: ["pauses"] }).parts;
    expect(report!.why).toMatch(/2 silent parts .* 2 pauses stayed/);
  });

  test("a locked song beside another one is named, and never counts as like the style", () => {
    const doc = project();
    const song = track(doc, "trk_music");
    const clips = song.clips.map((c) => ({ ...c, id: "second" }));
    doc.tracks.push({ ...song, id: "trk_locked", locked: true, clips });
    const about = { ...context, parts: ["music"] as const };
    const first = planStyle(doc, fast, about);
    const locked = "What is on a locked track stays as it is.";
    expect(first.parts[0]!.result).toBe("closer");
    expect(first.notes).toContain(locked);
    const again = planStyle(first.doc, fast, { ...about, made: first.made });
    expect(again.parts).toMatchObject([{ result: "left", why: locked }]);
  });

  test("music that is off already on a locked track is like a style without music", () => {
    for (const [muted, result] of [
      [true, "same"],
      [false, "left"],
    ] as const) {
      const doc = project();
      Object.assign(track(doc, "trk_music"), { muted, locked: true });
      const { parts } = planStyle(doc, { "music.on": false }, { ...context, parts: ["music"] });
      expect(parts, `muted: ${muted}`).toMatchObject([{ result }]);
    }
  });

  test("a locked take stays as it is", () => {
    const doc = project();
    track(doc, "trk_main").locked = true;
    expect(main(planStyle(doc, fast, context).doc)).toEqual(main(doc));
  });

  test("captions someone styled do not count as already like the style", () => {
    const { doc } = planStyle(project(), fast, context);
    const captionStyle = { ...track(doc, "trk_captions").captionStyle!, y: 0.33 };
    const mine = applyOps(doc, [
      { type: "track.update", trackId: "trk_captions", patch: { captionStyle } },
    ]);
    for (const { id, values } of PRESETS) {
      const { doc: after, parts } = planStyle(mine, values, { ...context, parts: ["captions"] });
      expect(after, id).toEqual(mine);
      const why = "You set this by hand, so it stays.";
      expect(parts, id).toMatchObject([{ result: "left", why }]);
    }
  });

  test("where the beats of a song are not known, splits go between words", () => {
    const beats = new Map([["song", Array.from({ length: 20 }, (_, i) => i * 500)]]);
    const style = { ...fast, "pace.onBeat": 0.9 };
    const { doc } = planStyle(project(), style, { ...context, beats, parts: ["shots"] });
    const late = main(doc).filter((c) => c.id.includes("~") && c.startMs > 10_000);
    expect(late.length).toBeGreaterThan(5);
    const midWord = late.filter((c) =>
      spoken.some((w) => c.startMs > w.startMs + 40 && c.startMs < w.endMs - 40),
    );
    expect(midWord).toHaveLength(0);
  });
});

describe("what a style is made into", () => {
  test("letters come out at the height that was measured", () => {
    const style = captionStyleFor(
      { "captions.size": 0.036, "text.face": "condensed" },
      project().canvas,
    );
    expect(style.text.size * 0.86).toBeCloseTo(0.036, 3);
    const tall = captionStyleFor(
      { ...fast, "format.aspect": "16:9" },
      { width: 1080, height: 1920 },
    );
    expect(tall.y).toBeLessThan(0.65);
    expect(tall.text.size).toBeLessThan(captionStyleFor(fast, project().canvas).text.size);
  });

  test("themes are valid, readable, and use bundled fonts", () => {
    for (const { values } of PRESETS) {
      const { fonts } = themeFor(values);
      expect(FONT_NAMES).toContain(fonts.display.family);
      expect(FONT_NAMES).toContain(fonts.text.family);
      expect(FONT_NAMES).toContain(captionStyleFor(values, project().canvas).text.font);
    }
    const ink = themeFor(presetValues("ink-cartoon-story"));
    expect(ink.colors.base.bg).toBe("#f5ecd9");
    expect(ink.cartoon).toEqual({ outline: expect.closeTo(9.7, 0), shading: "none" });
    expect(ink.motion.stepFps).toBe(12);
  });

  test("a grade moves footage towards the style", () => {
    const after = graded(look, gradeFor(look, calm));
    const off = (a: typeof look) =>
      Math.abs(a.brightness - calm["color.brightness"]!) +
      Math.abs(a.saturation - calm["color.saturation"]!);
    expect(off(after)).toBeLessThan(off(look) * 0.4);
  });
});

describe("learning from corrections", () => {
  const styled = planStyle(project(), loud, context).doc;
  test("nothing is learned when nothing changed", () => {
    expect(readCorrections(styled, loud, context.looks)).toEqual({});
  });
  test("reads back the changes that matter, and only those", () => {
    const captions = track(styled, "trk_captions");
    const text = { ...captions.captionStyle!.text, color: "#00ff88", size: 0.1 };
    const edited = applyOps(styled, [
      {
        type: "track.update",
        trackId: captions.id,
        patch: { captionStyle: { ...captions.captionStyle!, y: 0.5, text } },
      },
      { type: "project.update", ducking: { amountDb: -15 } },
      ...main(styled).map((c) => ({
        ...{ type: "clip.update" as const, clipId: c.id },
        patch: { color: { saturation: -0.8 } },
      })),
    ]);
    const learned = readCorrections(edited, loud, context.looks);
    expect(learned).toMatchObject({
      "captions.y": 0.5,
      "captions.color": "#00ff88",
      "captions.size": 0.086,
      "music.duckDb": 15,
    });
    expect(learned["color.saturation"]).toBeLessThan(loud["color.saturation"]!);
    expect(Object.keys(learned).filter((k) => k.startsWith("captions."))).toHaveLength(3);
  });
});

describe("distance", () => {
  test("is 0 to itself, large between opposites, and says why", () => {
    expect(distance(loud, loud).total).toBe(0);
    const apart = distance(loud, calm);
    expect(apart.total).toBeGreaterThan(0.6);
    expect(distance(loud, fast).total).toBeLessThan(apart.total);
    expect(apart.fields.slice(0, 6).map((f) => f.key)).toContain("captions.on");
  });
  test("counts half and double tempo as the same", () => {
    expect(distance({ "music.bpm": 140 }, { "music.bpm": 70 }).total).toBe(0);
  });
});
