import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { actAs } from "../src/access/current.ts";
import { EditSession } from "../src/agent/session.ts";
import { agentTools } from "../src/agent/tools/index.ts";
import { registerFilmJobs } from "../src/films/job.ts";
import { registerMediaJobs } from "../src/media/index.ts";
import { testServer, until } from "./helpers.ts";

vi.setConfig({ testTimeout: 60_000 });

/** What the page does to see and change shots without the chat, with a Docker that we stand in for. */
let server: Awaited<ReturnType<typeof testServer>>;
let ana: Awaited<ReturnType<typeof server.signUp>>;
const folder = mkdtempSync(join(tmpdir(), "picassio-test-docker-"));
const log = join(folder, "log");
const library = join(folder, "library.json");
writeFileSync(library, JSON.stringify({ "film.js": "window.film = {}", "fonts.css": "p{}" }));

beforeAll(async () => {
  server = await testServer({ FILMS_DOCKER: join(import.meta.dirname, "fake-docker.mjs") });
  ana = await server.signUp("ana");
  registerMediaJobs(server.services);
  registerFilmJobs(server.services);
  await server.services.jobs.start(3);
}, 60_000);
beforeEach(() => {
  vi.stubEnv("FAKE_DOCKER_LOG", log);
  vi.stubEnv("FAKE_FILM_LIBRARY", library);
  rmSync(log, { force: true });
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await server.close();
  rmSync(folder, { recursive: true });
});

const timesFilmed = () => readFileSync(log, "utf8").split('"film"').length - 1;
const page = (colour: string) =>
  `<style>b{color:#ffe9c9}</style><div class="${colour}"></div><b>Three hearts</b>`;
const SHOTS = [
  { id: "one", line: "An octopus has three hearts.", page: page("red") },
  { id: "two", line: "Two of them feed the gills.", page: page("green") },
];

/** A film that the chat wrote and looked at, and filmed if asked. */
async function film({ isFilmed = true } = {}) {
  const { id } = await server.services.projects.create(ana.userId, "Sea");
  const run = async (name: string, input: object = {}) => {
    const session = await EditSession.open(server.services, {
      ...{ ownerId: ana.userId, projectId: id, groupId: crypto.randomUUID() },
    });
    const use = () => {
      const tool = agentTools(server.services).find((one) => one.name === name)!;
      return tool.run(session, tool.input.parse(input), new AbortController().signal);
    };
    return actAs(undefined, use, true);
  };
  await run("film_write", { shots: SHOTS });
  await run("film_look");
  if (isFilmed) await run("film_render");
  const films = `/api/projects/${id}/films`;
  const shot = async (name = "two") => {
    const [found] = (await ana("GET", films)).body;
    return { filmId: found.id, ...found.shots.find((one: { id: string }) => one.id === name) };
  };
  const ask = async (what: string, body?: object, name = "two") => {
    const { filmId } = await shot(name);
    return ana("POST", `${films}/${filmId}/shots/${name}/${what}`, body);
  };
  const doc = async () => (await ana("GET", `/api/projects/${id}`)).body.doc;
  const clips = async () =>
    (await doc()).tracks.find((track: { role: string }) => track.role === "main").clips;
  /** As the page does it: the edit is the person's own, so that undo takes it back. */
  const place = async (assetId: string, back = false) => {
    const { body, status } = await ask("place", { assetId, back });
    if (status !== 200) return { status, body };
    if (body.ops.length)
      expect(
        (await ana("POST", `/api/projects/${id}/commits`, { label: "Film", ops: body.ops })).status,
      ).toBe(200);
    return { status, body };
  };
  const filmed = async () => {
    const { body } = await ask("film");
    await until(async () => (await place(body.assetId)).status === 200, 30_000);
    return body.assetId as string;
  };
  return { id, run, shot, ask, clips, place, filmed, films };
}

test("a person changes a word and a colour, and only that shot is filmed again", async () => {
  const { id, shot, ask, clips, filmed, run } = await film();
  const before = await clips();
  const old = await shot();
  expect(old).toMatchObject({
    ...{ canPlay: true, isDraft: false, words: [{ at: 0, text: "Three hearts" }] },
    colours: [{ value: "#ffe9c9", isOfWords: true }],
  });
  const change = {
    ...{ words: [{ at: 0, text: "3 hearts" }], colours: [{ from: "#ffe9c9", to: "#ff0000" }] },
  };
  // Of two at once, the second is told that the shot is another one by now.
  const both = [1, 2].map(() => ask("change", { hash: old.hash, ...change }));
  expect((await Promise.all(both)).map(({ status }) => status).sort()).toEqual([200, 409]);
  expect(await shot()).toMatchObject({
    ...{ canPlay: true, isDraft: true, words: [{ at: 0, text: "3 hearts" }] },
  });
  rmSync(log, { force: true });
  const assetId = await filmed();
  expect(timesFilmed()).toBe(1);
  expect(await clips()).toEqual([before[0], { ...before[1], assetId }]);
  expect(await shot()).toMatchObject({
    isDraft: false,
    takes: [
      { assetId, isNow: true, isOnTimeline: true },
      { assetId: before[1].assetId, isNow: false, isOnTimeline: false },
    ],
  });
  // The chat goes on from what the person made, and has nothing left to film.
  expect((await run("film_render")).text).toContain("on the timeline as they are now");
  expect((await run("film_look", { shots: ["two"], pages: true })).text).toContain("3 hearts");

  expect((await ana("POST", `/api/projects/${id}/undo`, {})).status).toBe(200);
  expect(await clips()).toEqual(before);
  expect(await shot()).toMatchObject({ isDraft: false, words: [{ text: "Three hearts" }] });
});

