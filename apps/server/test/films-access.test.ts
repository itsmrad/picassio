import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { registerFilmJobs } from "../src/films/job.ts";
import { listFilms, startTake } from "../src/films/store.ts";
import { testServer, until } from "./helpers.ts";

vi.setConfig({ testTimeout: 60_000 });

/** Who may make films, asked as programs ask: over /mcp, with a key. */
let server: Awaited<ReturnType<typeof testServer>>;
type Person = Awaited<ReturnType<typeof server.signUp>>;
let ana: Person;
let bob: Person;
const folder = mkdtempSync(join(tmpdir(), "picassio-test-access-"));
const log = join(folder, "log");
beforeAll(async () => {
  server = await testServer({ FILMS_DOCKER: join(import.meta.dirname, "fake-docker.mjs") });
  [ana, bob] = [await server.signUp("ana"), await server.signUp("bob")];
  registerFilmJobs(server.services);
  await server.services.jobs.start(1);
}, 60_000);
beforeEach(() => {
  vi.stubEnv("FAKE_DOCKER_LOG", log);
  rmSync(log, { force: true });
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await server.close();
  rmSync(folder, { recursive: true });
});
const containers = () =>
  existsSync(log) ? readFileSync(log, "utf8").split("begins\n").length - 1 : 0;

const HERE = { address: "127.0.0.1" };
async function connect(person: Person, scopes: string[], from: { address: string; via?: string }) {
  const { key } = (await person("POST", "/api/api-keys", { name: "Laptop", scopes })).body;
  const client = new Client({ name: "test", version: "1" });
  const caller = { incoming: { socket: { remoteAddress: from.address } } };
  await client.connect(
    new StreamableHTTPClientTransport(new URL("http://localhost/mcp"), {
      fetch: async (url, init) => server.app.request(String(url), init, caller),
      requestInit: {
        headers: {
          authorization: `Bearer ${key}`,
          ...(from.via && { "x-forwarded-for": from.via }),
        },
      },
    }),
  );
  const use = async (name: string, input: object) => {
    const { isError, content } = await client.callTool({ name, arguments: { ...input } });
    const text = (content as { text?: string }[]).map((c) => c.text ?? "").join("\n");
    return { failed: isError === true, text };
  };
  const filmTools = async () =>
    (await client.listTools()).tools.flatMap(({ name }) =>
      name.startsWith("film_") ? [name] : [],
    );
  return { use, filmTools };
}

const SHOTS = [
  { id: "one", line: "Hello there.", page: '<div class="red"></div>' },
  { id: "two", line: "Bye now.", page: '<div class="blue"></div>' },
];
async function newFilm() {
  const { id: project } = await server.services.projects.create(ana.userId, "Sea");
  const editor = await connect(ana, ["read", "edit"], HERE);
  const { failed } = await editor.use("film_write", { project, revision: 0, shots: SHOTS });
  expect(failed).toBe(false);
  const place = { ownerId: ana.userId, projectId: project };
  const film = async () => (await listFilms(server.services, place))[0]!;
  return { project, editor, film, place };
}

test("only whoever asks on this computer gets the tools for films", async () => {
  const scopes = ["read", "edit"];
  const here = await connect(bob, scopes, HERE);
  expect(await here.filmTools()).toEqual([
    "film_guide",
    "film_write",
    "film_look",
    "film_render",
    "film_check",
  ]);
  for (const from of [
    { address: "192.168.1.50" },
    // Through a tunnel or a proxy on this computer.
    { address: "127.0.0.1", via: "203.0.113.9" },
  ]) {
    const far = await connect(bob, scopes, from);
    expect(await far.filmTools()).toEqual([]);
    const { project } = await newFilm();
    await expect(far.use("film_look", { project })).rejects.toThrow("not found");
  }
});

test("a shot that somebody elsewhere ordered is not filmed", async () => {
  const { film, place } = await newFilm();
  const made = {
    ...{ shape: "9:16" as const, shared: "", page: SHOTS[0]!.page, duration: 1, words: [] },
  };
  // Nobody in this test asks from a request on this computer.
  const { assetId } = await startTake(server.services, place, await film(), {
    shotId: "one",
    made,
  });
  const file = await until(async () => {
    const asset = await server.services.assets.get(assetId, ana.userId);
    return asset.status !== "processing" && asset;
  });
  expect(file.error).toBe("Ask for this shot again on the computer that runs Picassio.");
  expect(containers()).toBe(0);
});

test("a key that may only read, and a person who may only view, start nothing and change nothing", async () => {
  const { project, editor, film } = await newFilm();
  const reader = await connect(ana, ["read"], HERE);
  expect(await reader.filmTools()).toEqual([]);

  const { email } = (await bob("GET", "/api/auth/get-session")).body.user;
  const invited = await ana("POST", `/api/projects/${project}/invites`, { email, role: "viewer" });
  const token = invited.body.link.split("#")[1];
  expect((await bob("POST", "/api/invites/accept", { token })).status).toBe(200);
  const viewer = await connect(bob, ["read", "edit"], HERE);
  const before = await film();
  rmSync(log, { force: true });
  for (const [tool, input] of [
    ["film_look", { project }],
    ["film_guide", { project, page: "motion" }],
  ] as const) {
    const { failed, text } = await viewer.use(tool, input);
    expect(failed).toBe(true);
    expect(text).toContain("You can only view this");
  }
  expect(containers()).toBe(0);
  expect(await film()).toEqual(before);

  expect((await editor.use("film_look", { project })).failed).toBe(false);
  expect((await film()).shots.every(({ seen, picture }) => seen && picture)).toBe(true);
});
