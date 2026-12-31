import { createHash } from "node:crypto";
import { newId } from "@picassio/core";
import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  lt,
  notInArray,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { actAs } from "../access/current.ts";
import type { Right } from "../access/project.ts";
import type { Database, Db, Tx } from "../db/client.ts";
import {
  budgets,
  type ChatContext,
  type ChatOffer,
  type ChatPart,
  type ChatProposal,
  chatMessages,
  chats,
  jobs,
} from "../db/schema.ts";
import { AppError, notFound } from "../errors.ts";
import type { Job } from "../jobs/queue.ts";
import type { Services } from "../services.ts";
import { storable } from "../text.ts";
import { findProgram } from "./programs.ts";
import { afterStop, cancelOrders, stopMaking } from "./stopping.ts";
import { beingWritten, isBeingMade } from "./tools/waiting.ts";

export type Chat = typeof chats.$inferSelect;
export type ChatMessage = typeof chatMessages.$inferSelect;

export const TURN_JOB = "chat.turn";
const BUSY = ["queued", "running"] as const;
/** Answers written for one person at once, over all their chats. */
const MAX_AT_ONCE = 3;
/** Tries whose files an answer is told about. */
const MAX_TRIES_KNOWN = 20;
/** Answers in a row that no person asked for. Each costs a little, also when nothing is made. */
export const MOST_BY_ITSELF = 10;
const notOpen = () => new AppError(409, "not_open", "There is nothing waiting for review here.");
const offerGone = () =>
  new AppError(409, "not_open", "This price is out of date. Look at the newest message.");
/** Money that was agreed to and not used is not kept open for longer. */
const BUDGET_LASTS = sql`now() - interval '1 day'`;
/** Nothing was said in its chat after it. */
const isNewest = sql`not exists (select 1 from chat_messages newer
  where newer.chat_id = ${chatMessages.chatId} and newer.seq > ${chatMessages.seq})`;
const isHalfStopped = and(
  notInArray(chatMessages.status, [...BUSY]),
  sql`${chatMessages.context} ? 'stopping'`,
);
/** The wait was over before the chat could go on. */
class Ended extends Error {}
/** Being written, waiting for files, or stopped without having been finished. */
const isGoingOn = ({ status, waitsFor, context }: ChatMessage) =>
  BUSY.some((s) => s === status) ||
  !!waitsFor ||
  !!context?.stopping ||
  (status === "stopped" && !context?.stopped);
const stillWriting = () => new AppError(409, "busy", "This answer is still being written.");

/** No person wrote this message. */
export const isByItself = (context: ChatContext | null) =>
  !!(context?.missing || context?.finished);

/** These begin the ids that only this server gives. A key could otherwise take the place of a press. */
export const YES = "yes_";
const READY = "ready_";
/** Some services count their calls from zero in each answer, so a part has a name only in its message. */
const yesTo = (messageId: string, partId: string) =>
  YES + createHash("sha256").update(`${messageId} ${partId}`).digest("hex").slice(0, 40);
export const isFree = (id: string) => ![YES, READY].some((ours) => id.startsWith(ours));

export interface SendInput {
  text: string;
  model: string;
  mode: "apply" | "propose";
  context?: ChatContext;
  /** Made by the sender, who sends it again when no reply came. */
  id?: string;
}

/** Saved conversations about a project. The answers themselves are written by `runTurn`. */
export class Chats {
  private readonly services: Omit<Services, "chats">;
  private readonly database: Database;

  constructor(services: Omit<Services, "chats">) {
    this.services = services;
    this.database = services.database;
    services.access.kinds.set("cht", async (ids, projectId) => {
      const rows = await this.db
        .select({ id: chats.id })
        .from(chats)
        .where(and(inArray(chats.id, ids), eq(chats.projectId, projectId)));
      return rows.map((row) => row.id);
    });
  }

  private get db() {
    return this.database.db;
  }

  async list(ownerId: string, projectId: string) {
    await this.services.projects.get(projectId, ownerId);
    return this.db
      .select()
      .from(chats)
      .where(and(eq(chats.ownerId, ownerId), eq(chats.projectId, projectId)))
      .orderBy(desc(chats.updatedAt))
      .limit(100);
  }

  async create(ownerId: string, projectId: string): Promise<Chat> {
    await this.services.projects.get(projectId, ownerId, "edit");
    const [chat] = await this.db
      .insert(chats)
      .values({ id: newId("cht"), ownerId, projectId })
      .returning();
    return chat!;
  }

  /** A chat is for the person who started it, also in a project that others work on. */
  async get(chatId: string, ownerId: string, right: Right = "read"): Promise<Chat> {
    const [chat] = await this.db
      .select()
      .from(chats)
      .where(and(eq(chats.id, chatId), eq(chats.ownerId, ownerId)));
    if (!chat) throw notFound("Chat");
    // A chat about a project in the bin is as gone as the project.
    await this.services.projects.get(chat.projectId, ownerId, right);
    return chat;
  }

