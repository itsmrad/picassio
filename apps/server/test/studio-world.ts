import type { ProjectDoc } from "@picassio/core";
import { afterAll, afterEach, beforeAll, expect, vi } from "vitest";
import { PER_MINUTE } from "../src/access/limits.ts";
import { registerMediaJobs } from "../src/media/index.ts";
import { testServer, until } from "./helpers.ts";
import { findsNobody, streamed, streamedChat } from "./provider.ts";

/** Whole runs of the studio. Only the providers are replaced, by some that answer from here. */

type Asked = { model: string; system: string; messages: { role: string; content: unknown }[] };
type Reply = (asked: Asked, request: string) => unknown;
type Who = "lead" | "artist" | "reviewer";

const LOW = "Your credit balance is too low to access the API.";
const WORDS = [
  "Rivers never run straight for very long and there is a good reason",
  "One bank is a little softer so the water slowly eats into it",
  "The far side fills with sand and the curve grows every single year",
  "Come back in a century and the whole river will have moved away",
];
/** 52 words, which is what 30 seconds with pauses need within the limits. */
export const script = (scenes: number, extra: object[] = []) => ({
  title: "Why rivers bend",
  bible: {
    message: "Rivers bend because banks differ",
    audience: "Curious adults",
    tone: ["calm"],
    arc: "Question, cause, result",
    theme: "newsprint",
    cast: [],
    facts: [],
    avoid: [],
    say: [],
    pace: "steady",
    music: "Soft piano",
  },
  chapters: [
    {
      title: "Bends",
      goal: "Explain bends",
      scenes: Array.from({ length: scenes }, (_, i) => ({
        narration: `${WORDS[i]}.`,
        headline: `Point number ${i + 1}`,
        show: "A river that bends",
        templates: [["title", "list"][i % 2]],
        ...extra[i],
      })),
    },
  ],
});
const BANKS = [{ text: "The soft bank" }, { text: "The hard bank" }];
export const good = (id: string, template = "title") => ({
  ...{ id, template },
  content:
    template === "list" ? { heading: `Bend in ${id}`, items: BANKS } : { title: `Bend in ${id}` },
});
const planned = (request: string, id: string) =>
  request.split(`## ${id},`)[1]!.match(/Suggested templates: (\w+)/)![1];
