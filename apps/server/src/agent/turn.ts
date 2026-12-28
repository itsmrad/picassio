import { randomUUID } from "node:crypto";
import {
  isStepCount,
  type LanguageModel,
  type ModelMessage,
  streamText,
  type ToolSet,
  tool,
} from "ai";
import { actAs, currentKeyId } from "../access/current.ts";
import { atYourLimit, YOUR_LIMIT } from "../access/usage-limits.ts";
import type { ChatOffer, ChatPart } from "../db/schema.ts";
import { AppError } from "../errors.ts";
import { whatIsReady } from "../generate/ready.ts";
import { type Job, type JobContext, PermanentError } from "../jobs/queue.ts";
import type { ExportSettings } from "../media/export-settings.ts";
import type { Services } from "../services.ts";
import { type Chat, type ChatMessage, TURN_JOB } from "./chats.ts";
import { causeOf, forLog } from "./errors.ts";
import { CUT_OFF, learnedBefore } from "./learned.ts";
import { findProgram, type LimitWindow, lastLimits, type Program, runProgram } from "./programs.ts";
import { asOneText, INSTRUCTIONS, PROGRAM_INSTRUCTIONS, turnMessages } from "./prompt.ts";
import { EditSession, mediaRun, TURN_LIMIT_USD } from "./session.ts";
import { type Call, serveTools } from "./tool-server.ts";
import { filmGate, restOfFilm } from "./tools/film-price.ts";
import { type AgentTool, agentTools, type ToolResult, withRevision } from "./tools/index.ts";
import { exportOf } from "./tools/making.ts";
import { clipsPaidIn } from "./tools/many-clips.ts";
import { NeedsYes } from "./tools/plan.ts";
import { FILM_TOOLS } from "./tools/scenes.ts";
import { dollars } from "./tools/waiting.ts";

