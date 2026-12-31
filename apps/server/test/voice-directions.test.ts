import { afterEach, expect, test, vi } from "vitest";
import {
  directedLines,
  PACE_SPEED,
  VOICE_FEELINGS,
  VOICE_PACES,
} from "../src/speech/directions.ts";
import { elevenlabsVoice } from "../src/speech/elevenlabs.ts";
import { addPauses } from "../src/speech/pauses.ts";
import { lengthMs, type Pcm } from "../src/speech/pcm.ts";
import { sarvamVoice } from "../src/speech/sarvam.ts";

/** What each voice service is really sent. The services are stand-ins: no key, and nothing is paid. */
afterEach(() => {
  vi.unstubAllGlobals();
});

type Sent = Record<string, unknown> & { text: string };
const STEP = 0.05;

/** Says a time for each character that it was sent, as the real one does, directions too. */
function fakeEleven(refuses: (body: Sent) => boolean = () => false) {
  const sent: Sent[] = [];
  vi.stubGlobal("fetch", async (_: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as Sent;
    sent.push(body);
    if (refuses(body)) return Response.json({ detail: "not supported" }, { status: 400 });
    const characters = [...body.text];
    return Response.json({
      audio_base64: Buffer.from("sound").toString("base64"),
      alignment: {
        characters,
        character_start_times_seconds: characters.map((_, i) => i * STEP),
        character_end_times_seconds: characters.map((_, i) => (i + 1) * STEP),
      },
    });
  });
  const say = (text: string, more: object = {}) =>
    elevenlabsVoice.speak("key", { text, voice: "v", model: "eleven_v4", ...more });
  return { sent, say };
}

/** One second of sound for each request, in which each word takes a tenth. */
function fakeSarvam() {
  const sent: Sent[] = [];
  let last = "";
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url.endsWith("/speech-to-text")) {
      const words = last.split(" ").map((text, i) => ({ text, start: i / 10, end: (i + 1) / 10 }));
      return Response.json({ language_code: "en-IN", words });
    }
    const body = JSON.parse(String(init.body)) as Sent;
    sent.push(body);
    last = body.text;
    return Response.json({ audios: [Buffer.alloc(48_000).toString("base64")] });
  });
  const say = (text: string, more: object = {}) =>
    sarvamVoice.speak("key", { text, voice: "asha_en", model: "bulbul", language: "en", ...more });
  return { sent, say };
}
const texts = (words: { text: string }[]) => words.map((word) => word.text).join(" ");

const ELEVEN = {
  calm: "[calm, steady voice]",
  warm: "[warm, gentle voice]",
  happy: "[happy]",
  excited: "[excited]",
  laughing: "[laughing]",
  curious: "[curious]",
  surprised: "[surprised]",
  sad: "[sad]",
  scared: "[scared, trembling voice]",
  angry: "[angry]",
  whisper: "[whispering]",
};
/** Pace and temperature. Those without a temperature are said as always. */
const SARVAM = {
  calm: [0.95, 0.4],
  warm: [1],
  happy: [1.03, 0.75],
  excited: [1.08, 0.8],
  laughing: [1],
  curious: [1],
  surprised: [1, 0.8],
  sad: [0.9, 0.7],
  scared: [1.05, 0.8],
  angry: [1.05, 0.8],
  whisper: [1],
};

test.each(VOICE_FEELINGS)(
  "%s reaches each service in its own words, and no word of it is heard",
  async (feeling) => {
    const text = `[${feeling}, pause 0.5] He came back.`;
    const eleven = fakeEleven();
    const first = await eleven.say(text);
    expect(eleven.sent).toEqual([
      { text: `${ELEVEN[feeling]} He came back.`, model_id: "eleven_v4" },
    ]);
    expect(texts(first.words)).toBe("He came back.");

    const sarvam = fakeSarvam();
    const second = await sarvam.say(text);
    const [pace, temperature] = SARVAM[feeling];
    expect(sarvam.sent).toHaveLength(1);
    expect(sarvam.sent[0]).toMatchObject({ text: "He came back.", pace });
    expect(sarvam.sent[0]!.temperature).toBe(temperature);
    expect(texts(second.words)).toBe("He came back.");
  },
);

test.each(VOICE_PACES)(
  "%s is asked in words of one service and as a number of the other",
  async (pace) => {
    const eleven = fakeEleven();
    await eleven.say(`[sad, ${pace}] He came back.`);
    const inWords = { slow: "slow, measured pace", fast: "quick pace" }[pace];
    expect(eleven.sent[0]!.text).toBe(`[sad, ${inWords}] He came back.`);
    const sarvam = fakeSarvam();
    await sarvam.say(`[${pace}] He came back.`);
    expect(sarvam.sent[0]!.pace).toBe(PACE_SPEED[pace]);
  },
);

test("a text without directions is sent as it is", async () => {
  const eleven = fakeEleven();
  await eleven.say("He came back.", { speed: 1.05 });
  expect(eleven.sent[0]).toEqual({ text: "He came back.", model_id: "eleven_v4" });
  const sarvam = fakeSarvam();
  await sarvam.say("He came back.");
  expect(sarvam.sent[0]).toMatchObject({ text: "He came back.", pace: 1 });
  expect(sarvam.sent[0]).not.toHaveProperty("temperature");
});

test("the speed of a whole film becomes a direction, and a line's own pace goes before it", async () => {
  const { sent, say } = fakeEleven();
  await say("One. [slow] Two.", { speed: 1.2 });
  expect(sent[0]!.text).toBe("[quick pace] One. [slow, measured pace] Two.");
  expect(sent[0]).not.toHaveProperty("voice_settings");
});

