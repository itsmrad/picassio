import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { AssetRef, Op, type OpInput, projectDurationMs } from "@picassio/core";
import { afterAll, beforeAll, expect, test } from "vitest";
import { PER_MINUTE } from "../src/access/limits.ts";
import { agentTools } from "../src/agent/tools/index.ts";
import { Assets } from "../src/assets/service.ts";
import { testServer } from "./helpers.ts";

type Person = Awaited<ReturnType<typeof server.signUp>>;
let server: Awaited<ReturnType<typeof testServer>>;
let ana: Person;
let eve: Person;
beforeAll(async () => {
  server = await testServer();
  ana = await server.signUp("ana");
  eve = await server.signUp("eve");
});
afterAll(() => server.close());

async function talk(person: Person, name: string) {
  const { projects, assets } = server.services;
  const ownerId = person.userId;
  const project = await projects.create(ownerId, name);
  const asset = await assets.create({
    ownerId,
    projectId: project.id,
    kind: "video",
    name: `${name}.mp4`,
    status: "ready",
    source: "upload",
    mime: "video/mp4",
    durationMs: 10_000,
    width: 1920,
    height: 1080,
  });
  const clip = { type: "video", assetId: asset.id, startMs: 0, durationMs: 10_000 } as const;
  const ops: OpInput[] = [
    { type: "asset.add", asset: AssetRef.parse(Assets.ref(asset)) },
    { type: "clip.add", trackId: "trk_main", clip: { ...clip, id: `clip_${name}111` } },
  ];
  await projects.commit({
    projectId: project.id,
    ownerId,
    author: "user",
    label: "Set up",
    ops: ops.map((op) => Op.parse(op)),
  });
  const seconds = async () =>
    projectDurationMs((await projects.get(project.id, ownerId)).doc) / 1000;
  return { id: project.id, asset, seconds };
}

const newKey = async (person: Person, scopes: string[], projectId?: string) =>
  (await person("POST", "/api/api-keys", { name: "Laptop", scopes, projectId })).body;

/** The official client, talking to our app without a network. */
async function connect(key: string, userAgent = "claude-code/2.1") {
  const client = new Client({ name: "test", version: "1" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL("http://localhost/mcp"), {
      fetch: async (url, init) => server.app.request(String(url), init),
      requestInit: { headers: { authorization: `Bearer ${key}`, "user-agent": userAgent } },
    }),
  );
  const use = async (name: string, input: object = {}) => {
    const result = await client.callTool({ name, arguments: { ...input } });
    const text = (result.content as { text?: string }[]).map((c) => c.text ?? "").join("\n");
    return { failed: result.isError === true, text };
  };
  const names = async () => (await client.listTools()).tools.map((t) => t.name);
  return { client, use, names };
}
/** Planned on the project as `talk` leaves it. */
const threeSeconds = { ranges: [{ from: 0, to: 3 }], revision: 1 };

test("a program finds a project, edits it, and its edits carry its name", async () => {
  const project = await talk(ana, "rice");
  const { client, use, names } = await connect((await newKey(ana, ["read", "edit"])).key);
  expect(await names()).toEqual([
    "list_projects",
    "create_project",
    "list_files",
    // This key may not generate or export.
    ...agentTools(server.services).flatMap((t) =>
      t.does === "read" || t.does === "edit" ? [t.name] : [],
    ),
    "hand_in_file",
    "get_file",
  ]);
  expect(client.getInstructions()).toContain("list_projects");
  expect((await use("list_projects")).text).toContain(`${project.id} "rice"`);
  expect((await use("read_project", { project: project.id })).text).toMatch(
    /rice\.mp4[\s\S]*Revision: 1$/,
  );
  expect(await use("cut", { project: project.id, ...threeSeconds })).toMatchObject({
    failed: false,
    text: expect.stringMatching(
      /^Removed 3s\. Length was 10s, now 7s\.\nMain track now:\n.* 0-7 from 3 of file\nRevision: 2$/,
    ),
  });
  await use("cut", { project: project.id, ranges: [{ from: 0, to: 1 }], revision: 2 });
  expect(await project.seconds()).toBe(6);

  const history = (await ana("GET", `/api/projects/${project.id}/changes?after=0`)).body;
  expect(JSON.stringify(history)).toContain("Claude Code: Cut 0:00 to 0:03");
  // Each call is one undo, and one version covers a burst of them.
  await ana("POST", `/api/projects/${project.id}/undo`, {});
  expect(await project.seconds()).toBe(7);
  const versions = await server.services.projects.listVersions(project.id, ana.userId);
  expect(versions.map((v) => v.name)).toEqual(["Before edits by Claude Code"]);

  const made = await use("create_project", { name: "From outside" });
  expect(made.text).toMatch(/Created project prj_/);
});

