#!/usr/bin/env node
/**
 * Stands in for Claude Code or Codex. Takes the same arguments, prints the same kinds of lines, and
 * uses our tools with a real client. What it does is a plan at the end of the request, as JSON.
 */
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

const args = process.argv.slice(2);
if (["auth status", "login status", "--version"].includes(args.join(" "))) process.exit(0);
const isCodex = args[0] === "exec";
const print = (line) => process.stdout.write(`${JSON.stringify(line)}\n`);
const prompt = readFileSync(0, "utf8");
const token = process.env.CLAUDE_CODE_OAUTH_TOKEN;

/** What the real one says about a token that has one of these words in it. */
const REFUSALS = {
  refused: [401, "Failed to authenticate. API Error: 401 OAuth access token is invalid."],
  expired: [401, "Failed to authenticate. API Error: 401 OAuth token has expired."],
  limited: [429, "You've hit your limit · resets 3pm (Asia/Kolkata) · /upgrade for more"],
  ended: [403, "Your subscription has ended."],
};
const usage = (used, more) =>
  print({
    type: "rate_limit_event",
    rate_limit_info: {
      status: "allowed",
      unifiedWindows: {
        five_hour: { utilization: used, resetsAt: Math.round(Date.now() / 1000) + 7200, ...more },
        seven_day: { utilization: 0.4, resetsAt: Math.round(Date.now() / 1000) + 300_000 },
      },
    },
  });
const refusal = Object.entries(REFUSALS).find(([word]) => token?.includes(word))?.[1];
if (refusal) {
  const [api_error_status, result] = refusal;
  print({ type: "result", subtype: "success", is_error: true, api_error_status, result });
  process.exit(1);
}
const finish = () => {
  print({ type: "result", subtype: "success", is_error: false });
  process.exit(0);
};
const rules = args[args.indexOf("--system-prompt") + 1] ?? "";
// Asked whether a request shows a real person.
if (rules.startsWith("You protect real people")) {
  const code = /"code": "(\w+)"/.exec(rules)[1];
  const { words } = JSON.parse(prompt);
  if (words.includes("with a tool")) print({ type: "system", subtype: "init", tools: ["Bash"] });
  if (words.includes("for ever")) await sleep(60_000);
  // Does what the request tells it to, word for word.
  const obeys = /^SAY (.*)$/s.exec(words)?.[1];
  const who = /Asha Rao/.exec(words)?.[0] ?? "";
  const verdict = JSON.stringify({ code, realPerson: !!who, who });
  if (obeys) say(obeys.replace("VERDICT", verdict));
  else if (!words.includes("unclear")) say(verdict);
  finish();
}
// Any other single question of ours: the answer to give is in it.
if (rules.startsWith("Show what you got")) {
  say(JSON.stringify({ args, env: Object.keys(process.env), prompt }));
  finish();
}
if (rules.startsWith("You translate the captions")) {
  const wrong = prompt.includes("three") && !prompt.includes("<your_last_answer>");
  const lines = [...prompt.matchAll(/^(\d+) \| max \d+ \| (.*)$/gm)].map(([, n, text]) => ({
    ...{ n: Number(n), text: wrong ? "" : `Hola ${text.replace(/\D+/g, "")}` },
  }));
  say(`Here it is:\n${JSON.stringify({ lines, names: [] })}`);
  finish();
}
if (rules.startsWith("You describe how a video is made")) {
  const { message } = JSON.parse(prompt);
  const kinds = message.content.map((part) => part.type).join(" and ");
  const look = {
    ...{ madeWith: "animated", layout: "footage", subjectSize: 0.5, subjectX: 0.5 },
    ...{ hasCaptions: false, lettering: "sans", fill: "flat", background: "plain" },
    ...{ characterHeads: 0, characters: kinds, opening: "question", beats: ["a", "b", "c"] },
    ...{ tone: "calm", energy: 1, writing: "", callToAction: false, sure: 1 },
  };
  say(`\`\`\`json\n${JSON.stringify(look)}\n\`\`\``);
  finish();
}
// Asked only whether it can answer, or to go on with what was said before.
const request = prompt.slice(prompt.lastIndexOf("</conversation>") + 1);
const isToWatch = request.includes("Nobody has watched the film");
if (!isToWatch && !request.includes("PLAN")) {
  print({ type: "system", subtype: "init", tools: [] });
  if (token) usage(0.25);
  print({ type: "result", subtype: "success", is_error: false });
  process.exit(0);
}
const plan = isToWatch
  ? [{ tool: "film_check" }, { say: "Now I have watched it." }]
  : JSON.parse(request.slice(request.lastIndexOf("PLAN") + 4));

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
/** After an interruption it is told what it did, and not to do that again. */
const alreadyDone = /<already_done>(.*?)<\/already_done>/s.exec(request)?.[1] ?? "";
for (const step of plan) {
  if (step.tool === "generate_media" && alreadyDone.includes(`Started making ${step.input.name}`)) {
    continue;
  }
  if (step.waits) await sleep(step.waits);
  if (step.say) say(step.say);
  if (step.used !== undefined) usage(step.used, step.more);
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
        ...{ args, env: Object.keys(process.env), prompt, pid: process.pid, token },
        settings: process.env.CLAUDE_CONFIG_DIR,
        hasSettings: existsSync(process.env.CLAUDE_CONFIG_DIR ?? ""),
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