/** Steps of a model. A film of 13 shots takes about 35 with its repairs. */
const MAX_STEPS = 80;
/** For programs, which may have no other limit: the same call this often in a row leads nowhere. */
const MOST_ALIKE = 20;
/** Uses of a tool after the last one that was allowed. Most programs say what is done, and end. */
const MOST_REFUSED = 5;
/** For one step: enough to write a whole story, but only a part of the answer's money. */
const OUTPUT = { least: 8000, most: 32_000, share: 0.2 };
/** Longest silence of a model. Some think for minutes and say nothing, as programs do. */
const SILENCE_MS = 5 * 60_000;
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
  const program = findProgram(services.config, message.model!);
  const cost = async () => {
    const [words, media] = await Promise.all(
      [groupId!, mediaRun(groupId!)].map((run) => services.spending.runTotal(run)),
    );
    // A subscription is not paid by the answer, and we do not guess what it was worth.
    const costUsd = program ? media || null : words! + media!;
    return { costUsd, durationMs: Date.now() - started };
  };

  let session: EditSession | undefined;
  let stopped: Stopped | undefined;
  const results: Results = new Map();
  try {
    const { plan, budget } = await chats.work(chatId!, job.ownerId);
    const [request, ...older] = (await chats.before(message, HISTORY)).reverse();
    // A worker that died left this answer half done. What it did is in the project's history.
    const done = await projects.editsInGroup(chat.projectId, job.ownerId, message.groupId!);
    const thinker = program ? undefined : await services.ai.answering(job.ownerId, message.model!);
    session = await EditSession.open(services, {
      ownerId: job.ownerId,
      projectId: chat.projectId,
      groupId: message.groupId!,
      jobId: job.id,
      versionName: `Before "${textOf(request!).slice(0, 60)}"`,
      propose: message.mode === "propose",
      isProgram: !!program,
      subscription: program?.name,
      undoable: job.payload.undoable as number[],
      hasUndone: done.some((r) => r.kind === "undo"),
      earlierTries: job.payload.earlierTries as string[] | undefined,
      budget,
      thinker,
      waitsForYes: plan?.status === "open",
    });
    await answer.start();
    const exportsOf = (exports: Job[]) =>
      exports.map((e) => exportOf(session!, e.payload.settings as ExportSettings));
    const messages = turnMessages(session, older.reverse(), request!, {
      alreadyDone: [
        ...done.map((r) => r.label),
        ...session.startedMedia.map((a) => `Started making ${a.name}`),
        ...(await clipsPaidIn(session, [message.groupId!])).map((c) => `Started making ${c}`),
        ...exportsOf(await session.startedExports()).map((e) => `Started the export: ${e}`),
      ],
      clipsMade: await clipsPaidIn(session, session.options.earlierTries ?? []),
      exportedBefore: exportsOf(await session.exportsOfEarlierTries()),
      learned: await learnedBefore(session, older),
      ready: await whatIsReady(services, job.ownerId),
      work: {
        ...{ plan, limitUsd: budget?.limitUsd, usualUsd: session.limitUsd },
        spentUsd: await session.mediaSpent(),
        isForFilm: !!session.filmBudget,
      },
    });
    if (program) {
      stopped = await converseWithProgram(program, session, answer, messages, results, signal);
    } else {
      const context = {
        ownerId: job.ownerId,
        projectId: chat.projectId,
        jobId: job.id,
        purpose: "chat",
        runId: message.groupId!,
      };
      const { info, paidBy } = thinker!;
      const left = await session.leftForFilm();
      const limits = left ? { budgetId: budget!.id } : { runLimitUsd: session.answerUsd };
      const model = await services.ai.model(
        { ...context, ...limits, sharedLimitUsd: TURN_LIMIT_USD },
        message.model!,
      );
      const share = (left || (session.answerUsd ?? Number.POSITIVE_INFINITY)) * OUTPUT.share;
      // A small window has to hold the question too.
      const most = Math.min(OUTPUT.most, info.contextTokens / 4);
      const affordable = Math.min(most, (share / info.price.output) * 1_000_000);
      const maxOutputTokens = Math.floor(Math.max(OUTPUT.least, affordable));
      const refuse = filmGate(session, thinker!, left);
      const chosen = { model, maxOutputTokens, refuse, isPaid: left > 0 };
      stopped = await converse(chosen, session, answer, messages, results, signal);
      if (stopped && !stopped.isYours) {
        const text = `${stopped.why} What is done is kept.`;
        const canAgree = stopped.atLimit && paidBy === "user" && (left || answer.hasFilm());
        if (canAgree)
          await answer.offer(`${text} Press the button to go on.`, restOfFilm(session, info));
        else {
          const most = left
            ? ", within what you agreed to"
            : session.answerUsd
              ? `, for at most ${dollars(session.answerUsd)} more`
              : "";
          answer.say(`${text} Say "go on" and I will continue${most}.`);
        }
      }
    }
    const proposal = session.proposed.length
      ? {
          labels: session.proposedLabels,
          ops: session.proposed,
          baseRevision: session.revision,
          status: "open" as const,
        }
      : null;
    // The chat shows a limit of their own as one line, with a button to change it.
    const ending = stopped?.isYours
      ? { errorCode: YOUR_LIMIT, error: stopped.why }
      : { errorCode: stopped ? CUT_OFF : null };
    await answer.finish({ status: "done", ...ending, proposal, ...(await cost()) });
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

/** Why an answer ended before the model was finished. */
interface Stopped {
  why: string;
  /** At the limit of the money, which the person can raise. */
  atLimit?: boolean;
  /** At a limit that they set. */
  isYours?: boolean;
}
/** Not a failure once something is done, because trying again would take that back. */
const GOES_ON = [
  ...["run_limit", "platform_limit", "rate_limit", "unavailable", "too_slow"],
  YOUR_LIMIT,
];

/** Lets the model answer and use tools until it is finished, or something stops it. */
async function converse(
  {
    model,
    maxOutputTokens,
    refuse,
    isPaid,
  }: {
    model: LanguageModel;
    maxOutputTokens: number;
    /** Throws when this model may not use a tool now. */
    refuse: ReturnType<typeof filmGate>;
    /** It spends what the person agreed to. */
    isPaid: boolean;
  },
  session: EditSession,
  answer: Answer,
  messages: ModelMessage[],
  results: Results,
  signal: AbortSignal,
): Promise<Stopped | undefined> {
  const list = agentTools(session.services);
  const result = streamText({
    model,
    instructions: { role: "system", content: INSTRUCTIONS, providerOptions: CACHED },
    messages,
    tools: Object.fromEntries(
      list.map((t) => [t.name, asSdkTool(t, session, results, refuse)]),
    ) as ToolSet,
    // Without a limit on the money, there is none on the steps that it buys.
    stopWhen: isStepCount(session.answerUsd === undefined ? Number.POSITIVE_INFINITY : MAX_STEPS),
    reasoning: "medium",
    maxOutputTokens,
    abortSignal: signal,
    timeout: { chunkMs: SILENCE_MS },
    // Reads everything up to the newest message from the cache in the next step.
    prepareStep: ({ messages: current }) => {
      session.nextStep();
      return { messages: marked(current, messages.length - 2) };
    },
    onError: () => {},
  });
  const titles = new Map(list.map((t) => [t.name, t.title]));
  let steps = 0;
  let finish = "";
  const endWith = (error: unknown): Stopped => {
    const cause = causeOf(error);
    const isOurs = cause instanceof AppError && GOES_ON.includes(cause.code);
    const atLimit = isOurs && cause.code === "run_limit";
    const isYours = isOurs && cause.code === YOUR_LIMIT;
    if (isOurs && (steps || (isPaid && atLimit))) return { why: cause.message, atLimit, isYours };
    throw error;
  };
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
        answer.about(part.toolCallId, part.input);
        break;
      case "tool-result":
        await answer.toolEnded(part.toolCallId, "done", part.output as ToolResult);
        break;
      case "tool-error":
        await answer.toolFailed(part.toolCallId, part.error);
        break;
      case "finish-step":
        steps++;
        finish = part.finishReason;
        break;
      case "abort":
        signal.throwIfAborted();
        return endWith(
          new AppError(503, "too_slow", "The model took too long to answer. Try again."),
        );
      case "error":
        return endWith(part.error);
    }
  }
  signal.throwIfAborted();
  if (finish === "content-filter") {
    throw new AppError(422, "refused", "The model declined to answer this. Try other words.");
  }
  if (finish === "length") answer.say("My answer was cut off because it became too long.");
  return finish === "tool-calls" && steps >= MAX_STEPS
    ? { why: `I stopped after ${MAX_STEPS} steps.` }
    : undefined;
}