test("mistakes come back as words the program can act on", async () => {
  const project = await talk(ana, "soup");
  const { use } = await connect((await newKey(ana, ["read", "edit"])).key, "codex/0.180");
  const late = await use("cut", {
    project: project.id,
    ranges: [{ from: 5, to: 50 }],
    revision: 1,
  });
  expect(late).toMatchObject({ failed: true });
  expect(late.text).toContain("10s long");
  expect((await use("cut", threeSeconds)).failed).toBe(true);
  expect(await project.seconds()).toBe(10);
});

test("an edit planned before the user's own change is refused until the program reads again", async () => {
  const project = await talk(ana, "stew");
  const { use } = await connect((await newKey(ana, ["read", "edit"])).key);
  const read = async () =>
    Number(/Revision: (\d+)$/.exec((await use("read_project", { project: project.id })).text)![1]);
  const revision = await read();
  await server.services.projects.commit({
    projectId: project.id,
    ownerId: ana.userId,
    author: "user",
    label: "Cut by hand",
    ops: [Op.parse({ type: "range.delete", startMs: 0, endMs: 3000 })],
  });
  const second = { project: project.id, ranges: [{ from: 5, to: 6 }] };
  const refused = await use("cut", { ...second, revision });
  expect(refused).toMatchObject({ failed: true });
  expect(refused.text).toContain("Call read_project");
  expect(refused.text).not.toContain("Revision:");
  // Leaving it out is no way around it.
  expect((await use("cut", second)).failed).toBe(true);
  expect(await project.seconds()).toBe(7);
  expect((await use("cut", { ...second, revision: await read() })).failed).toBe(false);
  expect(await project.seconds()).toBe(6);
});

test("a key for programs has the same limits as everywhere else", async () => {
  const { key } = await newKey(ana, ["read"]);
  const ask = () =>
    server.app.request("/mcp", { method: "POST", headers: { authorization: `Bearer ${key}` } });
  let refused: Response | undefined;
  for (let i = 0; i <= PER_MINUTE.key && !refused; i++) {
    const response = await ask();
    if (response.status === 429) refused = response;
  }
  expect(refused?.headers.get("retry-after")).toMatch(/^\d+$/);
  const large = { method: "POST", headers: { "content-type": "application/json" } };
  const body = "x".repeat(1024 ** 2 + 1);
  expect((await server.app.request("/mcp", { ...large, body })).status).toBe(413);
});

test("undo from a program takes back its own edits, and never the user's", async () => {
  const project = await talk(ana, "pie");
  const { use } = await connect((await newKey(ana, ["read", "edit"])).key);
  const at = { project: project.id };
  await use("cut", { ...at, ...threeSeconds });
  await server.services.projects.commit({
    projectId: project.id,
    ownerId: ana.userId,
    author: "user",
    label: "Marker by hand",
    ops: [Op.parse({ type: "markers.set", markers: [{ id: "mrk_1", atMs: 1000, name: "Hers" }] })],
  });
  const undone = await use("undo", { ...at, revision: 3 });
  expect(undone).toMatchObject({ failed: false });
  expect(await project.seconds()).toBe(10);
  const again = await use("undo", { ...at, revision: 4 });
  expect(again.failed).toBe(true);
  expect(again.text).toContain("You have no edit left to undo here");
  const { doc } = await server.services.projects.get(project.id, ana.userId);
  expect(doc.markers).toMatchObject([{ name: "Hers" }]);
  const [newest] = await server.services.projects.history(project.id, ana.userId);
  expect(newest!.label).toBe("Claude Code: Undo: Cut 0:00 to 0:03");
});

