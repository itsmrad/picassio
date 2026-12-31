import { execFile } from "node:child_process";
import { readFile, stat, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { promisify } from "node:util";
import { createAdaptorServer } from "@hono/node-server";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { projectDurationMs } from "@picassio/core";
import { eq } from "drizzle-orm";
import pino from "pino";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { MINUTES } from "../src/agent/file-addresses.ts";
import { serveTools } from "../src/agent/tool-server.ts";
import { agentTools } from "../src/agent/tools/index.ts";
import { assets as assetTable, fileAddresses } from "../src/db/schema.ts";
import { registerFilmJobs } from "../src/films/job.ts";
import { registerMediaJobs } from "../src/media/index.ts";
import { testServer, until } from "./helpers.ts";
import { findsNobody } from "./provider.ts";

// Real FFmpeg and real curl, which take a while on a busy machine.
vi.setConfig({ testTimeout: 60_000 });

/** What a program on a person's computer does through /mcp: files both ways, and paid work. */
let server: Awaited<ReturnType<typeof testServer>>;
type Person = Awaited<ReturnType<typeof server.signUp>>;
let ana: Person;
let eve: Person;
let dir: string;
let origin: string;
const http = createAdaptorServer({ fetch: (request: Request) => server.app.fetch(request) });
const logged: string[] = [];
const everything = ["read", "edit", "generate", "export"];

beforeAll(async () => {
  const log = pino({ level: "info" }, { write: (line: string) => void logged.push(line) });
  server = await testServer(
    { FILMS_DOCKER: join(import.meta.dirname, "fake-docker.mjs") },
    { log },
  );
  dir = server.services.config.DATA_DIR;
  ana = await server.signUp("ana");
  eve = await server.signUp("eve");
  registerMediaJobs(server.services);
  registerFilmJobs(server.services);
  await server.services.jobs.start(3);
  await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
}, 60_000);
afterAll(async () => {
  http.close();
  await server.close();
});

const newProject = async (person: Person, name = "Film") =>
  (await server.services.projects.create(person.userId, name)).id;

async function connect(
  person: Person,
  {
    scopes = everything,
    ...more
  }: { scopes?: string[]; projectId?: string; monthlyLimitUsd?: number } = {},
) {
  const made = await person("POST", "/api/api-keys", { name: "Laptop", scopes, ...more });
  const { id: keyId, key } = made.body;
  const client = new Client({ name: "test", version: "1" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL("http://localhost/mcp"), {
      fetch: async (url, init) => server.app.request(String(url), init),
      requestInit: { headers: { authorization: `Bearer ${key}`, "user-agent": "claude-code/2" } },
    }),
  );
  const use = async (name: string, input: object = {}) => {
    const result = await client.callTool({ name, arguments: { ...input } });
    const text = (result.content as { text?: string }[]).map((c) => c.text ?? "").join("\n");
    return { failed: result.isError === true, text };
  };
  return { client, keyId, use };
}

const pathIn = (answer: string) => /\/mcp\/files\/[\w-]{43}/.exec(answer)![0];

/** Sends bytes to an address without a network. */
async function put(path: string, bytes: Uint8Array) {
  const headers = { "content-length": String(bytes.length) };
  const body = Uint8Array.from(bytes);
  const answer = await server.app.request(path, { method: "PUT", headers, body });
  return { status: answer.status, text: await answer.text() };
}
const idIn = (answer: string) => /ast_\w+/.exec(answer)![0];
const filesOf = (person: Person) => server.services.assets.list(person.userId, {});

/** Runs the command of an answer as a program would, with a real curl. */
async function run(answer: string, file: string) {
  const command = answer.split("\n").at(-1)!;
  const { APP_URL } = server.services.config;
  expect(command).toContain(`'${new URL("/mcp/files/", APP_URL).href}`);
  const words = command.replace(new URL(APP_URL).origin, origin).replaceAll("'", "").split(" ");
  expect(words.shift()).toBe("curl");
  const given = words.map((word) => (word === "FILE" ? file : word));
  return (await promisify(execFile)("curl", ["--silent", ...given])).stdout;
}

test("a film made on this computer goes in, is edited, and comes back finished", async () => {
  const project = await newProject(ana);
  const { use } = await connect(ana, { monthlyLimitUsd: 0 });
  const film = join(dir, "made here.mp4");
  await server.services.ffmpeg.run([
    ...[
      "-f",
      "lavfi",
      "-i",
      "testsrc=s=640x360:d=2:r=30,noise=alls=80:allf=t",
      "-f",
      "lavfi",
      "-i",
      "sine=d=2",
    ],
    ...["-pix_fmt", "yuv420p", "-shortest", film],
  ]);
  const bytes = (await stat(film)).size;
  // More than a request to /mcp itself may hold.
  expect(bytes).toBeGreaterThan(1024 ** 2);
  const handing = await use("hand_in_file", { project, name: film, bytes });
  expect(handing.failed, handing.text).toBe(false);
  const file = idIn(await run(handing.text, film));
  // Where it lay on the person's disk is not kept.
  expect(await server.services.assets.get(file, ana.userId)).toMatchObject({
    ...{ name: "made here.mp4", projectId: project, source: "upload" },
  });

  expect((await use("progress", { project, files: [file] })).text).toMatch(/ready, 2s long/);
  const added = await use("add_media", { project, file, how: "end", revision: 0 });
  expect(added.failed, added.text).toBe(false);
  const { doc } = await server.services.projects.get(project, ana.userId);
  expect(projectDurationMs(doc)).toBe(2000);

  expect((await use("export_video", { project, resolution: 360 })).failed).toBe(false);
  const finished = await until(
    async () =>
      /finished, get it with get_file and file (ast_\w+)/.exec(
        (await use("progress", { project })).text,
      ),
    50_000,
  );
  const saved = join(dir, "back.mp4");
  await run((await use("get_file", { project, file: finished[1]! })).text, saved);
  expect((await readFile(saved)).subarray(4, 8).toString()).toBe("ftyp");
  expect((await stat(saved)).size).toBeGreaterThan(1000);
});

test("a connected program films shots here under a voice it made, and takes the film home", async () => {
  const project = await newProject(ana);
  const { client, use } = await connect(ana, { monthlyLimitUsd: 0 });
  const voice = join(dir, "line.wav");
  await server.services.ffmpeg.run(["-f", "lavfi", "-i", "sine=d=1.5", voice]);
  const handing = await use("hand_in_file", {
    ...{ project, name: "line.wav", bytes: (await stat(voice)).size },
  });
  const file = idIn(await run(handing.text, voice));
  expect((await use("progress", { project, files: [file] })).text).toContain("ready");

  expect((await use("film_guide", { project })).text).toContain("# How to make a film");
  const shots = [
    { id: "one", line: "Three hearts.", voice: file, page: '<div class="red"></div>' },
    { id: "two", line: "And blue blood.", page: '<div class="blue"></div>' },
  ];
  const wrote = await use("film_write", { project, shots, revision: 0 });
  expect(wrote.failed, wrote.text).toBe(false);
  const looked = await client.callTool({ name: "film_look", arguments: { project } });
  // Each shot, and both beside each other.
  expect((looked.content as { type: string }[]).filter((c) => c.type === "image")).toHaveLength(3);
  const filmed = await use("film_render", { project, revision: 0 });
  expect(filmed.text).toContain("All shots are there");

  const { doc } = await server.services.projects.get(project, ana.userId);
  const main = doc.tracks.find(({ role }) => role === "main")!.clips;
  expect(main.map(({ name }) => name)).toEqual(["one", "two"]);
  const spoken = doc.tracks.find(({ role }) => role === "voice")!.clips;
  expect(spoken).toMatchObject([{ assetId: file, durationMs: 1500 }]);
  const [{ assetId }] = main as [{ assetId: string }];
  const saved = join(dir, "one.mp4");
  await run((await use("get_file", { project, file: assetId })).text, saved);
  expect((await readFile(saved)).subarray(4, 8).toString()).toBe("ftyp");
});

test("an address works once, and only for what it was made for", async () => {
  const project = await newProject(ana);
  const { use } = await connect(ana);
  const picture = await png();
  const ask = async (name = "a.png", bytes = picture.length) =>
    pathIn((await use("hand_in_file", { project, name, bytes })).text);

  const address = await ask();
  // The wrong way around does not use it up.
  expect((await server.app.request(address)).status).toBe(404);
  // Neither does a request without a file.
  expect((await server.app.request(address, { method: "PUT" })).status).toBe(400);
  const both = await Promise.all([put(address, picture), put(address, picture)]);
  expect(both.map((a) => a.status).sort()).toEqual([201, 404]);
  expect(both.find((a) => a.status === 404)!.text).toContain("Ask for a new one");
  const file = idIn(both.find((a) => a.status === 201)!.text);
  await until(async () => (await server.services.assets.get(file, ana.userId)).status === "ready");

  const get = pathIn((await use("get_file", { project, file })).text);
  expect((await put(get, picture)).status).toBe(404);
  expect((await server.app.request(get, { method: "HEAD" })).status).toBe(405);
  const answer = await server.app.request(get);
  expect(answer.status).toBe(200);
  expect(Object.fromEntries(answer.headers)).toMatchObject({
    "cache-control": "no-store",
    "content-disposition": expect.stringContaining("attachment"),
    "content-security-policy": expect.stringContaining("sandbox"),
    "x-content-type-options": "nosniff",
  });
  expect(new Uint8Array(await answer.arrayBuffer())).toEqual(Uint8Array.from(picture));
  expect((await server.app.request(get)).status).toBe(404);

  // More than was said, or less, leaves nothing behind.
  const before = (await filesOf(ana)).length;
  expect((await put(await ask("b.png", 10), picture)).status).toBe(413);
  expect(await filesOf(ana)).toHaveLength(before);
  const lies = await server.app.request(await ask("c.png", 1000), {
    ...{ method: "PUT", headers: { "content-length": "900" }, body: new Uint8Array(20) },
  });
  expect(lies.status).toBe(409);
  expect(await filesOf(ana)).toHaveLength(before);
});

test("an address ends with its time, and with its key", async () => {
  const { db } = server.services.database;
  const project = await newProject(ana);
  const picture = await png();
  const { use, keyId } = await connect(ana);
  const ask = async () =>
    pathIn((await use("hand_in_file", { project, name: "a.png", bytes: picture.length })).text);

  const late = await ask();
  const [kept] = await db.select().from(fileAddresses).where(eq(fileAddresses.keyId, keyId));
  expect(kept!.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + MINUTES * 60_000);
  // The secret itself is stored nowhere.
  expect(JSON.stringify(kept)).not.toContain(late.split("/").at(-1));
  await db.update(fileAddresses).set({ expiresAt: new Date(Date.now() - 1) });
  expect((await put(late, picture)).status).toBe(404);
  const next = await ask();
  expect(await db.select().from(fileAddresses).where(eq(fileAddresses.keyId, keyId))).toHaveLength(
    1,
  );

  await ana("DELETE", `/api/api-keys/${keyId}`);
  expect((await put(next, picture)).status).toBe(404);
  expect((await put("/mcp/files/guessed", picture)).status).toBe(404);
  expect(logged.join("")).toContain("/mcp/files/[link]");
  expect(logged.join("")).not.toContain(next.split("/").at(-1));
});

test("what a file really is counts, not its name", async () => {
  const project = await newProject(ana);
  const { use } = await connect(ana);
  const send = async (name: string, bytes: Uint8Array) => {
    const { text } = await use("hand_in_file", { project, name, bytes: bytes.length });
    const file = idIn((await put(pathIn(text), bytes)).text);
    return { file, said: (await use("progress", { project, files: [file] })).text };
  };
  const words = new TextEncoder().encode("ssh key, or any other text\n".repeat(50));
  const lie = await send("film.mp4", words);
  expect(lie.said).toMatch(/failed\. .*(not a video, picture, or sound|damaged or incomplete)/);
  expect((await use("get_file", { project, file: lie.file })).text).toContain("nothing to get");
  const picture = await send("film.mp4", await png());
  expect(await server.services.assets.get(picture.file, ana.userId)).toMatchObject({
    ...{ kind: "image", mime: "image/png", status: "ready" },
  });

  for (const name of ["notes.txt", "page.html", "drawing.svg", "id_rsa", ".env"]) {
    const refused = await use("hand_in_file", { project, name, bytes: 10 });
    expect([name, refused.failed]).toEqual([name, true]);
    expect(refused.text).toContain("Convert it first");
  }
  const large = await use("hand_in_file", { project, name: "a.mp4", bytes: 1024 ** 3 + 1 });
  expect(large).toMatchObject({ failed: true, text: expect.stringContaining("up to 1 GB") });
});

test("files stay inside the scopes, the project, and the person of the key", async () => {
  const [mine, other] = [await newProject(ana, "Mine"), await newProject(ana, "Other")];
  const { assets } = server.services;
  const about = { kind: "image", mime: "image/png", source: "upload" } as const;
  const inOther = await assets.create({
    ...{ ...about, ownerId: ana.userId, projectId: other, name: "other.png", status: "ready" },
  });
  const names = async ({ client }: { client: Client }) =>
    (await client.listTools()).tools
      .map((t) => t.name)
      .filter((n) => ["hand_in_file", "get_file"].includes(n));
  expect(await names(await connect(ana, { scopes: ["read"] }))).toEqual(["get_file"]);
  expect(await names(await connect(ana, { scopes: ["edit"] }))).toEqual(["hand_in_file"]);

  const inOne = await connect(ana, { projectId: mine });
  const hand = { name: "a.png", bytes: 10 };
  expect((await inOne.use("hand_in_file", hand)).failed).toBe(false);
  const wrong = [
    await inOne.use("hand_in_file", { ...hand, project: other }),
    await inOne.use("get_file", { project: other, file: inOther.id }),
    await inOne.use("get_file", { file: inOther.id }),
    await inOne.use("get_file", { file: ` ${inOther.id} ` }),
    await inOne.use("get_file", { file: "other.png" }),
  ];
  const { use } = await connect(eve);
  wrong.push(
    await use("hand_in_file", { ...hand, project: mine }),
    await use("get_file", { project: other, file: inOther.id }),
    await use("get_file", { project: await newProject(eve), file: inOther.id }),
  );
  for (const [i, { failed, text }] of wrong.entries()) {
    expect([i, failed]).toEqual([i, true]);
    expect(text).not.toContain("/mcp/files/");
  }
  const all = await connect(ana);
  expect((await all.use("get_file", { project: other, file: "other.png" })).failed).toBe(false);
  const busy = await assets.create({
    ...{ ...about, ownerId: ana.userId, projectId: mine, name: "b.png", status: "processing" },
  });
  const wait = await inOne.use("get_file", { file: busy.id });
  expect(wait).toMatchObject({ failed: true, text: expect.stringContaining("still being made") });
});

test("the chat, a program in the chat, and a connected program have the same tools", async () => {
  const chat = agentTools(server.services);
  const { client } = await connect(ana);
  const outside = (await client.listTools()).tools;
  const own = ["list_projects", "create_project", "list_files", "hand_in_file", "get_file"];
  expect(outside.map((t) => t.name).filter((n) => !own.includes(n))).toEqual(
    chat.map((t) => t.name),
  );

  const local = await serveTools(server.services, async () => ({ text: "" }));
  const inChat = new Client({ name: "test", version: "1" });
  await inChat.connect(
    new StreamableHTTPClientTransport(new URL(local.url), {
      requestInit: { headers: { authorization: `Bearer ${local.token}` } },
    }),
  );
  const inside = (await inChat.listTools()).tools;
  await inChat.close();
  local.close();
  const fields = (tools: typeof outside) =>
    Object.fromEntries(
      tools.map((t) => {
        // How a call names its place and its price is all that differs.
        const { project, revision, agreed_usd, ...rest } = t.inputSchema.properties ?? {};
        return [t.name, rest];
      }),
    );
  expect(fields(outside)).toMatchObject(fields(inside));
  expect(inside.map((t) => t.name)).toEqual(chat.map((t) => t.name));

  // What can cost money can be agreed to, and nothing else asks for it.
  const priced = outside.filter((t) => "agreed_usd" in t.inputSchema.properties!);
  expect(priced.map((t) => t.name).sort()).toEqual(
    ["captions", ...chat.filter((t) => t.does === "generate").map((t) => t.name)].sort(),
  );
  // Programs may cut off the rest.
  const first = client.getInstructions()!.slice(0, 4096);
  expect(first).toContain("Hand in only what you made");
  expect(first).toContain("Start with list_projects");
});

test("paid work starts only with a yes to its price, and within the key's limit", async () => {
  // Only queued: a job that nobody works on calls no provider.
  const quiet = await testServer();
  const before = { server, ana };
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (input: string | URL, init: RequestInit = {}) => {
    asked.push(String(input));
    const checked = findsNobody(String(input), init);
    if (!checked) throw new Error(`Unexpected call: ${input}`);
    return checked;
  });
  try {
    server = quiet;
    ana = await quiet.signUp("ana");
    Object.assign(quiet.services.config, {
      FAL_KEY: "fal-secret",
      ANTHROPIC_API_KEY: "claude-secret",
    });
    const project = await newProject(ana);
    const made = () => quiet.services.database.db.select().from(assetTable);
    const ask = { project, kind: "image", prompt: "A rice field", name: "Field" };

    const free = await connect(ana, { monthlyLimitUsd: 0 });
    for (const more of [{}, { agreed_usd: 1 }]) {
      const refused = await free.use("generate_media", { ...ask, ...more });
      expect(refused).toMatchObject({
        failed: true,
        text: expect.stringContaining("only what is free"),
      });
    }
    expect(await made()).toHaveLength(0);

    const { use } = await connect(ana, { monthlyLimitUsd: 5 });
    const price = await use("generate_media", ask);
    expect(price.failed).toBe(true);
    expect(price.text).toMatch(
      /Nothing was started.* for (about|less than) \$0\.\d\d, and never more than \$0\.\d\d\. Tell the user/,
    );
    const agreed_usd = Number(/agreed_usd: ([\d.]+)\.$/.exec(price.text)![1]);
    const less = await use("generate_media", { ...ask, agreed_usd: agreed_usd - 0.01 });
    expect(less).toMatchObject({ failed: true, text: price.text });
    expect(await made()).toHaveLength(0);
    // A yes to more than one step may cost is no yes.
    const video = { ...ask, kind: "video", seconds: 15, agreed_usd: 1 };
    expect((await use("generate_media", video)).text).toContain("One call may spend $1.00");
    expect((await use("generate_media", { ...ask, agreed_usd: 50 })).failed).toBe(true);
    expect(await made()).toHaveLength(0);

    // Not even the check for real people, which costs a little too.
    expect(asked).toEqual([]);
    const started = await use("generate_media", { ...ask, agreed_usd });
    expect(started.failed, started.text).toBe(false);
    expect(await made()).toHaveLength(1);
  } finally {
    vi.unstubAllGlobals();
    ({ server, ana } = before);
    await quiet.close();
  }
});

let picture: Promise<Uint8Array> | undefined;
function png() {
  picture ??= (async () => {
    const path = join(dir, "small.png");
    await writeFile(path, "");
    const small = ["-f", "lavfi", "-i", "color=green:s=64x36:d=1", "-frames:v", "1", path];
    await server.services.ffmpeg.run(small);
    return new Uint8Array(await readFile(path));
  })();
  return picture;
}
