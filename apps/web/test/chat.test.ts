import { emptyProject } from "@picassio/core";
import { afterEach, expect, test, vi } from "vitest";
import { addTyping, mergeLoaded } from "../src/chat/live.ts";
import { type ChatRemote, type Message, toTurns } from "../src/chat/server.ts";
import { createChat } from "../src/chat/store.ts";
import { suggestions } from "../src/chat/suggestions.ts";
import type { NewTurn } from "../src/chat/types.ts";
import { clock, dollars, readClock } from "../src/chat/words.ts";

afterEach(() => vi.unstubAllGlobals());

const message = (more: Partial<Message> & Pick<Message, "id">): Message => ({
  chatId: "cht_1",
  seq: 1,
  role: "assistant",
  parts: [],
  status: "running",
  error: null,
  errorCode: null,
  context: null,
  model: "m",
  mode: "apply",
  jobId: null,
  groupId: "run_1",
  proposal: null,
  costUsd: null,
  durationMs: null,
  createdAt: "2026-12-27T20:00:00.000Z",
  ...more,
});
const text = (value: string) => ({ type: "text" as const, text: value });
const ask = (words: string): NewTurn => ({
  text: words,
  attachments: [],
  mode: "edit",
  model: "m",
});

test("typed text is added once, and a lost piece asks for the messages again", () => {
  const typing = (at: number, piece: string, part = 0) => ({
    messageId: "a",
    part,
    at,
    text: piece,
  });
  const start = [message({ id: "a" })];
  const hello = addTyping(start, typing(0, "Hello"))!;
  expect(hello[0]!.parts).toEqual([text("Hello")]);
  expect(addTyping(hello, typing(5, " there"))![0]!.parts).toEqual([text("Hello there")]);
  expect(addTyping(hello, typing(0, "Hell"))).toBe(hello);
  expect(addTyping(hello, typing(9, "lost before"))).toBeNull();
  expect(addTyping(hello, typing(0, "skipped a part", 2))).toBeNull();
  const done = [message({ id: "a", status: "done", parts: [text("Hi")] })];
  expect(addTyping(done, typing(2, " late"))).toBe(done);
});

test("loading while text is typed does not take back what is on screen", () => {
  const saved = message({ id: "a", parts: [text("Hel")] });
  const shown = message({ id: "a", parts: [text("Hello")] });
  expect(mergeLoaded([saved], [shown])[0]!.parts).toEqual([text("Hello")]);
  const done = message({ id: "a", status: "done", parts: [text("Hello there")] });
  expect(mergeLoaded([done], [shown])).toEqual([done]);
});

test("a turn is a question with its answer, and steps show the line written for people", () => {
  const tool = { type: "tool" as const, name: "x", status: "done" as const };
  const [turn] = toTurns([
    message({
      id: "q",
      role: "user",
      parts: [text("Cut it")],
      context: { clipIds: ["clip_a"], range: { startMs: 0, endMs: 10 }, playheadMs: 5 },
    }),
    message({
      id: "a",
      parts: [
        { ...tool, id: "1", title: "Read the project", summary: "Tracks: main" },
        { ...tool, id: "2", title: "Cutting", summary: "aaa: -1.4", said: "Cut 0:01 to 0:02.4" },
      ],
    }),
  ]);
  expect(turn).toMatchObject({
    id: "a",
    prompt: "Cut it",
    mode: "edit",
    attachments: [
      { type: "clips", clipIds: ["clip_a"] },
      { type: "range", startMs: 0, endMs: 10 },
    ],
    parts: [{ text: "Read the project" }, { text: "Cut 0:01 to 0:02.4" }],
  });
});

