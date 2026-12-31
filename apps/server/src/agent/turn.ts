import { randomUUID } from "node:crypto";
import {
  isStepCount,
  type LanguageModel,
  type ModelMessage,
  streamText,
  type ToolSet,
  tool,
} from "ai";
import { actAs, askedHere, currentKeyId } from "../access/current.ts";
import type { ChatOffer, ChatPart, PlanPart } from "../db/schema.ts";
import { AppError } from "../errors.ts";
import { stopFilming } from "../films/store.ts";
import { whatIsReady } from "../generate/ready.ts";
import { type Job, type JobContext, PermanentError } from "../jobs/queue.ts";
import type { ExportSettings } from "../media/export-settings.ts";
import type { Services } from "../services.ts";
import { type Chat, type ChatMessage, isByItself, YES } from "./chats.ts";
import { causeOf, forLog } from "./errors.ts";
import { findProgram, type Program, runProgram } from "./programs.ts";
import {
  asOneText,
  INSTRUCTIONS,
  PROGRAM_INSTRUCTIONS,
  turnMessages,
  watchFirst,
} from "./prompt.ts";
import { EditSession, mediaRun } from "./session.ts";
import { clock } from "./time.ts";
import { type Call, serveTools } from "./tool-server.ts";
import { isUnwatched, showAgain, stillWrong } from "./tools/film-check.ts";
import { type AgentTool, agentTools, type ToolResult, withRevision } from "./tools/index.ts";
import { exportOf } from "./tools/making.ts";
import { clipsPaidIn } from "./tools/many-clips.ts";
import { LimitReached } from "./tools/plan.ts";
import { endsWithCard, isUsed, withoutPicture } from "./view.ts";
import { viewerOf } from "./viewer.ts";

const MAX_STEPS = 16;
/**
 * For programs. Their steps cost nothing, so this only ends one that goes round in circles: a whole
 * video of drawn scenes takes a hundred or more.
 */
const MAX_CALLS = 1000;
/** The same call this often in a row leads nowhere. */
const MOST_ALIKE = 20;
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
  const results: Results = new Map();
  try {
    const { plan, budget } = await chats.work(chatId!, job.ownerId);
    const newestFirst = (await chats.before(message, HISTORY)).reverse();
    const [request, ...older] = newestFirst;
    // A worker that died left this answer half done. What it did is in the project's history.
    const done = await projects.editsInGroup(chat.projectId, job.ownerId, message.groupId!);
    const context = {
      ownerId: job.ownerId,
      projectId: chat.projectId,
      jobId: job.id,
      purpose: "chat",
      runId: message.groupId!,
      runLimitUsd: TURN_LIMIT_USD,
    };
    const own = program ? await services.programTokens.find(job.ownerId, program) : null;
    session = await EditSession.open(services, {
      ownerId: job.ownerId,
      projectId: chat.projectId,
      viewer: viewerOf(services, context, message.model!, program && { program, own }),
      groupId: message.groupId!,
      jobId: job.id,
      versionName: `Before "${textOf(request!).slice(0, 60)}"`,
      asked: [...older, request!].flatMap((m) => (m.role === "user" ? [textOf(m)] : [])).join("\n"),
      propose: message.mode === "propose",
      isProgram: !!program,
      subscription: program?.name,
      undoable: job.payload.undoable as number[],
      hasUndone: done.some((r) => r.kind === "undo"),
      earlierTries: job.payload.earlierTries as string[] | undefined,
      budget,
      looks: plan?.status === "declined" ? undefined : plan?.looks,
      looksBefore: plan?.looks,
      earlierAnswers: await chats.groupsOf(chat, { messageIds: older.map(({ id }) => id) }),
      seenBefore: older.flatMap((m) => m.parts.flatMap((p) => (p.type === "tool" && p.file) || [])),
      isBuilding: isBuilding(services, plan, newestFirst),
      isStopped: await chats.isStopped(message, saysGoOn),
      waitsForYes: plan?.status === "open",
    });
    session.tell = (text) => answer.toolTells(text);
    await answer.start();
    const exportsOf = (exports: Job[]) =>
      exports.map((e) => exportOf(session!, e.payload.settings as ExportSettings));
    const history = older.reverse();
    const messages = turnMessages(session, history, request!, {
      alreadyDone: [
        ...done.map((r) => r.label),
        ...session.startedMedia.map((a) => `Started making ${a.name}`),
        ...(await clipsPaidIn(session, [message.groupId!])).map((c) => `Started making ${c}`),
        ...exportsOf(await session.startedExports()).map((e) => `Started the export: ${e}`),
      ],
      clipsMade: await clipsPaidIn(session, session.options.earlierTries ?? []),
      exportedBefore: exportsOf(await session.exportsOfEarlierTries()),
      ready: await whatIsReady(services, job.ownerId),
      work: { plan, limitUsd: budget?.limitUsd, spentUsd: await session.mediaSpent() },
    });
    const talk = async (said: ModelMessage[]) => {
      if (program) return converseWithProgram(program, session!, answer, said, results, signal);
      const model = await services.ai.model(context, message.model!);
      return converse(model, session!, answer, said, results, signal);
    };
    let stopped = await talk(messages);
    if (stopped !== "steps" && isUnwatched(session)) {
      // Nobody has seen what this calls ready, so the user does not read it.
      const early = await answer.takeBack();
      showAgain(session);
      stopped = await talk([
        ...messages,
        ...(early ? [{ role: "assistant" as const, content: early }] : []),
        { role: "user", content: watchFirst(session) },
      ]);
    }
    // A model can end its answer at the moment of the stop.
    signal.throwIfAborted();
    const wrong = await stillWrong(session, signal);
    if (wrong) answer.say(wrong);
    signal.throwIfAborted();
    const proposal = session.proposed.length
      ? {
          labels: session.proposedLabels,
          ops: session.proposed,
          baseRevision: session.revision,
          status: "open" as const,
        }
      : null;
    // A person who wrote in between did not end the wait. A key has limits that nobody would ask about.
    const before = request!.context?.finished ? [] : (history.at(-1)?.waitsFor ?? []);
    const left = job.keyId ? [] : await session.leftOpen(before);
    const waitsFor = left.length ? left : null;
    const isOver = budget && !waitsFor && !proposal;
    const missing = isOver ? whatIsMissing(session, plan?.has) : "";
    const goesOn =
      missing && session.goesOnByItself && !job.keyId && timesGoneOn(newestFirst) < MOST_GOING_ON;
    if (missing) {
      const byYou = session.goesOnByItself ? ' Say "continue", and I go on with it.' : "";
      answer.say(`This is not finished: ${missing}.${goesOn ? "" : byYou}`);
    } else if (stopped === "steps") {
      answer.say(`I stopped after ${MAX_STEPS} steps. Say "go on" and I will continue.`);
    }
    await answer.finish({ status: "done", proposal, waitsFor, ...(await cost()) });
    if (isOver && !missing && stopped !== "steps" && session.durationMs)
      await chats.completePlan(chat);
    // The chat goes on after this job, when no stop can come any more.
    return goesOn ? { missing } : {};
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
      const { text, context } = await chats.stopWhileWriting(chat, message);
      if (text) answer.say(text);
      await answer.finish({ status: "stopped", context, ...(await cost()) });
      const place = { ownerId: job.ownerId, projectId: chat.projectId };
      await stopFilming(services, place, mediaRun(message.groupId!));
      throw error;
    }
    const { code, message: said } = explain(error);
    services.log.warn({ ...forLog(error), job: job.id }, "chat turn failed");
    await answer.finish({ status: "failed", error: said, errorCode: code, ...(await cost()) });
    throw new PermanentError(said);
  }
}

