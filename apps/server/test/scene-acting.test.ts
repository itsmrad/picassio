import type { FilmInput } from "@picassio/scenes";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { EditSession } from "../src/agent/session.ts";
import { agentTools } from "../src/agent/tools/index.ts";
import { registerMediaJobs } from "../src/media/index.ts";
import { testServer, until } from "./helpers.ts";
import { findsNobody } from "./provider.ts";

/** Who speaks how in a scene. The voice service is a stand-in: nothing is paid. */
let server: Awaited<ReturnType<typeof testServer>>;
let ownerId: string;
let sent: Record<string, unknown>[] = [];

beforeAll(async () => {
  server = await testServer({ PLATFORM_LIMIT_USD: "1000" });
  ownerId = (await server.signUp("ana")).userId;
  Object.assign(server.services.config, { ELEVENLABS_API_KEY: "test", ANTHROPIC_API_KEY: "test" });
  registerMediaJobs(server.services);
  const tone = ["-f", "lavfi", "-i", "sine=duration=1.5", "-f", "mp3", "pipe:1"];
  const mp3 = (await server.services.ffmpeg.run(tone)).stdout.toString("base64");
  vi.stubGlobal("fetch", async (url: string | URL, init: RequestInit = {}) => {
    const checked = findsNobody(String(url), init);
    if (checked) return checked;
    if (!String(url).startsWith("https://api.elevenlabs.io/v1/text-to-speech/"))
      throw new Error(`Unexpected call to ${url}`);
    const body = JSON.parse(String(init.body));
    sent.push({ voice: String(url).split(/[/?]/)[5], ...body });
    const characters = [...body.text];
    return Response.json({
      audio_base64: mp3,
      alignment: {
        characters,
        character_start_times_seconds: characters.map((_, i) => i / 40),
        character_end_times_seconds: characters.map((_, i) => (i + 1) / 40),
      },
    });
  });
  await server.services.jobs.start(2);
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await server.close();
});
beforeEach(() => {
  sent = [];
});

const GEORGE = "JBFqnCBsd6RMkjVDRZzb";
const story: FilmInput = {
  title: "The bone",
  cast: { ivy: { kind: "person" } },
  places: { yard: { ground: "grass", people: { ivy: { at: [0, 0] } } } },
  narration: [
    { text: "The fox left *home*." },
    { who: "ivy", text: "Come back!", feeling: "scared" },
    { text: "He never did.", feeling: "sad", pace: "slow", pause: 0.5 },
  ],
  shots: [{ id: "a", place: "yard" }],
};

async function project(film = story) {
  const { services } = server;
  const { id: projectId } = await services.projects.create(ownerId, "Fox");
  await services.scenes.save(ownerId, projectId, "one", film, true);
  const session = async () =>
    EditSession.open(services, { ownerId, projectId, groupId: crypto.randomUUID() });
  const voices = async (cast: object, scene = "one") => {
    const tool = agentTools(services).find((one) => one.name === "scene_voices")!;
    const input = tool.input.parse({ scene, voices: cast });
    return (await tool.run(await session(), input, new AbortController().signal)).text;
  };
  return { projectId, voices };
}

test("each line is asked for with its feeling, and knows what its speaker says before and after", async () => {
  const { projectId, voices } = await project();
  await voices({ narrator: "George", ivy: "Alice" });
  await until(async () => sent.length === 3);
  const line = (text: string) => sent.find((one) => String(one.text).includes(text));
  expect(line("left home")).toMatchObject({
    ...{ voice: GEORGE, text: "The fox left home.", next_text: "He never did." },
  });
  expect(line("Come back")!.text).toBe("[scared, trembling voice] Come back!");
  // Another speaker's words would lend their tone.
  expect(line("Come back")).not.toHaveProperty("previous_text");
  expect(line("never did")).toMatchObject({
    ...{ voice: GEORGE, text: "[sad, slow, measured pace] He never did." },
    previous_text: "The fox left home.",
  });
  // The voices are files whose words have no directions, and so do the captions.
  const [scene] = await server.services.scenes.list(ownerId, projectId);
  const ids = scene!.film.narration!.map((one) => one.voice!);
  const last = await until(async () => {
    const asset = await server.services.assets.get(ids[2]!, ownerId);
    return asset.status === "ready" && asset;
  });
  expect(last.transcript!.words.map((word) => word.text)).toEqual(["He", "never", "did."]);
  expect(scene!.film.narration![2]!.text).toBe("He never did.");

  // The next film of the series is told who has spoken.
  expect(await voices({})).toContain("keeps that voice: narrator: George, ivy: Alice");
});

test("two people do not get one voice, and nobody changes theirs within a film", async () => {
  const { voices } = await project();
  await expect(voices({ narrator: "George", ivy: "George" })).rejects.toThrow(
    "narrator and ivy would both sound like George. Give each a voice of their own",
  );
  expect(sent).toHaveLength(0);
  await voices({ narrator: "George" });
  await expect(voices({ ivy: "George" })).rejects.toThrow("would both sound like George");
  await voices({ ivy: "Alice" });
});