  async remove(chatId: string, ownerId: string) {
    const chat = await this.get(chatId, ownerId);
    const [busy] = await this.db
      .select()
      .from(chatMessages)
      .where(and(eq(chatMessages.chatId, chatId), inArray(chatMessages.status, [...BUSY])));
    if (busy) await this.stop(chatId, busy.id, ownerId);
    // Nobody could stop it afterwards.
    await stopMaking(this.services, chat, await this.groupsOf(chat));
    await this.db.delete(chats).where(eq(chats.id, chatId));
  }

  /** The last messages, oldest first. */
  async messages(chatId: string, ownerId: string, limit = 200): Promise<ChatMessage[]> {
    await this.get(chatId, ownerId);
    await this.closeAbandoned(ownerId);
    const rows = await this.db
      .select()
      .from(chatMessages)
      .where(eq(chatMessages.chatId, chatId))
      .orderBy(desc(chatMessages.seq))
      .limit(limit);
    return rows.reverse();
  }

  async message(chatId: string, messageId: string, ownerId: string): Promise<ChatMessage> {
    await this.get(chatId, ownerId);
    const [message] = await this.db
      .select()
      .from(chatMessages)
      .where(and(eq(chatMessages.id, messageId), eq(chatMessages.chatId, chatId)));
    if (!message) throw notFound("Message");
    return message;
  }

  /** Messages before this one, for the model to read. */
  before(message: ChatMessage, limit: number) {
    return this.db
      .select()
      .from(chatMessages)
      .where(and(eq(chatMessages.chatId, message.chatId), lt(chatMessages.seq, message.seq)))
      .orderBy(desc(chatMessages.seq))
      .limit(limit)
      .then((rows) => rows.reverse());
  }

  /** An answer whose job ended without it, because its worker died too often, is not running. */
  private async closeAbandoned(ownerId: string) {
    const ended = this.db
      .select({ id: jobs.id })
      .from(jobs)
      .where(inArray(jobs.status, ["succeeded", "failed", "cancelled"]));
    await this.db
      .update(chatMessages)
      .set({
        status: "failed",
        error: "This was interrupted. Try again.",
        errorCode: "interrupted",
      })
      .where(
        and(
          inArray(chatMessages.chatId, this.chatsOf(ownerId)),
          inArray(chatMessages.status, [...BUSY]),
          inArray(chatMessages.jobId, ended),
        ),
      );
  }

  /** Whoever wrote the newest answer of this chat, or is asked to. */
  async lastModel(chatId: string, ownerId: string): Promise<string | null> {
    await this.get(chatId, ownerId);
    const [last] = await this.db
      .select({ model: chatMessages.model })
      .from(chatMessages)
      .where(and(eq(chatMessages.chatId, chatId), eq(chatMessages.role, "assistant")))
      .orderBy(desc(chatMessages.seq))
      .limit(1);
    return last?.model ?? null;
  }

  /** Refuses a model that this person does not have, or a program that is not offered here. */
  private async checkModel(ownerId: string, id: string) {
    const { ai, config } = this.services;
    if (findProgram(config, id)) return;
    await ai.describe(ownerId, id);
    if (await ai.canUse(ownerId, id)) return;
    // Nobody is sent for a key while the program they linked can answer.
    if ((await ai.linkedProblem(ownerId)) !== null) return;
    const message = "This model is not connected, but Claude Code is. Pick Claude Code instead.";
    throw new AppError(422, "not_connected", message);
  }

  private chatsOf(ownerId: string) {
    return this.db.select({ id: chats.id }).from(chats).where(eq(chats.ownerId, ownerId));
  }