test("a line that turns is one request to one service, and one for each feeling to the other", async () => {
  const text = "[sad, slow] He never came back. [happy] Until today.";
  const eleven = fakeEleven();
  const { words } = await eleven.say(text);
  const heard = "[sad, slow, measured pace] He never came back. [happy] Until today.";
  expect(eleven.sent.map((one) => one.text)).toEqual([heard]);
  expect(words.map((word) => word.text)).toEqual("He never came back. Until today.".split(" "));
  for (const { text: word, startMs } of words) {
    expect(startMs).toBe(Math.round(heard.indexOf(word) * STEP * 1000));
  }

  const sarvam = fakeSarvam();
  const spoken = await sarvam.say(text);
  const both = sarvam.sent.map((one) => one.text).toSorted();
  expect(both).toEqual(["He never came back.", "Until today."]);
  expect(texts(spoken.words)).toBe("He never came back. Until today.");
  // The second part begins where the first one ends.
  expect(spoken.words[4]!.startMs).toBe(1000);
});

test("a direction in other words goes only to the service that reads those", async () => {
  const text = "[strong French accent] Bonjour, my friend.";
  const eleven = fakeEleven();
  expect(texts((await eleven.say(text)).words)).toBe("Bonjour, my friend.");
  expect(eleven.sent[0]!.text).toBe(text);
  const sarvam = fakeSarvam();
  await sarvam.say(text);
  expect(sarvam.sent[0]!.text).toBe("Bonjour, my friend.");
});

test("the lines around it keep a voice even, and a model that refuses them still speaks", async () => {
  const around = { before: "He left.", after: "She smiled." };
  const both = { previous_text: "He left.", next_text: "She smiled." };
  const kind = fakeEleven();
  await kind.say("He came back.", around);
  expect(kind.sent).toEqual([expect.objectContaining(both)]);

  const strict = fakeEleven((body) => "previous_text" in body);
  const { words } = await strict.say("He came back.", around);
  expect(texts(words)).toBe("He came back.");
  expect(strict.sent).toHaveLength(2);
  expect(strict.sent[1]).toEqual({ text: "He came back.", model_id: "eleven_v4" });
});

test("directions in a row belong together, and one without words is left out", () => {
  expect(directedLines("[sad] [slow] Gone. [pause] Then rain. [happy]")).toEqual([
    { text: "Gone.", feeling: "sad", pace: "slow" },
    { text: "Then rain.", pause: 0.5 },
  ]);
  expect(directedLines("[Whisper, pause 9s] No.")).toEqual([
    { text: "No.", feeling: "whisper", pause: 3 },
  ]);
  expect(directedLines("[happy]")).toEqual([]);
  // One word that is not ours does not take the others with it.
  expect(directedLines("He left. [softly, pause 1] It rained.")).toEqual([
    { text: "He left." },
    { text: "[softly] It rained.", pause: 1 },
  ]);
});

/** A tone while a word is spoken, and silence between them. */
const RATE = 1000;
const word = (text: string, startMs: number, endMs: number) => ({ text, startMs, endMs });
const WORDS = [word("He", 100, 300), word("left.", 350, 700), word("Rain.", 900, 1200)];
const sound = (): Pcm => ({
  rate: RATE,
  samples: Int16Array.from({ length: 1300 }, (_, ms) =>
    WORDS.some((one) => ms >= one.startMs && ms < one.endMs) ? 9000 : 0,
  ),
});

test("a pause is real silence, and every later word moves with it", () => {
  const lines = directedLines("He left. [pause 0.6] Rain.");
  const made = addPauses(sound(), WORDS, lines);
  // There were 200 ms of quiet already, so 400 are missing.
  expect(lengthMs(made.sound)).toBe(1700);
  expect(made.words).toEqual([WORDS[0], WORDS[1], word("Rain.", 1300, 1600)]);
  for (const { startMs, endMs } of made.words) {
    expect(made.sound.samples[startMs]).toBe(9000);
    expect(made.sound.samples[endMs - 1]).toBe(9000);
  }
  expect(made.sound.samples.slice(700, 1300).every((loud) => loud === 0)).toBe(true);
});

test("the cut is where it is quiet, also when the times of the words are a little off", () => {
  // The word before sounds 60 ms longer than was heard.
  const late = [WORDS[0]!, word("left.", 350, 640), word("Rain.", 720, 1200)];
  const { samples } = sound();
  samples.fill(9000, 720, 900);
  samples.fill(0, 700, 720);
  const made = addPauses({ rate: RATE, samples }, late, directedLines("He left. [pause 1] Rain."));
  expect(made.sound.samples.slice(710, 1630).every((loud) => loud === 0)).toBe(true);
  expect(made.sound.samples[698]).toBe(9000);
});

test("a pause before the first word is silence in front", () => {
  const made = addPauses(sound(), WORDS, directedLines("[pause 0.5] He left. Rain."));
  expect(lengthMs(made.sound)).toBe(1700);
  expect(made.words.map((one) => one.startMs)).toEqual([500, 750, 1300]);
});

test("a voice is left alone when it is quiet long enough or its words are not all known", () => {
  const same = { sound: sound(), words: WORDS };
  const quiet = directedLines("He left. [pause 0.1] Rain.");
  expect(addPauses(same.sound, WORDS, quiet)).toEqual(same);
  const more = directedLines("He left. [pause 0.6] Rain fell.");
  expect(addPauses(same.sound, WORDS, more)).toEqual(same);
});