/** A server that keeps messages in memory. `finish` ends the newest answer. */
function fakeServer() {
  let on!: Parameters<ChatRemote["listen"]>[0];
  const messages: Message[] = [];
  const chat = { id: "cht_1", title: "", updatedAt: "2026-12-27T20:00:00.000Z" };
  const chats: (typeof chat)[] = [];
  const change = (id: string, more: Partial<Message>) => {
    const i = messages.findIndex((m) => m.id === id);
    messages[i] = { ...messages[i]!, ...more };
    return messages[i]!;
  };
  const remote: ChatRemote = {
    chats: async () => chats,
    create: async () => {
      chats.push(chat);
      return chat;
    },
    remove: async () => {},
    messages: async () => [...messages],
    async send(_, input) {
      const n = messages.length;
      const question = message({
        id: `m${n}`,
        role: "user",
        status: "done",
        parts: [text(input.text)],
      });
      const answer = message({ id: `m${n + 1}`, status: "queued" });
      messages.push(question, answer);
      return [question, answer];
    },
    stop: async (_, id) => change(id, { status: "stopped" }),
    retry: async (_, id) => change(id, { status: "queued" }),
    decide: async (_, id) => change(id, {}),
    listen(handlers) {
      on = handlers;
      return () => {};
    },
  };
  return {
    remote,
    messages,
    connect: () => on.connect(),
    finish: (status: Message["status"] = "done") =>
      on.message(change(messages.at(-1)!.id, { status })),
    asked: () => messages.filter((m) => m.role === "user").map((m) => toWords(m)),
  };
}
const toWords = (m: Message) => m.parts.map((p) => (p.type === "text" ? p.text : "")).join("");
const settled = () => new Promise((done) => setTimeout(done, 0));

function memoryStorage() {
  const kept = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => kept.set(key, value),
    removeItem: (key: string) => kept.delete(key),
  });
}

test("messages written during an answer wait, and go one by one", async () => {
  memoryStorage();
  const server = fakeServer();
  const chat = createChat(server.remote);
  await settled();
  for (const words of ["one", "two", "three"]) await chat.getState().send(ask(words));
  expect(server.asked()).toEqual(["one"]);
  expect(chat.getState().queue.map((q) => q.text)).toEqual(["two", "three"]);
  server.finish();
  await settled();
  expect(server.asked()).toEqual(["one", "two"]);
  expect(chat.getState().queue.map((q) => q.text)).toEqual(["three"]);
});

test("a waiting message is kept after a stop, and survives a reload", async () => {
  memoryStorage();
  const server = fakeServer();
  const chat = createChat(server.remote);
  await settled();
  await chat.getState().send(ask("one"));
  await chat.getState().send(ask("two"));
  server.finish("stopped");
  await settled();
  expect(server.asked()).toEqual(["one"]);

  const reloaded = createChat(server.remote);
  await settled();
  expect(reloaded.getState().queue.map((q) => q.text)).toEqual(["two"]);
  await reloaded.getState().sendNext();
  expect(server.asked()).toEqual(["one", "two"]);
  expect(reloaded.getState().queue).toEqual([]);
});

test("an answer that ended while offline is shown after the reconnect", async () => {
  memoryStorage();
  const server = fakeServer();
  const chat = createChat(server.remote);
  await settled();
  await chat.getState().send(ask("one"));
  Object.assign(server.messages.at(-1)!, { status: "done", parts: [text("Done.")] });
  server.connect();
  await settled();
  expect(chat.getState().messages.at(-1)).toMatchObject({ status: "done", parts: [text("Done.")] });
});

test("a refused message is not lost, and says why", async () => {
  memoryStorage();
  const server = fakeServer();
  const refuse = Object.assign(new Error("Your limit is used up."), { status: 402 });
  server.remote.send = () => Promise.reject(refuse);
  const chat = createChat(server.remote);
  await settled();
  expect(await chat.getState().send(ask("one"))).toBe(false);
  expect(chat.getState().error).toEqual({ text: "Your limit is used up." });
});

test("times and costs read like people write them", () => {
  expect([0, 65_200, 60_000].map(clock)).toEqual(["0:00", "1:05.2", "1:00"]);
  expect(["1:05.2", "12.5", "soon"].map(readClock)).toEqual([65_200, 12_500, null]);
  expect([0, 0.0004, 0.012, 1.5].map(dollars)).toEqual(["$0", "under $0.001", "$0.012", "$1.50"]);
});

test("an empty project gets no suggestions that need footage", () => {
  expect(suggestions(emptyProject())).toEqual([]);
});
