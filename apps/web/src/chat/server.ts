import { useQuery } from "@tanstack/react-query";
import type { InferResponseType } from "hono/client";
import { api, read } from "../lib/api.ts";
import { listen } from "../lib/events.ts";
import type { Step, Typing } from "./live.ts";
import type { Attachment, NewTurn, Part, Phase, Turn } from "./types.ts";

/** The only file that knows how the server spells the chat. */

const chat = api.chats[":id"];
const message = chat.messages[":messageId"];
export type Loaded = InferResponseType<typeof chat.$get, 200>;
export type Message = Loaded["messages"][number];

interface OfferYes {
  partId: string;
  accept: true;
  upToUsd: number;
  model?: string;
}

/** What the chat needs from the server. Tests replace it. */
export interface ChatRemote {
  chats(): Promise<Array<{ id: string; title: string; updatedAt: string }>>;
  create(): Promise<{ id: string; title: string; updatedAt: string }>;
  remove(chatId: string): Promise<unknown>;
  messages(chatId: string): Promise<Message[]>;
  /** The question and the start of its answer. */
  send(chatId: string, input: NewTurn, playheadMs: number): Promise<Message[]>;
  stop(chatId: string, messageId: string): Promise<Message>;
  retry(chatId: string, messageId: string, model?: string): Promise<Message>;
  decide(chatId: string, messageId: string, accept: boolean): Promise<Message>;
  /** A yes makes the price on the button the limit. */
  answerOffer(
    chatId: string,
    messageId: string,
    answer: { partId: string; accept: false } | OfferYes,
  ): Promise<unknown>;
  listen(on: {
    message(message: Message): void;
    typing(typing: Typing & { chatId: string }): void;
    step(step: Step & { chatId: string }): void;
    /** From here on nothing is missed, but something may have been before. */
    connect(): void;
  }): () => void;
}

export const serverChat = (projectId: string): ChatRemote => ({
  chats: () => read(api.chats.$get({ query: { projectId } })),
  create: () => read(api.chats.$post({ json: { projectId } })),
  remove: (id) => read(chat.$delete({ param: { id } })),
  messages: async (id) => (await read(chat.$get({ param: { id } }))).messages,
  async send(id, { id: messageId, text, attachments, mode, model }, playheadMs) {
    const json = {
      id: messageId,
      text,
      model,
      mode: toServer[mode],
      context: toContext(attachments, playheadMs),
    };
    const { question, answer } = await read(chat.messages.$post({ param: { id }, json }));
    return [question, answer];
  },
  stop: (id, messageId) => read(message.stop.$post({ param: { id, messageId } })),
  retry: (id, messageId, model) =>
    read(message.retry.$post({ param: { id, messageId }, json: { model } })),
  decide: (id, messageId, accept) =>
    read(message.proposal.$post({ param: { id, messageId }, json: { accept } })),
  answerOffer: (id, messageId, json) =>
    read(message.offer.$post({ param: { id, messageId }, json })),
  listen: (on) =>
    listen(
      projectId,
      {
        "chat.message": (event) => on.message(event as unknown as Message),
        hello: on.connect,
        "chat.step": (event) => on.step(event as unknown as Step & { chatId: string }),
        "chat.typing": (event) => on.typing(event as unknown as Typing & { chatId: string }),
      },
      on.connect,
    ),
});

const toServer = { edit: "apply", propose: "propose" } as const;

function toContext(attachments: Attachment[], playheadMs: number) {
  const range = attachments.find((a) => a.type === "range");
  return {
    playheadMs: Math.round(playheadMs),
    clipIds: attachments.flatMap((a) => (a.type === "clips" ? a.clipIds : [])),
    assetIds: attachments.flatMap((a) => (a.type === "file" ? [a.assetId] : [])),
    ...(range && { range: { startMs: range.startMs, endMs: range.endMs } }),
  };
}

type Context = Partial<ReturnType<typeof toContext>> | null;
function fromContext(context: Context): Attachment[] {
  if (!context) return [];
  const { clipIds = [], assetIds = [], range } = context;
  return [
    ...(clipIds.length ? [{ type: "clips" as const, clipIds }] : []),
    ...(range ? [{ type: "range" as const, ...range }] : []),
    ...assetIds.map((assetId) => ({ type: "file" as const, assetId })),
  ];
}

