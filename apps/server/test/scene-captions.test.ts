import { createCanvas } from "@napi-rs/canvas";
import { applyOps, emptyProject } from "@picassio/core";
import { type Ctx, clipBox, drawFrame } from "@picassio/render";
import { Film, type FilmInput, FPS, planFilm, type SaidWord, type Voices } from "@picassio/scenes";
import { Acting } from "@picassio/scenes/act";
import { facesAt } from "@picassio/scenes/check";
import { Things } from "@picassio/scenes/deeds/things";
import { expect, test, vi } from "vitest";
import { Draft } from "../src/agent/draft.ts";
import type { Asset } from "../src/assets/service.ts";
import { captionStyle, filmCaptions, groupWords, stressed } from "../src/scenes/captions.ts";
import { changed, check } from "../src/scenes/change.ts";
import { finisher } from "../src/scenes/finished.ts";
import { arrange } from "../src/scenes/place.ts";
import { wordTimes } from "../src/scenes/voices.ts";
import { elevenlabsVoice } from "../src/speech/elevenlabs.ts";

const said = (text: string, each = 0.3): SaidWord[] =>
  text.split(" ").map((word, i) => ({ text: word, from: i * each, to: (i + 1) * each - 0.02 }));
const read = (groups: SaidWord[][]) => groups.map((g) => g.map((w) => w.text).join(" "));

test("captions are read in small groups that end where the sentence or the picture does", () => {
  const words = said("Everyone here wears a hat. Big hats, small ones");
  expect(read(groupWords(words, []))).toEqual([
    "Everyone here",
    "wears a hat.",
    "Big hats,",
    "small ones",
  ]);
  // The picture cuts on "wears", half a frame late.
  expect(read(groupWords(said("he never wears hats"), [0.62]))).toEqual(["he never", "wears hats"]);
  const late = said("he never wears hats").map((w, i) =>
    i < 2 ? w : { ...w, from: w.from + 1, to: w.to + 1 },
  );
  expect(read(groupWords(late, []))).toEqual(["he never", "wears hats"]);
});

test("each sentence has a word that counts", () => {
  const counting = (words: SaidWord[]) =>
    stressed(words).flatMap(({ text, stress }) => (stress ? text : []));
  expect(counting(said("The sun takes coins. Nobody gave it to him. No."))).toEqual([
    "coins.",
    "gave",
  ]);
  const marked = said("Every hat is new. Big hats");
  marked[0]!.stress = true;
  expect(counting(marked)).toEqual(["Every", "hats"]);
});

const FILM: FilmInput = {
  title: "Hats",
  cast: { gus: { kind: "person" } },
  places: { square: { from: "street", people: { gus: { at: [0, 1.2] } } } },
  pace: 200,
  narration: [{ text: "Everyone wears a hat.", voice: "v" }, { text: "Not *Gus*." }],
  shots: [
    { id: "a", place: "square" },
    { id: "b", place: "square", on: "hat", camera: { on: "gus", size: "close" } },
  ],
};
const voices: Voices = {
  v: {
    seconds: 2,
    words: [
      [0.1, 0.6],
      [0.65, 1],
      [1.05, 1.1],
      [1.2, 2],
    ],
  },
};

test("captions stand on the spoken word, and a stressed one is in colour", () => {
  const { plan, problems } = planFilm(Film.parse(FILM), voices);
  expect(problems).toEqual([]);
  const canvas = emptyProject({ width: 1080, height: 1920 }).canvas;
  const style = captionStyle(canvas);
  const clips = filmCaptions(plan, style, canvas, 5000);
  const words = plan.sound.lines.flatMap((line) => line.words);
  for (const clip of clips)
    for (const word of clip.words) {
      const one = words.find((w) => w.text === word.text)!;
      expect(Math.abs(clip.startMs + word.startMs - 5000 - one.from * 1000)).toBeLessThan(2);
    }
  const counting = clips.flatMap((c) => c.words).filter((w) => w.emphasis);
  expect(counting.map(({ text }) => text)).toEqual(["hat.", "Gus."]);
  for (const [i, clip] of clips.entries())
    expect(clip.startMs + clip.durationMs).toBeLessThanOrEqual(clips[i + 1]?.startMs ?? 1e9);
  expect(style).toMatchObject({ highlight: "reveal", wordsPerCue: 3 });
  for (const { y = style.y } of clips) {
    expect(y - style.text.size).toBeGreaterThan(0.14);
    expect(y + style.text.size).toBeLessThan(0.66);
  }
});

