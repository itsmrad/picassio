import { afterAll, beforeAll, expect, test } from "vitest";
import type { ZodType } from "zod";
import { NOTES, Problem } from "../src/reference/notes.ts";
import type { Operation, Spec } from "../src/reference/spec.ts";
import { testServer } from "./helpers.ts";

type Server = Awaited<ReturnType<typeof testServer>>;
let server: Server;
let ana: Awaited<ReturnType<Server["signUp"]>>;
let spec: Spec;
beforeAll(async () => {
  server = await testServer();
  ana = await server.signUp("ana");
  spec = (await server.anonymous("GET", "/api/openapi.json")).body;
});
afterAll(() => server.close());

const operations = () =>
  Object.entries(spec.paths).flatMap(([path, methods]) =>
    Object.entries(methods).map(
      ([method, operation]) =>
        [`${method.toUpperCase()} ${path.replace(/\{(\w+)\}/g, ":$1")}`, operation] as [
          string,
          Operation,
        ],
    ),
  );

test("describes every route keys can use, and nothing else", () => {
  const names = operations().map(([name]) => name);
  expect(names).toContain("POST /projects/:id/commits");
  expect(names.filter((name) => name.includes("api-keys"))).toEqual([]);
  // A note for a route that is gone, or misspelled.
  expect(Object.keys(NOTES).filter((name) => !names.includes(name))).toEqual([]);
  const ids = operations().map(([, o]) => o.operationId);
  expect(new Set(ids).size).toBe(ids.length);
});

test("every reference inside the document leads somewhere", () => {
  const text = JSON.stringify(spec);
  const refs = [...text.matchAll(/"\$ref":"#\/components\/schemas\/(\w+)"/g)].map((m) => m[1]!);
  expect(refs.length).toBeGreaterThan(50);
  expect(refs.filter((id) => !spec.components.schemas[id])).toEqual([]);
  expect(text).not.toContain('"$id"');
  const edit = spec.paths["/projects/{id}/commits"]!.post!;
  expect(edit["x-scope"]).toBe("edit");
  const body = spec.components.schemas.postProjectsIdCommitsBody!;
  expect(body.properties!.ops!.items!.$ref).toBe("#/components/schemas/Op");
});

test("real answers match what the reference says", async () => {
  const matches = async (name: string, path: string, body?: unknown) => {
    const answer = await ana(name.split(" ")[0]!, `/api/v1${path}`, body);
    expect([name, answer.status < 300]).toEqual([name, true]);
    const result = (NOTES[name]!.answer as ZodType).safeParse(answer.body);
    expect([name, result.error?.issues]).toEqual([name, undefined]);
    return answer.body;
  };
  const { id } = await matches("POST /projects", "/projects", { name: "One" });
  await matches("GET /projects", "/projects");
  await matches("GET /projects/:id", `/projects/${id}`);
  await matches("POST /projects/:id/commits", `/projects/${id}/commits`, {
    label: "Louder",
    baseRevision: 0,
    ops: [{ type: "project.update", masterGainDb: 3 }],
  });
  await matches("GET /projects/:id/changes", `/projects/${id}/changes?after=0`);
  await matches("GET /projects/:id/history", `/projects/${id}/history`);
  await matches("POST /projects/:id/undo", `/projects/${id}/undo`, {});
  await matches("POST /projects/:id/redo", `/projects/${id}/redo`, {});
  const version = await matches("POST /projects/:id/versions", `/projects/${id}/versions`, {
    name: "Draft",
  });
  await matches("GET /projects/:id/versions", `/projects/${id}/versions`);
  await matches(
    "POST /projects/:id/versions/:versionId/restore",
    `/projects/${id}/versions/${version.id}/restore`,
    {},
  );
  const { asset } = await matches("POST /assets", "/assets", {
    ...{ name: "a.mp4", mime: "video/mp4", sizeBytes: 3, projectId: id },
  });
  await matches("GET /assets", "/assets");
  await matches("GET /assets/:id/upload", `/assets/${asset.id}/upload`);
  await matches("PUT /assets/:id/upload", `/assets/${asset.id}/upload?offset=0`, new Uint8Array(3));
  await matches("POST /assets/:id/upload/finish", `/assets/${asset.id}/upload/finish`);
  const [job] = await matches("GET /projects/:id/jobs", `/projects/${id}/jobs`);
  await matches("GET /jobs/:id", `/jobs/${job.id}`);
  await matches("POST /jobs/:id/cancel", `/jobs/${job.id}/cancel`);
  await server.services.assets.update(asset.id, { status: "ready" });
  await matches("POST /shares", "/shares", { assetId: asset.id, title: "A" });
  await matches("GET /shares", `/shares?assetId=${asset.id}`);
});

test("a broken body gets the same kind of answer as any other mistake", async () => {
  const answer = await server.app.request("/api/v1/projects", {
    method: "POST",
    headers: { cookie: ana.cookie, "content-type": "application/json" },
    body: "{oops",
  });
  expect(answer.status).toBe(400);
  expect(Problem.safeParse(await answer.json()).error).toBeUndefined();
});

test("the page loads nothing from elsewhere, and its links and examples are whole", async () => {
  const { body, status } = await server.anonymous("GET", "/docs/api");
  expect(status).toBe(200);
  expect(body).not.toMatch(/<script|<link|<img|@import|url\(/);
  for (const [, operation] of operations()) expect(body).toContain(`id="${operation.operationId}"`);
  expect(body).toContain("&lt;&lt;&lt;&quot;$UPLOAD&quot;");
  const ids = [...body.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
  const links = [...body.matchAll(/href="#([^"]+)"/g)].map((m) => m[1]);
  expect(links.filter((link) => !ids.includes(link))).toEqual([]);
});
