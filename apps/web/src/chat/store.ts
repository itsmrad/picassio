import { newId } from "@picassio/core";
import { createStore } from "zustand";
import { playback } from "../editor/playback.ts";
import type { ApiError } from "../lib/api.ts";
import {
  addStep,
  addTyping,
  mergeLoaded,
  putMessage,
  type Step as SentStep,
  type Typing,
} from "./live.ts";
import type { ChatRemote, Message } from "./server.ts";
import {
  type Attachment,
  type Chat,
  isActive,
  type NewTurn,
  type Step,
  type Turn,
} from "./types.ts";

/** The server gives no more than this at once. */
const NEWEST = 200;
/** Text arrives faster than anyone reads. Drawing it this often keeps the page quick. */
const DRAW_EVERY_MS = 50;

/** A message before it is sent. */
export type Request = Omit<NewTurn, "id">;

/** What is being written, and the files and times added to it. */
export interface Draft {
  text: string;
  added: Attachment[];
}

export interface ChatState {
  chats: Chat[];
  /** null before the first message of a new conversation. */
  chatId: string | null;
  messages: Message[];
  /** Whether the chat began before the first of `messages`. */
  older: boolean;
  loading: boolean;
  draft: Draft;
  /** Written while an answer was in progress. Sent one by one as answers finish. */
  queue: NewTurn[];
  /** Something that did not work. A turn's own problem is on the turn. */
  error: { text: string; retry?: () => void } | null;

  open(chatId: string | null): Promise<void>;
  write(change: Partial<Draft>): void;
  /** Sends what is being written. It stays in the box until the server has it. */
  sendDraft(request: Request): Promise<boolean>;
  /**
   * False when the message could not be sent. Sending the same words again is safe. When only the
   * reply was lost, `onArrived` is called once the chat shows the message.
   */
  send(request: Request, onArrived?: () => void): Promise<boolean>;
  sendNext(): Promise<void>;
  unqueue(id: string): Promise<void>;
  stop(turn: Turn): Promise<void>;
  retry(turn: Turn, model?: string): Promise<void>;
  /** False when it no longer fits the project. */
  decide(turn: Turn, accept: boolean): Promise<boolean>;
  answerOffer(turn: Turn, step: Step, accept: boolean, model?: string): Promise<boolean>;
  remove(chatId: string): Promise<void>;
  close(): void;
}

export const isBusy = (state: Pick<ChatState, "messages">) => state.messages.some(isActive);

/** Waiting messages survive a reload of the page, on this device. Every tab has the same ones. */
const waiting = {
  key: (chatId: string) => `picassio.chat.queue.${chatId}`,
  /** null in a browser that keeps nothing, such as some private windows. */
  read(chatId: string): NewTurn[] | null {
    try {
      return JSON.parse(localStorage.getItem(this.key(chatId)) ?? "[]");
    } catch {
      return null;
    }
  },
  write(chatId: string, queue: NewTurn[]) {
    try {
      if (queue.length) localStorage.setItem(this.key(chatId), JSON.stringify(queue));
      else localStorage.removeItem(this.key(chatId));
    } catch {}
  },
};

/** The text being written in each chat survives a reload too, in its own tab. */
const drafts = {
  key: (id: string) => `picassio.chat.draft.${id}`,
  read(id: string): string {
    try {
      return sessionStorage.getItem(this.key(id)) ?? "";
    } catch {
      return "";
    }
  },
  write(id: string, text: string) {
    try {
      if (text) sessionStorage.setItem(this.key(id), text);
      else sessionStorage.removeItem(this.key(id));
    } catch {}
  },
};

/** On its way, or sent without a reply: the server may have it already. */
interface Unanswered extends NewTurn {
  chatId: string | null;
  fromDraft: boolean;
  onArrived?(): void;
}

/** Their ids survive a reload, so the same words are not sent and paid for twice. */
const unansweredIn = {
  key: (projectId: string) => `picassio.chat.unanswered.${projectId}`,
  read(projectId: string): Unanswered[] {
    try {
      return JSON.parse(sessionStorage.getItem(this.key(projectId)) ?? "[]");
    } catch {
      return [];
    }
  },
  write(projectId: string, all: Unanswered[]) {
    try {
      if (all.length) sessionStorage.setItem(this.key(projectId), JSON.stringify(all));
      else sessionStorage.removeItem(this.key(projectId));
    } catch {}
  },
};

/** One tab at a time. A page without a secure address has no locks: there the ids still help. */
const alone = async <T>(name: string, run: () => Promise<T>): Promise<T> =>
  navigator.locks ? navigator.locks.request(name, run) : run();