/** The program does the thinking. It reaches the project only through the same tools. */
async function converseWithProgram(
  program: Program,
  session: EditSession,
  answer: Answer,
  messages: ModelMessage[],
  results: Results,
  signal: AbortSignal,
): Promise<Stopped | undefined> {
  const { services } = session;
  const own = await services.programTokens.find(session.options.ownerId, program);
  const keyId = currentKeyId();
  const { steps, waiting, stopAtPlanLeft } = session.limits.program;
  let stopped: Stopped | undefined;
  /** Ends a program that goes on although it reached a limit. */
  const enough = new AbortController();
  const checkPlan = (windows: LimitWindow[]) => {
    if (stopAtPlanLeft === null) return;
    if (!windows.some(({ used }) => (1 - used) * 100 <= stopAtPlanLeft)) return;
    const why = `Stopped because ${stopAtPlanLeft}% or less of your plan is left. Change it in Settings.`;
    stopped ??= { why, isYours: true };
    enough.abort();
  };
  checkPlan(lastLimits(program, own?.ownerId ?? null)?.windows ?? []);
  if (stopped) return stopped;
  let calls = 0;
  let last = "";
  let alike = 0;
  const over = new AbortController();
  const open = new Set<Promise<unknown>>();
  const use: Call = async (tool, { revision, ...input }, callSignal) => {
    signal.throwIfAborted();
    over.signal.throwIfAborted();
    if (steps !== null && ++calls > steps) {
      const refused = atYourLimit(steps === 1 ? "1 step" : `${steps} steps`);
      stopped ??= { why: refused.message, isYours: true };
      if (calls > steps + MOST_REFUSED) enough.abort();
      const text = `${refused.message}\nTell the user what is done and what is left, and end your answer.`;
      throw new AppError(429, YOUR_LIMIT, text);
    }
    // Waiting for a long film is the same call again and again, and leads somewhere.
    const call = JSON.stringify([tool.name, input]);
    alike = call === last && !tool.waits ? alike + 1 : 1;
    last = call;
    if (alike > MOST_ALIKE) {
      const text = `This is the same call ${MOST_ALIKE} times in a row. Tell the user what is done and what is left, and end your answer.`;
      throw new AppError(429, "same_again", text);
    }
    const id = randomUUID();
    await answer.toolStarted(id, tool.name, tool.title);
    try {
      const both = AbortSignal.any([signal, callSignal, over.signal]);
      const planned = () => {
        // It saw what it read last, or else it could not know the revision.
        session.nextStep();
        session.refuseIfNot(revision as number);
      };
      if (waiting !== null && ["generate", "export"].includes(tool.does)) {
        const { ownerId } = session.options;
        if ((await services.jobs.countGoing(ownerId, TURN_JOB)) >= waiting)
          throw atYourLimit(
            `${waiting} ${waiting === 1 ? "thing" : "things"} being made at the same time`,
          );
      }
      const result = await actAs(keyId, () =>
        act(session, tool, tool.input.parse(input), results, id, both, planned),
      );
      await answer.toolEnded(id, "done", result);
      return withRevision(session, tool, result);
    } catch (error) {
      // The program closed the call, for example because it waited long enough. Nothing is wrong.
      if (callSignal.aborted && !signal.aborted && !(error instanceof AppError)) {
        const status = tool.does === "read" ? "done" : "failed";
        await answer.toolEnded(id, status, { text: "The program stopped waiting for this." });
      } else await answer.toolFailed(id, error);
      throw error;
    }
  };
  const tools = await serveTools(services, (...call) => {
    const result = use(...call);
    open.add(result);
    return result.finally(() => open.delete(result));
  });
  try {
    await runProgram(program, services.config, {
      tools,
      own,
      instructions: PROGRAM_INSTRUCTIONS,
      prompt: asOneText(messages, session.revision),
      signal: AbortSignal.any([signal, enough.signal]),
      isWaiting: () => open.size > 0,
      onUsed: checkPlan,
      say: (text, starts) => {
        if (starts) answer.newText();
        if (text) answer.type(text);
      },
    });
  } catch (error) {
    if (!stopped || signal.aborted) throw error;
  } finally {
    // A program that left in the middle of an edit does not call it back, so the answer waits.
    over.abort();
    await Promise.allSettled(open);
    tools.close();
  }
  return stopped;
}

