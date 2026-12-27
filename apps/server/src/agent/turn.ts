import {
  APICallError,
  isStepCount,
  type LanguageModel,
  type ModelMessage,
  streamText,
  type ToolSet,
  tool,
} from "ai";
import type { ChatPart } from "../db/schema.ts";
import { AppError } from "../errors.ts";
import { type JobContext, PermanentError } from "../jobs/queue.ts";
import type { Services } from "../services.ts";
import type { Chat, ChatMessage } from "./chats.ts";
import { INSTRUCTIONS, turnMessages } from "./prompt.ts";
import { EditSession } from "./session.ts";
import { type AgentTool, agentTools, type ToolResult } from "./tools/index.ts";

const MAX_STEPS = 16;
/** Most one answer may cost, whatever it does. */
const TURN_LIMIT_USD = 0.5;
const MAX_OUTPUT_TOKENS = 8000;
const HISTORY = 30;
const TYPING_MS = 60;
const SAVE_MS = 1000;
const CACHED = { anthropic: { cacheControl: { type: "ephemeral" as const } } };

/** Answers one chat message. Runs as a job, so it goes on when the browser is closed. */
export async function runTurn(services: Services, { job, signal }: JobContext) {
  const { chats, projects } = services;
  const { chatId, messageId, groupId } = job.payload as Record<string, string>;
  const chat = await chats.get(chatId!, job.ownerId);
  const message = await chats.message(chatId!, messageId!, job.ownerId);
  // Stopped or started over before this job began.
  if (message.groupId !== groupId || !["queued", "running"].includes(message.status)) return {};
  const answer = new Answer(services, chat, message);
  const started = Date.now();
  const cost = async () => ({
    costUsd: await services.spending.runTotal(message.groupId!),
    durationMs: Date.now() - started,
  });

  let session: EditSession | undefined;
  const results: Results = new Map();
  try {
    const [request, ...older] = (await chats.before(message, HISTORY)).reverse();
    // A worker that died left this answer half done. What it did is in the project's history.
    const done = await projects.editsInGroup(chat.projectId, job.ownerId, message.groupId!);
    session = await EditSession.open(services, {
      ownerId: job.ownerId,
      projectId: chat.projectId,
      groupId: message.groupId!,
      versionName: `Before "${textOf(request!).slice(0, 60)}"`,
      propose: message.mode === "propose",
      undoable: job.payload.undoable as number[],
      hasUndone: done.some((r) => r.kind === "undo"),
    });
    await answer.start();
    const messages = turnMessages(
      session,
      older.reverse(),
      request!,
      done.map((r) => r.label),
    );
    const model = await services.ai.model(
      {
        ownerId: job.ownerId,
        projectId: chat.projectId,
        jobId: job.id,
        purpose: "chat",
        runId: message.groupId!,
        runLimitUsd: TURN_LIMIT_USD,
      },
      message.model!,
    );
    const stopped = await converse(model, session, answer, messages, results, signal);
    if (stopped === "steps") {
      answer.say(`I stopped after ${MAX_STEPS} steps. Say "go on" and I will continue.`);
    }
    const proposal = session.proposed.length
      ? {
          labels: session.proposedLabels,
          ops: session.proposed,
          baseRevision: session.revision,
          status: "open" as const,
        }
      : null;
    await answer.finish({ status: "done", proposal, ...(await cost()) });
    return {};
  } catch (error) {
    await session?.settled();
    // Another worker will go on with it, or already has.
    if (signal.reason === "shutdown" || signal.reason === "lost") {
      await answer.drop();
      throw error;
    }
    for (const [id, { tool, result }] of results) {
      await answer.toolStarted(id, tool.name, tool.title);
      await answer.toolEnded(id, "done", result);
    }
    if (signal.aborted) {
      await answer.finish({ status: "stopped", ...(await cost()) });
      throw error;
    }
    const { code, message: said } = explain(error);
    services.log.warn({ ...forLog(error), job: job.id }, "chat turn failed");
    await answer.finish({ status: "failed", error: said, errorCode: code, ...(await cost()) });
    throw new PermanentError(said);
  }
}

const textOf = (message: ChatMessage) =>
  message.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join(" ");

/** What tools did, by call. A stopped stream no longer tells. */
type Results = Map<string, { tool: AgentTool; result: ToolResult }>;

