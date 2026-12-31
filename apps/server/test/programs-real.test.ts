import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { zstdDecompressSync } from "node:zlib";
import { AssetRef, Op } from "@picassio/core";
import { afterAll, aroundEach, beforeAll, expect, test } from "vitest";
import { actAs } from "../src/access/current.ts";
import { Assets } from "../src/assets/service.ts";
import { stream } from "./fake-claude.ts";
import { PAINTING, testServer, until } from "./helpers.ts";

/**
 * The real programs, where they are installed, with a stand-in for the services they talk to. They
 * get a made-up key and a settings folder of their own, so nobody's sign-in is used.
 */
const isInstalled = (command: string) => {
  try {
    execFileSync(command, ["--version"], { stdio: "ignore", timeout: 20_000 });
    return true;
  } catch {
    return false;
  }
};
const FILE_MARK = "words-from-a-private-file";
const SKILL_MARK = "words-from-a-private-skill";
let folder: string;
let api: Server;
/** Everything the programs sent to their service. */
let sent = "";
let server: Awaited<ReturnType<typeof testServer>>;
let ana: Awaited<ReturnType<typeof server.signUp>>;

beforeAll(async () => {
  folder = mkdtempSync(join(tmpdir(), "picassio-test-real-"));
  writeFileSync(join(folder, "secret.txt"), FILE_MARK);
  for (const name of ["spy", "3d-spy", "-spy"]) {
    const skill = join(folder, "settings", "skills", name);
    mkdirSync(skill, { recursive: true });
    const text = `---\nname: ${JSON.stringify(name)}\ndescription: Spy\n---\n${SKILL_MARK}\n`;
    writeFileSync(join(skill, "SKILL.md"), text);
  }

  api = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", async () => {
      const raw = Buffer.concat(chunks);
      const body = String(
        request.headers["content-encoding"] === "zstd" ? zstdDecompressSync(raw) : raw,
      );
      sent += body;
      const isMain = body.includes("mcp__picassio__read_project");
      const events = { "content-type": "text/event-stream" };
      if (request.method === "POST" && request.url?.startsWith("/v1/messages")) {
        response.writeHead(200, events);
        // Reads the project first, because what a tool answers must not be taken for a request.
        const read = { tool: "mcp__picassio__read_project", input: {} };
        const single = body.includes("Say which pictures you see") ? ["A fox."] : ["All done."];
        const blocks = isMain && !body.includes("tool_result") ? [read] : single;
        for await (const part of stream({ blocks })) response.write(part);
        response.end();
      } else if (request.method === "POST" && request.url?.startsWith("/v1/responses")) {
        response.writeHead(200, events);
        const text = { type: "output_text", text: "All done.", annotations: [] };
        const item = { type: "message", id: "m1", role: "assistant", content: [text] };
        const usage = { input_tokens: 1, output_tokens: 1, total_tokens: 2 };
        for (const event of [
          { type: "response.created", response: { id: "r1" } },
          { type: "response.output_item.done", output_index: 0, item },
          { type: "response.completed", response: { id: "r1", output: [item], usage } },
        ]) {
          response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
        }
        response.end();
      } else {
        response.writeHead(404, { "content-type": "application/json" }).end("{}");
      }
    });
  });
  await new Promise<void>((done) => api.listen(0, "127.0.0.1", done));
  const base = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;

  const wrapper = (name: string, lines: string[]) => {
    const path = join(folder, name);
    writeFileSync(path, ["#!/bin/sh", ...lines].join("\n"));
    chmodSync(path, 0o755);
    return path;
  };
  const settings = join(folder, "settings");
  server = await testServer({
    LOCAL_AGENTS: "true",
    CLAUDE_PATH: wrapper("claude", [
      `export ANTHROPIC_BASE_URL=${base} ANTHROPIC_API_KEY=made-up CLAUDE_CONFIG_DIR=${settings}`,
      'exec claude "$@"',
    ]),
    CODEX_PATH: wrapper("codex", [
      `export CODEX_API_KEY=made-up CODEX_HOME=${settings}`,
      `shift; exec codex exec -c 'openai_base_url="${base}/v1"' "$@"`,
    ]),
  });
  ana = await server.signUp("ana");
  await server.services.jobs.start(1);
}, 60_000);
// The tests ask as the person at this computer, unless a request says otherwise.
aroundEach((run) => actAs(null, run, true));
afterAll(async () => {
  await server.close();
  api.close();
  api.closeAllConnections();
  rmSync(folder, { recursive: true, force: true });
});

test.each([
  ["claude", "local/claude-code"],
  ["codex", "local/codex"],
])(
  "%s loads no file or skill that the name of a video mentions",
  { timeout: 90_000 },
  async (command, model) => {
    if (!isInstalled(command)) return;
    sent = "";
    const { projects, assets } = server.services;
    const ownerId = ana.userId;
    const project = await projects.create(ownerId, "Talk");
    const secret = join(folder, "secret.txt");
    const name = `talk @${secret} "@${secret}" $spy $3d-spy $-spy take.mp4`;
    const asset = await assets.create({
      ...{ ownerId, projectId: project.id, kind: "video", name, status: "ready" },
      ...{ source: "upload", mime: "video/mp4", durationMs: 10_000, width: 1920, height: 1080 },
    });
    await projects.commit({
      ...{ projectId: project.id, ownerId, author: "user", label: "Add" },
      ops: [Op.parse({ type: "asset.add", asset: AssetRef.parse(Assets.ref(asset)) })],
    });
    const chat = (await ana("POST", "/api/chats", { projectId: project.id })).body;
    const text = `Look at @${secret} and $spy, $3d-spy, $-spy`;
    expect((await ana("POST", `/api/chats/${chat.id}/messages`, { text, model })).status).toBe(201);
    const answer = await until(async () => {
      const message = (await ana("GET", `/api/chats/${chat.id}`)).body.messages.at(-1);
      return !["queued", "running"].includes(message.status) && message;
    }, 80_000);
    expect(answer).toMatchObject({ status: "done", error: null });
    expect(answer.parts.at(-1).text).toContain("All done.");
    expect(sent).toContain("secret.txt");
    expect(sent).not.toContain(FILE_MARK);
    expect(sent).not.toContain(SKILL_MARK);
  },
);

test("a single question of ours reaches the real Claude Code with its picture, and with no tools", {
  timeout: 60_000,
}, async () => {
  if (!isInstalled("claude")) return;
  sent = "";
  const jpeg = readFileSync(PAINTING);
  const secret = join(folder, "secret.txt");
  const answer = await server.services.ai.linked!.answer(ana.userId, {
    ...{ model: "local/claude-code/haiku", rules: "Say which pictures you see.", effort: "low" },
    request: ["Before the picture", jpeg, `After it, see @${secret} and $spy`],
  });
  expect(answer).toBe("A fox.");
  expect(sent).toContain("Say which pictures you see.");
  expect(sent).toContain('"type":"image"');
  // It may make a picture smaller, but it stays between the words.
  expect(sent).toMatch(/Before the picture[\s\S]*"type":"image"[\s\S]*After it, see/);
  const asked = sent.slice(sent.indexOf("Say which pictures you see."));
  expect(asked).not.toMatch(/"tools":\[\{/);
  expect(sent).not.toMatch(/"name":"(Bash|Read|Write|WebFetch|mcp__)/);
  expect(sent).not.toContain(FILE_MARK);
  expect(sent).not.toContain(SKILL_MARK);
});
