/**
 * Where the minutes and the tokens of a film go. Sends one message to the chat, answered by the Claude Code of
 * this computer, and films nothing: what it wants to film waits in the queue.
 *   OUT=folder node --import tsx scripts/bench-film.ts "make a funny 3d story reel"
 * MODEL=sonnet picks a model. OUT keeps everything it printed, a table of its steps, the story, and
 * what the looks showed. It uses up a part of the person's limit, which it prints as dollars.
 */
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { user } from "../src/db/schema.ts";
import { loadConfig } from "../src/env.ts";
import { createServices } from "../src/services.ts";

const text = process.argv[2] ?? "make a funny 3d story reel";
const out = resolve(process.env.OUT ?? "bench-film");
mkdirSync(join(out, "looks"), { recursive: true });

const log = join(out, "printed.jsonl");
const wrapper = join(out, "claude.sh");
const model = process.env.MODEL ? `--model ${process.env.MODEL}` : "";
// Every line gets the time at which it came. `auth status` is asked without a log.
writeFileSync(
  wrapper,
  `#!/usr/bin/env bash
[ "$1" = -p ] || exec "${process.env.CLAUDE ?? "claude"}" "$@"
"${process.env.CLAUDE ?? "claude"}" "$@" ${model} | node -e '
const file = require("node:fs").createWriteStream(process.argv[1]);
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  file.write(Date.now() + " " + line + "\\n");
  console.log(line);
});' "${log}"
`,
);
chmodSync(wrapper, 0o755);

const services = await createServices(
  loadConfig({
    ...process.env,
    ...{ DATABASE_URL: "", LOG_LEVEL: "error", DATA_DIR: join(out, "data"), CLAUDE_PATH: wrapper },
    ...{ LOCAL_AGENTS: "true", SCENES_SANDBOX: process.env.SCENES_SANDBOX ?? "true" },
  }),
);
const { projects, chats, database, jobs, scenes } = services;
// With one place, long jobs such as filming stay in the queue.
await jobs.start(1);

const ownerId = `bench-${crypto.randomUUID()}`;
await database.db
  .insert(user)
  .values({ id: ownerId, name: "Bench", email: `${ownerId}@example.com` });
const project = await projects.create(ownerId, "Untitled project");
const chat = await chats.create(ownerId, project.id);
const began = Date.now();
await chats.send(chat.id, ownerId, { text, model: "local/claude-code", mode: "apply" });
const answerOf = async () => (await chats.messages(chat.id, ownerId)).at(-1)!;
let answer = await answerOf();
while (["queued", "running"].includes(answer.status)) {
  await sleep(1000);
  answer = await answerOf();
}

