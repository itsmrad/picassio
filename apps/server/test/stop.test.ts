import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { request } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { until } from "./helpers.ts";

const freePort = () =>
  new Promise<number>((resolve) => {
    const probe = createServer().listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });

test("a server that is told to stop ends event streams and finishes a request under way", async () => {
  const port = await freePort();
  const folder = mkdtempSync(join(tmpdir(), "picassio-stop-"));
  const url = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, ["--import", "tsx", "src/main.ts"], {
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    env: {
      ...{ PATH: process.env.PATH, HOME: process.env.HOME, DATA_DIR: folder, APP_URL: url },
      ...{ PORT: String(port), LOG_LEVEL: "error", ROLE: "all" },
    },
    stdio: "ignore",
  });
  const ended = new Promise<number | null>((resolve) => server.on("exit", resolve));
  try {
    const alive = () => fetch(`${url}/api/health`).catch(() => null);
    await until(async () => (await alive())?.ok, 30_000);
    const signUp = await fetch(`${url}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: url },
      body: JSON.stringify({ name: "a", email: "a@example.com", password: "a long password" }),
    });
    const cookie = signUp.headers.getSetCookie()[0]!.split(";")[0]!;
    const stream = await fetch(`${url}/api/events`, { headers: { cookie } });
    const heard = stream.text();

    const body = JSON.stringify({ name: "Half sent" });
    const headers = {
      ...{ cookie, origin: url, "content-type": "application/json" },
      "content-length": body.length,
    };
    const post = request(`${url}/api/projects`, { method: "POST", headers });
    const answer = new Promise<number | undefined>((resolve, reject) => {
      post.on("response", (response) => resolve(response.resume().statusCode));
      post.on("error", reject);
    });
    post.write(body.slice(0, 5));
    // Long enough for the server to have the first half.
    await new Promise((resolve) => setTimeout(resolve, 300));

    const asked = Date.now();
    server.kill("SIGTERM");
    expect(await heard).toContain("event: hello");
    post.end(body.slice(5));
    expect(await answer).toBe(201);
    expect(await ended).toBe(0);
    expect(Date.now() - asked).toBeLessThan(6000);
  } finally {
    server.kill("SIGKILL");
    rmSync(folder, { recursive: true, force: true });
  }
}, 60_000);