/** By itself, before the person has to say "continue": what did not work twice will not work now. */
const MOST_GOING_ON = 2;
/** `messages` are the newest first, with the one that is answered now. */
function timesGoneOn(messages: ChatMessage[]) {
  const asked = messages.filter((m) => m.role === "user");
  const last = asked.findIndex((m) => !isByItself(m.context));
  return asked.slice(0, last < 0 ? undefined : last).filter((m) => m.context?.missing).length;
}

/** With any other word, such as "but no music", they want something else than the plan. */
export const asksToGoOn = (text: string) =>
  /^\W*(please )?(continue|go on)( please)?\W*$/i.test(text);

/** Whether the person pressed a price, or said to go on. */
const saysGoOn = (m: ChatMessage) =>
  !isByItself(m.context) && (!!m.sentId?.startsWith(YES) || asksToGoOn(textOf(m)));

/** Until the person changes something, because then the plan may no longer be what they want. */
function isBuilding(services: Services, plan: ChatOffer | undefined, messages: ChatMessage[]) {
  if (plan?.status !== "agreed" || plan.complete) return false;
  const reads = agentTools(services).flatMap((t) => (t.does === "read" ? [t.name] : []));
  const didSomething = (m?: ChatMessage) =>
    !m || m.parts.some((p) => p.type === "tool" && p.status === "done" && !reads.includes(p.name));
  for (const [i, m] of messages.entries()) {
    if (m.role !== "user" || isByItself(m.context)) continue;
    if (m.sentId?.startsWith(YES)) return true;
    // A question that was only answered leaves the plan as it is.
    if (!asksToGoOn(textOf(m)) && didSomething(messages[i - 1])) return false;
  }
  return false;
}

