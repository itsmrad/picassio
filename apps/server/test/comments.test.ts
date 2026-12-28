import { afterAll, beforeAll, expect, test } from "vitest";
import { TextFile } from "../src/projects/package.ts";
import { testServer } from "./helpers.ts";

let server: Awaited<ReturnType<typeof testServer>>;
let ana: Awaited<ReturnType<typeof server.signUp>>;
let bob: typeof ana;
beforeAll(async () => {
  server = await testServer();
  [ana, bob] = [await server.signUp("ana"), await server.signUp("bob")];
});
afterAll(() => server.close());

const newProject = async (person = ana) =>
  (await person("POST", "/api/projects", { name: "Trip" })).body.id as string;
const write = (project: string, atMs: number, text: string, person = ana) =>
  person("POST", `/api/projects/${project}/comments`, { atMs, text });
const list = async (project: string) =>
  (await ana("GET", `/api/projects/${project}/comments`)).body;

test("comments are listed by their time, marked as done, and deleted", async () => {
  const project = await newProject();
  const heard: unknown[] = [];
  const stop = server.services.events.subscribe((e) => {
    if (e.projectId === project) heard.push([e.type, e.ownerId]);
  });
  const later = (await write(project, 4000, "Too loud")).body;
  const first = (await write(project, 1500, "  Shorter\nplease ")).body;
  expect(await list(project)).toEqual([
    { id: first.id, atMs: 1500, text: "Shorter\nplease", done: false, createdAt: first.createdAt },
    { id: later.id, atMs: 4000, text: "Too loud", done: false, createdAt: later.createdAt },
  ]);
  const one = `/api/projects/${project}/comments/${first.id}`;
  expect((await ana("PATCH", one, { done: true })).body.done).toBe(true);
  expect((await list(project)).map((c: { done: boolean }) => c.done)).toEqual([true, false]);
  expect((await ana("DELETE", one)).status).toBe(200);
  expect((await ana("DELETE", one)).status).toBe(404);
  expect(await list(project)).toHaveLength(1);
  await expect.poll(() => heard).toEqual(Array(4).fill(["comments", ana.userId]));
  stop();
});

test("only somebody who may open the project reads or changes its comments", async () => {
  const project = await newProject();
  const { id } = (await write(project, 0, "Secret")).body;
  const his = await newProject(bob);
  const tries = [
    await bob("GET", `/api/projects/${project}/comments`),
    await write(project, 0, "Hello", bob),
    await bob("PATCH", `/api/projects/${project}/comments/${id}`, { done: true }),
    await bob("DELETE", `/api/projects/${project}/comments/${id}`),
    // Through a project that he may open.
    await bob("PATCH", `/api/projects/${his}/comments/${id}`, { done: true }),
    await bob("DELETE", `/api/projects/${his}/comments/${id}`),
  ];
  expect(tries.map((t) => t.status)).toEqual(Array(6).fill(404));
  expect((await server.anonymous("GET", `/api/projects/${project}/comments`)).status).toBe(401);
  expect(await list(project)).toMatchObject([{ id, text: "Secret", done: false }]);
});

test("no copy, version, or file of a project has its comments", async () => {
  const project = await newProject();
  await ana("POST", `/api/projects/${project}/commits`, {
    label: "Title",
    ops: [
      {
        type: "clip.add",
        trackId: "trk_overlay",
        clip: { id: "t", type: "text", startMs: 0, durationMs: 1000, text: "Hello" },
      },
    ],
  });
  await write(project, 500, "Unspoken words");
  const copy = (await ana("POST", `/api/projects/${project}/duplicate`)).body;
  expect(await list(copy.id)).toEqual([]);
  const whole = [(await ana("GET", `/api/projects/${project}`)).body, copy];
  // The texts in the zip of a project.
  for (const name of TextFile.options) {
    const file = await ana("GET", `/api/projects/${project}/package/${name}`);
    expect([name, file.status]).toEqual([name, 200]);
    whole.push(file.body);
  }
  expect(JSON.stringify(whole)).toContain("Hello");
  expect(JSON.stringify(whole)).not.toContain("Unspoken");
});

test("a comment needs words, a time on the timeline, and room", async () => {
  const project = await newProject();
  for (const [atMs, text] of [
    [0, "   "],
    [-1, "x"],
    [3_000_000_000, "x"],
    [0, "x".repeat(2001)],
  ] as const) {
    expect((await write(project, atMs, text)).status).toBe(400);
  }
  expect(await list(project)).toEqual([]);
});
