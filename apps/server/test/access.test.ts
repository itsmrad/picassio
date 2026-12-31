import { SOUNDS } from "@picassio/core";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";
import { z } from "zod";
import { actAs, currentKeyId } from "../src/access/current.ts";
import { scopeNeeded } from "../src/access/scope.ts";
import { type Scope, Scope as ScopeList } from "../src/access/service.ts";
import { apiKeys, jobs as jobTable, runs, usage } from "../src/db/schema.ts";
import { checkedBy } from "../src/routes/valid.ts";
import { testServer, until } from "./helpers.ts";

type Server = Awaited<ReturnType<typeof testServer>>;
let server: Server;
let ana: Awaited<ReturnType<Server["signUp"]>>;
beforeAll(async () => {
  server = await testServer();
  ana = await server.signUp("ana");
});
// One person can have three runs going.
afterEach(async () => {
  await server.services.database.db.update(runs).set({ status: "cancelled" });
});
afterAll(() => server.close());

const everything = ScopeList.options;

/** Sends requests as a program would: the key, no cookie, and no origin. */
const withKey =
  (key: string) =>
  async (method: string, path: string, body?: unknown, type = "application/json") => {
    const response = await server.app.request(path, {
      method,
      headers: {
        authorization: `Bearer ${key}`,
        ...(body !== undefined && { "content-type": type }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    const json = response.headers.get("content-type")?.includes("json");
    // biome-ignore lint/suspicious/noExplicitAny: each test checks the shape it needs
    return { status: response.status, body: (json ? await response.json() : null) as any };
  };

const makeKey = async (input: { scopes: readonly Scope[]; [option: string]: unknown }) => {
  const made = await ana("POST", "/api/api-keys", { name: "test", ...input });
  expect(made.status).toBe(201);
  return Object.assign(withKey(made.body.key), { id: made.body.id, key: made.body.key as string });
};
const makeProject = async (name: string) => (await ana("POST", "/api/projects", { name })).body.id;
const makeAsset = async (projectId: string | null) =>
  (await ana("POST", "/api/assets", { name: "a.mp4", mime: "video/mp4", sizeBytes: 9, projectId }))
    .body.asset.id as string;
const makeJob = async (projectId: string, type = "chat") =>
  (await server.services.jobs.enqueue({ type, ownerId: ana.userId, projectId, payload: {} })).id;
const makeRun = async (projectId: string) => {
  const tasks = [{ key: "a", kind: "a", title: "A step" }];
  const limits = { budgetUsd: 1, maxParallel: 1 };
  const run = { ownerId: ana.userId, projectId, input: {}, tasks, ...limits };
  return (await server.services.runs.create(run)).id;
};

test("shows a key once and stores only its hash", async () => {
  const { key, id } = await makeKey({ scopes: ["read"] });
  expect(key).toMatch(/^pcs_live_[\w-]{43}$/);
  const [row] = (await server.services.database.db.select().from(apiKeys)).filter(
    (k) => k.id === id,
  );
  expect(JSON.stringify(row)).not.toContain(key.slice(9));
  const list = await ana("GET", "/api/api-keys");
  const shown = list.body.find((k: { id: string }) => k.id === id);
  expect(shown).toMatchObject({ last4: key.slice(-4), lastUsedAt: null, spentUsd: 0 });
  expect(Object.keys(shown)).not.toContain("hash");
  await withKey(key)("GET", "/api/projects");
  const after = (await ana("GET", "/api/api-keys")).body.find((k: { id: string }) => k.id === id);
  expect(after.lastUsedAt).not.toBeNull();
});

test("revoked, expired, and made-up keys are refused at once", async () => {
  const key = await makeKey({ scopes: ["read"] });
  expect((await key("GET", "/api/projects")).status).toBe(200);
  const bob = await server.signUp("bob");
  expect((await bob("DELETE", `/api/api-keys/${key.id}`)).status).toBe(404);
  expect((await ana("DELETE", `/api/api-keys/${key.id}`)).status).toBe(200);
  expect((await key("GET", "/api/projects")).status).toBe(401);

  const short = await makeKey({
    scopes: ["read"],
    expiresAt: new Date(Date.now() + 300).toISOString(),
  });
  expect((await short("GET", "/api/projects")).status).toBe(200);
  await until(async () => (await short("GET", "/api/projects")).body.error?.code === "expired_key");
  expect((await withKey(`pcs_live_${"a".repeat(43)}`)("GET", "/api/projects")).status).toBe(401);
  expect(
    (
      await ana("POST", "/api/api-keys", {
        name: "x",
        scopes: ["read"],
        expiresAt: "2020-01-01T00:00:00Z",
      })
    ).status,
  ).toBe(400);
});

test("a bad key never falls back to the browser session", async () => {
  const response = await server.app.request("/api/projects", {
    headers: { cookie: ana.cookie, authorization: "Bearer pcs_live_wrong" },
  });
  expect(response.status).toBe(401);
});

test("the forgery check still applies to cookies", async () => {
  const post = (headers: Record<string, string>) =>
    server.app.request("/api/projects/none/duplicate", {
      method: "POST",
      headers: { cookie: ana.cookie, origin: "https://elsewhere.example", ...headers },
    });
  expect((await post({})).status).toBe(403);
  expect((await post({ authorization: "Basic abc" })).status).toBe(403);
});

test("another website cannot write with a person's cookie, whatever it says it sends", async () => {
  const project = (await ana("POST", "/api/projects", { name: "p" })).body.id;
  const send = async (method: string, headers: Record<string, string>) => {
    const init = { method, headers, ...(method !== "GET" && { body: '{"name":"new"}' }) };
    return (await server.app.request(`/api/projects/${project}`, init)).status;
  };
  const { key } = (await ana("POST", "/api/api-keys", { name: "k", scopes: ["edit"] })).body;
  const json = { "content-type": "application/json" };
  for (const origin of ["https://elsewhere.example", "http://localhost:5174", "null"]) {
    for (const type of ["application/json", "application/x-unknown", "text/plain"]) {
      const headers = { cookie: ana.cookie, origin, "content-type": type };
      expect(await send("PATCH", headers), `${origin} ${type}`).toBe(403);
    }
    expect(await send("DELETE", { cookie: ana.cookie, origin })).toBe(403);
    expect(await send("PATCH", { authorization: `Bearer ${key}`, origin, ...json })).toBe(200);
  }
  const ours = { cookie: ana.cookie, origin: "http://localhost:5173" };
  expect(await send("PATCH", { ...ours, ...json })).toBe(200);
  expect(await send("GET", { cookie: ana.cookie, origin: "https://elsewhere.example" })).toBe(200);
});

/** The fields of JSON that a handler takes. A body with others would be refused for them alone. */
const fieldsOf = (handler: object) => {
  const check = checkedBy(handler);
  if (check?.target !== "json") return undefined;
  const shape = z.toJSONSchema(check.schema, { io: "input", unrepresentable: "any" });
  const first = (shape.anyOf?.[0] ?? shape) as typeof shape;
  return Object.keys(first.properties ?? {});
};

/** Every route behind sign-in, with ids filled in. */
const routes = (ids: { project: string; asset: string; job: string; run: string }) => {
  const seen = new Map<
    string,
    { method: string; path: string; scope: ReturnType<typeof scopeNeeded>; takes: string[] }
  >();
  for (const { method, path, handler } of server.app.routes) {
    if (
      method === "ALL" ||
      !path.startsWith("/api/") ||
      /^\/api\/(auth|health|ready|setup|shared-styles|openapi\.json)(\/|$)/.test(path)
    )
      continue;
    const name = `${method} ${path}`;
    const id = path.startsWith("/api/assets")
      ? ids.asset
      : path.startsWith("/api/jobs")
        ? ids.job
        : path.startsWith("/api/runs")
          ? ids.run
          : ids.project;
    const query = new URLSearchParams({
      projectId: ids.project,
      assetId: ids.asset,
      offset: "0",
      after: "0",
    });
    const filled = path
      .replace(":id", id)
      .replace(":assetId", ids.asset)
      .replace(":file", "original")
      .replace(/:\w+/g, ids.project);
    const scope = scopeNeeded(handler) ?? seen.get(name)?.scope;
    const takes = fieldsOf(handler) ?? seen.get(name)?.takes ?? [];
    seen.set(name, { method, path: `${filled}?${query}`, scope, takes });
  }
  return [...seen];
};
const bodyFor = (method: string, takes: string[], ids: { project: string; asset: string }) => {
  if (method === "GET") return undefined;
  const all = {
    projectId: ids.project,
    assetId: ids.asset,
    name: "x",
    title: "x",
    mime: "video/mp4",
    sizeBytes: 9,
    label: "x",
    ops: [{ type: "asset.remove", assetId: ids.asset }],
  };
  return Object.fromEntries(Object.entries(all).filter(([field]) => takes.includes(field)));
};

test("each route takes only the scope it was given, and none without one", async () => {
  const project = await makeProject("scopes");
  const ids = {
    project,
    asset: await makeAsset(project),
    job: await makeJob(project),
    run: await makeRun(project),
  };
  const all = routes(ids);
  expect(all.length).toBeGreaterThan(35);
  const full = await makeKey({ scopes: everything });
  for (const [name, { method, path, scope, takes }] of all) {
    const send = (key: typeof full) => key(method, path, bodyFor(method, takes, ids));
    if (!scope) {
      expect([name, (await send(full)).body.error.code]).toEqual([name, "not_for_keys"]);
      continue;
    }
    const needed = typeof scope === "string" ? scope : "generate";
    const without = await makeKey({ scopes: everything.filter((s) => s !== needed) });
    expect([name, (await send(without)).body.error.code]).toEqual([name, "missing_scope"]);
  }
  const closed = all.filter(([, r]) => !r.scope).map(([name]) => name);
  // An API key must not read, change, or use up the keys a person has saved, let people in, or end
  // the account.
  const people = /\/(api-keys|providers|webhooks|people|invites|connections\/token)/;
  expect(closed.filter((name) => !people.test(name))).toEqual([
    // Only a person can agree to a price.
    "POST /api/chats/:id/messages/:messageId/offer",
    // Only whoever is at this computer.
    "POST /api/films/setup",
    "POST /api/live/jobs",
    "GET /api/account",
    "POST /api/account/delete",
    "GET /api/connections",
  ]);
});

test("a route nobody gave a scope is closed to keys", async () => {
  const other = await testServer();
  other.app.get("/api/brand-new", (c) => c.text("secret"));
  const eve = await other.signUp("eve");
  const { key } = (await eve("POST", "/api/api-keys", { name: "k", scopes: everything })).body;
  const answer = await other.app.request("/api/brand-new", {
    headers: { authorization: `Bearer ${key}` },
  });
  expect(answer.status).toBe(403);
  expect((await eve("GET", "/api/brand-new")).body).toBe("secret");
  await other.close();
});

test("another account reaches nothing of ours through any route, signed in or with a key", async () => {
  const project = await makeProject("private");
  const ids = {
    project,
    asset: await makeAsset(project),
    job: await makeJob(project),
    run: await makeRun(project),
  };
  const bob = await server.signUp("bob");
  const { key } = (await bob("POST", "/api/api-keys", { name: "k", scopes: everything })).body;
  // Lists without an id show only what is theirs. These need no id of ours to answer.
  const own =
    /\/(sounds|providers|usage|api-keys|connections|webhooks|styles|smart|imports|models|estimate|removed|films)|^(GET|POST) \/api\/projects$|^GET \/api\/(account|assets|runs|shares)$|\/import$|\/jobs$/;
  for (const [name, { method, path, takes }] of routes(ids)) {
    for (const send of [bob, withKey(key)]) {
      const { status, body } = await send(method, path, bodyFor(method, takes, ids));
      expect([name, JSON.stringify(body)]).toEqual([name, expect.not.stringContaining("private")]);
      if (!own.test(name)) expect([name, [400, 403, 404].includes(status)]).toEqual([name, true]);
    }
  }
  expect((await ana("GET", `/api/projects/${project}`)).body).toMatchObject({
    ...{ revision: 0, name: "private" },
  });
  expect((await ana("GET", `/api/assets/${ids.asset}`)).body.name).toBe("a.mp4");
  expect((await ana("GET", `/api/runs/${ids.run}`)).body.status).toBe("active");
});

test("a key for one project cannot reach another through any route", async () => {
  const mine = await makeProject("mine");
  const project = await makeProject("other");
  const ids = {
    project,
    asset: await makeAsset(project),
    job: await makeJob(project),
    run: await makeRun(project),
  };
  const key = await makeKey({ scopes: everything, projectId: mine });
  for (const [name, { method, path, takes }] of routes(ids)) {
    const answer = await key(method, path, bodyFor(method, takes, ids));
    if (name === "GET /api/projects") {
      expect(answer.body.map((p: { id: string }) => p.id)).toEqual([mine]);
    } else if (
      ["GET /api/generate/models", "GET /api/chats/models", "GET /api/films/setup"].includes(name)
    ) {
      // They say what this server can make, and nothing of any project.
      expect(answer.status).toBe(200);
    } else if (name === "GET /api/stock") {
      // Open to every key, and it holds nothing of anybody's. Here it is asked for nothing.
      expect(answer.status).toBe(400);
    } else if (name === "GET /api/sounds") {
      // The same list for everyone. It holds nothing of any project.
      expect(answer.body).toEqual(SOUNDS);
    } else expect([name, [403, 404].includes(answer.status)]).toEqual([name, true]);
  }
  expect((await ana("GET", `/api/projects/${project}`)).body.revision).toBe(0);
});

test("a key for one project cannot share a style or end its link, whatever else it names", async () => {
  const projectId = await makeProject("mine");
  const assetId = await makeAsset(projectId);
  const styleId = (await ana("POST", "/api/styles", { name: "private" })).body.id;
  const key = await makeKey({ scopes: ["read", "export"], projectId });
  expect((await key("POST", "/api/shares", { styleId })).status).toBe(403);
  for (const more of [{}, { title: "x" }]) {
    expect((await key("POST", "/api/shares", { assetId, styleId, ...more })).status).toBe(404);
  }
  expect((await ana("GET", `/api/shares?styleId=${styleId}`)).body).toBeNull();
  // Nor end the link that its owner made.
  const { id } = (await ana("POST", "/api/shares", { styleId })).body;
  expect((await key("DELETE", `/api/shares/${id}`)).status).toBe(404);
  expect((await ana("GET", `/api/shares?styleId=${styleId}`)).body.id).toBe(id);
});

test("a key for one project follows and stops the runs of that project", async () => {
  const mine = await makeProject("mine");
  const [inside, outside] = [await makeRun(mine), await makeRun(await makeProject("other"))];
  const key = await makeKey({ scopes: ["read", "edit", "generate"], projectId: mine });
  expect((await key("GET", `/api/runs?projectId=${mine}`)).body).toHaveLength(1);
  expect((await key("GET", `/api/runs/${inside}`)).body.id).toBe(inside);
  expect((await key("GET", `/api/runs/${inside}/tasks/a`)).status).toBe(200);
  expect((await key("POST", `/api/runs/${inside}/cancel`)).body.status).toBe("cancelled");
  expect((await key("POST", `/api/runs/${inside}/resume`, {})).body.status).toBe("active");
  for (const path of [`/${outside}`, `/${outside}/tasks/a`])
    expect((await key("GET", `/api/runs${path}`)).status).toBe(404);
  expect((await key("POST", `/api/runs/${outside}/cancel`)).status).toBe(404);
  expect((await ana("GET", `/api/runs/${outside}`)).body.status).toBe("active");
});

test("a key repeats and stops only jobs that it could have started", async () => {
  const project = await makeProject("mine");
  const keys = {
    edit: await makeKey({ scopes: ["read", "edit"] }),
    generate: await makeKey({ scopes: ["read", "generate"] }),
    all: await makeKey({ scopes: everything }),
  };
  const { db } = server.services.database;
  const ask = async (key: Awaited<ReturnType<typeof makeKey>> | typeof ana, type: string) => {
    const job = await makeJob(project, type);
    const stop = await key("POST", `/api/jobs/${job}/cancel`);
    await db.update(jobTable).set({ status: "failed" }).where(eq(jobTable.id, job));
    const again = await key("POST", `/api/jobs/${job}/retry`);
    return [stop, again].map(({ status, body }) => body.error?.code ?? status);
  };
  for (const type of ["style.apply", "style.compare"]) {
    expect(await ask(keys.generate, type)).toEqual(["missing_scope", "missing_scope"]);
    expect(await ask(keys.edit, type)).toEqual([200, 200]);
  }
  // Watching an example is paid work.
  expect(await ask(keys.edit, "style.example")).toEqual(["missing_scope", "missing_scope"]);
  expect(await ask(keys.generate, "style.example")).toEqual([200, 200]);
  // Webhooks are managed on the website only.
  expect(await ask(keys.all, "webhook.send")).toEqual(["not_for_keys", "not_for_keys"]);
  expect(await ask(ana, "webhook.send")).toEqual([200, 200]);
});

test("a key for one project works in that project, and cannot pull in outside media", async () => {
  const mine = await makeProject("mine");
  const [inside, outside, library] = [
    await makeAsset(mine),
    await makeAsset(await makeProject("other")),
    await makeAsset(null),
  ];
  const key = await makeKey({ scopes: ["read", "edit"], projectId: mine });
  const ref = (id: string) => ({
    ...{ id, kind: "video", name: "a", durationMs: null, width: 10, height: 10, hasAudio: false },
  });
  const add = (send: typeof key, id: string, type?: string) =>
    send(
      "POST",
      `/api/projects/${mine}/commits`,
      { label: "Add", ops: [{ type: "asset.add", asset: ref(id) }] },
      type,
    );
  expect((await key("GET", `/api/projects/${mine}`)).status).toBe(200);
  expect((await key("GET", `/api/assets?projectId=${mine}`)).body).toHaveLength(1);
  expect((await add(key, inside)).status).toBe(200);
  expect((await add(key, outside)).status).toBe(404);
  expect((await add(key, outside, "application/JSON")).status).toBe(404);
  expect((await add(key, outside, "text/plain")).status).toBe(400);
  expect((await key("GET", `/api/assets?kind=video`)).status).toBe(403);

  // Once the owner uses a library asset here, the key may read it but not change it.
  expect((await key("GET", `/api/assets/${library}`)).status).toBe(404);
  await ana("POST", `/api/projects/${mine}/commits`, {
    label: "Add",
    ops: [{ type: "asset.add", asset: ref(library) }],
  });
  expect((await key("GET", `/api/assets/${library}`)).status).toBe(200);
  // The same for work on it: only what was asked for here.
  const work = { type: "highlights.find", ownerId: ana.userId, payload: { assetId: library } };
  await server.services.jobs.enqueue({ ...work, projectId: await makeProject("third") });
  const here = await server.services.jobs.enqueue({ ...work, projectId: mine });
  const jobsOf = async (send: typeof key | typeof ana) =>
    (await send("GET", `/api/assets/${library}/jobs`)).body.map((job: { id: string }) => job.id);
  expect(await jobsOf(key)).toEqual([here.id]);
  expect(await jobsOf(ana)).toHaveLength(2);
  expect((await key("DELETE", `/api/assets/${library}`)).status).toBe(404);
  const history = (await ana("GET", `/api/projects/${mine}/history`)).body;
  expect(history.map((r: { author: string }) => r.author)).toEqual(["user", "agent"]);
});

test("a key for one project takes back a public link of that project only", async () => {
  const mine = await makeProject("mine");
  const key = await makeKey({ scopes: ["read", "export"], projectId: mine });
  const publish = async (projectId: string) => {
    const assetId = await makeAsset(projectId);
    await server.services.assets.update(assetId, { status: "ready" });
    const { status, body } = await ana("POST", "/api/shares", { assetId, title: "A video" });
    expect(status).toBe(201);
    return { assetId, path: `/api/shares/${body.id}` };
  };
  const [inside, outside] = [await publish(mine), await publish(await makeProject("other"))];
  expect((await key("DELETE", outside.path)).status).toBe(404);
  expect((await ana("GET", `/api/shares?assetId=${outside.assetId}`)).body).not.toBeNull();
  expect((await key("DELETE", inside.path)).status).toBe(200);
  expect((await ana("GET", `/api/shares?assetId=${inside.assetId}`)).body).toBeNull();
});

test("a key for one project uses a style there, and learns which models a chat has", async () => {
  const [mine, other] = [await makeProject("mine"), await makeProject("other")];
  const { id } = (await ana("POST", "/api/styles", { name: "Calm" })).body;
  const key = await makeKey({ scopes: ["read", "edit"], projectId: mine });
  const apply = (projectId: string) => key("POST", `/api/styles/${id}/apply`, { projectId });
  const corrections = (projectId: string) =>
    key("GET", `/api/styles/${id}/corrections?projectId=${projectId}`);
  expect((await corrections(mine)).body.error.code).toBe("not_applied");
  expect((await corrections(other)).status).toBe(404);
  const started = await apply(mine);
  expect(started.status).toBe(202);
  await ana("POST", `/api/jobs/${started.body.id}/cancel`);
  expect((await apply(other)).status).toBe(404);
  expect((await key("GET", "/api/chats/models")).status).toBe(200);
  expect((await key("GET", "/api/styles")).status).toBe(403);
});

test("a program undoes and redoes its own edits, and never what a person did by hand", async () => {
  const id = await makeProject("shared");
  const key = await makeKey({ scopes: ["read", "edit"] });
  type Send = (method: string, path: string, body?: unknown) => ReturnType<typeof key>;
  const add = async (send: Send, clipId: string, startMs: number) => {
    const clip = { type: "text", id: clipId, text: clipId, startMs, durationMs: 1000 };
    const ops = [{ type: "clip.add", trackId: "trk_overlay", clip }];
    const { status, body } = await send("POST", `/api/projects/${id}/commits`, { label: "x", ops });
    expect(status).toBe(200);
    return body.revision as number;
  };
  const step = async (send: Send, what: "undo" | "redo", body = {}) => {
    const answer = await send("POST", `/api/projects/${id}/${what}`, body);
    return answer.status === 200 ? "done" : answer.body.error.code;
  };
  const clips = async () => {
    const { tracks } = (await ana("GET", `/api/projects/${id}`)).body.doc;
    const overlay = tracks.find((t: { id: string }) => t.id === "trk_overlay");
    return overlay.clips.map((clip: { id: string }) => clip.id);
  };
  const first = await add(key, "clp_first", 0);
  const second = await add(key, "clp_second", 2000);
  const byHand = await add(ana, "clp_hand", 4000);

  expect(await step(key, "undo")).toBe("done");
  expect(await clips()).toEqual(["clp_first", "clp_hand"]);
  // An edit by hand does not end the chance to redo.
  await add(ana, "clp_later", 6000);
  expect(await step(key, "redo")).toBe("done");
  expect(await clips()).toEqual(["clp_first", "clp_second", "clp_hand", "clp_later"]);

  // The one it names, also when it made others since.
  expect(await step(key, "undo", { revision: first })).toBe("done");
  expect(await clips()).toEqual(["clp_second", "clp_hand", "clp_later"]);
  expect(await step(key, "undo", { revision: first })).toBe("nothing_to_undo");
  // The person may bring it back. Then there is nothing left for the program to redo.
  await ana("POST", `/api/projects/${id}/redo`, {});
  expect(await step(key, "redo")).toBe("nothing_to_redo");

  expect(await step(key, "undo")).toBe("done");
  expect(await step(key, "undo")).toBe("done");
  expect(await step(key, "undo")).toBe("nothing_to_undo");
  expect(await clips()).toEqual(["clp_hand", "clp_later"]);

  // The person brings back the newer one of two. The program can still redo the other.
  expect(await step(ana, "redo")).toBe("done");
  expect(await clips()).toEqual(["clp_first", "clp_hand", "clp_later"]);
  expect(await step(key, "redo")).toBe("done");
  expect(await clips()).toEqual(["clp_first", "clp_second", "clp_hand", "clp_later"]);
  // What the person took away last stays away, also when the program had undone it before.
  expect(await step(key, "undo", { revision: second })).toBe("done");
  expect(await step(ana, "redo")).toBe("done");
  expect(await step(ana, "undo", { revision: second })).toBe("done");
  expect(await step(key, "redo")).toBe("nothing_to_redo");
  expect(await step(ana, "undo", { revision: first })).toBe("done");
  expect(await clips()).toEqual(["clp_hand", "clp_later"]);

  // Somebody may still ask a program to take back an edit by hand.
  expect(await step(key, "undo", { revision: byHand })).toBe("done");
  expect(await clips()).toEqual(["clp_later"]);
});

test("after a lost answer, a program finds its edit in the history and undoes only that", async () => {
  const id = await makeProject("resent");
  const key = await makeKey({ scopes: ["read", "edit"] });
  const url = `/api/projects/${id}`;
  const add = (clipId: string, startMs: number) => {
    const clip = { type: "text", id: clipId, text: clipId, startMs, durationMs: 1000 };
    const ops = [{ type: "clip.add", trackId: "trk_overlay", clip }];
    return { label: clipId, commitId: clipId, ops };
  };
  const mine = add("clp_program", 0);
  await key("POST", `${url}/commits`, mine);
  const byHand = (await ana("POST", `${url}/commits`, add("clp_hand", 2000))).body.revision;

  const again = (await key("POST", `${url}/commits`, mine)).body;
  // Empty effects say that this revision is not the program's own.
  expect(again).toMatchObject({ effects: [], revision: byHand });
  const history: { label: string; revision: number }[] = (await key("GET", `${url}/history`)).body;
  const { revision } = history.find((edit) => edit.label === mine.label)!;
  expect((await key("POST", `${url}/undo`, { revision })).status).toBe(200);
  const { tracks } = (await ana("GET", url)).body.doc;
  const overlay = tracks.find((track: { id: string }) => track.id === "trk_overlay");
  expect(overlay.clips.map((clip: { id: string }) => clip.id)).toEqual(["clp_hand"]);
});

const call = { provider: "test", model: "m", paidBy: "user", maxUsd: 1 } as const;

test("a key spends up to its monthly limit, and nothing without the scope or after revoking", async () => {
  const { spending } = server.services;
  const context = { ownerId: ana.userId, purpose: "test" };
  const spend = (id: string) => actAs(id, () => spending.reserve(context, call));
  const key = await makeKey({ scopes: ["generate"], monthlyLimitUsd: 3 });
  const tries = await Promise.allSettled(Array.from({ length: 6 }, () => spend(key.id)));
  expect(tries.filter((t) => t.status === "fulfilled")).toHaveLength(3);
  await expect(spend(key.id)).rejects.toMatchObject({ code: "key_limit" });
  const listed = (await ana("GET", "/api/api-keys")).body;
  expect(listed.find((k: { id: string }) => k.id === key.id).spentUsd).toBe(3);

  const reader = await makeKey({ scopes: ["read", "edit"] });
  await expect(spend(reader.id)).rejects.toMatchObject({ code: "missing_scope" });
  const free = await makeKey({ scopes: ["generate"] });
  await spend(free.id);
  await ana("DELETE", `/api/api-keys/${free.id}`);
  await expect(spend(free.id)).rejects.toMatchObject({ code: "invalid_key" });
  await spending.reserve(context, call);
});

test("a call that waited in the queue is not sent once its key is revoked", async () => {
  const { spending } = server.services;
  const context = { ownerId: ana.userId, purpose: "test" };
  const key = await makeKey({ scopes: ["generate"] });
  const [before, after] = await actAs(key.id, async () => [
    await spending.reserve(context, call),
    await spending.reserve(context, call),
  ]);
  await before!.sent();
  await ana("DELETE", `/api/api-keys/${key.id}`);
  await expect(after!.sent()).rejects.toMatchObject({ code: "stopped" });
  await after!.close();
  // Only the one that had left still counts.
  const { db } = server.services.database;
  const rows = await db.select().from(usage).where(eq(usage.keyId, key.id));
  expect(rows).toMatchObject([{ id: before!.id, status: "sent" }]);
});

test("work a key starts still belongs to that key in the worker", async () => {
  const { jobs } = server.services;
  const key = await makeKey({ scopes: ["generate"] });
  const seen: (string | undefined)[] = [];
  jobs.handle("who", async () => {
    seen.push(currentKeyId());
    return undefined;
  });
  await jobs.start(1);
  const start = () =>
    jobs.enqueue({ type: "who", ownerId: ana.userId, payload: {} }).then(() => undefined);
  await actAs(key.id, start);
  await until(async () => seen.length === 1);
  await start();
  await until(async () => seen.length === 2);
  expect(seen).toEqual([key.id, undefined]);
});

test("an open event stream hides other projects and ends when the key is revoked", async () => {
  const { events } = server.services;
  const mine = await makeProject("mine");
  const key = await makeKey({ scopes: ["read"], projectId: mine });
  const stream = await server.app.request(`/api/events?projectId=${mine}`, {
    headers: { authorization: `Bearer ${key.key}` },
  });
  const text = stream.text();
  // Give the stream time to subscribe.
  await new Promise((resolve) => setTimeout(resolve, 100));
  const say = (projectId: string | null, type: string) =>
    events.publish({ ownerId: ana.userId, projectId, type, data: {} });
  await say(null, "account.secret");
  await say(mine, "project.news");
  await new Promise((resolve) => setTimeout(resolve, 100));
  await ana("DELETE", `/api/api-keys/${key.id}`);
  const received = await text;
  expect(received).toContain("project.news");
  expect(received).not.toContain("account.secret");
});