  /** Requests of one person wait for each other, so two at once cannot both be the first. */
  private waitForOthers(tx: Tx, ownerId: string) {
    return tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`chat:${ownerId}`}, 0))`);
  }

  private async refuseIfTooMany(tx: Tx, ownerId: string) {
    await this.waitForOthers(tx, ownerId);
    const busy = await tx.$count(
      chatMessages,
      and(
        inArray(chatMessages.chatId, this.chatsOf(ownerId)),
        inArray(chatMessages.status, [...BUSY]),
      ),
    );
    if (busy >= MAX_AT_ONCE) {
      throw new AppError(
        429,
        "too_many_answers",
        `${MAX_AT_ONCE} answers are already being written in your chats. Wait for one, or stop it.`,
      );
    }
  }

  /** The question that was sent with this id before, and its answer as it is now. */
  private async alreadySent(tx: Tx, chatId: string, ownerId: string, { id, text }: SendInput) {
    if (!id) return;
    const [question] = await tx
      .select()
      .from(chatMessages)
      .where(and(inArray(chatMessages.chatId, this.chatsOf(ownerId)), eq(chatMessages.sentId, id)));
    if (!question) return;
    const [said] = question.parts;
    if (question.chatId !== chatId || said?.type !== "text" || said.text !== text) {
      throw new AppError(409, "id_reused", "This id was already used for another message.");
    }
    const [answer] = await tx
      .select()
      .from(chatMessages)
      .where(and(eq(chatMessages.chatId, chatId), gt(chatMessages.seq, question.seq)))
      .orderBy(asc(chatMessages.seq))
      .limit(1);
    return { question, answer: answer!, isNew: false };
  }

  /** The newest price that the person was shown in this chat. */
  private async newestOffer(
    chatId: string,
    { db = this.db, plans = false }: { db?: Database["db"] | Tx; plans?: boolean } = {},
  ) {
    const wanted = plans ? '$[*].offer ? (@.kind == "plan")' : "$[*].offer";
    const [message] = await db
      .select()
      .from(chatMessages)
      .where(
        and(
          eq(chatMessages.chatId, chatId),
          sql`jsonb_path_exists(${chatMessages.parts}, ${wanted}::jsonpath)`,
        ),
      )
      .orderBy(desc(chatMessages.seq))
      .limit(1);
    const part = message?.parts.findLast(
      (p) => p.type === "tool" && p.offer && (!plans || p.offer.kind === "plan"),
    );
    return part?.type === "tool"
      ? { message: message!, partId: part.id, offer: part.offer! }
      : null;
  }

  /** The newest plan of this chat, and what the person agreed to pay for it. */
  async work(chatId: string, ownerId: string) {
    const [newest, [budget]] = await Promise.all([
      this.newestOffer(chatId, { plans: true }),
      this.db
        .select()
        .from(budgets)
        .where(
          and(
            eq(budgets.chatId, chatId),
            eq(budgets.ownerId, ownerId),
            gt(budgets.createdAt, BUDGET_LASTS),
          ),
        )
        .orderBy(desc(budgets.createdAt))
        .limit(1),
    ]);
    return { plan: newest?.offer, budget };
  }

  /**
   * The person pressed the button under a price. The limit is saved together with the message that
   * asks to go on, so one is never there without the other, and pressing twice asks once.
   */
  async agree(
    chatId: string,
    messageId: string,
    ownerId: string,
    { partId, upToUsd, model }: { partId: string; upToUsd: number; model?: string },
  ) {
    const chat = await this.get(chatId, ownerId, "edit");
    const message = await this.message(chatId, messageId, ownerId);
    const part = message.parts.find((p) => p.type === "tool" && p.id === partId);
    // They agree to the number that they saw.
    if (part?.type !== "tool" || part.offer?.upToUsd !== upToUsd) throw offerGone();
    const price = upToUsd ? `, up to $${upToUsd.toFixed(2)}` : "";
    const text = part.offer.kind === "plan" ? `Yes, make it${price}.` : `Continue${price} more.`;
    return this.send(
      chatId,
      ownerId,
      {
        text,
        model: model ?? message.model!,
        mode: "apply",
        id: yesTo(messageId, partId),
      },
      async (tx) => {
        const { budgetId, items } = await this.closeOffer(tx, chat, messageId, partId, "agreed");
        if (budgetId) {
          const [raised] = await tx
            .update(budgets)
            // From now on, so that it lasts for the rest of the work.
            .set({ limitUsd: sql`${budgets.limitUsd} + ${upToUsd}`, createdAt: new Date() })
            .where(and(eq(budgets.id, budgetId), eq(budgets.ownerId, ownerId)))
            .returning();
          if (raised) return;
        }
        const id = newId("bdg");
        await tx.insert(budgets).values({ id, ownerId, chatId, limitUsd: upToUsd, items });
      },
    );
  }

  async decline(chatId: string, messageId: string, ownerId: string, partId: string) {
    const chat = await this.get(chatId, ownerId, "edit");
    await this.db.transaction(async (tx) => {
      await this.closeOffer(tx, chat, messageId, partId, "declined");
      // That work is over, so each message has its usual limit again. An earlier plan must not pay for
      // what comes after a no.
      const mine = and(eq(budgets.chatId, chatId), eq(budgets.ownerId, ownerId));
      await tx.delete(budgets).where(mine);
    });
    return this.message(chatId, messageId, ownerId);
  }

  /** Only the newest price can be answered, and once. */
  private async closeOffer(
    tx: Tx,
    chat: Chat,
    messageId: string,
    partId: string,
    status: ChatOffer["status"],
  ): Promise<ChatOffer> {
    await tx.select({ id: chats.id }).from(chats).where(eq(chats.id, chat.id)).for("update");
    const newest = await this.newestOffer(chat.id, { db: tx });
    const isIt = newest?.message.id === messageId && newest.partId === partId;
    if (!isIt || newest.offer.status !== "open") throw offerGone();
    const { message, offer } = newest;
    // An answer that is being written saves its parts again, and would open it again.
    if (BUSY.some((s) => s === message.status)) throw stillWriting();
    const parts = message.parts.map((p) =>
      p.type === "tool" && p.id === partId ? { ...p, offer: { ...offer, status } } : p,
    );
    const [saved] = await tx
      .update(chatMessages)
      .set({ parts })
      .where(eq(chatMessages.id, messageId))
      .returning();
    await this.announce(chat, saved!, tx);
    return offer;
  }

  /** `together` is saved with the message, or not at all. It is left out when it was sent before. */
  async send(
    chatId: string,
    ownerId: string,
    input: SendInput,
    together?: (tx: Tx) => Promise<void>,
  ) {
    const chat = await this.get(chatId, ownerId, "edit");
    await this.closeAbandoned(ownerId);
    await this.checkModel(ownerId, input.model);
    const undoable = await this.services.projects.undoable(chat.projectId, ownerId);
    return this.db.transaction(async (tx) => {
      await this.waitForOthers(tx, ownerId);
      const sent = await this.alreadySent(tx, chatId, ownerId, input);
      if (sent) return sent;
      await together?.(tx);
      const [current] = await tx
        .select({ id: chatMessages.id })
        .from(chatMessages)
        .where(and(eq(chatMessages.chatId, chatId), inArray(chatMessages.status, [...BUSY])));
      if (!current) await this.refuseIfTooMany(tx, ownerId);
      const [question] = await tx
        .insert(chatMessages)
        .values({
          id: newId("msg"),
          chatId,
          role: "user",
          parts: [{ type: "text", text: input.text }],
          context: input.context ?? null,
          sentId: input.id ?? null,
        })
        .returning();
      const [answer] = await tx
        .insert(chatMessages)
        .values({
          id: newId("msg"),
          chatId,
          role: "assistant",
          status: "queued",
          model: input.model,
          mode: input.mode,
          groupId: newId("run"),
        })
        // Another answer is still being written.
        .onConflictDoNothing()
        .returning();
      if (!answer) {
        throw new AppError(409, "busy", "Wait for the current answer, or stop it first.");
      }
      await tx
        .update(chats)
        .set({
          updatedAt: new Date(),
          ...(!chat.title && { title: storable(input.text.slice(0, 80)) }),
        })
        .where(eq(chats.id, chatId));
      await this.announce(chat, question!, tx);
      return {
        question: question!,
        answer: await this.enqueue(tx, chat, answer, { undoable }),
        isNew: true,
      };
    });
  }

  /** Starts an answer over. What the first try changed is taken back first. */
  async retry(chatId: string, messageId: string, ownerId: string, model?: string) {
    const chat = await this.get(chatId, ownerId, "edit");
    const message = await this.message(chatId, messageId, ownerId);
    const [newer] = await this.db
      .select({ id: chatMessages.id })
      .from(chatMessages)
      .where(and(eq(chatMessages.chatId, chatId), sql`${chatMessages.seq} > ${message.seq}`))
      .limit(1);
    if (message.role !== "assistant" || newer) {
      throw new AppError(409, "not_last", "Only the last answer can be tried again.");
    }
    if (BUSY.some((s) => s === message.status)) throw stillWriting();
    await this.checkModel(ownerId, model ?? message.model!);
    const { projects, jobs: queue } = this.services;
    await this.closeAbandoned(ownerId);
    // Asked first, so that a refusal leaves the project alone.
    await this.db.transaction((tx) => this.refuseIfTooMany(tx, ownerId));
    await projects.takeBack(chat.projectId, ownerId, message.groupId!);
    // "Undo that" still means what it meant the first time.
    const first = message.jobId ? await queue.get(message.jobId, ownerId).catch(() => null) : null;
    const undoable =
      (first?.payload.undoable as number[] | undefined) ??
      (await projects.undoable(chat.projectId, ownerId));
    const before = (first?.payload.earlierTries as string[] | undefined) ?? [];
    const earlierTries = [...before, message.groupId!].slice(-MAX_TRIES_KNOWN);
    return this.db.transaction(async (tx) => {
      await this.refuseIfTooMany(tx, ownerId);
      const [row] = await tx
        .update(chatMessages)
        .set({
          status: "queued",
          parts: [],
          jobId: null,
          createdAt: new Date(),
          error: null,
          errorCode: null,
          // They ask for it again, so an earlier stop no longer holds.
          context: null,
          proposal: null,
          waitsFor: null,
          costUsd: null,
          durationMs: null,
          groupId: newId("run"),
          ...(model && { model }),
        })
        .where(
          and(
            eq(chatMessages.id, messageId),
            sql`${chatMessages.status} not in ('queued', 'running')`,
          ),
        )
        .returning();
      if (!row) throw stillWriting();
      return this.enqueue(tx, chat, row, { undoable, earlierTries });
    });
  }

  private async enqueue(
    tx: Tx,
    chat: Chat,
    message: ChatMessage,
    more: { undoable: number[]; earlierTries?: string[] },
  ) {
    const job = await this.services.jobs.enqueue(
      {
        type: TURN_JOB,
        ownerId: chat.ownerId,
        projectId: chat.projectId,
        payload: { chatId: chat.id, messageId: message.id, groupId: message.groupId, ...more },
        // Someone is waiting for it.
        priority: 20,
      },
      tx,
    );
    const [saved] = await tx
      .update(chatMessages)
      .set({ jobId: job.id })
      .where(eq(chatMessages.id, message.id))
      .returning();
    await this.announce(chat, saved!, tx);
    return saved!;
  }

  /**
   * The stop is saved together with the end of the spending: both, or neither. Pressed again, it
   * finishes what the first press left.
   */
  async stop(chatId: string, messageId: string, ownerId: string) {
    const chat = await this.get(chatId, ownerId);
    const message = await this.newestFrom(await this.message(chatId, messageId, ownerId));
    if (!isGoingOn(message)) return message;
    const { stopping, isWriting } = await this.beginStop(chat, message);
    // A running job closes the message itself, with what it wrote so far.
    return isWriting ? stopping : this.finishStop(chat, stopping);
  }

  /** This answer, or the one that the chat went on with by itself since the person saw this one. */
  private async newestFrom(message: ChatMessage, tx: Db | Tx = this.db): Promise<ChatMessage> {
    const { chatId, id, seq } = message;
    const [next] = await tx
      .select({ answer: chatMessages })
      .from(chatMessages)
      .where(
        and(
          eq(chatMessages.chatId, chatId),
          eq(chatMessages.role, "assistant"),
          gt(chatMessages.seq, seq),
          sql`exists (select 1 from chat_messages asked where asked.chat_id = ${chatId}
            and asked.sent_id = ${READY + id} and asked.seq < ${chatMessages.seq})`,
        ),
      )
      .orderBy(asc(chatMessages.seq))
      .limit(1);
    return next ? this.newestFrom(next.answer, tx) : message;
  }

  /**
   * From here on nothing more is paid for, and the chat does not go on by itself. `isOver`: also when
   * the answer has ended and waits for nothing. `ofJob`: only while that job writes it, because a stop
   * of one try is not for the next.
   */
  private async beginStop(
    chat: Chat,
    message: ChatMessage,
    { isOver = false, ofJob }: { isOver?: boolean; ofJob?: string } = {},
  ) {
    return this.db.transaction(async (tx) => {
      // The chat may go on at this moment. One of the two is first, and the other sees it.
      await this.waitForOthers(tx, chat.ownerId);
      const { id } = await this.newestFrom(message, tx);
      const isIt = eq(chatMessages.id, id);
      const [now] = await tx.select().from(chatMessages).where(isIt).for("update");
      if (!now) throw notFound("Message");
      const isNextTry = !!ofJob && id === message.id && now.jobId !== ofJob;
      // Somebody else has finished it.
      if (isNextTry || (!isGoingOn(now) && !isOver)) return { stopping: now, isWriting: false };
      const groups = await this.groupsOf(chat, { tx });
      const { isWriting, ...found } = await cancelOrders(this.services, tx, chat, groups, now);
      const [stopping] = await tx
        .update(chatMessages)
        .set({ waitsFor: null, context: { ...now.context, stopping: found } })
        .where(isIt)
        .returning();
      return { stopping: stopping!, isWriting };
    });
  }

  /** Says under the answer what became of the files. Whoever comes second changes nothing. */
  private async finishStop(chat: Chat, { id, context }: ChatMessage): Promise<ChatMessage> {
    const { stopping, ...others } = context ?? {};
    const text =
      stopping && (await afterStop(this.services, chat, await this.groupsOf(chat), stopping));
    const finished = await this.db.transaction(async (tx) => {
      const isIt = and(eq(chatMessages.id, id), sql`${chatMessages.context} ? 'stopping'`);
      const [now] = await tx.select().from(chatMessages).where(isIt).for("update");
      if (!now) return;
      const [saved] = await tx
        .update(chatMessages)
        .set({
          ...(BUSY.some((s) => s === now.status) && { status: "stopped" }),
          context: { ...others, stopped: true },
          ...(text && { parts: [...now.parts, { type: "text", text }] }),
        })
        .where(isIt)
        .returning();
      await this.announce(chat, saved!, tx);
      return saved!;
    });
    return finished ?? this.message(chat.id, id, chat.ownerId);
  }

  /** For an answer that is being written: what to say at its end, and what to save with it. */
  async stopWhileWriting(chat: Chat, message: ChatMessage) {
    const begun = await this.beginStop(chat, message);
    const { stopping, ...others } = begun.stopping.context!;
    const text = await afterStop(this.services, chat, await this.groupsOf(chat), stopping!);
    return { text, context: { ...others, stopped: true as const } };
  }

  /**
   * The groups of all answers, or of these, with every try. A new try gives the message a new group,
   * and what the earlier ones ordered is still being made.
   */
  async groupsOf(
    chat: Chat,
    { messageIds, tx = this.db }: { messageIds?: string[]; tx?: Db | Tx } = {},
  ): Promise<string[]> {
    const ofChat = and(
      eq(chatMessages.chatId, chat.id),
      messageIds && inArray(chatMessages.id, messageIds),
    );
    const messageId = sql`${jobs.payload} ->> 'messageId'`;
    const [answers, tries] = await Promise.all([
      tx.select({ groupId: chatMessages.groupId }).from(chatMessages).where(ofChat),
      tx
        .select({ groupId: sql<string | null>`${jobs.payload} ->> 'groupId'` })
        .from(jobs)
        .where(
          and(
            eq(jobs.projectId, chat.projectId),
            eq(jobs.type, TURN_JOB),
            sql`${jobs.payload} ->> 'chatId' = ${chat.id}`,
            messageIds && inArray(messageId, messageIds),
          ),
        ),
    ]);
    return [...new Set([...answers, ...tries].flatMap(({ groupId }) => groupId || []))];
  }

  /** The job of an answer was cancelled, also when nobody had begun it, or its worker had died. */
  async cancelled({ id, ownerId, payload, status }: Job) {
    if (status !== "cancelled") return;
    const [message] = await this.db.select().from(chatMessages).where(eq(chatMessages.jobId, id));
    if (!message) return;
    const chat = await this.get(payload.chatId as string, ownerId);
    await this.finishStop(chat, (await this.beginStop(chat, message, { ofJob: id })).stopping);
  }

  /** After an answer: what it could not do itself, because a stop can come until its job is over. */
  async answered(job: Job) {
    const { id, type, status, ownerId, payload, result, cancelRequested, askedHere } = job;
    const missing = result?.missing as string | undefined;
    if (type !== TURN_JOB || status !== "succeeded" || !(cancelRequested || missing)) return;
    const { chatId, messageId } = payload as Record<string, string>;
    const chat = await this.get(chatId!, ownerId);
    const message = await this.message(chatId!, messageId!, ownerId);
    if (!cancelRequested) {
      return actAs(null, () => this.goOnUnfinished(chat, message, missing!), askedHere);
    }
    const { stopping } = await this.beginStop(chat, message, { isOver: true, ofJob: id });
    await this.finishStop(chat, stopping);
  }

  /**
   * Whether a stop is the last word of the person on this work, before this message. A stop counts
   * however long ago it was. `goesOn` tells which of their messages takes it back.
   */
  async isStopped({ chatId, seq }: ChatMessage, goesOn: (word: ChatMessage) => boolean) {
    const earlier = and(eq(chatMessages.chatId, chatId), lt(chatMessages.seq, seq));
    const [stop] = await this.db
      .select({ seq: chatMessages.seq })
      .from(chatMessages)
      .where(
        and(
          ...[earlier, eq(chatMessages.role, "assistant")],
          or(
            eq(chatMessages.status, "stopped"),
            sql`${chatMessages.context} ?| array['stopped', 'stopping']`,
          ),
        ),
      )
      .orderBy(desc(chatMessages.seq))
      .limit(1);
    if (!stop) return false;
    const since = await this.db
      .select()
      .from(chatMessages)
      .where(and(earlier, gt(chatMessages.seq, stop.seq), eq(chatMessages.role, "user")));
    return !since.some(goesOn);
  }

  /** Whether the chat went on so often that a person has to say something first. */
  private async wentOnTooOften(chatId: string) {
    const asked = await this.db
      .select({ context: chatMessages.context })
      .from(chatMessages)
      .where(and(eq(chatMessages.chatId, chatId), eq(chatMessages.role, "user")))
      .orderBy(desc(chatMessages.seq))
      .limit(MOST_BY_ITSELF);
    return asked.length === MOST_BY_ITSELF && asked.every(({ context }) => isByItself(context));
  }

  private endWait(which: SQL | undefined, tx: Db | Tx = this.db) {
    return tx
      .update(chatMessages)
      .set({ waitsFor: null })
      .where(and(which, isNotNull(chatMessages.waitsFor)))
      .returning();
  }

  /** No chat of this person goes on by itself. What is being made for them is kept. */
  async stopWaiting(ownerId: string) {
    await this.endWait(inArray(chatMessages.chatId, this.chatsOf(ownerId)));
  }

  /**
   * Goes on with the plans whose files are finished. Called after each job of a person, because any
   * can be the last one that a chat waited for, or the one that kept its place.
   */
  async goOn(ownerId: string) {
    const waiting = await this.db
      .select({ chat: chats, message: chatMessages, job: jobs })
      .from(chatMessages)
      .innerJoin(chats, eq(chats.id, chatMessages.chatId))
      .leftJoin(jobs, eq(jobs.id, chatMessages.jobId))
      .where(and(eq(chats.ownerId, ownerId), isNotNull(chatMessages.waitsFor), isNewest));
    for (const { chat, message, job } of waiting) {
      // Whoever ended the last job, also an API key, does not ask for this answer.
      await actAs(null, () => this.goOnWith(chat, message, job), !!job?.askedHere).catch(
        async (error) => {
          if (!(error instanceof AppError)) throw error;
          // Asked again when one of the other answers ends.
          if (error.code !== "too_many_answers") await this.giveUp(chat, message, error.message);
        },
      );
    }
    await this.finishStops(ownerId);
  }

  /** Stops that a server began and did not live to finish. A worker finishes its own answer. */
  private async finishStops(ownerId: string) {
    const begun = await this.db
      .select({ chat: chats, message: chatMessages })
      .from(chatMessages)
      .innerJoin(chats, eq(chats.id, chatMessages.chatId))
      .where(and(eq(chats.ownerId, ownerId), isHalfStopped));
    for (const { chat, message } of begun) await this.finishStop(chat, message);
  }

  /** After a start, for what was finished or stopped right before the server stopped. */
  async goOnForAll() {
    const owners = await this.db
      .selectDistinct({ id: chats.ownerId })
      .from(chatMessages)
      .innerJoin(chats, eq(chats.id, chatMessages.chatId))
      .where(or(isNotNull(chatMessages.waitsFor), isHalfStopped));
    for (const { id } of owners) await this.goOn(id);
  }

  /** Only what a person agreed to goes on, while its money lasts, and with something new to use. */
  private async goOnWith(chat: Chat, message: ChatMessage, job: Job | null) {
    const { assets, spending } = this.services;
    const { ownerId } = chat;
    const files = await assets.getMany(message.waitsFor!, ownerId, { words: false });
    const kept = files.filter((file) => !file.deletedAt);
    if (kept.some(isBeingMade)) return;
    // It was stopped, but the server ended before it could say so.
    if (job?.cancelRequested) return this.answered(job);
    const ids = kept.map((file) => file.id);
    if ((await beingWritten(this.services, ownerId, ids)).length) return;
    if (!kept.some((file) => file.status === "ready")) {
      const why = 'None of it could be made. Say "go on", and I try again.';
      return this.giveUp(chat, message, why);
    }
    const { plan, budget } = await this.work(chat.id, ownerId);
    const mayGoOn = budget && plan?.status !== "open";
    // A plan that is free has no money that could run out.
    const isUsedUp = async ({ id, limitUsd }: NonNullable<typeof budget>) =>
      limitUsd > 0 && (await spending.budgetTotal(id)) >= limitUsd;
    if (!mayGoOn || (await isUsedUp(budget))) {
      return this.giveUp(chat, message, 'It is ready. Say "go on", and I use it.');
    }
    if (await this.wentOnTooOften(chat.id)) {
      const why = `It is ready. I went on ${MOST_BY_ITSELF} times without you, so I ask first. Say "go on", and I use it.`;
      return this.giveUp(chat, message, why);
    }
    const input = {
      ...{ text: "The files are ready.", model: message.model!, mode: "apply" as const },
      ...{ context: { finished: ids }, id: READY + message.id },
    };
    await this.send(chat.id, ownerId, input, async (tx) => {
      const isIt = and(eq(chatMessages.id, message.id), isNewest);
      const [still] = await this.endWait(isIt, tx);
      if (!still) throw new Ended();
      await this.announce(chat, still, tx);
    }).catch((error) => {
      // The person stopped it, or wrote something, at this moment.
      if (!(error instanceof Ended)) throw error;
    });
  }

  /** The answer ended before the plan was done, and nothing is being made that it could wait for. */
  private async goOnUnfinished(chat: Chat, message: ChatMessage, missing: string) {
    const input = {
      ...{ text: "It is not finished yet.", model: message.model!, mode: "apply" as const },
      ...{ context: { missing }, id: READY + message.id },
    };
    const goOn = async () => {
      if (!(await this.wentOnTooOften(chat.id))) return this.send(chat.id, chat.ownerId, input);
      const text = `I went on ${MOST_BY_ITSELF} times without you, so I ask first.`;
      throw new AppError(409, "too_often", text);
    };
    await goOn().catch(async (error) => {
      if (!(error instanceof AppError)) throw error;
      // The person wrote something at this moment.
      if (error.code === "busy") return;
      const { parts } = await this.message(chat.id, message.id, chat.ownerId);
      const text = `${error.message} Say "continue", and I go on with it.`;
      await this.save(chat, message.id, { parts: [...parts, { type: "text", text }] });
    });
  }

  /** From now on, nothing in the newest plan is missing: the person decides what stays. */
  async completePlan(chat: Chat) {
    const newest = await this.newestOffer(chat.id, { plans: true });
    if (newest?.offer.status !== "agreed" || newest.offer.complete) return;
    const { message, partId, offer } = newest;
    const parts = message.parts.map((p) =>
      p.type === "tool" && p.id === partId ? { ...p, offer: { ...offer, complete: true } } : p,
    );
    await this.save(chat, message.id, { parts });
  }

  private async giveUp(chat: Chat, message: ChatMessage, why: string) {
    const [ended] = await this.endWait(eq(chatMessages.id, message.id));
    if (!ended) return;
    const parts: ChatPart[] = [...ended.parts, { type: "text", text: why }];
    await this.save(chat, message.id, { parts });
  }

  /** Makes, or drops, the edits that an answer proposed. */
  async decide(chatId: string, messageId: string, ownerId: string, accept: boolean) {
    const chat = await this.get(chatId, ownerId, "edit");
    const message = await this.message(chatId, messageId, ownerId);
    const { proposal, groupId } = message;
    if (proposal?.status !== "open") throw notOpen();
    const decide = async (status: ChatProposal["status"], tx?: Tx) => {
      const [row] = await (tx ?? this.db)
        .update(chatMessages)
        .set({ proposal: { ...proposal, status } })
        .where(
          and(eq(chatMessages.id, messageId), sql`${chatMessages.proposal}->>'status' = 'open'`),
        )
        .returning();
      if (!row) throw notOpen();
      await this.announce(chat, row, tx);
      return row;
    };
    if (!accept) return decide("dismissed");
    await this.needFiles(proposal, ownerId);
    const { projects } = this.services;
    try {
      await projects.saveVersion(chat.projectId, ownerId, "Before accepted edits", true);
      await projects.commit({
        projectId: chat.projectId,
        ownerId,
        ops: proposal.ops,
        label: proposal.labels.join(", ").slice(0, 200),
        author: "agent",
        groupId: groupId!,
        baseRevision: proposal.baseRevision,
        // So two clicks cannot make the edits twice, and a crash cannot lose them.
        together: (tx) => decide("applied", tx),
      });
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      const now = await this.message(chatId, messageId, ownerId);
      if (now.proposal?.status !== "open") throw notOpen();
      throw new AppError(
        409,
        "outdated",
        "The project has changed since this was proposed, so it no longer fits. Ask for it again.",
      );
    }
    return this.message(chatId, messageId, ownerId);
  }

  /** A file made for a proposal is in no project yet, so it can be tidied away before the yes. */
  private async needFiles({ ops }: ChatProposal, ownerId: string) {
    const ids = ops.flatMap((op) => (op.type === "asset.add" ? [op.asset.id] : []));
    const files = await this.services.assets.getMany(ids, ownerId);
    const there = new Set(files.filter((file) => !file.deletedAt).map((file) => file.id));
    if (ids.every((id) => there.has(id))) return;
    const text = "A file that this needs is no longer there. Ask for it again.";
    throw new AppError(409, "outdated", text);
  }

  async save(chat: Chat, messageId: string, change: Partial<ChatMessage>, announce = true) {
    const [message] = await this.db
      .update(chatMessages)
      .set(storable(change))
      .where(eq(chatMessages.id, messageId))
      .returning();
    if (!message) throw notFound("Message");
    if (announce) await this.announce(chat, message);
    return message;
  }

  private announce(chat: Chat, message: ChatMessage, tx?: Tx) {
    return this.services.events.publish(
      {
        ownerId: chat.ownerId,
        projectId: chat.projectId,
        type: "chat.message",
        data: message,
      },
      tx,
    );
  }

  /**
   * One step of an answer, which can have a thousand. `textBefore` is how long the text above it is, so
   * a page that lost some of it can tell.
   */
  step(chat: Chat, messageId: string, parts: ChatPart[], at: number) {
    const before = parts[at - 1];
    return this.services.events.publish({
      ownerId: chat.ownerId,
      projectId: chat.projectId,
      type: "chat.step",
      data: {
        ...{ chatId: chat.id, messageId, at, part: storable(parts[at]) },
        textBefore: before?.type === "text" ? before.text.length : null,
      },
    });
  }

  /** Text as it is typed. `at` is how much came before, so a page that joins late can tell. */
  typing(chat: Chat, messageId: string, part: number, at: number, text: string) {
    return this.services.events.live({
      ownerId: chat.ownerId,
      projectId: chat.projectId,
      type: "chat.typing",
      data: { chatId: chat.id, messageId, part, at, text },
    });
  }
}