/** Uses one tool, after the ones before it. An edit is refused if it was planned on an old state. */
function act(
  session: EditSession,
  tool: AgentTool,
  input: Record<string, unknown>,
  results: Results,
  id: string,
  signal: AbortSignal | undefined,
  planned = () => {},
) {
  const turn = async () => {
    signal?.throwIfAborted();
    try {
      if (tool.does === "edit") {
        planned();
        session.refuseIfOutdated();
      }
      const before = session.made.length;
      const result = await tool.run(session, input, signal);
      const made = session.made.slice(before).join("; ");
      const told = { ...result, said: result.said ?? (made || undefined) };
      results.set(id, { tool, result: told });
      return told;
    } catch (error) {
      // Errors meant for people are useful to a model too. Others stay in our log.
      if (error instanceof AppError || signal?.aborted) throw error;
      session.services.log.error(forLog(error), "agent tool failed");
      throw new AppError(
        503,
        "tool_failed",
        "This tool failed on our side. Try another way, or tell the user.",
      );
    }
  };
  // Waiting in line for each other, two calls would take longer than their program waits.
  return tool.waits ? session.settled().then(turn) : session.inTurn(turn);
}

function asSdkTool(
  agentTool: AgentTool,
  session: EditSession,
  results: Results,
  refuse: ReturnType<typeof filmGate>,
) {
  const { description, input } = agentTool;
  return tool({
    description,
    inputSchema: input,
    execute: async (args, { abortSignal, toolCallId }) => {
      const input = args as Record<string, unknown>;
      await refuse(agentTool, input);
      return act(session, agentTool, input, results, toolCallId, abortSignal);
    },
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

/**
 * A provider allows only a few cache marks. One moves along with the steps. The other stays after
 * what was said before, `earlier`, which the next message in the chat starts with too.
 */
const marked = (messages: ModelMessage[], earlier: number): ModelMessage[] =>
  messages.map((m, i) => {
    const { providerOptions: _, ...rest } = m;
    return (
      i === messages.length - 1 || i === earlier ? { ...rest, providerOptions: CACHED } : rest
    ) as ModelMessage;
  });

/** What went wrong, in words for the person in the chat. `ai/` has already done so for providers. */
function explain(error: unknown): { code: string; message: string } {
  const cause = causeOf(error);
  if (cause instanceof AppError) return cause;
  // The SDK tells the model what was wrong with a call, and gives us only that text.
  if (typeof error === "string") {
    return {
      code: "bad_call",
      message: "This step was asked for in a way that does not work, so it changed nothing.",
    };
  }
  return { code: "internal", message: "Something went wrong while answering. Try again." };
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
    await this.saveStep(this.parts.length - 1);
  }

  async toolEnded(id: string, status: "done" | "failed", { text, said, offer }: ToolResult) {
    const at = this.parts.findIndex((p) => p.type === "tool" && p.id === id);
    const part = this.parts[at];
    if (part?.type !== "tool" || part.status !== "running") return;
    const more = { ...(said && { said }), ...(offer && { offer }) };
    Object.assign(part, { status, summary: text.slice(0, 4000), ...more });
    await this.saveStep(at);
  }

  /** Remembers which film a step is about, so that the next answer can go on with that one. */
  about(id: string, input: unknown) {
    const part = this.parts.find((p) => p.type === "tool" && p.id === id);
    if (part?.type !== "tool" || !FILM_TOOLS.includes(part.name)) return;
    const { scene } = (input ?? {}) as { scene?: unknown };
    part.scene = typeof scene === "string" ? scene.slice(0, 31) : undefined;
  }

  hasFilm() {
    return this.parts.some(
      (p) => p.type === "tool" && p.status === "done" && FILM_TOOLS.includes(p.name),
    );
  }

  /** A price below what is said, when it was no tool that stopped at the limit. */
  async offer(text: string, offer: ChatOffer) {
    this.say(text);
    const id = randomUUID();
    await this.toolStarted(id, "show_plan", "Stopped at the limit");
    await this.toolEnded(id, "done", { text: "", offer });
  }

  async toolFailed(id: string, error: unknown) {
    const { code, message } = explain(error);
    const part = this.parts.find((p) => p.type === "tool" && p.id === id);
    // Making something fails for reasons that only the person can put right.
    const cause = causeOf(error);
    const offer = cause instanceof NeedsYes ? cause.offer : undefined;
    const isOrder = part?.type === "tool" && ["generate_media", "scene_voices"].includes(part.name);
    const isAtLimit = code === YOUR_LIMIT;
    if (part?.type === "tool" && (offer || isAtLimit || (isOrder && code !== "review_first"))) {
      part.why = message.split("\n")[0]!;
    }
    await this.toolEnded(id, "failed", { text: message, offer });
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

  /** Pages hear only of the step: the whole answer again for each of many steps is too much. */
  private async saveStep(at: number) {
    await this.save({}, false);
    await this.services.chats.step(this.chat, this.message.id, this.parts, at);
  }

  private async save(change: Partial<ChatMessage> = {}, announce = true) {
    this.flush();
    clearTimeout(this.saving);
    this.saving = undefined;
    await this.sending;
    const { chats } = this.services;
    await chats.save(this.chat, this.message.id, { ...change, parts: this.parts }, announce);
  }
}
