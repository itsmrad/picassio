import { createCanvas } from "@napi-rs/canvas";
import { applyOps, emptyProject } from "@picassio/core";
import { clipBox } from "@picassio/render";
import { Film, type FilmInput, FPS, planFilm, type SaidWord, type Voices } from "@picassio/scenes";
import { expect, test, vi } from "vitest";
import { Draft } from "../src/agent/draft.ts";
import type { Asset } from "../src/assets/service.ts";
import { captionStyle, filmCaptions, groupWords, stressed } from "../src/scenes/captions.ts";
import { changed, check } from "../src/scenes/change.ts";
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
  expect(style).toMatchObject({ highlight: "none", wordsPerCue: 3 });
  for (const { y = style.y } of clips) {
    expect(y - style.text.size).toBeGreaterThan(0.14);
    expect(y + style.text.size).toBeLessThan(0.66);
  }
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