/** The film on a timeline, with its voices. */
function onTimeline(input: FilmInput, heard: Voices, lengths: Record<string, number> = {}) {
  const { plan, problems } = planFilm(Film.parse(input), heard);
  const draft = new Draft(emptyProject({ width: 1080, height: 1920 }));
  const asset = (id: string, kind: "video" | "audio", durationMs: number) =>
    ({
      id,
      kind,
      name: id,
      durationMs,
      width: 1080,
      height: 1920,
      hasAudio: kind === "audio",
    }) as Asset;
  const files = Object.entries(lengths).map(([id, ms]) => [id, asset(id, "audio", ms)] as const);
  arrange(draft, {
    ...{ asset: asset("film", "video", Math.round(plan.seconds * 1000)), plan, title: "Test" },
    ...{ loudness: {}, files: new Map(files), replaces: [] },
  });
  return { plan, problems, doc: draft.doc };
}

test("no word is seen before it is said", () => {
  const { doc } = onTimeline(FILM, voices);
  const track = doc.tracks.find((t) => t.role === "captions")!;
  const group = track.clips.find((clip) => clip.type === "caption" && clip.words.length > 1);
  if (group?.type !== "caption") throw new Error("There is no group of words.");
  const canvas = createCanvas(270, 480);
  const pen = canvas.getContext("2d");
  const brightAt = (ms: number) => {
    pen.reset();
    const only = { ...doc, tracks: [track] };
    drawFrame(pen as unknown as Ctx, only, group.startMs + ms, { picture: () => null } as never);
    const { data } = pen.getImageData(0, 0, 270, 480);
    return data.filter((v, i) => i % 4 === 0 && v > 200).length;
  };
  const [, second] = group.words;
  const [before, after] = [brightAt(second!.startMs - 5), brightAt(second!.startMs + 150)];
  expect(before).toBeGreaterThan(20);
  expect(after).toBeGreaterThan(before * 1.2);
});

test("where the captions stand is found without following each shot again and again", () => {
  const { plan } = planFilm(Film.parse(FILM), voices);
  const follow = vi.spyOn(Things.prototype, "follow");
  const { canvas } = emptyProject({ width: 1080, height: 1920 });
  expect(filmCaptions(plan, captionStyle(canvas), canvas, 0).length).toBeGreaterThan(1);
  expect(follow.mock.calls.length).toBeLessThanOrEqual(plan.shots.length);
  follow.mockRestore();
});

const SPOKEN: FilmInput = {
  ...FILM,
  ...{ pace: undefined, narration: undefined },
  shots: [
    {
      ...{ id: "a", place: "square", seconds: 2 },
      says: [{ who: "gus", text: "We are closed now", voice: "v" }],
    },
  ],
};

test("a voice ends with the picture, so that no black frames follow", () => {
  const { doc, problems } = onTimeline(SPOKEN, { v: { seconds: 2 } }, { v: 2400 });
  expect(problems).toEqual([]);
  const ends = doc.tracks.flatMap((t) => t.clips.map((c) => c.startMs + c.durationMs));
  expect(Math.max(...ends)).toBe(2000);
});

