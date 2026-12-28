/** The server's message, with dates as text. */
export interface Message {
  id: string;
  chatId: string;
  /** Grows with every message. */
  seq: number;
  /** Each try at an answer has its own. */
  groupId: string | null;
  /** Text and steps in the order they were written. */
  parts: Array<{ type: "text"; text: string } | { type: "tool"; [field: string]: unknown }>;
  status: "queued" | "running" | "done" | "stopped" | "failed";
}

export interface Typing {
  messageId: string;
  part: number;
  /** How much of this part was written before this piece. */
  at: number;
  text: string;
}

const unfinished = ({ status }: Message) => status === "running" || status === "queued";

/** An answer that ended does not start again, except as a new try. So this one was sent before. */
const isOlder = (message: Message, shown: Message) =>
  unfinished(message) && !unfinished(shown) && message.groupId === shown.groupId;

/** Puts a message in its place, or at the end when it is new. */
export const putMessage = <M extends Message>(messages: M[], message: M): M[] =>
  messages.some((m) => m.id === message.id)
    ? messages.map((m) => (m.id === message.id && !isOlder(message, m) ? message : m))
    : [...messages, message];

/**
 * Adds a piece of text that was just written. Pieces are sent once and can be lost, so one that
 * does not follow what is here gives null, and the caller loads the messages again.
 */
export function addTyping<M extends Message>(messages: M[], typing: Typing): M[] | null {
  const message = messages.find((m) => m.id === typing.messageId);
  if (!message) return null;
  // A piece that arrives after the end belongs to text that is already complete.
  if (!unfinished(message)) return messages;
  const part = message.parts[typing.part];
  if (typing.part > message.parts.length || (part && part.type !== "text")) return null;
  const text = part?.text ?? "";
  if (typing.at > text.length) return null;
  // Already here: the messages were loaded after this piece was written.
  if (typing.at + typing.text.length <= text.length) return messages;
  const parts = [...message.parts];
  parts[typing.part] = { type: "text", text: text.slice(0, typing.at) + typing.text };
  return putMessage(messages, { ...message, parts });
}

/**
 * Loaded messages, except where the screen is ahead: text is saved about once a second and typed
 * out faster than that, and messages can arrive while older ones are still loading.
 */
export function mergeLoaded<M extends Message>(loaded: M[], onScreen: M[]): M[] {
  const newest = loaded.at(-1)?.seq ?? 0;
  const merged = loaded.map((message) => {
    const live = onScreen.find((m) => m.id === message.id);
    if (!live) return message;
    if (isOlder(message, live)) return live;
    if (message.status !== "running" || live.status !== "running") return message;
    const last = message.parts.length - 1;
    const [saved, shown] = [message.parts[last], live.parts[last]];
    const ahead =
      live.parts.length === message.parts.length &&
      saved?.type === "text" &&
      shown?.type === "text" &&
      shown.text.startsWith(saved.text);
    return ahead ? { ...message, parts: live.parts } : message;
  });
  return [...merged, ...onScreen.filter((m) => m.seq > newest)];
}
