import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { until } from "./helpers.ts";

/** The server as people run it: a process of its own, without what tests switch off. */
export async function startProcess(settings: Record<string, string> = {}) {
  const folder = mkdtempSync(join(tmpdir(), "picassio-test-process-"));
  const origin = "http://localhost:5173";
  const server = spawn(process.execPath, ["--no-wasm-code-gc", "--import", "tsx", "src/main.ts"], {
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    env: {
      ...{ PATH: process.env.PATH, HOME: process.env.HOME, DATA_DIR: folder, APP_URL: origin },
      // It takes a free port itself. One found for it could be taken before it listens.
      ...{ PORT: "0", LOG_LEVEL: "info", ROLE: "all", ...settings },
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let said = "";
  for (const output of [server.stdout, server.stderr]) {
    output.setEncoding("utf8").on("data", (text) => (said += text));
  }
  const ended = new Promise<number | null>((resolve) => server.on("exit", resolve));
  const close = () => {
    server.kill("SIGKILL");
    rmSync(folder, { recursive: true, force: true });
  };
  try {
    const port = await until(async () => {
      if (server.exitCode !== null || server.signalCode) throw new Error("The server ended.");
      return said.match(/"port":(\d+).*"listening"/)?.[1];
    }, 120_000);
    return { url: `http://127.0.0.1:${port}`, origin, server, ended, close };
  } catch (cause) {
    close();
    throw new Error(`The server did not start. It said:\n${said}`, { cause });
  }
}