test("a sound word stays until the next one, in whatever order they are written", () => {
  const sounds = [
    { sound: "pop", word: "second", at: 1.6 },
    { sound: "pop", word: "first", at: 0.2 },
  ];
  const { doc } = onTimeline({ ...SPOKEN, shots: [{ ...SPOKEN.shots[0]!, sounds }] }, {});
  const words = doc.tracks.flatMap((t) => t.clips.flatMap((c) => (c.type === "text" ? c : [])));
  const long = Object.fromEntries(words.map((c) => [c.text, c.durationMs]));
  expect(long).toEqual({ FIRST: 750, SECOND: 400 });
});

test("a voice that is played faster keeps its whole length on the timeline", () => {
  const { plan } = planFilm(Film.parse(FILM), voices);
  const asset = (id: string, kind: "video" | "audio", durationMs: number) =>
    ({
      id,
      kind,
      name: id,
      durationMs,
      width: 1080,
      height: 1920,
      hasAudio: true,
    }) as unknown as Asset;
  const doc = emptyProject({ width: 1080, height: 1920 });
  const draft = new Draft(doc);
  arrange(draft, {
    ...{ asset: asset("film", "video", Math.round(plan.seconds * 1000)), plan, title: "Hats" },
    ...{ loudness: {}, files: new Map([["v", asset("v", "audio", 2100)]]), replaces: [] },
  });
  const [voice] = applyOps(doc, draft.ops).tracks.find((t) => t.role === "voice")!.clips;
  // 4 words in 2 seconds are 120 a minute, and nobody is hurried by more than a quarter.
  expect(voice).toMatchObject({ speed: 1.25, durationMs: 1680, startMs: 100 });
});

test("a caption with a height of its own is drawn there", () => {
  const draft = new Draft(emptyProject({ width: 1080, height: 1920 }));
  const { id: trackId } = draft.trackFor("captions", 0, 1000);
  const words = [{ text: "Hat", startMs: 0, endMs: 400 }];
  const clip = { type: "caption" as const, startMs: 0, durationMs: 500, words };
  draft.do({ type: "clip.add", trackId, clip: { ...clip, id: "own", y: 0.25 } });
  draft.do({ type: "clip.add", trackId, clip: { ...clip, id: "usual", startMs: 500 } });
  const { clips, captionStyle: style } = draft.doc.tracks.find((t) => t.id === trackId)!;
  const ctx = createCanvas(8, 8).getContext("2d") as never;
  const heights = clips.map((one) => clipBox(ctx, draft.doc, one, one.startMs)!.y / 1920);
  expect(heights[0]).toBeCloseTo(0.25, 5);
  expect(heights[1]).toBeCloseTo(style!.y, 5);
});

test("a large word is never written over a caption or the label", () => {
  const film = Film.parse({
    ...FILM,
    shots: FILM.shots.map((shot, i) => ({
      ...{ ...shot, camera: { on: "gus", size: "full" } },
      sounds: [{ sound: "pop", word: "nine days", at: i ? 0.4 : 0.5 }],
    })),
  });
  const { plan } = planFilm(film, voices);
  const draft = new Draft(emptyProject({ width: 1080, height: 1920 }));
  const asset = { id: "film", kind: "video", name: "film", durationMs: 9000, hasAudio: false };
  arrange(draft, {
    ...{ asset: { ...asset, width: 1080, height: 1920 } as Asset, plan, title: "Hats" },
    ...{ label: "PART 1", loudness: {}, files: new Map(), replaces: [] },
  });
  const all = draft.doc.tracks.flatMap((t) => t.clips.map((clip) => ({ clip, track: t })));
  const texts = all.flatMap(({ clip }) => (clip.type === "text" ? clip : []));
  const label = texts.find(({ text }) => text === "PART 1")!;
  const words = texts.filter((text) => text !== label);
  expect(words).toHaveLength(2);
  // The first is still up when the picture cuts, and goes with it.
  const [first, second] = words;
  const cut = Math.round((plan.shots[1]!.from / 24) * 1000);
  expect(second!.startMs).toBe(cut + 400);
  expect(first!.startMs + first!.durationMs).toBe(cut);
  for (const word of words) {
    expect(word.transform.y - label.transform.y).toBeGreaterThan(0.06);
    for (const { clip, track } of all) {
      if (clip.type !== "caption") continue;
      const isWith =
        clip.startMs < word.startMs + word.durationMs &&
        clip.startMs + clip.durationMs > word.startMs;
      const y = clip.y ?? track.captionStyle!.y;
      if (isWith) expect(Math.abs(y - word.transform.y)).toBeGreaterThan(0.08);
    }
  }
});

