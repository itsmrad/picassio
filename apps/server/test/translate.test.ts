import { type ClipOf, captionCues, type OpInput, type ProjectDoc } from "@picassio/core";
import { convertArrayToReadableStream, MockLanguageModelV4 } from "ai/test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { EditSession } from "../src/agent/session.ts";
import { agentTools } from "../src/agent/tools/index.ts";
import { projectFiles } from "../src/projects/package.ts";
import { registerSmartJobs } from "../src/smart/index.ts";
import { figures, placeSentence, sentencesOf } from "../src/smart/translate.ts";
import { testServer, until } from "./helpers.ts";

type Cue = ClipOf<"caption">;
type Stream = Awaited<ReturnType<MockLanguageModelV4["doStream"]>>;
const tokens = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};
const says = (answer: object): Stream => ({
  stream: convertArrayToReadableStream([
    { type: "text-start", id: "1" },
    { type: "text-delta", id: "1", delta: JSON.stringify(answer) },
    { type: "text-end", id: "1" },
    { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage: tokens },
  ]),
});
const lines = (...texts: string[]) => ({ lines: texts.map((text, i) => ({ n: i + 1, text })) });

/** Each word takes 400 ms. */
const said = (text: string, wordsPerCue = 3) =>
  captionCues(
    text.split(" ").map((word, i) => ({
      ...{ text: word, startMs: i * 400, endMs: i * 400 + 300 },
      ...{ clipId: "", clipEndMs: Number.POSITIVE_INFINITY },
    })),
    wordsPerCue,
  );
const shown = (cues: Cue[]) =>
  cues.map((c) => [c.startMs, c.durationMs, c.words.map((w) => w.text).join(" ")]);
const times = (cues: Cue[]) => cues.map((c) => [c.startMs, c.durationMs]);

describe("placing a translation", () => {
  const [sentence] = sentencesOf(said("we grew to 10,000 readers in one single year."));

  it("keeps the time of every caption, and shows every word once", () => {
    const text = "हम एक ही साल में 10,000 पाठकों तक पहुँच गए।";
    const cues = placeSentence(sentence!, text, 80);
    expect(times(cues)).toEqual(times(sentence!.cues));
    expect(cues.flatMap((c) => c.words.map((w) => w.text)).join(" ")).toBe(text);
  });

  it("shares captions when there are fewer words, and splits what two lines cannot hold", () => {
    const whole = [0, sentence!.cues.reduce((sum, c) => sum + c.durationMs, 0)];
    expect(shown(placeSentence(sentence!, "بہت خوب", 80)).map((c) => c[2])).toEqual(["بہت", "خوب"]);
    expect(shown(placeSentence(sentence!, "Danke!", 80))).toEqual([[...whole, "Danke!"]]);
    const long = placeSentence(sentence!, "നമുക്ക് ഒരുമിച്ച് മനോഹരമായ വീഡിയോകൾ ഉണ്ടാക്കാൻ പഠിക്കാം", 6);
    expect(long.length).toBeGreaterThan(sentence!.cues.length);
    long.slice(1).forEach((c, i) => {
      expect(c.startMs).toBe(long[i]!.startMs + long[i]!.durationMs);
    });
  });

  it("does not flash up parts of a caption that was stretched by hand", () => {
    const words = ["Subscribe", "now"].map((text, i) => ({
      ...{ text, startMs: i * 250, endMs: i * 250 + 250 },
    }));
    const cue = { ...said("now")[0]!, durationMs: 10_000, words };
    const text = "अभी सब्सक्राइब करें और हर नया वीडियो सबसे पहले देखें";
    const cues = placeSentence({ cues: [cue], text: "Subscribe now" }, text, 12);
    expect(shown(cues)).toEqual([[0, 10_000, text]]);
  });

  it("knows a number in any digits and with any separators", () => {
    expect(figures("१०,००० और ২৫, ٣٫٥")).toEqual(["10000", "25", "3.5"]);
    expect(figures("1.234,50 € in 2024, 30 mal")).toEqual(["1234.50", "2024", "30"]);
    const many = "in 2024 30 people, 10 000 and 1,00,000 or 1,234,567";
    expect(figures(many)).toEqual(["2024", "30", "10000", "100000", "1234567"]);
    expect(figures("3.5 is not 35")).toEqual(["3.5", "35"]);
  });
});

