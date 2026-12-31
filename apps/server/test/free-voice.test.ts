import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { EditSession } from "../src/agent/session.ts";
import { agentTools } from "../src/agent/tools/index.ts";
import { assets, usage } from "../src/db/schema.ts";
import { loadConfig } from "../src/env.ts";
import type { Making } from "../src/generate/maker.ts";
import { Ffmpeg } from "../src/media/ffmpeg.ts";
import { ENGINES, filesFor } from "../src/speech/engines.ts";
import { fetchFiles } from "../src/speech/fetch-files.ts";
import { finishVoice } from "../src/speech/finish.ts";
import * as freeVoice from "../src/speech/free-voice.ts";
import { FREE_VOICES } from "../src/speech/free-voices.ts";
import { misheard, wordsFromLetters } from "../src/speech/letters.ts";
import type { Said, Wish } from "../src/speech/voice-child.ts";
import { testServer, until } from "./helpers.ts";
import { findsNobody } from "./provider.ts";

/*
 * Free voices, with a tone in place of the model: each letter sounds for 40 ms, and each space is
 * 100 ms of quiet. In "slip" the first try gets every letter wrong, in "mumble" each one does, and
 * "slow" never ends.
 */
const RATE = 24_000;
const FINISHED_RATE = 48_000;
const ALPHABET = "....|ETAONIHSRDLUMWCFGYPBVK'XJQZ";
const wishes: Wish[] = [];