test("a program sends one call at a time, and gets no open streams", async () => {
  const { key } = await newKey(ana, ["read"]);
  const send = async (body: unknown) => {
    const response = await server.app.request("/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${key}`,
      },
      body: JSON.stringify(body),
    });
    return { status: response.status, text: await response.text() };
  };
  const call = { jsonrpc: "2.0", id: 1, method: "tools/list" };
  const many = await send([call, call]);
  expect(many.status).toBe(400);
  expect(many.text).toContain("one call in each request");
  const listen = await send({ ...call, method: "subscriptions/listen", params: {} });
  expect(listen.status).toBe(404);
  expect(listen.text).toContain("sends no notifications");
  expect((await send(call)).status).toBe(200);
});

test("what a program reads and writes is plain about its limits", async () => {
  const { client, use } = await connect((await newKey(eve, ["read", "edit"])).key);
  const zero = await use("create_project", { name: "a\0b" });
  expect(zero).toEqual({
    failed: true,
    text: "Text cannot hold the zero character. Leave it out.",
  });
  const names = Array.from({ length: 105 }, (_, i) => `Video ${i}`);
  await Promise.all(names.map((n) => server.services.projects.create(eve.userId, n)));
  expect((await use("list_projects")).text).toContain("\n... 5 more, changed longer ago.");
  // These programs have no messages of ours, so nothing may speak of them.
  for (const { description } of (await client.listTools()).tools) {
    expect(description).not.toMatch(/\bmessage\b/);
  }
});

test("a key that may only read cannot edit", async () => {
  const project = await talk(ana, "tea");
  const { names, use } = await connect((await newKey(ana, ["read"])).key);
  expect(await names()).toEqual([
    "list_projects",
    "list_files",
    ...agentTools(server.services).flatMap((t) => (t.does === "read" ? [t.name] : [])),
    "get_file",
  ]);
  for (const tool of agentTools(server.services).filter((t) => t.does !== "read")) {
    const result = await use(tool.name, { project: project.id, ...threeSeconds }).catch(
      (error) => ({ failed: true, text: String(error) }),
    );
    expect([tool.name, result.failed]).toEqual([tool.name, true]);
  }
  const made = await use("create_project", { name: "x" }).catch(() => ({ failed: true }));
  expect(made.failed).toBe(true);
  expect(await project.seconds()).toBe(10);
});

test("a key for one project cannot reach another, whatever it sends", async () => {
  const mine = await talk(ana, "bread");
  const other = await talk(ana, "cake");
  const { names, use } = await connect((await newKey(ana, ["read", "edit"], mine.id)).key);
  const allowed = agentTools(server.services).filter((t) => ["read", "edit"].includes(t.does));
  expect(await names()).toEqual([...allowed.map((t) => t.name), "hand_in_file", "get_file"]);
  // Its own project needs no name.
  expect((await use("cut", threeSeconds)).failed).toBe(false);
  expect(await mine.seconds()).toBe(7);

  const tries: [string, object][] = [
    ["cut", { ...threeSeconds, project: other.id }],
    ["read_project", { project: other.id }],
    // Not an id at all. Its own project must not be cut instead.
    ["cut", { ...threeSeconds, project: other.id.replace("prj_", ""), revision: 2 }],
    ["add_media", { file: other.asset.id, how: "end", revision: 2 }],
    ["list_projects", {}],
    ["create_project", { name: "x" }],
  ];
  for (const [name, input] of tries) {
    const result = await use(name, input).catch((e) => ({ failed: true, text: String(e) }));
    expect(result.failed).toBe(true);
    expect(result.text).not.toContain("cake.mp4");
  }
  expect(await other.seconds()).toBe(10);
  expect(await mine.seconds()).toBe(7);
});

test("clips become projects, so a key must be allowed to make them, in all projects", async () => {
  const { id } = await talk(ana, "jam");
  const may = async (scopes: string[], projectId?: string) =>
    (await (await connect((await newKey(ana, scopes, projectId)).key)).names()).includes(
      "make_clips",
    );
  expect(await may(["read", "edit", "generate"])).toBe(true);
  expect(await may(["read", "generate"])).toBe(false);
  expect(await may(["read", "edit"])).toBe(false);
  expect(await may(["read", "edit", "generate"], id)).toBe(false);
});

