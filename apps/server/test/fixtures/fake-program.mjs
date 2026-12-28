#!/usr/bin/env node
/**
 * Stands in for Claude Code or Codex. Takes the same arguments, prints the same kinds of lines, and
 * uses our tools with a real client. What it does is a plan at the end of the request, as JSON.
 */
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

const args = process.argv.slice(2);
if (["auth status", "login status"].includes(args.join(" "))) process.exit(0);
const isCodex = args[0] === "exec";
const print = (line) => process.stdout.write(`${JSON.stringify(line)}\n`);
const prompt = readFileSync(0, "utf8");
const plan = JSON.parse(prompt.slice(prompt.lastIndexOf("PLAN") + 4));

function toolsAt() {
  if (!isCodex) {
    const { url, headers } = JSON.parse(args.at(-1)).mcpServers.picassio;
    const token = headers.Authorization.replace(/\$\{(\w+)\}/, (_, name) => process.env[name]);
    return { url, authorization: token };
  }
  const settings = Object.fromEntries(
    args.flatMap((arg, i) => {
      if (args[i - 1] !== "-c") return [];
      const at = arg.indexOf("=");
      return [[arg.slice(0, at), JSON.parse(arg.slice(at + 1))]];
    }),
  );
  const name = settings["mcp_servers.picassio.bearer_token_env_var"];
  return {
    url: settings["mcp_servers.picassio.url"],
    authorization: `Bearer ${process.env[name]}`,
  };
}

const { url, authorization } = toolsAt();
const client = new Client({ name: "fake", version: "1" });
await client.connect(
  new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { authorization } } }),
);
const { tools } = await client.listTools();
const own = plan.flatMap((step) => step.ownTools ?? []);
print({
  type: "system",
  subtype: "init",
  tools: [...tools.map((t) => `mcp__picassio__${t.name}`), ...own],
});

function say(text) {
  if (isCodex) return print({ type: "item.completed", item: { type: "agent_message", text } });
  const event = (event) => print({ type: "stream_event", event });
  event({ type: "content_block_start", content_block: { type: "text" } });
  for (const part of text.match(/.{1,8}/gs)) {
    event({ type: "content_block_delta", delta: { type: "text_delta", text: part } });
  }
}

let revision = Number(/The project is at revision (\d+)/.exec(prompt)[1]);
for (const step of plan) {
  if (step.say) say(step.say);
  if (step.leaves) {
    client.callTool({ name: step.tool, arguments: { revision, ...step.input } }).catch(() => {});
    await sleep(300);
    process.exit(0);
  }
  if (step.tool) {
    const { text } = (
      await client.callTool({ name: step.tool, arguments: { revision, ...step.input } })
    ).content[0];
    revision = Number(/Revision: (\d+)$/.exec(text)?.[1] ?? revision);
    if (step.repeat) say(text);
  }
  if (step.show)
    say(
      JSON.stringify({
        ...{ args, env: Object.keys(process.env), prompt, pid: process.pid },
        noProxy: [process.env.NO_PROXY, process.env.no_proxy],
      }),
    );
  if (step.fails) {
    if (isCodex) print({ type: "turn.failed", error: { message: step.fails } });
    else print({ type: "result", subtype: "success", is_error: true, result: step.fails });
    process.exit(1);
  }
  if (step.dies) process.exit(0);
  // Deaf to a polite request to stop.
  if (step.hangs) {
    process.on("SIGINT", () => {});
    await sleep(60_000);
  }
}
await client.close();
if (plan.some((step) => step.leavesBehind)) {
  // In a group of its own, holding our output open.
  spawn("sleep", ["30"], { detached: true, stdio: ["ignore", "inherit", "ignore"] }).unref();
}
print(
  isCodex ? { type: "turn.completed" } : { type: "result", subtype: "success", is_error: false },
);
if (plan.some((step) => step.lingers)) await sleep(60_000);