let server: Awaited<ReturnType<typeof testServer>>;
let ana: Awaited<ReturnType<typeof server.signUp>>;
beforeAll(async () => {
  server = await testServer();
  ana = await server.signUp("ana");
  registerSmartJobs(server.services);
  await server.services.jobs.start(2);
});
afterAll(() => server.close());

const SAID = "we grew to 10,000 readers. Asha wrote every letter.";

/** A project with captions, and a model that answers this. */
async function talk(...answers: (() => Stream | Promise<Stream>)[]) {
  const { ai } = server.services;
  const { id } = (await ana("POST", "/api/projects", { name: "Talk" })).body;
  const path = `/api/projects/${id}`;
  const edit = (...ops: OpInput[]) => ana("POST", `${path}/commits`, { label: "Edit", ops });
  await edit({ type: "captions.set", trackId: "trk_captions", clips: said(SAID) });
  const model = new MockLanguageModelV4({ doStream: async () => answers.shift()!() });
  vi.spyOn(ai, "model").mockResolvedValue(model);
  vi.spyOn(ai, "keyFor").mockResolvedValue({ key: "test", paidBy: "platform" });
  const doc = async (): Promise<ProjectDoc> => (await ana("GET", path)).body.doc;
  const translate = async (input: object) => {
    const started = await ana("POST", `${path}/captions/translate`, input);
    expect(started.status).toBe(202);
    return until(async () => {
      const job = (await ana("GET", `/api/jobs/${started.body.id}`)).body;
      return job.finishedAt && job;
    }, 10_000);
  };
  const asked = (call: number) => JSON.stringify(model.doStreamCalls[call]!.prompt);
  return { id, path, edit, model, doc, translate, asked };
}
const captionsOf = (doc: ProjectDoc) => doc.tracks.filter((t) => t.role === "captions");
const HINDI = ["हम 10,000 पाठकों तक पहुँचे।", "हर चिट्ठी आशा ने लिखी।"];

const INTO_HINDI = { action: "translate", language: "hi" };

/** The chat's captions tool, on this project. */
async function chat(projectId: string, options: { propose?: boolean } = {}) {
  const { services } = server;
  const session = await EditSession.open(services, {
    ...{ ownerId: ana.userId, projectId, groupId: crypto.randomUUID() },
    ...options,
  });
  const tool = agentTools(services).find((t) => t.name === "captions")!;
  const use = async (input: object) => (await tool.run(session, tool.input.parse(input))).text;
  return { session, use };
}