test("another person's key finds nothing", async () => {
  const project = await talk(ana, "salad");
  const { use } = await connect((await newKey(eve, ["read", "edit", "generate", "export"])).key);
  expect((await use("list_projects")).text).not.toContain(project.id);
  for (const tool of agentTools(server.services)) {
    const result = await use(tool.name, { project: project.id, ...threeSeconds });
    expect([tool.name, result.failed]).toEqual([tool.name, true]);
    expect(result.text).not.toContain("salad");
  }
  expect(await project.seconds()).toBe(10);
});

test("without a working key, nothing answers", async () => {
  const ask = (headers: Record<string, string>) =>
    server.app.request("/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...headers,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
  const none = await ask({});
  expect(none.status).toBe(401);
  expect(none.headers.get("www-authenticate")).toBe("Bearer");
  // A signed-in browser is not enough either, so no web page can use it.
  expect((await ask({ cookie: ana.cookie })).status).toBe(401);
  const { id, key } = await newKey(ana, ["read"]);
  expect((await ask({ authorization: `Bearer ${key}` })).status).toBe(200);
  await ana("DELETE", `/api/api-keys/${id}`);
  expect((await ask({ authorization: `Bearer ${key}` })).status).toBe(401);
});

test("the setup page gives commands for this server's address", async () => {
  const { body } = await ana("GET", "/api/connections");
  expect(body.url).toBe("http://localhost:5173/mcp");
  for (const program of body.programs) {
    expect(program.command).toContain(body.url);
    expect(program.command).toContain("YOUR_KEY");
    expect(program.start).toContain("folder");
  }
  expect((await server.anonymous("GET", "/api/connections")).status).toBe(401);
});

test("a program finds the user's other files and adds one, and a narrower key does not", async () => {
  const [from, to] = [await talk(ana, "lemon"), await talk(ana, "tart")];
  const theirs = await talk(eve, "secret");
  const { assets } = server.services;
  const about = {
    ownerId: ana.userId,
    kind: "image",
    mime: "image/png",
    status: "ready",
    source: "upload",
  } as const;
  await assets.create({ ...about, name: "half.png", status: "processing" });
  await assets.create({ ...about, name: "lesson.png", source: "reference" });
  for (const projectId of [from.id, to.id])
    await assets.create({ ...about, projectId, name: "two.png" });
  const add = (file: string, revision = 1) => ({ project: to.id, revision, file, how: "end" });

  const { use } = await connect((await newKey(ana, ["read", "edit"])).key);
  const { text } = await use("list_files");
  expect(text).toContain(`${from.asset.id} video "lemon.mp4" 10s`);
  expect(text).not.toMatch(/secret|half|lesson/);
  expect((await use("list_files", { search: "lem", kind: "video" })).text.split("\n")).toHaveLength(
    1,
  );
  expect((await use("list_files", { search: "nothing" })).text).toBe("There are no such files.");

  expect(await use("add_media", add(from.asset.id))).toMatchObject({ failed: false });
  expect(await to.seconds()).toBe(20);
  // By its name too, unless there are two.
  await use("undo", { project: to.id, revision: 2 });
  expect(await use("add_media", add("lemon.mp4", 3))).toMatchObject({ failed: false });
  const { id: other } = await server.services.projects.create(ana.userId, "Empty");
  const two = await use("add_media", { ...add("two.png", 0), project: other });
  expect(two).toMatchObject({ failed: true, text: expect.stringContaining("2 files") });
  for (const file of [theirs.asset.id, "secret.mp4", "half.png", "lesson.png"]) {
    const refused = await use("add_media", add(file, 4));
    expect([file, refused.failed]).toEqual([file, true]);
    expect(refused.text).toContain("list_files");
  }

  // A key for one project, or without read, learns nothing about files elsewhere.
  const third = await talk(ana, "cream");
  const inOne = await connect((await newKey(ana, ["read", "edit"], third.id)).key);
  const blind = await connect((await newKey(ana, ["edit"])).key);
  for (const { use, names } of [inOne, blind]) {
    expect(await names()).not.toContain("list_files");
    for (const file of [from.asset.id, "lemon.mp4"]) {
      const refused = await use("add_media", { ...add(file), project: third.id });
      expect(refused.failed).toBe(true);
    }
  }
  expect(await third.seconds()).toBe(10);
});