/** Lets the model answer and use tools until it is finished. */
async function converse(
  model: LanguageModel,
  session: EditSession,
  answer: Answer,
  messages: ModelMessage[],
  results: Results,
  signal: AbortSignal,
): Promise<"steps" | undefined> {
  const list = agentTools(session.services);
  const result = streamText({
    model,
    instructions: { role: "system", content: INSTRUCTIONS, providerOptions: CACHED },
    messages,
    tools: Object.fromEntries(list.map((t) => [t.name, asSdkTool(t, session, results)])) as ToolSet,
    stopWhen: isStepCount(MAX_STEPS),
    reasoning: "medium",
    maxOutputTokens: MAX_OUTPUT_TOKENS,
    abortSignal: signal,
    timeout: { chunkMs: 120_000 },
    // Reads everything up to the newest message from the cache in the next step.
    prepareStep: ({ messages: current }) => {
      session.nextStep();
      return { messages: markLast(current) };
    },
    onError: () => {},
  });
  const titles = new Map(list.map((t) => [t.name, t.title]));
  let steps = 0;
  let finish = "";
  for await (const part of result.stream) {
    switch (part.type) {
      case "text-start":
        answer.newText();
        break;
      case "text-delta":
        answer.type(part.text);
        break;
      case "tool-call":
        await answer.toolStarted(part.toolCallId, part.toolName, titles.get(part.toolName));
        break;
      case "tool-result":
        await answer.toolEnded(part.toolCallId, "done", part.output as ToolResult);
        break;
      case "tool-error":
        await answer.toolEnded(part.toolCallId, "failed", { text: explain(part.error).message });
        break;
      case "finish-step":
        steps++;
        finish = part.finishReason;
        break;
      case "abort":
        signal.throwIfAborted();
        throw new AppError(503, "too_slow", "The model took too long to answer. Try again.");
      case "error":
        throw part.error;
    }
  }
  signal.throwIfAborted();
  if (finish === "content-filter") {
    throw new AppError(422, "refused", "The model declined to answer this. Try other words.");
  }
  if (finish === "length") answer.say("My answer was cut off because it became too long.");
  return finish === "tool-calls" && steps >= MAX_STEPS ? "steps" : undefined;
}

function asSdkTool(agentTool: AgentTool, session: EditSession, results: Results) {
  const { description, input, does, run } = agentTool;
  return tool({
    description,
    inputSchema: input,
    execute: (args, { abortSignal, toolCallId }) =>
      session.inTurn(async () => {
        abortSignal?.throwIfAborted();
        try {
          if (does === "edit") session.refuseIfOutdated();
          const before = session.made.length;
          const result = await run(session, args, abortSignal);
          const made = session.made.slice(before).join("; ");
          const told = { ...result, said: result.said ?? (made || undefined) };
          results.set(toolCallId, { tool: agentTool, result: told });
          return told;
        } catch (error) {
          // Errors meant for people are useful to a model too. Others stay in our log.
          if (error instanceof AppError || abortSignal?.aborted) throw error;
          session.services.log.error(forLog(error), "agent tool failed");
          throw new AppError(
            503,
            "tool_failed",
            "This tool failed on our side. Try another way, or tell the user.",
          );
        }
      }),
    toModelOutput: ({ output }) => {
      const { text, images = [] } = output as ToolResult;
      if (!images.length) return { type: "text", value: text };
      return {
        type: "content",
        value: [
          { type: "text", text },
          ...images.flatMap((image) => [
            { type: "text" as const, text: image.caption },
            {
              type: "file" as const,
              mediaType: image.mime,
              data: { type: "data" as const, data: image.data.toString("base64") },
            },
          ]),
        ],
      };
    },
  });
}

/** A provider allows only a few cache marks, so there is one, and it moves along. */
const markLast = (messages: ModelMessage[]): ModelMessage[] =>
  messages.map((m, i) => {
    const { providerOptions: _, ...rest } = m;
    return (
      i === messages.length - 1 ? { ...rest, providerOptions: CACHED } : rest
    ) as ModelMessage;
  });

/** What went wrong, in words for the person in the chat. */
function explain(error: unknown): { code: string; message: string } {
  if (error instanceof AppError) return error;
  // The SDK tells the model what was wrong with a call, and gives us only that text.
  if (typeof error === "string") {
    return {
      code: "bad_call",
      message: "This step was asked for in a way that does not work, so it changed nothing.",
    };
  }
  const cause = causeOf(error);
  if (!APICallError.isInstance(cause)) {
    return { code: "internal", message: "Something went wrong while answering. Try again." };
  }
  switch (cause.statusCode) {
    case 401:
    case 403:
      return {
        code: "bad_key",
        message: "The model's provider refused the key. Check it in Settings.",
      };
    case 429:
    case 529:
      return {
        code: "busy_provider",
        message: "The model is very busy right now. Try again in a minute.",
      };
    default:
      return {
        code: "provider_error",
        message: "The model could not answer. Try again, or pick another model.",
      };
  }
}