describe("translating captions", () => {
  it("replaces them with the same times, asks again for a lost number, and undoes in one step", async () => {
    const { path, translate, doc, asked } = await talk(
      () => says(lines("हम दस हज़ार पाठकों तक पहुँचे।", HINDI[1]!)),
      () => says({ lines: [{ n: 1, text: HINDI[0] }], names: [{ from: "Asha", to: "आशा" }] }),
    );
    const before = await doc();
    const price = await ana("POST", `${path}/captions/translate/estimate`, { language: "hi" });
    expect(price.body).toMatchObject({ priceUnknown: false, seconds: expect.any(Number) });
    expect(price.body.usd).toBeGreaterThan(0);
    expect(price.body.usd).toBeLessThan(0.01);
    // Two corrections can follow, and each pays for a whole answer again at most.
    expect(price.body.mostUsd).toBeGreaterThan(2.5 * price.body.usd);

    const job = await translate({ language: "hi" });
    expect(job).toMatchObject({ status: "succeeded", result: { language: "hi" } });
    expect(job.result.note).toBeUndefined();
    expect(asked(1)).toContain("Line 1 lost a number: write 10000 in it.");
    const [track, ...others] = captionsOf(await doc());
    expect(others).toEqual([]);
    const cues = track!.clips as Cue[];
    expect(cues.flatMap((c) => c.words.map((w) => w.text)).join(" ")).toBe(HINDI.join(" "));
    expect(times(cues)).toEqual(times(captionsOf(before)[0]!.clips as Cue[]));

    await ana("POST", `${path}/undo`, {});
    expect(await doc()).toEqual(before);
  });

  it("shows both languages, the new one above, and swaps it for the next language", async () => {
    const urdu = ["ہم 10,000 قارئین تک پہنچے۔", "ہر خط آشا نے لکھا۔"];
    const { id, path, edit, translate, doc, asked } = await talk(
      () => says(lines(...HINDI)),
      () => says(lines(...urdu)),
    );
    const [original] = captionsOf(await doc());
    await translate({ language: "hi", show: "both" });
    await translate({ language: "ur", show: "both" });
    // It is the original that is translated again, not the Hindi above it.
    expect(asked(1)).toContain("we grew to 10,000 readers.");
    const [kept, added, ...others] = captionsOf(await doc());
    expect(others).toEqual([]);
    expect(kept).toEqual(original);
    expect(added).toMatchObject({ name: "Urdu captions", captionStyle: { highlight: "none" } });
    expect(added!.captionStyle!.y).toBeLessThan(0.8);
    expect(JSON.stringify(added!.clips)).toContain("قارئین");

    // A subtitle file has one language.
    const file = async (query = "") => (await ana("GET", `${path}/captions/srt${query}`)).body;
    const [english, translated] = [await file(), await file("?language=ur")];
    expect(english).toContain("readers.");
    expect(english).not.toContain("قارئین");
    expect(translated).toContain("قارئین");
    expect(translated).not.toContain("readers.");
    expect((await ana("GET", `${path}/captions/srt?language=hi`)).status).toBe(422);
    const { projects } = server.services;
    const { texts } = await projectFiles(
      server.services,
      await projects.get(id, ana.userId),
      ana.userId,
    );
    expect(texts).toMatchObject({ "captions.srt": english, "captions.ur.srt": translated });
    await edit({ type: "track.update", trackId: kept!.id, patch: { hidden: true } });
    expect(await file()).toBe(translated);
  });

  it("makes only a file, and says where a number has to be checked", async () => {
    const wrong = () => says(lines("हम बहुत बढ़े।", HINDI[1]!));
    const { translate, doc } = await talk(wrong, wrong, wrong);
    const before = await doc();
    const { result } = await translate({ language: "hi", show: "file" });
    expect(result.srt).toMatch(/^1\n00:00:00,000 --> 00:00:0\d,\d{3}\nहम/);
    expect(result.note).toBe("Check the numbers at 0:00.");
    expect(await doc()).toEqual(before);
  });

  it("pays only for what is new when the captions change meanwhile", async () => {
    const { edit, translate, doc, asked, model } = await talk(
      async () => {
        const clips = said(`${SAID} Thank you.`);
        await edit({ type: "captions.set", trackId: "trk_captions", clips });
        return says(lines(...HINDI));
      },
      () => says(lines("धन्यवाद।")),
    );
    expect(await translate({ language: "hi" })).toMatchObject({ status: "succeeded" });
    expect(model.doStreamCalls).toHaveLength(2);
    expect(asked(1)).toContain("1 | max 24 | Thank you.");
    expect(JSON.stringify(captionsOf(await doc())[0]!.clips)).toContain("धन्यवाद।");
  });

  it("changes nothing when the model leaves lines out, or when there is nothing it may change", async () => {
    const short = () => says(lines(HINDI[0]!));
    const { path, edit, translate, doc } = await talk(short, short, short);
    const before = await doc();
    expect(await translate({ language: "hi" })).toMatchObject({
      status: "failed",
      error: "The model left out some captions. Try again, or pick another model.",
    });
    expect(await doc()).toEqual(before);

    const start = (input: object) => ana("POST", `${path}/captions/translate`, input);
    expect((await start({ language: "xx" })).status).toBe(400);
    expect((await start({ language: "hi", model: "no/such" })).body.error.code).toBe(
      "unknown_model",
    );
    await edit({ type: "track.update", trackId: "trk_captions", patch: { locked: true } });
    expect((await start({ language: "hi" })).body.error.message).toContain("Unlock it");
    await edit({ type: "track.update", trackId: "trk_captions", patch: { locked: false } });
    await edit({ type: "captions.set", trackId: "trk_captions", clips: [] });
    expect((await start({ language: "hi" })).body.error.code).toBe("no_captions");
    const ben = await server.signUp("ben");
    expect((await ben("POST", `${path}/captions/translate`, { language: "hi" })).status).toBe(404);
  });

  it("can be done by the chat, as a part of its one undo", async () => {
    const { id, doc } = await talk(() => says(lines(...HINDI)));
    const { session, use } = await chat(id);
    expect(await use(INTO_HINDI)).toContain("The captions are in Hindi now.");
    expect(JSON.stringify(captionsOf(await doc())[0]!.clips)).toContain("पाठकों");
    expect(session.made).toEqual(["Translate captions into Hindi"]);
  });

  it("is not paid for by the chat while the person wants to review first", async () => {
    const { id, model } = await talk(() => says(lines(...HINDI)));
    const { use } = await chat(id, { propose: true });
    await expect(use(INTO_HINDI)).rejects.toThrow("review first");
    expect(model.doStreamCalls).toHaveLength(0);
  });

  it("is not paid for twice by the chat after a clash", async () => {
    const { id, edit, model, asked, doc } = await talk(
      async () => {
        const clips = said(`${SAID} Thank you.`);
        await edit({ type: "captions.set", trackId: "trk_captions", clips });
        return says(lines(...HINDI));
      },
      () => says(lines("धन्यवाद।")),
    );
    const { use } = await chat(id);
    await expect(use(INTO_HINDI)).rejects.toThrow("changed the project just now");
    expect(await use(INTO_HINDI)).toContain("The captions are in Hindi now.");
    expect(model.doStreamCalls).toHaveLength(2);
    expect(asked(1)).toContain("1 | max 24 | Thank you.");
    expect(asked(1)).not.toContain("| Asha wrote");
    expect(JSON.stringify(captionsOf(await doc())[0]!.clips)).toContain("धन्यवाद।");
  });

  it("lets the chat fix and remove both languages, but not a locked one", async () => {
    const { id, edit, translate, doc } = await talk(() => says(lines(...HINDI)));
    await translate({ language: "hi", show: "both" });
    const sizes = async () => captionsOf(await doc()).map((t) => t.clips.length);
    const [original, hindi] = await sizes();
    const { use } = await chat(id);
    expect(await use({ action: "fix", find: "10,000", write: "20,000" })).toContain("2 places");

    const lock = (locked: boolean) =>
      edit({ type: "track.update", trackId: "trk_captions", patch: { locked } });
    await lock(true);
    expect(await (await chat(id)).use({ action: "remove" })).toContain(
      `Removed ${hindi} captions.`,
    );
    expect(await sizes()).toEqual([original, 0]);

    await lock(false);
    const [, second] = captionsOf(await doc());
    await edit({ type: "captions.set", trackId: second!.id, clips: said("Thank you.") });
    const { use: again } = await chat(id);
    expect(await again({ action: "remove" })).toContain(`Removed ${original! + 1} captions.`);
    expect(await sizes()).toEqual([0, 0]);
    expect(await again({ action: "remove" })).toContain("no captions yet");
  });
});