test("an older version comes back without filming, and a change that is not filmed can be dropped", async () => {
  const { shot, ask, clips, place, filmed } = await film();
  const [first] = [(await clips())[1].assetId];
  const change = async (text: string) =>
    ask("change", { hash: (await shot()).hash, words: [{ at: 0, text }], colours: [] });
  await change("Two");
  const second = await filmed();
  rmSync(log, { force: true });
  await place(first, true);
  expect((await clips())[1].assetId).toBe(first);
  expect(await shot()).toMatchObject({ isDraft: false, words: [{ text: "Three hearts" }] });
  await place(second, true);
  expect(await shot()).toMatchObject({ isDraft: false, words: [{ text: "Two" }] });

  await change("Never filmed");
  expect(await shot()).toMatchObject({ isDraft: true });
  expect((await place(second, true)).body.ops).toEqual([]);
  expect(await shot()).toMatchObject({ isDraft: false, words: [{ text: "Two" }] });
  expect(() => timesFilmed()).toThrow();
});

test("what a person changes while a shot is filmed stays, and is not on the timeline yet", async () => {
  const { shot, ask, place, clips } = await film();
  const change = async (text: string) =>
    ask("change", { hash: (await shot()).hash, words: [{ at: 0, text }], colours: [] });
  await change("Two");
  const { assetId } = (await ask("film")).body;
  await change("Three");
  await until(async () => (await place(assetId)).status === 200, 30_000);
  expect((await clips())[1].assetId).toBe(assetId);
  expect(await shot()).toMatchObject({ isDraft: true, words: [{ text: "Three" }] });
});

test("a draft plays from an address of its own, with rules that let it reach nothing", async () => {
  const { ask, shot, run } = await film({ isFilmed: false });
  const { url } = (await ask("play")).body;
  const { status, body, headers } = await server.anonymous("GET", url);
  expect(status).toBe(200);
  expect(body).toContain("<b>Three hearts</b>");
  expect(body).not.toContain("data-composition-src");
  const rules = headers.get("content-security-policy")!.split("; ");
  expect(rules).toEqual(
    expect.arrayContaining(["sandbox allow-scripts", "default-src 'none'", "connect-src 'none'"]),
  );
  expect(rules.join()).not.toMatch(/allow-same-origin|https?:(?!\/\/localhost:5173)|\*/);
  expect(headers.get("set-cookie")).toBeNull();
  const lib = await server.anonymous("GET", url.replace("index.html", "lib/film.js"));
  expect(lib.body).toBe("window.film = {}");
  expect(lib.headers.get("cross-origin-resource-policy")).toBe("cross-origin");
  for (const other of ["lib/constructor", "lib/none.js", "../../../api/projects"])
    expect((await server.anonymous("GET", url.replace("index.html", other))).status).not.toBe(200);
  expect((await server.anonymous("GET", "/film-files/guess/index.html")).status).toBe(404);

  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 11 * 60_000 });
  expect((await server.anonymous("GET", url)).status).toBe(404);
  vi.useRealTimers();

  // The model wrote something new and has not looked at it. It could be a page that never ends.
  await run("film_write", { shots: [{ id: "two", page: page("blue") }] });
  expect(await shot()).toMatchObject({ canPlay: false });
  for (const what of ["play", "film"]) expect((await ask(what)).status).toBe(409);
});

test("nobody else sees or changes a film, and who only looks can only look", async () => {
  const { id, films, shot, ask } = await film({ isFilmed: false });
  const { filmId, hash } = await shot();
  const at = `${films}/${filmId}/shots/two`;
  const change = { hash, words: [{ at: 0, text: "Mine" }], colours: [] };
  const eve = await server.signUp("eve");
  expect((await eve("GET", films)).status).toBe(404);
  expect((await eve("POST", `${at}/play`)).status).toBe(404);
  expect((await eve("POST", `${at}/change`, change)).status).toBe(404);
  // Through a project of her own neither.
  const own = (await server.services.projects.create(eve.userId, "Hers")).id;
  expect((await eve("POST", `${at.replace(id, own)}/play`)).status).toBe(404);

  const { projectMembers } = await import("../src/db/schema.ts");
  await server.services.database.db
    .insert(projectMembers)
    .values({ projectId: id, userId: eve.userId, role: "viewer" });
  expect((await eve("POST", `${at}/play`)).status).toBe(200);
  expect((await eve("POST", `${at}/change`, change)).status).toBe(403);
  expect((await eve("POST", `${at}/film`)).status).toBe(403);
  expect((await ask("change", change)).status).toBe(200);
});

test("where films are not made, there are none", async () => {
  const { films } = await film({ isFilmed: false });
  const { config } = server.services;
  const { APP_URL } = config;
  config.APP_URL = "https://example.com";
  expect((await ana("GET", films)).body).toEqual([]);
  config.APP_URL = APP_URL;
});

test("somebody who asks from another computer sees no films and films nothing", async () => {
  const { films, shot } = await film({ isFilmed: false });
  const { filmId } = await shot();
  const far = { "x-forwarded-for": "203.0.113.9" };
  expect((await ana("GET", films, undefined, far)).body).toEqual([]);
  for (const what of ["play", "film"]) {
    const answer = await ana("POST", `${films}/${filmId}/shots/two/${what}`, {}, far);
    expect(answer.status).toBe(404);
  }
});