/** After several tries, the error says only that, and holds the real one. */
const causeOf = (error: unknown) =>
  error instanceof Error && "lastError" in error ? error.lastError : error;

/** Errors carry whole requests and database rows, so only what cannot hold a user's words is kept. */
function forLog(error: unknown) {
  const cause = causeOf(error);
  if (!(cause instanceof Error)) return { name: typeof cause };
  return {
    name: cause.name,
    ...(APICallError.isInstance(cause) && { status: cause.statusCode }),
    ...(cause instanceof AppError && { code: cause.code }),
    at: cause.stack?.match(/^\s+at .*$/gm)?.slice(0, 8),
  };
}

/** The answer as it grows: saved at every step, and typed out live in between. */
class Answer {
  private readonly services: Services;
  private readonly chat: Chat;
  private readonly message: ChatMessage;
  private readonly parts: ChatPart[];
  private unsent = "";
  private timer: NodeJS.Timeout | undefined;
  private sending: Promise<unknown> = Promise.resolve();
  private saving: NodeJS.Timeout | undefined;
  private inText = false;

  constructor(services: Services, chat: Chat, message: ChatMessage) {
    this.services = services;
    this.chat = chat;
    this.message = message;
    // Steps finished before an interruption stay visible. Half-typed text is written again.
    // A proposal is built from nothing again, because its edits were never made.
    this.parts =
      message.mode === "propose"
        ? []
        : message.parts.filter((p) => p.type === "tool" && p.status !== "running");
  }

  async start() {
    await this.save({ status: "running", error: null, errorCode: null });
  }

  newText() {
    this.flush();
    this.inText = false;
  }

  say(text: string) {
    this.newText();
    this.type(text);
  }

  type(text: string) {
    if (!this.inText) this.parts.push({ type: "text", text: "" });
    this.inText = true;
    this.unsent += text;
    this.timer ??= setTimeout(() => this.flush(), TYPING_MS);
  }

  private flush() {
    clearTimeout(this.timer);
    this.timer = undefined;
    const part = this.parts.at(-1);
    if (!this.unsent || part?.type !== "text") return;
    const text = this.unsent;
    const at = part.text.length;
    this.unsent = "";
    part.text += text;
    const index = this.parts.length - 1;
    const { chats, log } = this.services;
    this.sending = this.sending
      .then(() => chats.typing(this.chat, this.message.id, index, at, text))
      .catch((err) => log.warn({ err }, "could not send chat text"));
    // A page opened now reads what is saved, so it must never be far behind.
    this.saving ??= setTimeout(() => {
      this.saving = undefined;
      this.sending = this.sending
        .then(() => chats.save(this.chat, this.message.id, { parts: this.parts }, false))
        .catch((err) => log.warn({ err }, "could not save chat text"));
    }, SAVE_MS);
  }

  /** Writes nothing more. Called when another worker takes over. */
  async drop() {
    clearTimeout(this.timer);
    clearTimeout(this.saving);
    await this.sending;
  }

  async toolStarted(id: string, name: string, title = name) {
    if (this.parts.some((p) => p.type === "tool" && p.id === id)) return;
    this.newText();
    this.parts.push({ type: "tool", id, name, title, status: "running" });
    await this.save();
  }

  async toolEnded(id: string, status: "done" | "failed", { text, said }: ToolResult) {
    const part = this.parts.find((p) => p.type === "tool" && p.id === id);
    if (part?.type !== "tool" || part.status !== "running") return;
    Object.assign(part, { status, summary: text.slice(0, 4000), ...(said && { said }) });
    await this.save();
  }

  async finish(change: Partial<ChatMessage>) {
    this.flush();
    for (const part of this.parts) {
      if (part.type === "tool" && part.status === "running") {
        Object.assign(part, { status: "failed", summary: "Stopped before it finished." });
      }
    }
    await this.save(change);
  }

  private async save(change: Partial<ChatMessage> = {}) {
    this.flush();
    clearTimeout(this.saving);
    this.saving = undefined;
    await this.sending;
    await this.services.chats.save(this.chat, this.message.id, { ...change, parts: this.parts });
  }
}
