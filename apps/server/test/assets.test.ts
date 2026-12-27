import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { parseRange } from "../src/routes/send-file.ts";
import { S3Storage } from "../src/storage.ts";
import { testServer } from "./helpers.ts";

let server: Awaited<ReturnType<typeof testServer>>;
let ana: Awaited<ReturnType<typeof server.signUp>>;
beforeAll(async () => {
  server = await testServer();
  ana = await server.signUp("ana");
});
afterAll(() => server.close());

const start = (extra = {}) =>
  ana("POST", "/api/assets", { name: "clip.mp4", mime: "video/mp4", sizeBytes: 10, ...extra });
const bytes = (value: string) => new TextEncoder().encode(value);

test("uploads in parts, and continues after an interruption", async () => {
  const { id } = (await start()).body.asset;
  const put = (offset: number, value: string) =>
    ana("PUT", `/api/assets/${id}/upload?offset=${offset}`, bytes(value));
  expect((await put(0, "01234")).body.received).toBe(5);
  expect((await ana("POST", `/api/assets/${id}/upload/finish`)).status).toBe(409);
  // The answer to a part got lost, so the browser sends it again.
  expect((await put(0, "01234")).body.received).toBe(5);
  expect((await put(8, "89")).status).toBe(409);
  // What a browser compares before it goes on with a file that was chosen again.
  const { body } = await ana("GET", `/api/assets/${id}/upload/hashes`);
  expect(body.hashes).toEqual([createHash("sha256").update("01234").digest("hex")]);
  expect(body.received).toBe(5);
  expect((await put(5, "567890")).status).toBe(413);
  expect((await ana("GET", `/api/assets/${id}/upload`)).body.received).toBeLessThanOrEqual(10);
  expect((await put(5, "56789")).body.received).toBe(10);
  const done = await ana("POST", `/api/assets/${id}/upload/finish`);
  expect(done.body.status).toBe("processing");
  expect((await put(0, "01234")).status).toBe(409);
});

test("refuses other file types, oversized files, and other people's assets", async () => {
  expect((await start({ mime: "application/x-mpegURL" })).status).toBe(422);
  expect((await start({ mime: "image/svg+xml" })).status).toBe(422);
  expect((await start({ sizeBytes: 5 * 1024 ** 3 })).status).toBe(413);
  const { id } = (await start()).body.asset;
  const bob = await server.signUp("bob");
  for (const [method, path] of [
    ["GET", ""],
    ["PUT", "/upload?offset=0"],
    ["GET", "/upload/hashes"],
    ["POST", "/upload/finish"],
    ["GET", "/files/original"],
    ["GET", "/download"],
    ["DELETE", ""],
  ] as const) {
    expect((await bob(method, `/api/assets/${id}${path}`)).status).toBe(404);
  }
});

test("serves files whole and in ranges", async () => {
  const { assets, storage, config } = server.services;
  const { id } = (await start()).body.asset;
  const file = join(config.DATA_DIR, "sample");
  writeFileSync(file, "0123456789");
  await storage.putFile("a/original", file, "video/mp4");
  await assets.update(id, { status: "ready", files: { original: "a/original" } });
  const get = (range?: string) =>
    server.app.request(`/api/assets/${id}/files/original`, {
      headers: { cookie: ana.cookie, ...(range && { range }) },
    });
  const whole = await get();
  expect([whole.status, await whole.text()]).toEqual([200, "0123456789"]);
  const part = await get("bytes=2-4");
  expect([part.status, await part.text()]).toEqual([206, "234"]);
  expect(part.headers.get("content-range")).toBe("bytes 2-4/10");
  expect((await get("bytes=50-")).status).toBe(416);
  expect((await ana("GET", `/api/assets/${id}/files/proxy`)).status).toBe(404);
  expect((await ana("GET", `/api/assets/${id}/files/constructor`)).status).toBe(404);

  await ana("DELETE", `/api/assets/${id}`);
  expect((await ana("GET", `/api/assets/${id}`)).status).toBe(404);
  expect((await get()).status, "clips made with it still play").toBe(200);
});

test("programs get download addresses that last 15 minutes", async () => {
  const { assets, storage } = server.services;
  const s3 = new S3Storage("bucket");
  vi.stubEnv("AWS_REGION", "us-east-1");
  vi.stubEnv("AWS_ACCESS_KEY_ID", "test");
  vi.stubEnv("AWS_SECRET_ACCESS_KEY", "test");
  vi.spyOn(storage, "signedUrl").mockImplementation((key, options) => s3.signedUrl(key, options));
  const { id } = (await start()).body.asset;
  await assets.update(id, { status: "ready", files: { original: "a/original" } });
  const { key } = (await ana("POST", "/api/api-keys", { name: "k", scopes: ["read"] })).body;
  const seconds = async (headers: Record<string, string>) => {
    const answer = await server.app.request(`/api/assets/${id}/download`, { headers });
    expect(answer.status).toBe(302);
    return new URL(answer.headers.get("location")!).searchParams.get("X-Amz-Expires");
  };
  expect(await seconds({ authorization: `Bearer ${key}` })).toBe("900");
  expect(await seconds({ cookie: ana.cookie })).toBe("21600");
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

test("reads range headers", () => {
  expect(parseRange(undefined, 10)).toBeNull();
  expect(parseRange("bytes=0-", 10)).toEqual({ start: 0, end: 9 });
  expect(parseRange("bytes=-3", 10)).toEqual({ start: 7, end: 9 });
  expect(parseRange("bytes=3-99", 10)).toEqual({ start: 3, end: 9 });
  expect(parseRange("bytes=10-", 10)).toBe("invalid");
});

test("a shared video is public until its owner stops sharing it", async () => {
  const { assets, storage, config } = server.services;
  const { id } = (await start()).body.asset;
  const make = () => ana("POST", "/api/shares", { assetId: id, title: "My <b>trip</b>" });
  expect((await make()).status).toBe(422);
  const file = join(config.DATA_DIR, "shared");
  writeFileSync(file, "0123456789");
  await storage.putFile("s/original", file, "video/mp4");
  await assets.update(id, { status: "ready", files: { original: "s/original" } });

  const share = (await make()).body;
  expect((await make()).body.id).toBe(share.id);
  const path = new URL(share.url).pathname;
  const page = await server.anonymous("GET", path);
  expect(page.status).toBe(200);
  expect(page.body).toContain("My &lt;b&gt;trip&lt;/b&gt;");
  expect((await server.anonymous("GET", `${path}/video`)).body).toBe("0123456789");

  const bob = await server.signUp("bob");
  expect((await bob("DELETE", `/api/shares/${share.id}`)).status).toBe(404);
  await ana("DELETE", `/api/shares/${share.id}`);
  expect((await server.anonymous("GET", path)).status).toBe(404);
  expect((await server.anonymous("GET", `${path}/video`)).status).toBe(404);
});