test("the words of a voice get their times, also with a name that was misheard", () => {
  const word = (text: string, startMs: number) => ({ text, startMs, endMs: startMs + 200 });
  const transcript = { language: "en", words: [word("Not", 100), word("Guss", 400)] };
  expect(wordTimes({ transcript }, "[sighs] Not — *Gus*.")).toEqual([
    [0.1, 0.3],
    [0.4, 0.6],
  ]);
  expect(wordTimes({ transcript: null }, "Not Gus.")).toBeUndefined();
});

test("a narration that is sent again keeps the voices of the parts that are the same", () => {
  const nobody = { cast: {}, places: {} };
  const old = changed(undefined, FILM as never, nobody).film;
  old.narration![0]!.voice = "voice-1";
  const { film, problems } = changed(
    old,
    { narration: [{ who: "narrator", text: "Everyone wears a hat." }, { text: "Not May." }] },
    nobody,
  );
  expect(problems).toEqual([]);
  expect(film.narration).toMatchObject([{ voice: "voice-1" }, { text: "Not May." }]);
  expect(film.pace).toBe(200);
  const bad = changed(old, { narration: [{ text: "Hi.", loud: 3 }] }, nobody);
  expect(bad.problems.join()).toContain("there is no loud here");
  expect(bad.film.narration).toEqual(old.narration);
  expect(check(old, {}).problems).toEqual([]);
});

test("the voice service tells the times of the letters with the sound, and the picture cuts on them", async () => {
  // A made-up answer: nothing is sent, and nothing is paid. The second sentence comes late.
  const text = "Everyone wears a hat. Not May.";
  const from = [...text].map((_, i) => i * 0.05 + (i < 22 ? 0 : 1));
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (url: string | URL) => {
    asked.push(String(url));
    return Response.json({
      audio_base64: Buffer.from("sound").toString("base64"),
      alignment: {
        characters: [...text],
        character_start_times_seconds: from,
        character_end_times_seconds: from.map((at) => at + 0.05),
      },
    });
  });
  const input = { text, voice: "v", model: "m" } as Parameters<typeof elevenlabsVoice.speak>[1];
  const { words } = await elevenlabsVoice.speak("key", input).finally(() => vi.unstubAllGlobals());
  expect(asked).toEqual([expect.stringContaining("/text-to-speech/v/with-timestamps")]);

  const spans = wordTimes({ transcript: { language: "en", words } }, text)!;
  const film = Film.parse({
    title: "Hats",
    cast: { may: { kind: "person" } },
    places: { here: { ground: "grass", people: { may: { at: [0, 0] } } } },
    narration: [{ text, voice: "sound", pause: 0 }],
    shots: [
      { id: "a", place: "here", on: "Everyone" },
      { id: "b", place: "here", on: "Not May" },
    ],
  });
  const { plan } = planFilm(film, { sound: { seconds: 2.5, loud: "5".repeat(60), words: spans } });
  // "Not" is heard at 2.1 seconds.
  expect(Math.abs(plan.shots[1]!.from / FPS - 2.1)).toBeLessThan(0.1);
});