export const idsIn = (request: string) => [...request.matchAll(/^## (s\d+)/gm)].map((m) => m[1]!);

const textOf = (content: unknown): string =>
  typeof content === "string"
    ? content
    : (content as { text?: string }[]).map((part) => part.text ?? "").join("");

const headingOf = (content: unknown) => {
  const { title, heading } = content as { title?: string; heading?: string };
  return title ?? heading;
};
export const clipsOf = ({ doc }: { doc: ProjectDoc }, role: string) =>
  doc.tracks.filter((t) => t.role === role).flatMap((t) => t.clips);
/** What the main track shows, in order: the words on a graphic, or "image" or "video". */
export const titles = (made: { doc: ProjectDoc }) =>
  clipsOf(made, "main").map((c) => (c.type === "graphic" ? headingOf(c.graphic.content) : c.type));

const OPENROUTER = "https://openrouter.ai/api/v1";
/** Where a person runs a model of their own. */
export const OWN = "http://localhost:11434/v1";
const LISTED = {
  id: "maker/model",
  name: "Listed",
  context_length: 200_000,
  supported_parameters: ["tools"],
  pricing: { prompt: "0.000001", completion: "0.000002" },
};

export function studioWorld() {
  let server: Awaited<ReturnType<typeof testServer>>;
  let person: Awaited<ReturnType<typeof server.signUp>>;

  /** Two seconds of sound for any text. A direction takes no time. The last word ends too late. */
  const say = async (text: string): Promise<Response> => {
    const { stdout: sound } = await server.services.ffmpeg.run([
      ...["-f", "lavfi", "-i", "sine=duration=2", "-f", "mp3", "-"],
    ]);
    const characters = [...text];
    const spoken = (part: string) => part.replace(/\[[^\]]*\]?/g, "").length;
    const at = (i: number) => (spoken(text.slice(0, i)) / spoken(text)) * 2.5;
    return Response.json({
      audio_base64: sound.toString("base64"),
      alignment: {
        characters,
        character_start_times_seconds: characters.map((_, i) => at(i)),
        character_end_times_seconds: characters.map((_, i) => at(i + 1)),
      },
    });
  };
  const noCredit = () => Response.json({ detail: "Exhausted balance" }, { status: 403 });

  /** A maker of pictures that works. Counts what it was asked for. */
  const paint = async (url: string): Promise<Response> => {
    if (url.startsWith("https://v3.fal.media/")) {
      const size = "color=c=teal:s=64x36:d=1";
      const { stdout } = await server.services.ffmpeg.run([
        ...["-f", "lavfi", "-i", size, "-frames:v", "1", "-f", "image2pipe", "-c:v", "png", "-"],
      ]);
      return new Response(new Uint8Array(stdout));
    }
    const at = "https://queue.fal.run/r/1";
    if (url.endsWith("/status")) return Response.json({ status: "COMPLETED" });
    if (url === at)
      return Response.json({
        images: [{ url: "https://v3.fal.media/a.png", content_type: "image/png" }],
      });
    provider.pictures++;
    return Response.json({ status_url: `${at}/status`, response_url: at, cancel_url: `${at}/c` });
  };

  const usual: Record<Who, Reply> = {
    lead: () => script(4),
    artist: (_, request) => ({
      scenes: idsIn(request).map((id) => good(id, planned(request, id))),
    }),
    reviewer: () => ({ scenes: [] }),
  };
  const replies = { ...usual };
  const asked: { who: Who; model: string; request: string }[] = [];
  const provider = {
    /** Reads the words for real people. */
    check: findsNobody,
    /** The model wants to be paid first. */
    empty: false,
    say,
    paint,
    /** Every text that was sent to be spoken. Each is paid for. */
    voices: [] as string[],
    /** Pictures that were ordered. */
    pictures: 0,
    /** What a test can use for `picture`. */
    picture: noCredit as (url: string, init?: RequestInit) => Response | Promise<Response>,
    voice: say,
  };

  beforeAll(async () => {
    // More than a person does in a minute.
    PER_MINUTE.generate = 1000;
    // Tests share it, and together they order more than a new server allows.
    server = await testServer({ PLATFORM_LIMIT_USD: "1000" });
    const { config, jobs, runs } = server.services;
    config.ANTHROPIC_API_KEY = "test-key";
    config.FAL_KEY = "test-key";
    config.ELEVENLABS_API_KEY = "test-key";
    registerMediaJobs(server.services);
    person = await server.signUp("ana");
    vi.stubGlobal("fetch", async (address: string | URL, init: RequestInit = {}) => {
      const url = String(address);
      const checked = provider.check(url, init);
      if (checked) return checked;
      if (url.startsWith("https://api.elevenlabs.io")) {
        const { text } = JSON.parse(String(init.body));
        provider.voices.push(text);
        return provider.voice(text);
      }
      if (url === `${OPENROUTER}/models`) return Response.json({ data: [LISTED] });
      if (url === `${OWN}/models`) return Response.json({ data: [{ id: "local" }] });
      const chat = [OPENROUTER, OWN].some((at) => url === `${at}/chat/completions`);
      if (!chat && !url.startsWith("https://api.anthropic.com")) return provider.picture(url, init);
      if (provider.empty)
        return Response.json(
          { type: "error", error: { type: "invalid_request_error", message: LOW } },
          { status: 400 },
        );
      const body = JSON.parse(String(init.body));
      const system = textOf(chat ? body.messages[0].content : body.system);
      const who: Who = /^You (are the lead|write short videos)/.test(system)
        ? "lead"
        : system.startsWith("You make the pictures")
          ? "artist"
          : "reviewer";
      const request = textOf(body.messages.at(-1).content);
      asked.push({ who, model: body.model, request });
      const text = JSON.stringify(await replies[who]({ ...body, system }, request));
      return chat ? streamedChat(text) : streamed(text);
    });
    runs.start();
    await jobs.start(4);
  }, 30_000);
  afterEach(() => {
    Object.assign(provider, { empty: false, voices: [], pictures: 0 });
    Object.assign(provider, { picture: noCredit, voice: say, check: findsNobody });
    Object.assign(replies, usual);
    asked.length = 0;
  });
  afterAll(async () => {
    vi.unstubAllGlobals();
    server.services.runs.stop();
    await server.close();
  });

  const ana = (...request: Parameters<typeof person>) => person(...request);
  const get = async (runId: string) => (await ana("GET", `/api/runs/${runId}`)).body;
  return {
    replies,
    asked,
    provider,
    ana,
    get,
    get services() {
      return server.services;
    },
    signUp: (name: string) => server.signUp(name),
    /** For requests with an API key instead of a session. */
    request: (path: string, init: RequestInit) => server.app.request(path, init),
    count: (who: Who) => asked.filter((a) => a.who === who).length,
    async start(extra = {}) {
      const projectId: string = (await ana("POST", "/api/projects", { name: "Rivers" })).body.id;
      const request = { projectId, brief: "Why rivers bend", durationMs: 22_000, voice: "none" };
      const { status, body } = await ana("POST", "/api/runs", {
        ...request,
        justMakeIt: true,
        ...extra,
      });
      expect(status, JSON.stringify(body)).toBe(201);
      return { projectId, runId: body.id as string };
    },
    reach: (runId: string, wanted: string) =>
      until(async () => {
        const body = await get(runId);
        if (body.status !== wanted && ["failed", "succeeded", "paused"].includes(body.status))
          throw new Error(`It is ${body.status}: ${body.message} ${JSON.stringify(body.tasks)}`);
        return body.status === wanted && body;
      }, 20_000),
    project: async (id: string) =>
      (await ana("GET", `/api/projects/${id}`)).body as { doc: ProjectDoc; revision: number },
  };
}
