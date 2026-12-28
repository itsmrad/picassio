import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { rm } from "node:fs/promises";
import { expect } from "@playwright/test";
import { freePort, serverEnv } from "./server.ts";

/** A server for one test, so that stopping or breaking it does not disturb the others. */
export async function ownServer(data: string, env: Record<string, string> = {}) {
  await rm(data, { recursive: true, force: true });
  const port = await freePort();
  const url = `http://localhost:${port}`;
  let server: ChildProcess;
  const start = async () => {
    const standIn = ["--import", "../web/e2e/stand-in-provider.ts"];
    server = spawn(process.execPath, ["--import", "tsx", ...standIn, "src/main.ts"], {
      cwd: "../server",
      stdio: "inherit",
      env: { ...process.env, ...serverEnv(port, data), ...env },
    });
    const up = () =>
      fetch(`${url}/api/health`).then(
        (r) => r.ok,
        () => false,
      );
    await expect.poll(up, { timeout: 20_000 }).toBe(true);
  };
  const send = (signal: NodeJS.Signals) => server.kill(signal);
  const stop = async (signal: NodeJS.Signals = "SIGTERM") => {
    if (server.exitCode !== null || server.signalCode) return;
    const gone = once(server, "exit");
    send(signal);
    await gone;
  };
  await start();
  return { url, start, stop, send };
}