/** A robot whose eyes fill the picture, which is where a word at a fixed height would lie. */
const robot = {
  kind: "built" as const,
  parts: [
    { shape: "box" as const, size: [1.6, 1.3, 1.2], at: [0, 2.4, 0], colour: "#50c8c8" },
    { shape: "box" as const, size: [1.5, 1.6, 1], at: [0, 0.9, 0], colour: "#50c8c8" },
  ],
  face: { at: [0, 2.5, 0.62], eye: 0.3, apart: 0.7 },
};
test.each(["close", "medium", "full", "eyes"] as const)(
  "a sound word covers no face, however large the face is: %s",
  (size) => {
    const { plan, problems } = planFilm(
      Film.parse({
        title: "Order up",
        cast: { bolt: robot, ivy: { kind: "person", hat: "chef" } },
        places: {
          here: { from: "kitchen", people: { bolt: { at: [0, 1.2] }, ivy: { at: [0, 1.2] } } },
        },
        shots: ["bolt", "ivy", "bolt", "ivy"].map((who, i) => ({
          ...{ id: `s${i}`, place: "here", only: [who], camera: { on: who, size, angle: 0 } },
          says: [{ who, text: "Order up!" }],
          sounds: [{ sound: "tap", word: ["ding", "clonk", "order!", "splash"][i], at: 0.2 }],
        })),
      }),
    );
    expect(problems).toEqual([]);
    const draft = new Draft(emptyProject({ width: 1080, height: 1920 }));
    const asset = { id: "film", kind: "video", name: "film", durationMs: 9000, hasAudio: false };
    arrange(draft, {
      ...{ asset: { ...asset, width: 1080, height: 1920 } as Asset, plan, title: "Order up" },
      ...{ loudness: {}, files: new Map(), replaces: [] },
    });
    const pen = createCanvas(8, 8).getContext("2d") as never;
    const words = draft.doc.tracks
      .flatMap((track) => track.clips)
      .flatMap((clip) => (clip.type === "text" ? clip : []));
    expect(words).toHaveLength(4);
    for (const [i, word] of words.entries()) {
      const { x, y, width, height } = clipBox(pen, draft.doc, word, word.startMs + 300)!;
      const shot = plan.shots[i]!;
      const [face] = facesAt(shot, new Acting(shot), "9:16", 0.4);
      const across =
        Math.min(x + width / 2, (face!.box.x + face!.box.wide / 2) * 1080) -
        Math.max(x - width / 2, (face!.box.x - face!.box.wide / 2) * 1080);
      const down =
        Math.min(y + height / 2, (face!.box.y + face!.box.high / 2) * 1920) -
        Math.max(y - height / 2, (face!.box.y - face!.box.high / 2) * 1920);
      const hidden =
        (Math.max(0, across) * Math.max(0, down)) / (face!.box.wide * face!.box.high * 1080 * 1920);
      // Between two eyes that fill the picture from side to side there is no room beside them.
      expect(hidden, `${word.text} at ${size}`).toBeLessThan(size === "eyes" ? 0.25 : 0.12);
    }
  },
);

test("what the assistant looks at has the captions and the sound words of the film", async () => {
  const { plan } = planFilm(
    Film.parse({
      ...FILM,
      shots: [{ ...FILM.shots[0], sounds: [{ sound: "pop", word: "nine", at: 0.2 }] }],
    }),
    voices,
  );
  const size = { width: 180, height: 320 };
  const black = createCanvas(size.width, size.height);
  black.getContext("2d").fillRect(0, 0, size.width, size.height);
  const shown = await finisher(plan, FILM)(black.toBuffer("image/png"), 12, size);
  const bright = (from: number, to: number) => {
    const { data } = shown.getContext("2d").getImageData(0, from * 320, 180, (to - from) * 320);
    return data.filter((v, i) => i % 4 === 0 && v > 200).length;
  };
  // The word above, the caption below, and black where neither is.
  expect(bright(0.1, 0.5)).toBeGreaterThan(50);
  expect(bright(0.54, 0.67)).toBeGreaterThan(50);
  expect(bright(0.75, 1)).toBe(0);
});
