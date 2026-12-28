/**
 * Proves the four Neon services work together, against a running server:
 *   node --env-file=.env.local --import tsx scripts/check-neon.ts http://localhost:8787
 * Creates a temporary account and removes it, with its files, at the end.
 */
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRealtimeClient, type SealedLiveQuery } from "@neon/realtime/client";
import { eq } from "drizzle-orm";
import { openDatabase } from "../src/db/client.ts";
import { assets, user } from "../src/db/schema.ts";
import type { LiveJob } from "../src/routes/live.ts";
import { openStorage } from "../src/storage.ts";

const server = process.argv[2] ?? "http://localhost:8787";
const origin = process.env.APP_URL ?? "http://localhost:5173";
const started = Date.now();
const pass = (service: string, what: string) =>
  console.log(`ok  ${service.padEnd(15)} ${what} (${Date.now() - started} ms)`);

let cookie = "";
async function call(method: string, path: string, body?: unknown) {
  const raw = body instanceof Uint8Array;
  const response = await fetch(server + path, {
    method,
    headers: { cookie, origin, ...(!raw && { "content-type": "application/json" }) },
    ...(body !== undefined && { body: raw ? body : JSON.stringify(body) }),
  } as RequestInit);
  assert(response.ok, `${method} ${path}: ${response.status} ${await response.clone().text()}`);
  const set = response.headers.getSetCookie();
  if (set.length) cookie = set.map((c) => c.split(";")[0]).join("; ");
  return response.json();
}
async function until(what: string, check: () => boolean) {
  for (let i = 0; i < 300; i++) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`Timed out: ${what}`);
}

const database = await openDatabase({
  url: process.env.DATABASE_URL!,
  directUrl: process.env.DATABASE_URL_UNPOOLED,
});
const person = {
  email: `check-${crypto.randomUUID()}@example.com`,
  password: crypto.randomUUID(),
};
const account = await call("POST", "/api/auth/sign-up/email", { name: "Neon check", ...person });
try {
  // A server that sends email lets nobody in before they confirm their address.
  if (!account.token) {
    await database.db.update(user).set({ emailVerified: true }).where(eq(user.email, person.email));
    await call("POST", "/api/auth/sign-in/email", person);
  }
  const project = await call("POST", "/api/projects", { name: "Neon check" });
  await call("POST", `/api/projects/${project.id}/commits`, {
    label: "Rename track",
    ops: [{ type: "track.update", trackId: "trk_main", patch: { name: "Footage" } }],
  });
  const saved = await call("GET", `/api/projects/${project.id}`);
  assert.equal(saved.revision, 1);
  pass("Postgres", "account, project, and edit saved and read back");

  const live = await call("POST", "/api/live/jobs", { projectId: project.id });
  assert(live, "Realtime is not configured on the server");
  const client = createRealtimeClient({ url: live.url });
  const subscription = client.subscribe(live.query as SealedLiveQuery<LiveJob>);
  let rows: readonly LiveJob[] | undefined;
  const read = () => {
    rows = subscription.getSnapshot().data;
  };
  subscription.onChange(read);
  read();
  await until("first result", () => Array.isArray(rows));
  assert.equal(rows!.length, 0);

  const content = new TextEncoder().encode("not a real video");
  const { asset } = await call("POST", "/api/assets", {
    name: "check.mp4",
    mime: "video/mp4",
    sizeBytes: content.length,
    projectId: project.id,
  });
  await call("PUT", `/api/assets/${asset.id}/upload?offset=0`, content);
  await call("POST", `/api/assets/${asset.id}/upload/finish`);
  await until("the new job", () => rows?.length === 1);
  pass("Realtime", `job ${rows![0]!.status} pushed to a browser client`);

  const storage = openStorage({ S3_BUCKET: process.env.S3_BUCKET!, DATA_DIR: "" });
  const file = join(mkdtempSync(join(tmpdir(), "neon-check-")), "file");
  writeFileSync(file, content);
  const key = `check/${asset.id}`;
  await storage.putFile(key, file, "video/mp4");
  assert.equal(await storage.size(key), content.length);
  await database.db
    .update(assets)
    .set({ status: "ready", files: { original: key } })
    .where(eq(assets.id, asset.id));
  const part = await fetch(`${server}/api/assets/${asset.id}/files/original`, {
    headers: { cookie, range: "bytes=4-9" },
  });
  assert.equal(await part.text(), "a real");
  pass("Object Storage", "file stored, and a range read back through the API");

  const share = await call("POST", "/api/shares", { assetId: asset.id, title: "Neon check" });
  assert(share.url.startsWith(process.env.SHARE_URL));
  const page = await fetch(share.url);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /<h1>Neon check<\/h1>/);
  assert.equal(await (await fetch(`${share.url}/video`)).text(), "not a real video");
  await call("DELETE", `/api/shares/${share.id}`);
  assert.equal((await fetch(share.url)).status, 404);
  pass("Functions", "share page and video served, then gone after unsharing");
  await storage.remove([key]);
} finally {
  await database.db.delete(user).where(eq(user.id, account.user.id));
  await database.close();
}
process.exit(0);