/** Read from the timeline, and not from what the model says about it. */
function whatIsMissing(session: EditSession, planned: PlanPart[] = []) {
  const { doc, options } = session;
  // What the person changed since is as they want it.
  if (!options.isBuilding) return "";
  const has: Record<PlanPart, boolean> = {
    voice: isUsed(doc, "voice"),
    captions: isUsed(doc, "captions"),
    music: isUsed(doc, "music"),
    "end card": endsWithCard(doc),
  };
  const left = planned.filter((part) => !has[part]);
  const dark = withoutPicture(session.doc).map(([from, to]) => `${clock(from)} to ${clock(to)}`);
  const unheard = session.unheard();
  return [
    dark.length && `there is no picture yet from ${dark.join(", ")}`,
    unheard && `the voice does not say ${unheard}`,
    left.length && `still missing: ${allOf.format(left)}`,
  ]
    .filter(Boolean)
    .join(", and ");
}

const allOf = new Intl.ListFormat("en");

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
      return { messages: marked(current, messages.length - 2) };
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
        await answer.toolFailed(part.toolCallId, part.error);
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

/** The program does the thinking. It reaches the project only through the same tools. */
async function converseWithProgram(
  program: Program,
  session: EditSession,
  answer: Answer,
  messages: ModelMessage[],
  results: Results,
  signal: AbortSignal,
): Promise<undefined> {
  const { services } = session;
  const own = await services.programTokens.find(session.options.ownerId, program);
  const keyId = currentKeyId();
  const here = askedHere();
  let calls = 0;
  let last = "";
  let alike = 0;
  const over = new AbortController();
  const open = new Set<Promise<unknown>>();
  const use: Call = async (tool, { revision, ...input }, callSignal) => {
    signal.throwIfAborted();
    over.signal.throwIfAborted();
    if (++calls > MAX_CALLS) {
      const text =
        "This message may take no more steps. Tell the user what is done and what is left.";
      throw new AppError(429, "too_many_steps", text);
    }
    const call = JSON.stringify([tool.name, input]);
    alike = call === last ? alike + 1 : 1;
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
      const work = () => act(session, tool, tool.input.parse(input), results, id, both, planned);
      const result = await actAs(keyId, work, here);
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
      signal,
      say: (text, starts) => {
        if (starts) answer.newText();
        if (text) answer.type(text);
      },
    });
  } finally {
    // A program that left in the middle of an edit does not call it back, so the answer waits.
    over.abort();
    await Promise.allSettled(open);
    tools.close();
  }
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

function asSdkTool(agentTool: AgentTool, session: EditSession, results: Results) {
  const { description, input } = agentTool;
  return tool({
    description,
    inputSchema: input,
    execute: (args, { abortSignal, toolCallId }) =>
      act(session, agentTool, args as Record<string, unknown>, results, toolCallId, abortSignal),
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
  /** Of tools that are saying how far they are. */
  private readonly titles = new Map<string, string>();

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

  /** Removes what was written since the last step, and answers with it. */
  async takeBack(): Promise<string> {
    this.newText();
    const from = this.parts.findLastIndex(({ type }) => type === "tool") + 1;
    const taken = this.parts.splice(from);
    await this.save();
    return taken.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n");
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

  /** What the tool that is at work is doing now. Its own title comes back when it ends. */
  async toolTells(title: string) {
    const at = this.parts.findLastIndex((p) => p.type === "tool" && p.status === "running");
    const part = this.parts[at];
    if (part?.type !== "tool" || part.title === title) return;
    this.titles.set(part.id, this.titles.get(part.id) ?? part.title);
    part.title = title;
    await this.saveStep(at);
  }

  async toolEnded(
    id: string,
    status: "done" | "failed",
    { text, said, note, offer, file }: ToolResult,
  ) {
    const at = this.parts.findIndex((p) => p.type === "tool" && p.id === id);
    const part = this.parts[at];
    if (part?.type !== "tool" || part.status !== "running") return;
    const more = {
      ...(said && { said }),
      ...(note && { note }),
      ...(offer && { offer }),
      ...(file && { file }),
    };
    const title = this.titles.get(id) ?? part.title;
    Object.assign(part, { status, title, summary: text.slice(0, 4000), ...more });
    await this.saveStep(at);
  }

  async toolFailed(id: string, error: unknown) {
    const { code, message } = explain(error);
    // Nothing went wrong: the model only has to look once more before it films.
    if (code === "not_seen")
      return this.toolEnded(id, "done", {
        text: message,
        said: "Looking once more before filming",
      });
    const part = this.parts.find((p) => p.type === "tool" && p.id === id);
    // Making something fails for reasons that only the person can put right. All else that a film
    // tool refuses is for the model.
    const name = part?.type === "tool" ? part.name : "";
    const isForPerson = name.startsWith("film_")
      ? ["no_films", "storage_full"].includes(code)
      : name.startsWith("generate_media") && code !== "review_first";
    if (part?.type === "tool" && isForPerson) part.why = message.split("\n")[0]!;
    const cause = causeOf(error);
    const offer = cause instanceof LimitReached ? cause.offer : undefined;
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
