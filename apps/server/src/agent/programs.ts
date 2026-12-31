import { execFile, spawn } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { askedHere } from "../access/current.ts";
import { type LinkedQuestion, linkedElsewhere, type Shown } from "../ai/linked.ts";
import type { Config } from "../env.ts";
import { AppError } from "../errors.ts";

/** Longest silence before we give up. Codex says nothing while it thinks. */
const SILENCE_MS = 5 * 60_000;
/** How long it waits for one of our tools, which answer within four minutes. */
const TOOL_SECONDS = 280;
const STOP_WITHIN_MS = 3000;
/** For what still holds the output of a program that has ended. */
const CLOSE_WITHIN_MS = 1000;
const CHECK_EVERY_MS = 30_000;
/** How long the list of models says that a program was refused. It may work again before that. */
const REFUSED_FOR_MS = 10 * 60_000;
/** Holds the token for the tool server, because other people on this computer can read arguments. */
const TOKEN = "PICASSIO_TOOLS_TOKEN";

/** What a program said, as far as the chat cares. */
type Heard =
  /** `starts` begins a new paragraph of the answer. */
  { text: string; starts?: boolean } | { windows: LimitWindow[] } | { ended: true } | Problem;

/** How much of a subscription is used, in the hours or the week that it counts. */
export interface LimitWindow {
  id: "hours" | "week";
  /** 0 to 1. */
  used: number;
  resetsAt: number;
}

interface Problem {
  problem: "signed_out" | "expired" | "limit" | "no_plan" | "failed" | "other_tools" | "slow";
  /** When a limit ends, as the provider writes it: "3pm (Asia/Kolkata)". */
  resets?: string;
  /** When only this model of the plan is used up: "Opus". */
  onlyModel?: string;
}

/** What a person saved to use their own subscription. Without it, a program uses the sign-in of this computer. */
export interface OwnToken {
  ownerId: string;
  token: string;
}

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
  rate_limit_info?: {
    unifiedWindows?: Record<string, { utilization?: number; resetsAt?: number } | undefined>;
  };
}

interface Asked {
  model?: string;
  effort?: LinkedQuestion["effort"];
  /** The request comes as a line of JSON, because there are pictures in it. */
  withPictures?: boolean;
}

export interface Program {
  /** Takes the place of a model's id. */
  id: string;
  name: string;
  /** The models to choose from. Without a choice, the program uses the usual one of the plan. */
  models?: Array<{ id: string; name: string; note: string }>;
  /** The one that was chosen. */
  model?: string;
  path: "CLAUDE_PATH" | "CODEX_PATH";
  /** Succeeds when someone is signed in. We never look at who, or at the sign-in itself. */
  signedIn: string[];
  /** Commands that a person copies: to get it, and what comes after its name to sign in. */
  install: string;
  signIn: string;
  /** Where it reads a token that a person made for it, if it takes one. */
  tokenEnv?: string;
  /** More to turn off, for what has no argument. */
  env?: NodeJS.ProcessEnv;
  /** Turns off its own tools, its settings, and its memory, so that it has only ours. */
  args(toolsUrl: string | undefined, instructions: string, more?: Asked): string[];
  hear(printed: Printed): Heard | undefined;
}

