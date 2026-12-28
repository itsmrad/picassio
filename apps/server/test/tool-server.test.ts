import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { serveTools } from "../src/agent/tool-server.ts";
import { testServer, until } from "./helpers.ts";

let server: Awaited<ReturnType<typeof testServer>>;
beforeAll(async () => {
  server = await testServer();
});
afterAll(() => server.close());

test("a program that closes its call is no error of ours", async () => {
  const logged = vi.spyOn(server.services.log, "error");
  let stopped = false;
  const tools = await serveTools(server.services, (_tool, _input, signal) => {
    const ends = new Promise<never>((_, reject) => {
      signal.addEventListener("abort", () => {
        stopped = true;
        reject(signal.reason);
      });
    });
    return ends;
  });
  const leaving = new AbortController();
  const call = fetch(tools.url, {
    method: "POST",
    signal: leaving.signal,
    headers: {
      authorization: `Bearer ${tools.token}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      ...{ jsonrpc: "2.0", id: 1, method: "tools/call" },
      params: { name: "progress", arguments: {} },
    }),
  })
    .then((response) => response.text())
    .catch(() => "closed");
  setTimeout(() => leaving.abort(), 500);
  expect(await call).toBe("closed");
  await until(async () => stopped);
  await new Promise((done) => setTimeout(done, 100));
  expect(logged).not.toHaveBeenCalled();
  tools.close();
});