export function createChat(remote: ChatRemote, projectId: string) {
  return createStore<ChatState>()((set, get) => {
    /** Whether `chatId` is decided. Until the list is here, null does not mean a new chat. */
    let chosen = false;
    let sending = false;
    let unanswered = unansweredIn.read(projectId);
    const setUnanswered = (all: Unanswered[]) => {
      unanswered = all;
      unansweredIn.write(projectId, all);
    };

    /** Runs a request and shows what went wrong. Lost connections can be tried again. */
    const attempt = async (run: () => Promise<unknown>, canRetry = true): Promise<boolean> => {
      try {
        await run();
        set({ error: null });
        return true;
      } catch (error) {
        const { message, status } = error as ApiError;
        const again = canRetry && (status === 0 || status >= 500);
        set({
          error: { text: message, ...(again && { retry: () => void attempt(run) }) },
        });
        return false;
      }
    };

    const changeQueue = async (change: (queue: NewTurn[]) => NewTurn[]) => {
      const { chatId } = get();
      if (!chatId) return set((s) => ({ queue: change(s.queue) }));
      await alone(`picassio.chat.queue.${chatId}`, async () => {
        const queue = change(waiting.read(chatId) ?? get().queue);
        waiting.write(chatId, queue);
        if (get().chatId === chatId) set({ queue });
      });
    };

    const write = (change: Partial<Draft>) => {
      const draft = { ...get().draft, ...change };
      set({ draft });
      if (chosen) drafts.write(get().chatId ?? projectId, draft.text);
    };

    /** Takes what was sent out of the box, and leaves what was written since. */
    const clearDraft = ({ text, attachments }: Request, chatId: string | null) => {
      if (get().chatId !== chatId) return drafts.write(chatId ?? projectId, "");
      const draft = get().draft;
      const written = draft.text.trimStart();
      write({
        ...(written.startsWith(text) && { text: written.slice(text.length).trimStart() }),
        added: draft.added.filter((a) => !attachments.includes(a)),
      });
    };

    const settle = (message: Unanswered) => {
      setUnanswered(unanswered.filter((u) => u.id !== message.id));
      if (message.fromDraft) clearDraft(message, message.chatId);
      message.onArrived?.();
    };

    /** The server has them, whether or not its reply came through. */
    const arrived = () => {
      const { chatId, messages, queue } = get();
      const has = (id: string) => messages.some((m) => m.sentId === id);
      const here = unanswered.filter((u) => u.chatId === chatId && has(u.id));
      here.forEach(settle);
      if (here.length) set({ error: null });
      if (queue.some((q) => has(q.id))) void changeQueue((all) => all.filter((q) => !has(q.id)));
    };

    const receive = (message: Message) => {
      const { chatId, messages } = get();
      if (message.chatId !== chatId) return;
      const before = messages.find((m) => m.id === message.id);
      set({ messages: putMessage(messages, message) });
      arrived();
      // After a stop or a failure the person decides what happens to what they wrote.
      if (before && isActive(before) && message.status === "done") void get().sendNext();
    };

    const refresh = async () => {
      const { chatId } = get();
      if (!chatId) return;
      const loaded = await remote.messages(chatId);
      if (get().chatId !== chatId) return;
      set((s) => ({
        messages: mergeLoaded(loaded, s.messages),
        older: loaded.length >= NEWEST,
        loading: false,
      }));
      arrived();
    };

    /** The answer may have finished while this page was closed or offline, or a message was queued. */
    const goOn = () => {
      if (get().messages.at(-1)?.status === "done") void get().sendNext();
    };

    const reload = async () => {
      await refresh();
      goOn();
    };

    let filling = false;
    const fillGap = async () => {
      if (filling) return;
      filling = true;
      await reload().catch(() => {});
      filling = false;
    };

    let typed: Array<Typing & { chatId: string }> = [];
    let drawing: ReturnType<typeof setTimeout> | undefined;
    const drawTyped = () => {
      drawing = undefined;
      const { chatId, messages } = get();
      let next: Message[] | null = messages;
      for (const piece of typed) if (next && piece.chatId === chatId) next = addTyping(next, piece);
      typed = [];
      if (!next) void fillGap();
      else if (next !== messages) set({ messages: next });
    };

    const addArrived = (step: SentStep & { chatId: string }) => {
      if (step.chatId !== get().chatId) return;
      // What was typed before it comes first.
      clearTimeout(drawing);
      drawTyped();
      const { messages } = get();
      const next = addStep(messages, step);
      if (!next) void fillGap();
      else if (next !== messages) set({ messages: next });
    };

    const show = (chatId: string | null) => {
      chosen = true;
      set({
        chatId,
        messages: [],
        older: false,
        draft: { text: drafts.read(chatId ?? projectId), added: [] },
        queue: (chatId && waiting.read(chatId)) || [],
        loading: chatId !== null,
        error: null,
      });
    };

    let changes = 0;
    const changeChats = (change: (chats: Chat[]) => Chat[]) => {
      changes++;
      set((s) => ({ chats: change(s.chats) }));
    };
    /** Asks again when the list changed here meanwhile: the answer may be from before that. */
    const loadChats = async (): Promise<Chat[]> => {
      const before = changes;
      const chats = await remote.chats();
      if (before !== changes) return loadChats();
      set({ chats });
      return chats;
    };

    const load = async () => {
      const chats = await loadChats();
      if (!chosen) {
        const early = get().draft;
        show(chats[0]?.id ?? null);
        if (early.text || early.added.length) write(early);
      }
      await reload();
      set({ loading: false });
    };

    const stopListening = remote.listen({
      message: receive,
      typing(piece) {
        typed.push(piece);
        drawing ??= setTimeout(drawTyped, DRAW_EVERY_MS);
      },
      step: addArrived,
      connect: () => void attempt(load),
    });
    const onStorage = ({ key }: StorageEvent) => {
      const { chatId } = get();
      if (chatId && key === waiting.key(chatId)) set({ queue: waiting.read(chatId) ?? [] });
    };
    globalThis.addEventListener?.("storage", onStorage);
    void attempt(load);

    const deliver = async (input: NewTurn) => {
      let { chatId } = get();
      if (!chatId) {
        const chat = await remote.create();
        chatId = chat.id;
        const started = chatId;
        setUnanswered(unanswered.map((u) => (u.id === input.id ? { ...u, chatId: started } : u)));
        // What was written for a new chat belongs to this one now, also when sending fails.
        drafts.write(projectId, "");
        drafts.write(chatId, get().draft.text);
        waiting.write(chatId, get().queue);
        set({ chatId });
        changeChats((chats) => [chat, ...chats.filter((c) => c.id !== chat.id)]);
      }
      const sent = await remote.send(chatId, input, playback.getState().timeMs);
      if (get().chatId === chatId) {
        // The first events of the answer can arrive before this does.
        const known = new Set(get().messages.map((m) => m.id));
        for (const message of sent) if (!known.has(message.id)) receive(message);
      }
      const now = new Date().toISOString();
      changeChats((chats) =>
        chats
          .map((c) =>
            c.id === chatId ? { ...c, updatedAt: now, title: c.title || input.text } : c,
          )
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
      );
    };

    const send = async (request: Request, fromDraft: boolean, onArrived?: () => void) => {
      if (!chosen && !(await attempt(load, false))) return false;
      const { chatId } = get();
      const before = unanswered.find((u) => u.text === request.text && u.chatId === chatId);
      const input = { ...request, id: before?.id ?? newId("msg") };
      const others = unanswered.filter((u) => u !== before);
      if (isBusy(get()) || sending) {
        setUnanswered(others);
        await changeQueue((queue) => [...queue, input]);
        if (fromDraft) clearDraft(input, chatId);
        goOn();
        return true;
      }
      sending = true;
      setUnanswered([...others, { ...input, chatId, fromDraft, onArrived }]);
      const sent = await attempt(() => deliver(input), false);
      sending = false;
      const left = unanswered.find((u) => u.id === input.id);
      if (sent && left) settle(left);
      // The reply was lost, but the message is in the chat.
      if (!sent && !left) set({ error: null });
      return sent || !left;
    };

    return {
      chats: [],
      chatId: null,
      messages: [],
      older: false,
      loading: true,
      draft: { text: "", added: [] },
      queue: [],
      error: null,

      async open(chatId) {
        show(chatId);
        if (chatId) await attempt(reload);
      },
      write,
      sendDraft: (request) => send(request, true),
      send: (request, onArrived) => send(request, false, onArrived),
      async sendNext() {
        const { chatId, queue } = get();
        const queued = () => (chatId && waiting.read(chatId)) || get().queue;
        if (!chatId || sending || isBusy(get()) || !(queue.length || queued().length)) return;
        sending = true;
        await alone(`picassio.chat.send.${chatId}`, () =>
          attempt(async () => {
            // Another tab may have just sent it.
            await refresh();
            const next = queued()[0];
            if (get().chatId !== chatId || isBusy(get())) return;
            if (!next) return set({ queue: [] });
            await deliver(next);
            await changeQueue((all) => all.filter((q) => q.id !== next.id));
          }, false),
        );
        sending = false;
      },
      unqueue: (id) => changeQueue((queue) => queue.filter((q) => q.id !== id)),
      async stop(turn) {
        await attempt(async () => receive(await remote.stop(get().chatId!, turn.id)));
      },
      async retry(turn, model) {
        await attempt(async () => receive(await remote.retry(get().chatId!, turn.id, model)));
      },
      decide: (turn, accept) =>
        attempt(async () => receive(await remote.decide(get().chatId!, turn.id, accept))),
      answerOffer: (turn, { id: partId, offer }, accept, model) =>
        attempt(async () => {
          const { upToUsd } = offer!;
          const answer = accept ? { accept, upToUsd, model } : { accept };
          await remote.answerOffer(get().chatId!, turn.id, { partId, ...answer });
          await reload();
        }),
      async remove(chatId) {
        if (!(await attempt(() => remote.remove(chatId)))) return;
        waiting.write(chatId, []);
        drafts.write(chatId, "");
        setUnanswered(unanswered.filter((u) => u.chatId !== chatId));
        changeChats((chats) => chats.filter((c) => c.id !== chatId));
        if (get().chatId === chatId) await get().open(get().chats[0]?.id ?? null);
      },
      close() {
        stopListening();
        clearTimeout(drawing);
        globalThis.removeEventListener?.("storage", onStorage);
      },
    };
  });
}
export type ChatStore = ReturnType<typeof createChat>;
