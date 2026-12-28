import { readFileSync } from "node:fs";
import type { FilmInput } from "@picassio/scenes";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { EditSession } from "../src/agent/session.ts";
import { agentTools } from "../src/agent/tools/index.ts";
import { projects, scenes, user } from "../src/db/schema.ts";
import { check } from "../src/scenes/change.ts";
import { testServer } from "./helpers.ts";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 60_000 });

/** As the first version of scenes wrote it and kept it, without its voices, which are files. */
const FIRST = JSON.parse(
  readFileSync(new URL("fixtures/first-film.json", import.meta.url), "utf8"),
) as FilmInput;

let server: Awaited<ReturnType<typeof testServer>>;
type Person = Awaited<ReturnType<typeof server.signUp>>;
/** Owns the project, edits it, only looks, and was never invited. */
let [ana, ed, vic, eve] = [] as unknown as [Person, Person, Person, Person];

beforeAll(async () => {
  server = await testServer({
    SCENES_SANDBOX: process.env.SCENES_SANDBOX ?? "true",
    SCENES_BROWSERS: "1",
  });
  ana = await server.signUp("ana");
  ed = await server.signUp("ed");
  vic = await server.signUp("vic");
  eve = await server.signUp("eve");
});
afterAll(() => server?.close());

const db = () => server.services.database.db;
const ok = async (answer: ReturnType<Person>) => {
  const { status, body } = await answer;
  expect(status, JSON.stringify(body)).toBeLessThan(300);
  return body;
};
const letIn = async (projectId: string, person: Person, role: "editor" | "viewer") => {
  const [found] = await db().select().from(user).where(eq(user.id, person.userId));
  const body = { email: found!.email, role };
  const { link } = await ok(ana("POST", `/api/projects/${projectId}/invites`, body));
  await ok(person("POST", "/api/invites/accept", { token: link.split("#")[1] }));
};
async function newEpisode() {
  const projectId: string = (await ok(ana("POST", "/api/projects", { name: "Kitchen" }))).id;
  const series = await ok(ana("POST", `/api/projects/${projectId}/series`, { name: "Beep" }));
  const episode = await ok(ana("POST", `/api/series/${series.id}/episodes`, {}));
  return { projectId, seriesId: series.id as string, episodeId: episode.id as string };
}
const open = async (person: Person, projectId: string) => {
  const session = await EditSession.open(server.services, {
    ...{ ownerId: person.userId, projectId, groupId: "test" },
  });
  return async (name: string, input: object) => {
    const tool = agentTools(server.services).find((t) => t.name === name)!;
    return tool.run(session, tool.input.parse(input));
  };
};

test("the picture of a shot is for the people of the project, and goes with its shot", async () => {
  const { projectId, episodeId } = await newEpisode();
  await letIn(projectId, vic, "viewer");
  const store = server.services.scenes;
  await store.save(ana.userId, episodeId, "film", FIRST);
  const shot = FIRST.shots[0]!.id;
  const keep = (person: Person, text: string) =>
    store.keepStill(
      ...([person.userId, episodeId, "film", shot] as const),
      Buffer.from(text).toString("base64"),
    );
  expect(await keep(vic, "of a viewer")).toBe(undefined);
  await keep(ana, "first");
  const still = await keep(ana, "newer");
  expect([...(await store.stills(episodeId, "film"))]).toEqual([[shot, still]]);

  const url = `/api/projects/${episodeId}/stills/${still}`;
  for (const person of [ana, vic]) expect((await person("GET", url)).status).toBe(200);
  expect((await eve("GET", url)).status).toBe(404);
  expect(await store.still(ana.userId, episodeId, "film", shot)).toBe(
    Buffer.from("newer").toString("base64"),
  );
  const others = { ...FIRST, shots: FIRST.shots.slice(1) };
  await store.save(ana.userId, episodeId, "film", others);
  expect((await ana("GET", url)).status).toBe(404);
});

test("a scene in an episode is for the people of the project that its series is in", async () => {
  const { projectId, seriesId, episodeId } = await newEpisode();
  await letIn(projectId, ed, "editor");
  await letIn(projectId, vic, "viewer");
  const store = server.services.scenes;
  const names = async (person: Person) =>
    (await store.list(person.userId, episodeId)).map(({ name }) => name);

  await store.save(ed.userId, episodeId, "film", FIRST);
  for (const person of [ana, ed, vic]) expect(await names(person)).toEqual(["film"]);
  expect(await names(eve)).toEqual([]);
  expect(await store.known(eve.userId, episodeId)).toEqual({ cast: {}, places: {} });
  await expect(store.save(vic.userId, episodeId, "film", FIRST)).rejects.toThrow("only view");
  await expect(store.save(eve.userId, episodeId, "film", FIRST)).rejects.toThrow("not found");
  const seen = { boast: { look: "a" } };
  const kept = async () => (await store.get(ana.userId, episodeId, "film"))!.seen;
  for (const person of [vic, eve]) await store.keepSeen(person.userId, episodeId, "film", seen);
  expect(await kept()).toEqual({});
  await store.keepSeen(ed.userId, episodeId, "film", seen);
  expect(await kept()).toEqual(seen);
  // It is this episode's, and not the whole project's.
  expect(await store.list(ana.userId, projectId)).toEqual([]);

  // With the series in the bin, nobody whom she invited reaches it. It comes back as it was.
  await ok(ana("DELETE", `/api/series/${seriesId}`));
  for (const person of [ed, vic]) expect(await names(person)).toEqual([]);
  await expect(store.save(ed.userId, episodeId, "film", FIRST)).rejects.toThrow("not found");
  await ok(ana("POST", `/api/series/${seriesId}/restore`));
  expect(await names(ed)).toEqual(["film"]);

  await ok(ana("DELETE", `/api/projects/${projectId}/people/${ed.userId}`));
  expect(await names(ed)).toEqual([]);
  await db().delete(projects).where(eq(projects.id, episodeId));
  expect(await db().$count(scenes, eq(scenes.projectId, episodeId))).toBe(0);
});

test("a film from the first version opens, is drawn, and can be changed", async () => {
  expect(check(FIRST)).toMatchObject({ problems: [], faults: [] });
  const { projectId, episodeId } = await newEpisode();
  // Its row, as it was before the server kept what was seen.
  await db()
    .insert(scenes)
    .values({ projectId: episodeId, name: "film", film: FIRST, kept: { cast: {}, places: {} } });
  const use = await open(ana, episodeId);
  const read = await use("scene_kit", { scene: "film", shots: ["boast"] });
  expect(read.text).toContain("I am a master chef!");
  // A picture for people who wait cannot be saved. The look goes on.
  const keep = vi.spyOn(server.services.scenes, "keepStill");
  keep.mockRejectedValueOnce(new Error("The database is away"));
  const drawn = await use("scene_look", { shots: ["boast"] });
  expect(drawn.images).toHaveLength(1);
  expect(keep).toHaveBeenCalledTimes(1);
  keep.mockRestore();
  const changed = await use("scene", { shots: [{ id: "boast", camera: { angle: 30 } }] });
  expect(changed.text).not.toContain("NOT saved");
  const its = and(eq(scenes.projectId, episodeId), eq(scenes.name, "film"));
  const [row] = await db().select().from(scenes).where(its);
  const { film } = row!;
  expect(film.shots).toHaveLength(FIRST.shots.length);
  expect(film.cast).toEqual(FIRST.cast);
  expect(await server.services.scenes.list(ana.userId, projectId)).toEqual([]);
});
