import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { until } from "./helpers.ts";

const freePort = () =>
  new Promise<number>((resolve) => {
    const probe = createServer().listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });

/** The server as people run it: a process of its own, without what tests switch off. */
export async function startProcess(settings: Record<string, string> = {}) {
  const port = await freePort();
  const folder = mkdtempSync(join(tmpdir(), "picassio-test-process-"));
  const url = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, ["--import", "tsx", "src/main.ts"], {
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    env: {
      ...{ PATH: process.env.PATH, HOME: process.env.HOME, DATA_DIR: folder, APP_URL: url },
      ...{ PORT: String(port), LOG_LEVEL: "error", ROLE: "all", ...settings },
    },
    stdio: "ignore",
  });
  const ended = new Promise<number | null>((resolve) => server.on("exit", resolve));
  const close = () => {
    server.kill("SIGKILL");
    rmSync(folder, { recursive: true, force: true });
  };
  try {
    const alive = () => fetch(`${url}/api/health`).catch(() => null);
    await until(async () => (await alive())?.ok, 120_000);
  } catch (error) {
    close();
    throw error;
  }
  return { url, server, ended, close };
}