function pretend({ text, seed }: Wish): Said {
  const letters: number[] = [0, 0, 0, 0, 0];
  const isWrong = text.includes("mumble") || (text.includes("slip") && seed === 1);
  for (const letter of text.toUpperCase()) {
    const known = ALPHABET.indexOf(letter);
    if (letter === " ") letters.push(4, 0, 0, 0, 0);
    // Each is followed by nothing, so that "ll" is two letters.
    else if (known > 4) letters.push(isWrong ? 31 : known, 0);
  }
  letters.push(0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
  const moment = RATE / 50;
  const isLoud = (i: number) => letters[i]! > 4 || letters[i - 1]! > 4;
  const samples = Float32Array.from({ length: letters.length * moment }, (_, i) =>
    isLoud(Math.floor(i / moment)) ? 0.02 * Math.sin((i / RATE) * 2 * Math.PI * 220) : 0,
  );
  return { samples, rate: RATE, letters: Uint8Array.from(letters) };
}
const speaker: freeVoice.Speaker = async (wish, signal) => {
  wishes.push(wish);
  if (wish.text.includes("slow")) {
    await new Promise((_, stop) =>
      signal.addEventListener("abort", () => stop(signal.reason), { once: true }),
    );
  }
  if (wish.text.includes("broken")) throw new Error("no");
  return pretend(wish);
};
vi.mock("../src/speech/free-voice.ts", async (load) => {
  const real = await load<typeof freeVoice>();
  const voiceMaker: typeof real.voiceMaker = (folder, ffmpeg, given) =>
    real.voiceMaker(folder, ffmpeg, given ?? speaker);
  return { ...real, voiceMaker };
});

const ffmpeg = new Ffmpeg(loadConfig({ NODE_ENV: "test", DATA_DIR: tmpdir() }));
const say = (
  prompt: string,
  {
    speed,
    model = "server-voice/phonon",
    maker = freeVoice.voiceMaker("", ffmpeg),
    ownerId = "ana",
  } = {} as Options,
) => {
  const stop = new AbortController();
  const said: string[] = [];
  const params = { speed };
  const made = maker.make({
    ownerId,
    ...{ key: "true", seconds: 1, sent: null, signal: stop.signal, save: async () => {} },
    request: { kind: "voice", model, voice: "finn", prompt, referenceAssetIds: [], params },
    references: async () => [],
    progress: (_, message) => said.push(message!),
  } satisfies Making);
  made.catch(() => {});
  return { made, said, stop };
};
interface Options {
  model?: string;
  speed?: number;
  maker?: ReturnType<typeof freeVoice.voiceMaker>;
  ownerId?: string;
}
const samplesOf = (wav: Uint8Array) =>
  new Int16Array(new Uint8Array(wav.subarray(wav.length % 2 ? 45 : 44)).buffer);

beforeEach(() => {
  wishes.length = 0;
});

describe("the finished sound", () => {
  const second = (of: (at: number) => number, seconds = 1) => ({
    samples: Int16Array.from({ length: RATE * seconds }, (_, i) => of(i / RATE) * 32_767),
    rate: RATE,
  });
  const tone = (hz: number, loud: number) => (at: number) => loud * Math.sin(at * 2 * Math.PI * hz);
  const finish = async (sound: ReturnType<typeof second>, speed = 1) => {
    const wav = await finishVoice(ffmpeg, sound, speed, new AbortController().signal);
    expect(wav.readUInt32LE(24)).toBe(FINISHED_RATE);
    return { wav, samples: samplesOf(wav) };
  };
  /** How much of one tone is in it. */
  const partOf = (samples: Int16Array, hz: number) => {
    let [a, b] = [0, 0];
    samples.forEach((v, i) => {
      const turn = (i / FINISHED_RATE) * 2 * Math.PI * hz;
      a += v * Math.cos(turn);
      b += v * Math.sin(turn);
    });
    return Math.hypot(a, b) / samples.length;
  };

  test("every line is as loud as the others, short or long, soft or loud, and keeps its length", async () => {
    const work = mkdtempSync(join(tmpdir(), "finish-"));
    const levels = [];
    for (const [loud, seconds] of [
      ...[
        [0.02, 0.6],
        [0.5, 1],
        [0.1, 5],
      ],
    ] as [number, number][]) {
      const { wav, samples } = await finish(second(tone(220, loud), seconds));
      expect(Math.abs(samples.length / FINISHED_RATE - seconds)).toBeLessThan(0.01);
      const path = join(work, "long.wav");
      const five = join(work, "one.wav");
      writeFileSync(five, wav);
      await ffmpeg.run(["-stream_loop", "8", "-i", five, path]);
      const { lufs, truePeakDb } = await ffmpeg.loudness(path);
      levels.push(lufs);
      expect(truePeakDb).toBeLessThanOrEqual(-1);
    }
    for (const lufs of levels) expect(Math.abs(lufs + 16)).toBeLessThan(0.5);
  });

  test("rumble goes, a sharp s is softened, and the voice between them stays", async () => {
    const [rumble, voice, sharp] = [tone(30, 0.1), tone(300, 0.2), tone(7000, 0.2)];
    const { samples } = await finish(second((at) => rumble(at) + voice(at) + sharp(at), 2));
    const kept = partOf(samples, 300);
    expect(partOf(samples, 30) / kept).toBeLessThan(0.5 / 4);
    expect(partOf(samples, 7000) / kept).toBeLessThan(0.75);
    const soft = await finish(second((at) => voice(at) + sharp(at) / 40, 2));
    const before = 1 / 40;
    expect(partOf(soft.samples, 7000) / partOf(soft.samples, 300)).toBeGreaterThan(before * 0.8);
  });

  test("silence stays silent", async () => {
    const { samples } = await finish(second(() => 0));
    expect(samples.every((v) => v === 0)).toBe(true);
  });
});

describe("what was heard", () => {
  test("letters become words at their times", () => {
    // 20 ms each: H, still H, I, a space, O, nothing, O.
    expect(wordsFromLetters([0, 11, 11, 10, 4, 0, 8, 0, 8, 0], 200)).toEqual([
      { text: "HI", startMs: 20, endMs: 80 },
      { text: "OO", startMs: 120, endMs: 180 },
    ]);
    expect(wordsFromLetters([], 0)).toEqual([]);
  });

  test("a wrong word counts, and how a number is spelled does not", () => {
    const heard = (text: string) =>
      text.split(" ").map((word) => ({ text: word, startMs: 0, endMs: 0 }));
    expect(misheard(heard("THE FOX RAN"), "The fox ran!")).toBe(0);
    expect(misheard(heard("THE FOG RAN"), "The fox ran!")).toBeCloseTo(1 / 9);
    expect(misheard(heard("THE FOX RAN AWAY FROM HOME"), "The fox ran!")).toBe(1);
    expect(misheard(heard("ATE FORTY TWO CAKES"), "Ate 42 cakes")).toBe(0);
    expect(misheard(heard("ATE FORTY TWO"), "Ate 42 cakes")).toBeCloseTo(5 / 8);
    expect(misheard([], "Run!")).toBe(1);
    expect(misheard(heard("FORTY TWO"), "42")).toBe(0);
    expect(misheard([], "42")).toBe(1);
  });
});

describe("a voice", () => {
  test("is a sound without quiet at its ends, with the time of each word of the text", async () => {
    const { made } = say("The *fox* ran, [laughs] all 9 of us!");
    const { source, transcript, mime, costUsd } = await made;
    expect([mime, costUsd]).toEqual(["audio/wav", 0]);
    expect(wishes.map((w) => w.text)).toEqual(["The *fox* ran,   all nine of us!"]);
    const samples = samplesOf(source as Uint8Array);
    // 5 moments of quiet before, and 60 ms of them stay.
    const words = transcript!.words.map((w) => w.text);
    expect(words).toEqual(["The", "*fox*", "ran,", "all", "9", "of", "us!"]);
    expect(transcript!.words[0]).toMatchObject({ startMs: 60, endMs: 60 + 100 });
    expect(transcript!.words[1]!.startMs).toBe(60 + 120 + 100);
    expect(samples.slice(0, 2000).every((v) => v === 0)).toBe(true);
    const loudest = samples.reduce((most, v) => Math.max(most, Math.abs(v)), 0);
    // Four times as loud as the model spoke, and with room below the limit.
    expect(loudest).toBeGreaterThan(4 * 0.02 * 32_767);
    expect(loudest).toBeLessThanOrEqual(0.85 * 32_768);
  });

  test("says signs and numbers in words, and gives their time to what is written", async () => {
    const { transcript } = await say("Dr. Rao paid ₹1,499 on 28 Dec 🎉").made;
    const spoken =
      "Doctor Rao paid one thousand four hundred ninety-nine rupees on twenty-eighth December";
    expect(wishes.map((w) => w.text)).toEqual([spoken]);
    const words = transcript!.words;
    const written = ["Dr.", "Rao", "paid", "₹1,499", "on", "28", "Dec", "🎉"];
    expect(words.map((w) => w.text)).toEqual(written);
    for (const [i, word] of words.entries()) {
      expect(word.endMs).toBeGreaterThanOrEqual(word.startMs);
      expect(word.startMs).toBeGreaterThanOrEqual(words[i - 1]?.endMs ?? 0);
    }
    // Six words are said for the price.
    const [paid, price] = [words[2]!, words[3]!];
    expect(price.endMs - price.startMs).toBeGreaterThan(8 * (paid.endMs - paid.startMs));
  });

  test("is made again after a slip, and the best try counts", async () => {
    const { transcript } = await say("one more slip here").made;
    expect(wishes.map((w) => w.seed)).toEqual([1, 2]);
    expect(transcript!.words).toHaveLength(4);
  });

  test("a word that stands alone is said after others, which are cut off again", async () => {
    const { source, transcript } = await say("Run away!").made;
    expect(wishes.map((w) => w.text)).toEqual(["Listen to me now. Run away!"]);
    const { words } = transcript!;
    expect(words.map((w) => w.text)).toEqual(["Run", "away!"]);
    // Seven letters, a space, and what stays of the quiet at both ends.
    expect(words[0]!.startMs).toBeLessThan(100);
    const lengthMs = (samplesOf(source as Uint8Array).length / FINISHED_RATE) * 1000;
    expect(lengthMs).toBeGreaterThan(7 * 40 + 100);
    expect(lengthMs).toBeLessThan(7 * 40 + 100 + 60 + 140 + 50);
  });

  test("a long text is spoken in parts, with a pause between them", async () => {
    const sentence =
      "This is a sentence that goes on for a good while, so that few fit in one part.";
    const { source, transcript } = await say(Array(5).fill(sentence).join(" ")).made;
    expect(wishes.length).toBeGreaterThan(1);
    expect(wishes.every((w) => w.text.length <= 240)).toBe(true);
    const { words } = transcript!;
    expect(words).toHaveLength(5 * sentence.split(" ").length);
    expect(words.every((w, i) => i === 0 || w.startMs >= words[i - 1]!.endMs)).toBe(true);
    const lengthMs = (samplesOf(source as Uint8Array).length / FINISHED_RATE) * 1000;
    expect(words.at(-1)!.endMs).toBeLessThan(lengthMs);
    expect(words.at(-1)!.endMs).toBeGreaterThan(lengthMs - 300);
  });

  test("faster is shorter, and the words come earlier by as much", async () => {
    const usual = await say("a fox ran over the hill").made;
    const fast = await say("a fox ran over the hill", { speed: 1.2 }).made;
    const last = (made: typeof usual) => made.transcript!.words.at(-1)!.endMs;
    expect(last(fast)).toBeCloseTo(last(usual) / 1.2, -1);
    const length = (made: typeof usual) => samplesOf(made.source as Uint8Array).length;
    expect(length(fast) / length(usual)).toBeCloseTo(1 / 1.2, 1);
  });

  test("they are made one at a time, and one that is stopped leaves the line", async () => {
    const maker = freeVoice.voiceMaker("", ffmpeg);
    const first = say("slow", { maker });
    const second = say("two", { maker });
    await until(async () => wishes.length === 1);
    expect(second.said).toEqual(["1 voice is before yours"]);
    first.stop.abort("cancelled");
    await expect(first.made).rejects.toBe("cancelled");
    await second.made;
    await expect(say("[laughs]", { maker }).made).rejects.toThrow("no words to say");
  });

  test("people take turns, so a long text or many lines of one hold nobody up", async () => {
    const maker = freeVoice.voiceMaker("", ffmpeg);
    const long = "This one goes on for a good while, so that only a few of them fit in one part.";
    const first = say("slow", { maker, ownerId: "cleo" });
    const [lines, other] = [
      [Array(6).fill(long).join(" "), "second", "third"].map((text) => say(text, { maker })),
      say("other", { maker, ownerId: "ben" }),
    ];
    await until(async () => wishes.length === 1);
    expect(other.said).toEqual(["2 voices are before yours"]);
    first.stop.abort("cancelled");
    await Promise.all([other, ...lines].map(({ made }) => made));
    const order = wishes.slice(1).map(({ text }) => text.replace("Listen to me now. ", ""));
    expect(order.map((text) => (text.startsWith("This") ? "long" : text))).toEqual([
      ...["long", "other", "second", "third", "long"],
    ]);
  });

  test("a line that was not said is refused, not handed in", async () => {
    await expect(say("🙂 🙂 ...").made).rejects.toThrow("no words to say");
    await expect(say("mumble all of this").made).rejects.toThrow(
      'could not say "mumble all of this"',
    );
    expect(wishes).toHaveLength(4);
  });

  test("another engine is one more entry", async () => {
    ENGINES.second = { ...ENGINES.phonon!, lead: undefined };
    const { transcript } = await say("Run!", { model: "server-voice/second" }).made;
    delete ENGINES.second;
    expect(wishes).toMatchObject([{ engine: "second", text: "Run!", voice: "finn" }]);
    expect(transcript!.words.map((w) => w.text)).toEqual(["Run!"]);
  });

  test("each engine has a folder of its own, next to the model that listens", () => {
    ENGINES.second = { ...ENGINES.phonon! };
    const [first, second] = ["phonon", "second"].map((id) =>
      filesFor(id, "finn").map((file) => file.path),
    );
    delete ENGINES.second;
    expect(first!.filter((path) => second!.includes(path))).toEqual(["ear.onnx"]);
    expect(first).toContain("phonon/config.json");
  });

  test("each has its own name, and says how it sounds and that it speaks English", () => {
    expect(new Set(FREE_VOICES.map((v) => v.id)).size).toBe(FREE_VOICES.length);
    for (const voice of FREE_VOICES) {
      expect(voice.languages).toEqual(["en"]);
      expect(voice.description.length).toBeGreaterThan(10);
    }
  });
});

// It is 160 MB, so it runs only where somebody has used it: `npm run dev`, and make one voice.
const models = join(loadConfig({ DATA_DIR: tmpdir() }).MODELS_DIR, "voice");
test.runIf(existsSync(join(models, "ear.onnx")))(
  "the real model says the words, and stops when it is told to",
  async () => {
    const never = new AbortController().signal;
    await fetchFiles(models, filesFor("phonon", "finn"), {
      what: "voice",
      signal: never,
      say: () => {},
    });
    const speak = freeVoice.speakerIn(models);
    const maker = freeVoice.voiceMaker(models, ffmpeg, speak);
    const { transcript } = await say("The tiny fox ran over the hill.", { maker }).made;
    const { words } = transcript!;
    expect(words.map((w) => w.text).join(" ")).toBe("The tiny fox ran over the hill.");
    expect(words.at(-1)!.endMs).toBeGreaterThan(1000);
    expect(words.at(-1)!.endMs).toBeLessThan(5000);
    const next = say("The tiny fox ran over the hill.", { maker });
    setTimeout(() => next.stop.abort("cancelled"), 100);
    await expect(next.made).rejects.toBe("cancelled");
  },
  120_000,
);

describe("on a server", () => {
  let server: Awaited<ReturnType<typeof testServer>>;
  let ana: Awaited<ReturnType<typeof server.signUp>>;
  const FREE = "server-voice/phonon";
  let calls: string[] = [];
  /** What was read for real people. */
  let read: string[] = [];

  beforeAll(async () => {
    server = await testServer({ LOCAL_VOICES: "true", LOCAL_VOICE_LETTERS_A_DAY: "200" });
    vi.stubGlobal("fetch", async (input: string | URL, init: RequestInit = {}) => {
      const checked = findsNobody(String(input), init);
      if (checked) {
        read.push(String(init.body));
        return checked;
      }
      calls.push(String(input));
      throw new Error("Unexpected call");
    });
    server.services.jobs.handle("asset.ingest", async ({ job }) => {
      await server.services.assets.update(String(job.payload.assetId), { status: "ready" });
      return {};
    });
    await server.services.jobs.start(1);
  });
  afterAll(async () => {
    vi.unstubAllGlobals();
    await server.close();
  });
  beforeEach(async () => {
    Object.assign(server.services.config, {
      ...{ ANTHROPIC_API_KEY: "test", ELEVENLABS_API_KEY: undefined, LOCAL_VOICES: true },
    });
    calls = [];
    read = [];
    ana = await server.signUp("ana");
  });

  const generate = (body: object) => ana("POST", "/api/generate", { kind: "voice", ...body });
  const settled = (id: string) =>
    until(async () => {
      const { body } = await ana("GET", `/api/assets/${id}`);
      return ["ready", "failed"].includes(body.status) && body;
    });

  test("a person without a key for voices gets one for nothing, with its words", async () => {
    const { body } = await generate({ prompt: "The fox ran." });
    expect(await settled(body.id)).toMatchObject({ status: "ready", mime: "audio/wav" });
    const [asset] = await server.services.assets.getMany([body.id], ana.userId);
    expect(asset!.transcript!.words.map((w) => w.text)).toEqual(["The", "fox", "ran."]);
    const booked = await server.services.database.db
      .select()
      .from(usage)
      .where(eq(usage.ownerId, ana.userId));
    expect(booked.filter((row) => row.purpose !== "check")).toMatchObject([
      { provider: "server-voice", status: "spent", costUsd: 0 },
    ]);
    expect(calls).toEqual([]);
    const { body: keys } = await ana("GET", "/api/providers");
    expect(keys.map((k: { id: string }) => k.id)).not.toContain("server-voice");
  });

  test("a pause before a line is as long as asked, and no direction is spoken", async () => {
    const said = async (prompt: string) => {
      const { id } = (await generate({ prompt })).body;
      await settled(id);
      const [asset] = await server.services.assets.getMany([id], ana.userId);
      return asset!.transcript!.words;
    };
    const plain = await said("The fox ran. It hid.");
    const words = await said("[calm] The fox ran. [sad, slow, pause 2] It hid.");
    expect(wishes.map((wish) => wish.text)).toEqual(Array(2).fill(wishes[0]!.text));
    expect(words.map((w) => w.text)).toEqual(plain.map((w) => w.text));
    expect(words[2]).toEqual(plain[2]);
    expect(words[3]!.startMs - words[2]!.endMs).toBe(2000);
  });

  test("nobody with a key gets it without choosing it, and other languages never do", async () => {
    const price = async (body: object) =>
      (await ana("POST", "/api/generate/estimate", { kind: "voice", ...body })).body;
    expect((await price({ prompt: "The fox ran." })).model).toBe(FREE);
    for (const prompt of ["Bread & butter, 5 μm thick.", "Las Vegas and Los Angeles", "Buy now!"]) {
      expect((await price({ prompt })).model).toBe(FREE);
    }
    const named = { prompt: "Una is a fox. Para is a fox. Una!", params: { language: "en" } };
    expect((await price(named)).model).toBe(FREE);
    for (const other of [
      { prompt: "लोमड़ी भागी" },
      { prompt: "Una niña corrió." },
      { prompt: "Aapka swagat hai, aaj hum chai banayenge." },
      { prompt: "Der Hund läuft schnell über die Straße." },
      { prompt: "Hola, amigos.", params: { language: "es" } },
    ]) {
      expect((await price(other)).model).toMatch(/^elevenlabs\//);
      expect((await generate(other)).body.error.code).toBe("no_key");
      const { error } = (await generate({ ...other, model: FREE })).body;
      expect(error.message).toContain("speak English only");
    }
    server.services.config.ELEVENLABS_API_KEY = "test";
    expect((await price({ prompt: "The fox ran." })).model).toMatch(/^elevenlabs\//);
  });

  test("without a model to check for real people nothing is made, and what is missing is said", async () => {
    const { config } = server.services;
    config.ANTHROPIC_API_KEY = undefined;
    const alone = await generate({ prompt: "The fox ran." });
    expect(alone.body.error).toMatchObject({ code: "no_key" });
    expect(alone.body.error.message).toContain("no real person is imitated");
    expect(alone.body.error.message).not.toContain("ElevenLabs");

    expect(wishes).toEqual([]);
  });

  test("the chat lists the free voices, and makes a line without a key for a voice", async () => {
    const { services } = server;
    const { body: project } = await ana("POST", "/api/projects", { name: "Film" });
    const about = { ownerId: ana.userId, projectId: project.id, groupId: crypto.randomUUID() };
    const session = await EditSession.open(services, about);
    const tool = agentTools(services).find((t) => t.name === "generate_media")!;
    const use = async (input: object) => {
      const given = tool.input.parse({ kind: "voice", name: "Line 1", prompt: "Hi", ...input });
      return (await tool.run(session, given, new AbortController().signal)).text;
    };
    expect(await use({ voice: "list" })).toContain("Nell");
    // That is the check for real people. The voice itself is free.
    await expect(use({ prompt: "Hola, amigos.", language: "es" })).rejects.toThrow("needs a key");
    const made = await use({
      ...{ prompt: "The fox digs up a golden bone.", voice: "Stanley", language: "en" },
    });
    expect(made).toContain("It costs about less than $0.01");
    await until(async () => wishes.length === 1);
    expect(wishes[0]).toMatchObject({ engine: "phonon", voice: "stanley" });
    expect(read).toHaveLength(1);
    expect(calls).toEqual([]);
  });

  test("each person has a number of letters for a day, as they are said", async () => {
    // 80 letters as it is said.
    const prompt = `It was $5. ${"a".repeat(80 - "It was five dollars. ".length)}`;
    const made = await Promise.all([1, 2, 3, 4].map(() => generate({ prompt })));
    expect(made.map((m) => m.status).sort()).toEqual([201, 201, 429, 429]);
    const { error } = made.find((m) => m.status === 429)!.body;
    expect(error.message).toContain("200 letters in 24 hours");
    const short = await generate({ prompt: "This one still fits." });
    expect(short.status).toBe(201);
    await Promise.all([...made, short].flatMap(({ body }) => (body.id ? [settled(body.id)] : [])));
  });

  test("a text without a word is refused before anything is done", async () => {
    for (const prompt of ["...", "🙂 🙂", "[laughs]"]) {
      const { status, body } = await generate({ prompt });
      expect([status, body.error?.message]).toEqual([422, "There are no words to say."]);
    }
    expect([read, wishes]).toEqual([[], []]);
  });

  test("cancelling stops it, and a server that is not set up does not offer it", async () => {
    const { body } = await generate({ prompt: "slow" });
    await until(async () => wishes.length === 1);
    const jobs = await server.services.jobs.ofAsset(ana.userId, body.id, { type: "generate" });
    await ana("POST", `/api/jobs/${jobs[0]!.id}/cancel`);
    expect((await settled(body.id)).error).toBe("Cancelled.");

    server.services.config.LOCAL_VOICES = false;
    const { body: offered } = await ana("GET", "/api/generate/models?kind=voice");
    expect(offered.map((m: { id: string }) => m.id)).not.toContain(FREE);
    const refused = await generate({ prompt: "The fox ran.", model: FREE });
    expect(refused.body.error.message).toContain("Choose another model");
    const { db } = server.services.database;
    expect(await db.$count(assets, eq(assets.ownerId, ana.userId))).toBe(1);
  });
});
