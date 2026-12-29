import { expect } from "vitest";
import { EditSession } from "../src/agent/session.ts";
import { agentTools } from "../src/agent/tools/index.ts";
import { registerMediaJobs } from "../src/media/index.ts";
import { testServer, until } from "./helpers.ts";

/** A server that films with one real browser and real FFmpeg, and a person with a small story. */
export async function storyServer({ films = true } = {}) {
  // A machine that lets no program lock itself in, such as some that run tests, says so here.
  const server = await testServer({
    SCENES_SANDBOX: process.env.SCENES_SANDBOX ?? "true",
    SCENES_BROWSERS: "1",
  });
  const { services } = server;
  const ana = await server.signUp("ana");
  if (films) {
    registerMediaJobs(services);
    await services.jobs.start(3);
  }

  const newProject = async () => {
    const { body } = await ana("POST", "/api/projects", { name: "Story" });
    const session = await EditSession.open(services, {
      ...{ ownerId: ana.userId, projectId: body.id as string, groupId: "test" },
    });
    const use = async (name: string, input: object) => {
      const tool = agentTools(services).find((t) => t.name === name)!;
      return tool.run(session, tool.input.parse(input));
    };
    const main = () => session.doc.tracks.find((t) => t.role === "main")!.clips;
    /** The one film on the timeline. */
    const filmId = () => {
      expect(main()).toHaveLength(1);
      return (main()[0] as { assetId: string }).assetId;
    };
    return { session, use, filmId, projectId: body.id as string };
  };

  const stored = async (assetId: string) =>
    (await services.assets.getMany([assetId], ana.userId))[0]!;
  /** Waits until it is there in full size. */
  const filmed = async (assetId: string, durationMs: number) => {
    const film = await until(async () => {
      const now = await stored(assetId);
      if (now.status === "failed" || now.error) throw new Error(now.error ?? "failed");
      const job = await services.jobs.unfinished({
        ...{ type: "scene.film", ownerId: ana.userId, payload: { assetId } },
      });
      return now.status === "ready" && !job && now;
    }, 280_000);
    expect(film).toMatchObject({ width: 1080, height: 1920, fps: 24 });
    expect(Math.abs(film.durationMs! - durationMs)).toBeLessThan(60);
    return film;
  };
  return { server, services, ana, newProject, stored, filmed };
}

/** What the assistant says that a shot shows. */
export const saw = (shot: string, tells: string, sees: string) => ({
  ...{ shot, sees, tells },
  ...(tells !== "yes" && { fix: "show the cake moving" }),
});

/** How long the story is. Each frame is really drawn, so it is as short as what is said in it allows. */
export const SHOP_SECONDS = 2;
export const SHOP = {
  cast: {
    tom: { kind: "person", size: 0.86, hair: "spikes", top: "#e0a100", skin: "#f0b48a" },
    ivy: { kind: "person", hair: "curls", outfit: "apron", top: "#2f8f83", skin: "#8d5a3b" },
  },
  places: {
    bakery: {
      from: "shop",
      people: {
        tom: { at: [-1.4, 1.2], facing: "ivy" },
        ivy: { at: [1.4, 1.2], facing: "tom" },
      },
    },
  },
  shots: [
    {
      ...{ id: "claim", place: "bakery", seconds: 0.8, camera: { on: "ivy", size: "close" } },
      says: [{ who: "ivy", text: "This cake is alive." }],
    },
    {
      ...{ id: "both", place: "bakery", seconds: 0.6, camera: { size: "full", angle: 0 } },
      does: [{ who: "tom", do: "look", to: "counter" }],
      sounds: [{ sound: "tap", at: 0.3, word: "Crash", hit: true }],
    },
    {
      ...{ id: "end", place: "bakery", seconds: 0.6, camera: { on: "tom", size: "close" } },
      does: [
        { who: "door", do: "try-handle" },
        { who: "tom", do: "feel", feeling: "scared" },
      ],
    },
  ],
  score: { parts: [{ shot: "claim", chords: "C F", tune: "E5 G5 C5 G5" }] },
};
