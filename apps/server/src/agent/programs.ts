import { execFile, spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { Config } from "../env.ts";
import { AppError } from "../errors.ts";

/** Longest silence before we give up. Codex says nothing while it thinks. */
const SILENCE_MS = 5 * 60_000;
const STOP_WITHIN_MS = 3000;
/** For what still holds the output of a program that has ended. */
const CLOSE_WITHIN_MS = 1000;
const CHECK_EVERY_MS = 30_000;
/** Holds the token for the tool server, because other people on this computer can read arguments. */
const TOKEN = "PICASSIO_TOOLS_TOKEN";

/** What a program said, as far as the chat cares. */
type Heard =
  /** `starts` begins a new paragraph of the answer. */
  | { text: string; starts?: boolean }
  | { ended: true }
  | { problem: "signed_out" | "limit" | "no_plan" | "failed" | "other_tools" };

/** The parts we read from what the programs print. Everything may be missing. */
interface Printed {
  type?: string;
  subtype?: string;
  tools?: string[];
  event?: {
    type?: string;
    content_block?: { type?: string };
    delta?: { type?: string; text?: string };
  };
  is_error?: boolean;
  api_error_status?: number | null;
  result?: string;
  item?: { type?: string; text?: string };
  error?: { message?: string };
}

export interface Program {
  /** Takes the place of a model's id. */
  id: string;
  name: string;
  path: "CLAUDE_PATH" | "CODEX_PATH";
  /** Succeeds when someone is signed in. We never look at who, or at the sign-in itself. */
  signedIn: string[];
  /** More to turn off, for what has no argument. */
  env?: NodeJS.ProcessEnv;
  /** Turns off its own tools, its settings, and its memory, so that it has only ours. */
  args(toolsUrl: string, instructions: string): string[];
  hear(printed: Printed): Heard | undefined;
}

const PROGRAMS: Program[] = [
  {
    id: "local/claude-code",
    name: "Claude Code",
    path: "CLAUDE_PATH",
    signedIn: ["auth", "status"],
    env: {
      // It reads files named "@/like/this" in a request, even without any tools.
      CLAUDE_CODE_DISABLE_ATTACHMENTS: "1",
      // It gives up on a tool after a minute, and a call that waits for another one counts already.
      MCP_TOOL_TIMEOUT: String(4 * 60_000),
    },
    args: (url, instructions) => [
      "-p",
      ...["--output-format", "stream-json", "--verbose", "--include-partial-messages"],
      ...["--tools", "", "--allowedTools", "mcp__picassio", "--permission-mode", "dontAsk"],
      ...["--setting-sources", "", "--disable-slash-commands", "--no-chrome"],
      "--no-session-persistence",
      ...["--effort", "medium", "--system-prompt", instructions],
      ...["--strict-mcp-config", "--mcp-config"],
      JSON.stringify({
        mcpServers: {
          picassio: { type: "http", url, headers: { Authorization: `Bearer \${${TOKEN}}` } },
        },
      }),
    ],
    hear({ type, subtype, tools, event, is_error, api_error_status, result }) {
      if (type === "system" && subtype === "init") {
        const others = tools?.some((name) => !name.startsWith("mcp__picassio__"));
        return others ? { problem: "other_tools" } : undefined;
      }
      if (event?.type === "content_block_start" && event.content_block?.type === "text") {
        return { text: "", starts: true };
      }
      if (event?.delta?.type === "text_delta") return { text: event.delta.text ?? "" };
      if (type !== "result") return undefined;
      // A run that failed still calls itself a success in `subtype`.
      return is_error ? { problem: problemIn(result, api_error_status) } : { ended: true };
    },
  },
  {
    id: "local/codex",
    name: "Codex",
    path: "CODEX_PATH",
    signedIn: ["login", "status"],
    args: (url, instructions) => [
      ...["exec", "--json", "--ephemeral", "--skip-git-repo-check"],
      ...["--ignore-user-config", "--ignore-rules", "--sandbox", "read-only"],
      ...["--web-search", "disabled", "--no-subagents", "--effort", "medium"],
      ...CODEX_OFF.flatMap((feature) => ["--disable", feature]),
      ...Object.entries({
        approval_policy: "never",
        developer_instructions: instructions,
        "mcp_servers.picassio.url": url,
        "mcp_servers.picassio.bearer_token_env_var": TOKEN,
        "mcp_servers.picassio.default_tools_approval_mode": "approve",
        "mcp_servers.picassio.required": true,
        "skills.include_instructions": false,
        "skills.bundled.enabled": false,
      }).flatMap(([key, value]) => ["-c", `${key}=${JSON.stringify(value)}`]),
      "-",
    ],
    hear({ type, item, error }) {
      if (item?.type && CODEX_OWN_TOOLS.includes(item.type)) return { problem: "other_tools" };
      if (type === "item.completed" && item?.type === "agent_message") {
        return { text: item.text ?? "", starts: true };
      }
      if (type === "turn.completed") return { ended: true };
      if (type === "turn.failed") return { problem: problemIn(error?.message) };
      return undefined;
    },
  },
];

/** Without the first two it cannot run commands. The read-only sandbox stops its patch tool. */
const CODEX_OFF = [
  ...["shell_tool", "unified_exec", "view_image", "image_generation", "apps", "plugins", "hooks"],
  ...["multi_agent", "browser_use", "browser_use_external", "computer_use", "goals"],
];
const CODEX_OWN_TOOLS = ["command_execution", "file_change", "web_search"];

function problemIn(text = "", status?: number | null) {
  if (
    /\b(plan|subscription|membership)\b.*\b(ended|expired|inactive|cancell?ed|lapsed|upgrade)\b/i.test(
      text,
    ) ||
    /\b(upgrade|usage.not.included|no active subscription|credit balance)\b/i.test(text)
  ) {
    return "no_plan";
  }
  if (status === 429 || /\b(usage|rate|session|weekly) limit/i.test(text)) return "limit";
  if (status === 401 || status === 403 || /log(ged)? ?in|sign(ed)? ?in|unauthor/i.test(text)) {
    return "signed_out";
  }
  return "failed";
}

/** None, unless this server runs on the person's own computer and they turned it on. */
export const programs = ({ LOCAL_AGENTS }: Config) => (LOCAL_AGENTS ? PROGRAMS : []);

export const findProgram = (config: Config, id: string) =>
  programs(config).find((program) => program.id === id);

/**
 * Text from people and videos that a program cannot take for a command of its own: "@/some/file"
 * would read that file, and "$name" would load a skill. A skill named only with digits still loads,
 * because "$5" is a price.
 */
export const harmless = (text: string) =>
  text.replace(/@(?=["'~]|\S*[/\\~])/g, "@ ").replace(/\$(?=[\w:-]*[a-z_:-])/gi, "$ ");

/** Our own keys and secrets stay out, also so that the program uses its own sign-in. */
function environment(extra: NodeJS.ProcessEnv = {}) {
  // Our tools are on this computer, and the token for them is for nobody in between.
  const direct = [process.env.NO_PROXY ?? process.env.no_proxy, "127.0.0.1"]
    .filter(Boolean)
    .join(",");
  const names = [
    ...["PATH", "HOME", "USER", "LOGNAME", "SHELL", "LANG", "LC_ALL", "TMPDIR"],
    ...["XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME", "XDG_CACHE_HOME", "XDG_RUNTIME_DIR"],
    ...["CLAUDE_CONFIG_DIR", "CODEX_HOME"],
    ...["HTTPS_PROXY", "HTTP_PROXY", "NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE"],
  ];
  return {
    ...Object.fromEntries(
      names.flatMap((n) => (process.env[n] === undefined ? [] : [[n, process.env[n]]])),
    ),
    NO_PROXY: direct,
    no_proxy: direct,
    ...extra,
  };
}

const missing = ({ name }: Program) => `${name} is not installed on this computer.`;
const signedOut = ({ name }: Program) =>
  `${name} is not signed in. Open it in a terminal, sign in, and come back.`;

const checks = new Map<string, { at: number; answer: Promise<string | null> }>();

/** Why a program cannot answer now, in words for people, or null when it can. */
export function whyUnavailable(program: Program, config: Config): Promise<string | null> {
  const command = config[program.path];
  const known = checks.get(command);
  if (known && Date.now() - known.at < CHECK_EVERY_MS) return known.answer;
  const answer = new Promise<string | null>((resolve) => {
    const options = { env: environment(), timeout: 10_000 };
    execFile(command, program.signedIn, options, (error) => {
      if (!error) resolve(null);
      else if (error.code === "ENOENT") resolve(missing(program));
      else if (error.killed) resolve(`${program.name} did not start. Try it in a terminal.`);
      else resolve(signedOut(program));
    });
  });
  checks.set(command, { at: Date.now(), answer });
  return answer;
}

interface Task {
  tools: { url: string; token: string };
  instructions: string;
  prompt: string;
  signal: AbortSignal;
  say(text: string, starts: boolean): void;
}

/** Lets a program write one answer. Ends when it is done, and throws when it could not. */
export async function runProgram(program: Program, config: Config, task: Task) {
  const { tools, instructions, prompt, signal, say } = task;
  signal.throwIfAborted();
  // An empty folder, so that it finds nobody's files or instructions around it.
  const cwd = await mkdtemp(join(tmpdir(), "picassio-program-"));
  try {
    const child = spawn(config[program.path], program.args(tools.url, instructions), {
      cwd,
      env: environment({ ...program.env, [TOKEN]: tools.token }),
      stdio: ["pipe", "pipe", "ignore"],
      // A group of its own, so that what it started stops with it.
      detached: true,
    });
    let problem: Exclude<Heard, { text: string } | { ended: true }>["problem"] | "slow" | undefined;
    let ended = false;
    let force: NodeJS.Timeout | undefined;
    let leave: NodeJS.Timeout | undefined;
    const kill = (how: NodeJS.Signals) => {
      try {
        if (child.pid) process.kill(-child.pid, how);
      } catch {
        // It is already gone.
      }
    };
    const stop = () => {
      kill("SIGINT");
      force ??= setTimeout(() => kill("SIGKILL"), STOP_WITHIN_MS);
    };
    const silence = setTimeout(() => {
      problem = "slow";
      stop();
    }, SILENCE_MS);
    signal.addEventListener("abort", stop, { once: true });
    // It may have been stopped while the folder was made.
    if (signal.aborted) stop();

    const closed = new Promise<NodeJS.ErrnoException | undefined>((resolve) => {
      child.once("error", resolve);
      child.once("close", () => resolve(undefined));
      child.once("exit", () => {
        // Anything it started and left behind. What got away may still hold the output.
        kill("SIGKILL");
        setTimeout(() => child.stdout.destroy(), CLOSE_WITHIN_MS).unref();
      });
    });
    child.stdin.on("error", () => {}).end(harmless(prompt));
    createInterface({ input: child.stdout }).on("line", (line) => {
      if (!ended) silence.refresh();
      const heard = read(program, line);
      if (!heard || problem || ended || signal.aborted) return;
      if ("text" in heard) say(heard.text, heard.starts ?? false);
      else if ("ended" in heard) {
        ended = true;
        // The answer is complete, whether or not the program can bring itself to leave.
        clearTimeout(silence);
        leave = setTimeout(stop, STOP_WITHIN_MS);
      } else {
        problem = heard.problem;
        stop();
      }
    });
    const error = await closed;
    clearTimeout(silence);
    clearTimeout(force);
    clearTimeout(leave);
    signal.removeEventListener("abort", stop);
    signal.throwIfAborted();
    if (error?.code === "ENOENT") throw new AppError(422, "no_program", missing(program));
    if (error || problem || !ended) throw refusal(program, problem ?? "failed");
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

function read(program: Program, line: string) {
  try {
    return program.hear(JSON.parse(line) as Printed);
  } catch {
    // Not every line is for us.
    return undefined;
  }
}

function refusal(program: Program, problem: string) {
  const { name } = program;
  switch (problem) {
    case "signed_out":
      return new AppError(422, "signed_out", signedOut(program));
    case "limit":
      return new AppError(
        429,
        "subscription_limit",
        `Your ${name} subscription allows no more for now. Try again later, or pick another model.`,
      );
    case "no_plan":
      return new AppError(
        402,
        "no_subscription",
        `Your ${name} plan has ended, or does not include this. Check it with the provider, or pick another model.`,
      );
    case "slow":
      return new AppError(503, "too_slow", `${name} took too long to answer. Try again.`);
    case "other_tools":
      return new AppError(
        422,
        "other_tools",
        `${name} started with tools of its own, so it was stopped. Update it, or pick another model.`,
      );
    default:
      return new AppError(
        502,
        "program_failed",
        `${name} stopped before it was done. Try again, or pick another model.`,
      );
  }
}
