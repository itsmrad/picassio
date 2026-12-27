/** The server's message, with dates as text. */
export interface Message {
  id: string;
  chatId: string;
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

/** Puts a message in its place, or at the end when it is new. */
export const putMessage = <M extends Message>(messages: M[], message: M): M[] =>
  messages.some((m) => m.id === message.id)
    ? messages.map((m) => (m.id === message.id ? message : m))
    : [...messages, message];

/**
 * Adds a piece of text that was just written. Pieces are sent once and can be lost, so one that
 * does not follow what is here gives null, and the caller loads the messages again.
 */
export function addTyping<M extends Message>(messages: M[], typing: Typing): M[] | null {
  const message = messages.find((m) => m.id === typing.messageId);
  if (!message) return null;
  // A piece that arrives after the end belongs to text that is already complete.
  if (message.status !== "running" && message.status !== "queued") return messages;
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
 * Loaded messages, except where the screen is ahead: text is saved about once a second, and typed
 * out faster than that.
 */
export function mergeLoaded<M extends Message>(loaded: M[], onScreen: M[]): M[] {
  return loaded.map((message) => {
    const live = onScreen.find((m) => m.id === message.id);
    if (!live || message.status !== "running" || live.status !== "running") return message;
    const last = message.parts.length - 1;
    const [saved, shown] = [message.parts[last], live.parts[last]];
    const ahead =
      live.parts.length === message.parts.length &&
      saved?.type === "text" &&
      shown?.type === "text" &&
      shown.text.startsWith(saved.text);
    return ahead ? { ...message, parts: live.parts } : message;
  });
}