export const CLAUDE_CODE = "local/claude-code";
const PROGRAMS: Program[] = [
  {
    id: CLAUDE_CODE,
    name: "Claude Code",
    path: "CLAUDE_PATH",
    // Its own short names, which always mean the newest of each.
    models: [
      { id: "opus", name: "Opus", note: "The best for whole videos. Uses your plan fastest." },
      { id: "sonnet", name: "Sonnet", note: "Good for most edits." },
      { id: "haiku", name: "Haiku", note: "For quick, simple edits. Uses your plan slowest." },
    ],
    signedIn: ["auth", "status"],
    install: "npm install --global @anthropic-ai/claude-code",
    signIn: "auth login",
    tokenEnv: "CLAUDE_CODE_OAUTH_TOKEN",
    // It reads files named "@/like/this" in a request, even without any tools.
    env: { CLAUDE_CODE_DISABLE_ATTACHMENTS: "1", MCP_TOOL_TIMEOUT: `${TOOL_SECONDS}000` },
    args: (url, instructions, { model, effort = "medium", withPictures } = {}) => [
      "-p",
      ...(withPictures ? ["--input-format", "stream-json"] : []),
      ...(model ? ["--model", model] : []),
      ...["--output-format", "stream-json", "--verbose", "--include-partial-messages"],
      ...["--tools", "", "--allowedTools", "mcp__picassio", "--permission-mode", "dontAsk"],
      ...["--setting-sources", "", "--disable-slash-commands", "--no-chrome"],
      "--no-session-persistence",
      ...["--effort", effort, "--system-prompt", instructions],
      ...["--strict-mcp-config", "--mcp-config"],
      JSON.stringify({
        mcpServers: url
          ? { picassio: { type: "http", url, headers: { Authorization: `Bearer \${${TOKEN}}` } } }
          : {},
      }),
    ],
    hear({ type, subtype, tools, event, is_error, api_error_status, result, rate_limit_info }) {
      if (type === "system" && subtype === "init") {
        const others = tools?.some((name) => !name.startsWith("mcp__picassio__"));
        return others ? { problem: "other_tools" } : undefined;
      }
      if (type === "rate_limit_event") return { windows: windowsIn(rate_limit_info) };
      if (event?.type === "content_block_start" && event.content_block?.type === "text") {
        return { text: "", starts: true };
      }
      if (event?.delta?.type === "text_delta") return { text: event.delta.text ?? "" };
      if (type !== "result") return undefined;
      // A run that failed still calls itself a success in `subtype`.
      return is_error ? problemIn(result, api_error_status) : { ended: true };
    },
  },
  {
    id: "local/codex",
    name: "Codex",
    path: "CODEX_PATH",
    signedIn: ["login", "status"],
    install: "npm install --global @openai/codex",
    signIn: "login",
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
        "mcp_servers.picassio.tool_timeout_sec": TOOL_SECONDS,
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
      if (type === "turn.failed") return problemIn(error?.message);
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

function problemIn(text = "", status?: number | null): Problem {
  // First, because these messages also say how to upgrade.
  if (/\b(hit|reached) your\b.*\blimit|\blimit reached\b|\bout of (extra )?usage\b/i.test(text)) {
    const resets = /\bresets? (?:at )?([\w:, /+()-]{2,40})/i.exec(text)?.[1]?.trim();
    const onlyModel = /\b(?:hit|reached) your (opus|sonnet|haiku|fable)\b/i.exec(text)?.[1];
    return { problem: "limit", resets, onlyModel };
  }
  if (
    /\b(plan|subscription|membership)\b.*\b(ended|expired|inactive|cancell?ed|lapsed|upgrade)\b/i.test(
      text,
    ) ||
    /\b(upgrade|usage.not.included|no active subscription|credit balance)\b/i.test(text)
  ) {
    return { problem: "no_plan" };
  }
  if (status === 429 || /\b(usage|rate|session|weekly) limit/i.test(text)) {
    return { problem: "limit" };
  }
  if (status === 401 && /\bexpired\b/i.test(text)) return { problem: "expired" };
  if (status === 401 || status === 403 || /log(ged)? ?in|sign(ed)? ?in|unauthor/i.test(text)) {
    return { problem: "signed_out" };
  }
  return { problem: "failed" };
}

const WINDOWS = { hours: "five_hour", week: "seven_day" } as const;
type Counted = NonNullable<Printed["rate_limit_info"]>;
const windowsIn = ({ unifiedWindows = {} }: Counted = {}): LimitWindow[] =>
  (["hours", "week"] as const).flatMap((id) => {
    const { utilization: used, resetsAt } = unifiedWindows[WINDOWS[id]] ?? {};
    return typeof used === "number" && typeof resetsAt === "number"
      ? [{ id, used: Math.min(1, Math.max(0, used)), resetsAt: resetsAt * 1000 }]
      : [];
  });

/** None, unless this server runs on the person's own computer and they turned it on. */
export const programs = ({ LOCAL_AGENTS }: Config) => (LOCAL_AGENTS ? PROGRAMS : []);

/** By its id, or by "id/model" for one of its models. */
export function findProgram(config: Config, id: string): Program | undefined {
  for (const program of programs(config)) {
    if (program.id === id) return program;
    const model = program.models?.find((m) => `${program.id}/${m.id}` === id);
    if (model) return { ...program, model: model.id };
  }
  return undefined;
}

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

/** Whether this is why it cannot answer. */
export const isMissing = (program: Program, why: string | null) => why === missing(program);
const missing = ({ name }: Program) =>
  `${name} is not installed on this computer. Install it, then sign in.`;
const signedOut = ({ name, tokenEnv }: Program) =>
  `${name} is not signed in. Open it in a terminal and sign in${tokenEnv ? ", or add a token in Settings" : ", and come back"}.`;

/** What to copy into a terminal, for a reason that `whyUnavailable` gave. */
export function commandFor(program: Program, config: Config, why: string | null) {
  if (why === missing(program)) return program.install;
  return why === signedOut(program) ? `${config[program.path]} ${program.signIn}` : null;
}

const checks = new Map<string, { at: number; answer: Promise<string | null> }>();
/** shortcut: known to this process only, keep it in Postgres when chats are answered by another one. */
const refusals = new Map<string, { until: number; why: string }>();
/** What each account said last about its limits. shortcut: as above. */
const limits = new Map<string, { at: number; windows: LimitWindow[] }>();
/** `tokenOf` is whose own token is used. Null: the sign-in of this computer. */
const account = (program: Program, tokenOf: string | null) => `${program.id} ${tokenOf ?? ""}`;

/** Why the provider refused this program a short while ago, or null. */
export function lastRefusal(program: Program, tokenOf: string | null): string | null {
  const last = refusals.get(account(program, tokenOf));
  return last && last.until > Date.now() ? last.why : null;
}
/** When an account got another token, or lost it. */
const changes = new Map<string, number>();
/** An answer that began with the earlier token says nothing about the account as it is now. */
const isOfNow = (name: string, started: number) => started > (changes.get(name) ?? 0);

/** Call it once a token was saved or removed. What the check of a new one found out stays. */
export function tokenChanged(program: Program, tokenOf: string, checked?: { note?: string }) {
  const name = account(program, tokenOf);
  changes.set(name, performance.now());
  if (!checked?.note) refusals.delete(name);
  if (!checked) limits.delete(name);
}
/** For a try with another token, maybe of another subscription. Returns what puts all back. */
export function tryAnother(program: Program, tokenOf: string) {
  const name = account(program, tokenOf);
  const [refused, used] = [refusals.get(name), limits.get(name)];
  refusals.delete(name);
  limits.delete(name);
  return () => {
    if (refused) refusals.set(name, refused);
    else refusals.delete(name);
    if (used) limits.set(name, used);
    else limits.delete(name);
  };
}

/** How much of the subscription was used at the last answer, or null when it has not said. */
export function lastLimits(program: Program, tokenOf: string | null) {
  const last = limits.get(account(program, tokenOf));
  // Nobody knows what was used since one began again.
  const windows = last?.windows.filter((w) => w.resetsAt > Date.now()) ?? [];
  return last && windows.length ? { at: last.at, windows } : null;
}

/** Why a program cannot answer now, in words for people, or null when it can. */
export async function whyUnavailable(program: Program, config: Config, tokenOf: string | null) {
  return (await whyNotReady(program, config, !!tokenOf)) ?? lastRefusal(program, tokenOf);
}

/** With a token it only has to be installed: whether the token is good shows when it is used. */
function whyNotReady(program: Program, config: Config, hasToken: boolean): Promise<string | null> {
  const command = config[program.path];
  const name = `${command} ${hasToken}`;
  const known = checks.get(name);
  if (known && Date.now() - known.at < CHECK_EVERY_MS) return known.answer;
  const answer = new Promise<string | null>((resolve) => {
    const options = { env: environment(), timeout: 10_000 };
    execFile(command, hasToken ? ["--version"] : program.signedIn, options, (error) => {
      if (!error) resolve(null);
      else if (error.code === "ENOENT") resolve(missing(program));
      else if (error.killed || hasToken)
        resolve(`${program.name} did not start. Try it in a terminal.`);
      else resolve(signedOut(program));
    });
  });
  checks.set(name, { at: Date.now(), answer });
  // Whoever signs in now does not wait.
  void answer.then((why) => why && checks.delete(name));
  return answer;
}

interface Task {
  /** Left out when we only ask whether it can answer. */
  tools?: { url: string; token: string };
  /** Null: the sign-in of this computer. */
  own: OwnToken | null;
  instructions: string;
  /** Only Claude Code takes pictures. */
  prompt: string | Shown[];
  effort?: LinkedQuestion["effort"];
  signal: AbortSignal;
  say(text: string, starts: boolean): void;
}

/** Lets a program write one answer. Ends when it is done, and throws when it could not. */
export async function runProgram(program: Program, config: Config, task: Task) {
  const { tools, own, instructions, prompt, effort, signal, say } = task;
  // Asked before too, so that a person hears it sooner. This is the only way to a subscription.
  if (!askedHere()) throw linkedElsewhere(program.name);
  const withPictures =
    typeof prompt !== "string" && prompt.some((part) => typeof part !== "string");
  signal.throwIfAborted();
  const started = performance.now();
  // An empty folder, so that it finds nobody's files or instructions around it.
  const folder = await mkdtemp(join(tmpdir(), "picassio-program-"));
  try {
    const cwd = join(folder, "work");
    await mkdir(cwd);
    const child = spawn(
      config[program.path],
      program.args(tools?.url, instructions, { model: program.model, effort, withPictures }),
      {
        cwd,
        env: environment({
          ...program.env,
          ...(tools && { [TOKEN]: tools.token }),
          // With settings of its own, so that a refused token never falls back to the computer's sign-in.
          ...(own &&
            program.tokenEnv && {
              [program.tokenEnv]: own.token,
              CLAUDE_CONFIG_DIR: join(folder, "settings"),
            }),
        }),
        stdio: ["pipe", "pipe", "ignore"],
        // A group of its own, so that what it started stops with it.
        detached: true,
      },
    );
    let problem: Problem | undefined;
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
      problem = { problem: "slow" };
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
    child.stdin
      .on("error", () => {})
      .end(withPictures ? asLine(prompt as Shown[]) : asText(prompt));
    createInterface({ input: child.stdout }).on("line", (line) => {
      if (!ended) silence.refresh();
      const heard = read(program, line);
      if (!heard || problem || ended || signal.aborted) return;
      if ("text" in heard) say(heard.text, heard.starts ?? false);
      else if ("windows" in heard) {
        const name = account(program, own?.ownerId ?? null);
        if (heard.windows.length && isOfNow(name, started)) {
          limits.set(name, { at: Date.now(), ...heard });
        }
      } else if ("ended" in heard) {
        ended = true;
        // The answer is complete, whether or not the program can bring itself to leave.
        clearTimeout(silence);
        leave = setTimeout(stop, STOP_WITHIN_MS);
      } else {
        problem = heard;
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
    if (error || problem || !ended) {
      throw refusal(program, problem ?? { problem: "failed" }, task, started);
    }
    const name = account(program, own?.ownerId ?? null);
    if (isOfNow(name, started)) refusals.delete(name);
  } finally {
    await rm(folder, { recursive: true, force: true, maxRetries: 3 });
  }
}

const asText = (prompt: string | Shown[]) =>
  harmless(typeof prompt === "string" ? prompt : prompt.join("\n"));

/** One message of a person, in the form that Claude Code reads pictures in. */
function asLine(prompt: Shown[]): string {
  const content = prompt.map((part) =>
    typeof part === "string"
      ? { type: "text", text: harmless(part) }
      : {
          type: "image",
          source: {
            ...{ type: "base64", media_type: "image/jpeg" },
            data: Buffer.from(part).toString("base64"),
          },
        },
  );
  return `${JSON.stringify({ type: "user", message: { role: "user", content } })}\n`;
}

function read(program: Program, line: string) {
  try {
    return program.hear(JSON.parse(line) as Printed);
  } catch {
    // Not every line is for us.
    return undefined;
  }
}

/** What went wrong, as an error for people. What the provider says about the account is remembered. */
function refusal(
  program: Program,
  { problem, resets, onlyModel }: Problem,
  { own, tools }: Task,
  started: number,
) {
  const { name } = program;
  const error = (status: 402 | 422 | 429 | 502 | 503, code: string, why: string) =>
    new AppError(status, code, tools ? `${why} Or pick another model.` : why);
  const ofAccount = (refused: AppError, why = refused.message) => {
    const name = account(program, own?.ownerId ?? null);
    if (isOfNow(name, started)) {
      refusals.set(name, { until: Date.now() + REFUSED_FOR_MS, why });
    }
    return refused;
  };
  switch (problem) {
    case "signed_out":
    case "expired": {
      const next = tools ? "make a new one and add it in Settings." : "make a new one.";
      const why =
        problem === "expired"
          ? `Your token for ${name} has expired, so ${next}`
          : `${name} did not accept your token. Copy all of it, or ${next}`;
      return ofAccount(
        own
          ? new AppError(422, "bad_token", why)
          : new AppError(422, "signed_out", signedOut(program)),
      );
    }
    case "limit": {
      const until = resets ? `It resets ${resets}.` : "Try again later.";
      if (onlyModel) {
        // The others still answer, so this is not remembered for the account.
        const why = `Your plan allows no more ${onlyModel} for now. ${until}`;
        return error(429, "subscription_limit", why);
      }
      const why = `Your ${name} subscription allows no more for now. ${until}`;
      return ofAccount(error(429, "subscription_limit", why), why);
    }
    case "no_plan": {
      const why = `Your ${name} plan has ended, or does not include this. Check it with the provider.`;
      const refused = error(402, "no_subscription", why);
      // A plan without one model can still have the others.
      return program.model ? refused : ofAccount(refused, why);
    }
    case "slow":
      return new AppError(503, "too_slow", `${name} took too long to answer. Try again.`);
    case "other_tools": {
      const why = `${name} started with tools of its own, so it was stopped. Update it.`;
      return error(422, "other_tools", why);
    }
    default:
      return error(502, "program_failed", `${name} stopped before it was done. Try again.`);
  }
}
