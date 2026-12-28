import { newId } from "@picassio/core";
import { and, asc, desc, eq, gt, inArray, lt, sql } from "drizzle-orm";
import type { Right } from "../access/project.ts";
import type { Database, Tx } from "../db/client.ts";
import { type ChatContext, type ChatProposal, chatMessages, chats, jobs } from "../db/schema.ts";
import { AppError, notFound } from "../errors.ts";
import type { Services } from "../services.ts";
import { storable } from "../text.ts";
import { findProgram } from "./programs.ts";

export type Chat = typeof chats.$inferSelect;
export type ChatMessage = typeof chatMessages.$inferSelect;

export const TURN_JOB = "chat.turn";
const BUSY = ["queued", "running"] as const;
/** Answers written for one person at once, over all their chats. */
const MAX_AT_ONCE = 3;
/** Tries whose files an answer is told about. */
const MAX_TRIES_KNOWN = 20;
const notOpen = () => new AppError(409, "not_open", "There is nothing waiting for review here.");
const stillWriting = () => new AppError(409, "busy", "This answer is still being written.");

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
    await this.get(chatId, ownerId);
    const [busy] = await this.db
      .select()
      .from(chatMessages)
      .where(and(eq(chatMessages.chatId, chatId), inArray(chatMessages.status, [...BUSY])));
    if (busy) await this.stop(chatId, busy.id, ownerId);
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

  /** Refuses a model that this person does not have, or a program that is not offered here. */
  private async checkModel(ownerId: string, id: string) {
    if (!findProgram(this.services.config, id)) await this.services.ai.describe(ownerId, id);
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

  async send(chatId: string, ownerId: string, input: SendInput) {
    const chat = await this.get(chatId, ownerId, "edit");
    await this.closeAbandoned(ownerId);
    await this.checkModel(ownerId, input.model);
    const undoable = await this.services.projects.undoable(chat.projectId, ownerId);
    return this.db.transaction(async (tx) => {
      await this.waitForOthers(tx, ownerId);
      const sent = await this.alreadySent(tx, chatId, ownerId, input);
      if (sent) return sent;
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
  async retry(
    chatId: string,
    messageId: string,
    ownerId: string,
    { model, agreed }: { model?: string; agreed?: boolean } = {},
  ) {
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
    if (model) await this.checkModel(ownerId, model);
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
          proposal: null,
          costUsd: null,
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
      return this.enqueue(tx, chat, row, { undoable, earlierTries, agreed });
    });
  }

  private async enqueue(
    tx: Tx,
    chat: Chat,
    message: ChatMessage,
    more: { undoable: number[]; earlierTries?: string[]; agreed?: boolean },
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

  async stop(chatId: string, messageId: string, ownerId: string) {
    const chat = await this.get(chatId, ownerId);
    const message = await this.message(chatId, messageId, ownerId);
    if (message.jobId) {
      const job = await this.services.jobs.cancel(message.jobId, ownerId).catch((error) => {
        if (error instanceof AppError && error.code === "finished") return null;
        throw error;
      });
      // A running job closes the message itself, with what it wrote so far.
      if (job?.status === "running") return message;
    }
    const [stopped] = await this.db
      .update(chatMessages)
      .set({ status: "stopped" })
      // It may have finished since it was read.
      .where(and(eq(chatMessages.id, messageId), inArray(chatMessages.status, [...BUSY])))
      .returning();
    if (!stopped) return this.message(chatId, messageId, ownerId);
    await this.announce(chat, stopped);
    return stopped;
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