interface Usage {
  input_tokens: number;
  cache_creation_input_tokens: number;
  cache_read_input_tokens: number;
  output_tokens: number;
}
interface Block {
  type: string;
  id?: string;
  name?: string;
  input?: unknown;
  tool_use_id?: string;
  is_error?: boolean;
  content?: string | { type: string; text?: string; source?: { data: string } }[];
}
interface Line {
  type: string;
  event?: { type: string; message?: { usage: Usage; model: string }; usage?: Partial<Usage> };
  message?: { content: Block[] | string };
  total_cost_usd?: number;
  modelUsage?: object;
}
/** One request to the model, and the tools it asked for. */
interface Step {
  from: number;
  to: number;
  model: string;
  usage: Usage;
  calls: Map<
    string,
    {
      name: string;
      sent: number;
      got: number;
      pictures: number;
      at: number;
      ms: number;
      failed: boolean;
    }
  >;
}
const steps: Step[] = [];
const story: string[] = [];
let last = began;
let result: Line | undefined;
let pictures = 0;
for (const line of readFileSync(log, "utf8").trim().split("\n")) {
  const cut = line.indexOf(" ");
  const at = Number(line.slice(0, cut));
  const { type, event, message, ...rest } = JSON.parse(line.slice(cut + 1)) as Line;
  if (type === "result") result = { type, ...rest };
  if (event?.type === "message_start") {
    const { model, usage } = event.message!;
    steps.push({ from: last, to: at, model, usage: { ...usage }, calls: new Map() });
  }
  const step = steps.at(-1);
  if (!step) continue;
  if (event?.type === "message_delta") Object.assign(step.usage, event.usage);
  if (event?.type === "message_stop") last = step.to = at;
  if (!Array.isArray(message?.content)) continue;
  for (const block of message.content) {
    if (block.type === "text" && type === "assistant") story.push(JSON.stringify(block));
    if (block.type === "tool_use") {
      story.push(JSON.stringify({ call: block.name, input: block.input }));
      const sent = JSON.stringify(block.input).length;
      const call = { name: block.name!.replace("mcp__picassio__", ""), sent, got: 0, pictures: 0 };
      step.calls.set(block.id!, { ...call, at, ms: 0, failed: false });
    }
    const call = steps.map(({ calls }) => calls.get(block.tool_use_id ?? "")).find(Boolean);
    if (block.type !== "tool_result" || !call) continue;
    const parts =
      typeof block.content === "string" ? [{ type: "text", text: block.content }] : block.content!;
    const told = parts.map((part) => part.text ?? "").join("\n");
    for (const part of parts) {
      if (!("source" in part) || !part.source) continue;
      call.pictures++;
      const name = `${String(++pictures).padStart(3, "0")}.jpg`;
      writeFileSync(join(out, "looks", name), Buffer.from(part.source.data, "base64"));
    }
    Object.assign(call, { got: told.length, ms: at - call.at, failed: !!block.is_error });
    story.push(JSON.stringify({ answer: call.name, failed: call.failed, told }));
    last = at;
  }
}
const sum = (of: (step: Step) => number) => steps.reduce((all, step) => all + of(step), 0);
const calls = steps.flatMap((step) => [...step.calls.values()]);
const seconds = (ms: number) => Math.round(ms / 100) / 10;
const film = (await scenes.list(ownerId, project.id)).find((scene) => scene.name === "film");
const thinking = sum((step) => step.to - step.from);
const total = {
  ...{ text, model: steps[0]?.model, status: answer.status, error: answer.error },
  filmed: !!film?.assetId,
  ...{ shots: film?.film.shots.length, minutes: seconds((answer.durationMs ?? 0) / 60) },
  ...{ modelSeconds: seconds(thinking), toolSeconds: seconds((answer.durationMs ?? 0) - thinking) },
  ...{ requests: steps.length, calls: calls.length, failed: calls.filter((c) => c.failed).length },
  pictures,
  written: sum(({ usage }) => usage.output_tokens),
  readNew: sum(({ usage }) => usage.input_tokens + usage.cache_creation_input_tokens),
  readAgain: sum(({ usage }) => usage.cache_read_input_tokens),
  usd: result?.total_cost_usd,
};
const table = steps.map(({ from, to, usage, calls }) =>
  [
    ...[seconds(from - began), seconds(to - from), usage.output_tokens],
    usage.input_tokens + usage.cache_creation_input_tokens,
    usage.cache_read_input_tokens,
    [...calls.values()]
      .map(
        (c) =>
          `${c.name}${c.failed ? " FAILED" : ""} ${seconds(c.ms)}s sent ${c.sent} got ${c.got}${c.pictures ? ` +${c.pictures} pictures` : ""}`,
      )
      .join("; "),
  ].join("\t"),
);
writeFileSync(
  join(out, "steps.tsv"),
  ["at\tmodel s\twritten\tread new\tread again\tcalls", ...table].join("\n"),
);
writeFileSync(join(out, "story.jsonl"), story.join("\n"));
writeFileSync(join(out, "film.json"), JSON.stringify(film ?? null, null, 1));
writeFileSync(join(out, "total.json"), JSON.stringify(total, null, 1));
console.log(table.join("\n"));
console.log(total);
await jobs.stop();
await database.close();
process.exit(0);
