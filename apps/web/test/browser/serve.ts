import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { createServer, preview } from "vite";
import { createApp } from "../../../server/src/app.ts";
import { loadConfig } from "../../../server/src/env.ts";
import { createServices } from "../../../server/src/services.ts";
import { type MediaFiles, makeImage, makeSound, makeVideo } from "./media.ts";

/**
 * The real server on a new embedded database, with the web app in front of it. `POST /setup` gives
 * a test its own account, and media made by FFmpeg.
 */
const port = Number(process.env.WEB_PORT ?? 24173);
const origin = `http://localhost:${port}`;
const DATA_DIR = mkdtempSync(join(tmpdir(), "picassio-browser-"));

const services = await createServices(
  loadConfig({ ...process.env, NODE_ENV: "test", LOG_LEVEL: "error", DATA_DIR, APP_URL: origin }),
);
const app = createApp(services);
/** Kept between runs, because making it takes longer than everything else together. */
const media = join(import.meta.dirname, "../../node_modules/.cache/browser-media");
const made: Record<string, MediaFiles> = Object.fromEntries(
  await Promise.all([
    makeVideo(media, "counter", 20).then((m) => ["counter", m]),
    makeVideo(media, "tall", 10, "720x1280").then((m) => ["tall", m]),
    makeSound(media, "tone", 30, 330).then((m) => ["tone", m]),
    makeImage(media, "still").then((m) => ["still", m]),
  ]),
);
for (const [name, { files }] of Object.entries(made)) {
  for (const [file, path] of Object.entries(files)) {
    await services.storage.putFile(`test/${name}/${file}`, path, "");
  }
}

app.post("/setup", async (c) => {
  const signUp = await app.request("/api/auth/sign-up/email", {
    method: "POST",
    headers: { "content-type": "application/json", origin },
    body: JSON.stringify({
      name: "Test",
      email: `${crypto.randomUUID()}@example.com`,
      password: "correct horse battery",
    }),
  });
  const { user } = (await signUp.json()) as { user: { id: string } };
  const project = await services.projects.create(user.id, "Browser test");
  const assets: Record<string, unknown> = {};
  for (const [name, { files, ...rest }] of Object.entries(made)) {
    const asset = await services.assets.create({
      ...rest,
      ownerId: user.id,
      projectId: project.id,
      status: "ready",
      source: "upload",
      mime: { video: "video/mp4", audio: "audio/mp4", image: "image/png" }[rest.kind],
      fps: rest.kind === "video" ? 30 : null,
      files: Object.fromEntries(Object.keys(files).map((f) => [f, `test/${name}/${f}`])),
    });
    const { id, kind, name: label, durationMs, width, height, hasAudio } = asset;
    assets[name] = { id, kind, name: label, durationMs, width, height, hasAudio };
  }
  for (const cookie of signUp.headers.getSetCookie())
    c.header("set-cookie", cookie, { append: true });
  return c.json({ projectId: project.id, assets });
});

const api = serve({ fetch: app.fetch, port: 0 }, async ({ port: apiPort }) => {
  const target = `http://localhost:${apiPort}`;
  const root = join(import.meta.dirname, "../..");
  const where = { port, strictPort: true, proxy: { "/api": target, "/setup": target } };
  // BUILT=1 serves the last `vite build`, for measuring speed.
  if (process.env.BUILT) await preview({ root, preview: where });
  else await (await createServer({ root, server: { ...where, hmr: false } })).listen();
  console.log(`ready on ${origin}`);
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, async () => {
    api.close();
    await services.database.close();
    await rm(DATA_DIR, { recursive: true, force: true });
    process.exit(0);
  });
}