/** Turns already made, by their answer. One that did not change is not drawn again. */
const made = new WeakMap<Message, { question: Message; turn: Turn }>();

/** Questions and answers as they are shown: together. */
export function toTurns(messages: Message[]): Turn[] {
  return messages.flatMap((answer, i) => {
    const question = messages[i - 1];
    if (answer.role !== "assistant" || question?.role !== "user") return [];
    const before = made.get(answer);
    if (before?.question === question) return [before.turn];
    const turn = toTurn(question, answer);
    made.set(answer, { question, turn });
    return [turn];
  });
}

const toTurn = (question: Message, answer: Message): Turn => ({
  id: answer.id,
  prompt: question.parts.map((p) => (p.type === "text" ? p.text : "")).join(""),
  attachments: fromContext(question.context),
  mode: answer.mode === "propose" ? "propose" : "edit",
  status: answer.status,
  parts: toParts(answer.parts),
  error: answer.error,
  errorCode: answer.errorCode,
  groupId: answer.groupId ?? "",
  proposal: answer.proposal as Turn["proposal"],
  waitsFor: answer.waitsFor ?? [],
  goesOn: question.context?.finished
    ? "The files are ready, so I go on."
    : question.context?.missing && "It is not finished, so I go on.",
  costUsd: answer.costUsd,
  onSubscription: answer.model?.startsWith("local/") ?? false,
  // Both start with one time, and a new try gives the answer its own.
  retried: answer.createdAt !== question.createdAt,
  startedAt: answer.createdAt,
  durationMs: answer.durationMs,
});

const FILMS: Record<string, Phase> = {
  film_guide: "Words",
  film_write: "Pictures",
  film_look: "Pictures",
  film_render: "Filming",
};
/** A new film begins with its guide and its lines. After that, whatever is written is its pictures. */
function phasesOf(parts: Message["parts"]) {
  const phases = new Map<string, Phase>();
  let now: Phase | undefined;
  let hasLines = false;
  for (const part of parts) {
    if (part.type === "text") continue;
    const { id, name, status } = part;
    let phase = name === "library_sound" && now ? "Sound" : FILMS[name];
    if (name === "film_write" && now === "Words" && !hasLines) {
      phase = "Words";
      hasLines = status === "done";
    } else if (name === "film_guide" && (hasLines || (now && now !== "Words"))) phase = undefined;
    if (!phase) continue;
    phases.set(id, phase);
    now = phase;
  }
  // The guide was only read to change a shot.
  if (!hasLines && now !== "Words")
    for (const [id, phase] of phases) if (phase === "Words") phases.delete(id);
  return phases;
}

/**
 * shortcut: a later success with the same tool counts as the correction, also when it was for
 * something else, until the server says which step a step repeats.
 */
function toParts(parts: Message["parts"]): Part[] {
  const worked = new Set<string>();
  const phases = phasesOf(parts);
  // From the end, so that what worked later is known.
  return parts
    .toReversed()
    .map((part): Part => {
      if (part.type === "text") return part;
      const { id, name, status, title, said, note, why, offer, file } = part;
      if (status === "done") worked.add(name);
      const corrected = status === "failed" && worked.has(name);
      const phase = phases.get(id);
      return {
        ...{ type: "step", id, status: corrected ? "corrected" : status, text: said ?? title },
        ...(phase && { phase }),
        ...(note && { note }),
        ...(why && !corrected && { why }),
        ...(offer && { offer }),
        ...(file && { file }),
      };
    })
    .toReversed();
}

export type Engine = InferResponseType<typeof api.chats.models.$get, 200>["models"][number];

/** Models that can answer. */
export function useEngines() {
  const { data } = useQuery({
    queryKey: ["chat-engines"],
    queryFn: () => read(api.chats.models.$get()),
    // A key added in another tab brings models.
    refetchOnWindowFocus: "always",
    // Somebody new installs a program or signs in, and then it works here without a reload.
    refetchInterval: ({ state: { data } }) => !!data?.models.every((m) => m.unavailable) && 5000,
  });
  return data ?? { default: undefined, defaultOutsideChat: undefined, models: [], hint: null };
}

/** Models that write texts, scripts, and translations, and which of them to start with. */
export function useWriters() {
  const { defaultOutsideChat, models } = useEngines();
  return { default: defaultOutsideChat, models: models.filter((m) => m.alsoOutsideChat) };
}
