import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brotliCompressSync, gunzipSync, gzipSync } from "node:zlib";
import { Hono } from "hono";
import { afterAll, expect, test } from "vitest";
import { webApp } from "../src/web-app.ts";

const root = mkdtempSync(join(tmpdir(), "picassio-web-"));
afterAll(() => rmSync(root, { recursive: true }));
mkdirSync(join(root, "assets"));
for (const [name, text] of [
  ["index.html", "<p>The page</p>"],
  ["assets/app-1a2b.js", "start()"],
] as const) {
  writeFileSync(join(root, name), text);
  writeFileSync(join(root, `${name}.br`), brotliCompressSync(text));
  writeFileSync(join(root, `${name}.gz`), gzipSync(text));
}
const app = new Hono().route("/", webApp(root));
const get = (path: string, encoding = "") =>
  app.request(path, { headers: { "accept-encoding": encoding } });

test("sends the small copy to whoever can read it", async () => {
  const script = "/assets/app-1a2b.js";
  const small = await get(script, "gzip, deflate, br");
  expect(small.headers.get("content-encoding")).toBe("br");
  expect(small.headers.get("content-type")).toContain("javascript");
  expect(small.headers.get("vary")).toBe("Accept-Encoding");
  const older = await get(script, "gzip");
  expect(gunzipSync(await older.arrayBuffer()).toString()).toBe("start()");
  const plain = await get(script);
  expect(plain.headers.get("content-encoding")).toBeNull();
  expect(await plain.text()).toBe("start()");
});

test("browsers keep assets, and ask for the page each time", async () => {
  const cache = async (path: string) => (await get(path)).headers.get("cache-control");
  expect(await cache("/assets/app-1a2b.js")).toContain("immutable");
  expect(await cache("/")).toBe("no-cache");
  expect(await cache("/index.html")).toBe("no-cache");
  expect(await cache("/project/prj_1")).toBe("no-cache");
});

test("a file of an earlier version is missing, and not the page", async () => {
  const gone = await get("/assets/app-0000.js");
  expect(gone.status).toBe(404);
  expect(gone.headers.get("cache-control")).toBeNull();
  expect(await (await get("/project/prj_1")).text()).toBe("<p>The page</p>");
  expect((await get("/api/nothing")).status).toBe(404);
});
