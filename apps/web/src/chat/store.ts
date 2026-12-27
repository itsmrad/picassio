import { createStore } from "zustand";
import { playback } from "../editor/playback.ts";
import type { ApiError } from "../lib/api.ts";
import { addTyping, mergeLoaded, putMessage } from "./live.ts";
import type { ChatRemote, Message } from "./server.ts";
import { type Chat, isActive, type NewTurn, type Turn } from "./types.ts";

export interface ChatState {
  chats: Chat[];
  /** null before the first message of a new conversation. */
  chatId: string | null;
  messages: Message[];
  loading: boolean;
  /** Written while an answer was in progress. Sent one by one as answers finish. */
  queue: NewTurn[];
  /** Something that did not work. A turn's own problem is on the turn. */
  error: { text: string; retry?: () => void } | null;

  open(chatId: string | null): Promise<void>;
  /** False when the message could not be sent, so that the composer keeps it. */
  send(input: NewTurn): Promise<boolean>;
  sendNext(): Promise<void>;
  unqueue(index: number): void;
  stop(turn: Turn): Promise<void>;
  retry(turn: Turn, model?: string): Promise<void>;
  /** False when it no longer fits the project. */
  decide(turn: Turn, accept: boolean): Promise<boolean>;
  remove(chatId: string): Promise<void>;
  close(): void;
}

export const isBusy = (state: Pick<ChatState, "messages">) => state.messages.some(isActive);

/** Waiting messages survive a reload of the page, on this device. */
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
  write(chatId: string | null, queue: NewTurn[]) {
    if (!chatId) return;
    try {
      if (queue.length) localStorage.setItem(this.key(chatId), JSON.stringify(queue));
      else localStorage.removeItem(this.key(chatId));
    } catch {}
  },
};

export function createChat(remote: ChatRemote) {
  return createStore<ChatState>()((set, get) => {
    let chosen = false;
    let sending = false;

    /** Runs a request and shows what went wrong. Lost connections can be tried again. */
    const attempt = async (run: () => Promise<unknown>): Promise<boolean> => {
      try {
        await run();
        set({ error: null });
        return true;
      } catch (error) {
        const { message, status } = error as ApiError;
        const again = status === 0 || status >= 500;
        set({
          error: { text: message, ...(again && { retry: () => void attempt(run) }) },
        });
        return false;
      }
    };

    const setQueue = (queue: NewTurn[]) => {
      set({ queue });
      waiting.write(get().chatId, queue);
    };

    const receive = (message: Message) => {
      const { chatId, messages } = get();
      if (message.chatId !== chatId) return;
      const before = messages.find((m) => m.id === message.id);
      set({ messages: putMessage(messages, message) });
      // After a stop or a failure the person decides what happens to what they wrote.
      if (before && isActive(before) && message.status === "done") void get().sendNext();
    };

    const reload = async () => {
      const { chatId } = get();
      if (!chatId) return;
      const loaded = await remote.messages(chatId);
      if (get().chatId !== chatId) return;
      set((s) => ({ messages: mergeLoaded(loaded, s.messages), loading: false }));
      // The answer may have finished while this page was closed or offline.
      if (loaded.at(-1)?.status === "done") void get().sendNext();
    };

    let filling = false;
    const fillGap = async () => {
      if (filling) return;
      filling = true;
      await reload().catch(() => {});
      filling = false;
    };

    const show = (chatId: string | null) => {
      chosen = true;
      set({
        chatId,
        messages: [],
        queue: (chatId && waiting.read(chatId)) || [],
        loading: chatId !== null,
        error: null,
      });
    };

    const load = async () => {
      const chats = await remote.chats();
      set({ chats });
      if (!chosen && chats[0]) show(chats[0].id);
      await reload();
      set({ loading: false });
    };

    const stopListening = remote.listen({
      message: receive,
      typing(typing) {
        const { chatId, messages } = get();
        if (typing.chatId !== chatId) return;
        const next = addTyping(messages, typing);
        if (next) set({ messages: next });
        else void fillGap();
      },
      connect: () => void attempt(load),
    });
    void attempt(load);

    const post = (input: NewTurn) =>
      attempt(async () => {
        let { chatId } = get();
        if (!chatId) {
          const chat = await remote.create();
          chatId = chat.id;
          chosen = true;
          set((s) => ({ chatId, chats: [chat, ...s.chats] }));
          waiting.write(chatId, get().queue);
        }
        const sent = await remote.send(chatId, input, playback.getState().timeMs);
        if (get().chatId === chatId) {
          // The first events of the answer can arrive before this does.
          const known = new Set(get().messages.map((m) => m.id));
          for (const message of sent) if (!known.has(message.id)) receive(message);
        }
        const now = new Date().toISOString();
        set((s) => ({
          chats: s.chats
            .map((c) =>
              c.id === chatId ? { ...c, updatedAt: now, title: c.title || input.text } : c,
            )
            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
        }));
      });

    return {
      chats: [],
      chatId: null,
      messages: [],
      loading: true,
      queue: [],
      error: null,

      async open(chatId) {
        show(chatId);
        if (chatId) await attempt(reload);
      },
      async send(input) {
        if (isBusy(get()) || sending) {
          setQueue([...get().queue, input]);
          return true;
        }
        sending = true;
        const sent = await post(input);
        sending = false;
        return sent;
      },
      async sendNext() {
        const { chatId } = get();
        if (!chatId || sending || isBusy(get())) return;
        // Read again, because another tab may have sent it.
        const [next, ...rest] = waiting.read(chatId) ?? get().queue;
        setQueue(rest);
        if (!next) return;
        const sent = await get().send(next);
        if (!sent) setQueue([next, ...get().queue]);
      },
      unqueue: (index) => setQueue(get().queue.filter((_, i) => i !== index)),
      async stop(turn) {
        await attempt(async () => receive(await remote.stop(get().chatId!, turn.id)));
      },
      async retry(turn, model) {
        await attempt(async () => receive(await remote.retry(get().chatId!, turn.id, model)));
      },
      decide: (turn, accept) =>
        attempt(async () => receive(await remote.decide(get().chatId!, turn.id, accept))),
      async remove(chatId) {
        if (!(await attempt(() => remote.remove(chatId)))) return;
        waiting.write(chatId, []);
        set((s) => ({ chats: s.chats.filter((c) => c.id !== chatId) }));
        if (get().chatId === chatId) await get().open(get().chats[0]?.id ?? null);
      },
      close: () => stopListening(),
    };
  });
}
export type ChatStore = ReturnType<typeof createChat>;
