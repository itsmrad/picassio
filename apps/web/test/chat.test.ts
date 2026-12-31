import { emptyProject } from "@picassio/core";
import { afterEach, expect, test, vi } from "vitest";
import { addStep, addTyping, mergeLoaded, putMessage } from "../src/chat/live.ts";
import { type ChatRemote, type Message, toTurns } from "../src/chat/server.ts";
import { createChat, type Request } from "../src/chat/store.ts";
import { suggestions } from "../src/chat/suggestions.ts";
import { beingMade, clock, dollars, readClock, tooLong, tooMany } from "../src/chat/words.ts";
import { timecode } from "../src/timeline/view.ts";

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
  waitsFor: null,
  costUsd: null,
  durationMs: null,
  sentId: null,
  createdAt: "2026-12-27T20:00:00.000Z",
  ...more,
});
const text = (value: string) => ({ type: "text" as const, text: value });
const ask = (words: string): Request => ({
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

test("a step takes its place, and a lost one asks for the messages again", () => {
  const tool = (status: string) => ({ type: "tool" as const, id: "t", status });
  const step = (at: number, part: ReturnType<typeof tool>, textBefore: number | null = null) => ({
    ...{ messageId: "a", at, part, textBefore },
  });
  const start = [message({ id: "a", parts: [text("Hello")] })];
  const begun = addStep(start, step(1, tool("running"), 5))!;
  expect(begun[0]!.parts).toEqual([text("Hello"), tool("running")]);
  expect(addStep(begun, step(1, tool("done"), 5))![0]!.parts[1]).toEqual(tool("done"));
  expect(addStep(start, step(1, tool("running"), 9))).toBeNull();
  expect(addStep(start, step(2, tool("running")))).toBeNull();
  const done = [message({ id: "a", status: "done", parts: [text("Hi")] })];
  expect(addStep(done, step(0, tool("done")))).toBe(done);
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
        { ...tool, id: "3", name: "y", status: "failed", title: "Making", why: "Add a key." },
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
    parts: [
      { text: "Read the project" },
      { text: "Making", status: "failed", why: "Add a key." },
      { text: "Cut 0:01 to 0:02.4" },
    ],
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
      const first = messages.findIndex((m) => m.sentId === input.id);
      if (first >= 0) return messages.slice(first, first + 2);
      const n = messages.length;
      const question = message({
        id: `m${n}`,
        seq: n + 1,
        sentId: input.id,
        role: "user",
        status: "done",
        parts: [text(input.text)],
      });
      const answer = message({ id: `m${n + 1}`, seq: n + 2, status: "queued" });
      messages.push(question, answer);
      return [question, answer];
    },
    stop: async (_, id) => change(id, { status: "stopped" }),
    retry: async (_, id) => change(id, { status: "queued" }),
    decide: async (_, id) => change(id, {}),
    answerOffer: async () => {},
    listen(handlers) {
      on = handlers;
      return () => {};
    },
  };
  return {
    remote,
    messages,
    connect: () => on.connect(),
    say: (id: string, more: Partial<Message> = {}) => on.message(change(id, more)),
    finish: (status: Message["status"] = "done") =>
      on.message(change(messages.at(-1)!.id, { status })),
    asked: () => messages.filter((m) => m.role === "user").map((m) => toWords(m)),
  };
}
const toWords = (m: Message) => m.parts.map((p) => (p.type === "text" ? p.text : "")).join("");
/** Long enough for locks, which are not given at once. */
const settled = () => new Promise((done) => setTimeout(done, 20));
const offline = () => Object.assign(new Error("Can't reach the server."), { status: 0 });

function memoryStorage() {
  for (const name of ["localStorage", "sessionStorage"]) {
    const kept = new Map<string, string>();
    vi.stubGlobal(name, {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => kept.set(key, value),
      removeItem: (key: string) => kept.delete(key),
    });
  }
}

test("messages written during an answer wait, and go one by one", async () => {
  memoryStorage();
  const server = fakeServer();
  const chat = createChat(server.remote, "prj_1");
  await settled();
  for (const words of ["one", "two", "three"]) await chat.getState().send(ask(words));
  expect(server.asked()).toEqual(["one"]);
  expect(chat.getState().queue.map((q) => q.text)).toEqual(["two", "three"]);
  server.finish();
  await settled();
  expect(server.asked()).toEqual(["one", "two"]);
  expect(chat.getState().queue.map((q) => q.text)).toEqual(["three"]);
});

test("a message written just as the answer ends is sent, and does not stay behind", async () => {
  memoryStorage();
  const server = fakeServer();
  const chat = createChat(server.remote, "prj_1");
  await settled();
  await chat.getState().send(ask("one"));
  let ended = false;
  const request = async (_: string, run: () => Promise<unknown>) => {
    if (!ended) server.finish();
    ended = true;
    return run();
  };
  vi.stubGlobal("navigator", { locks: { request } });
  await chat.getState().send(ask("two"));
  await settled();
  expect(server.asked()).toEqual(["one", "two"]);
  expect(chat.getState().queue).toEqual([]);
});

test("a waiting message is kept after a stop, and survives a reload", async () => {
  memoryStorage();
  const server = fakeServer();
  const chat = createChat(server.remote, "prj_1");
  await settled();
  await chat.getState().send(ask("one"));
  await chat.getState().send(ask("two"));
  server.finish("stopped");
  await settled();
  expect(server.asked()).toEqual(["one"]);

  const reloaded = createChat(server.remote, "prj_1");
  await settled();
  expect(reloaded.getState().queue.map((q) => q.text)).toEqual(["two"]);
  await reloaded.getState().sendNext();
  expect(server.asked()).toEqual(["one", "two"]);
  expect(reloaded.getState().queue).toEqual([]);
});

test("an answer that ended while offline is shown after the reconnect", async () => {
  memoryStorage();
  const server = fakeServer();
  const chat = createChat(server.remote, "prj_1");
  await settled();
  await chat.getState().send(ask("one"));
  Object.assign(server.messages.at(-1)!, { status: "done", parts: [text("Done.")] });
  server.connect();
  await settled();
  expect(chat.getState().messages.at(-1)).toMatchObject({ status: "done", parts: [text("Done.")] });
});

test("a chat started before the list of chats arrives stays in the list", async () => {
  memoryStorage();
  const server = fakeServer();
  const { chats } = server.remote;
  let asked = 0;
  let arrive = () => {};
  server.remote.chats = async () => {
    const now = [...(await chats())];
    if (!asked++) await new Promise<void>((done) => (arrive = done));
    return now;
  };
  const chat = createChat(server.remote, "prj_1");
  await chat.getState().send(ask("one"));
  arrive();
  await settled();
  expect(chat.getState().chats).toMatchObject([{ id: "cht_1" }]);
});

test("a refused message is not lost, and says why", async () => {
  memoryStorage();
  const server = fakeServer();
  const refuse = Object.assign(new Error("Your limit is used up."), { status: 402 });
  server.remote.send = () => Promise.reject(refuse);
  const chat = createChat(server.remote, "prj_1");
  await settled();
  expect(await chat.getState().send(ask("one"))).toBe(false);
  expect(chat.getState().error).toEqual({ text: "Your limit is used up." });
});

test("two tabs keep each other's waiting messages, and send each of them once", async () => {
  memoryStorage();
  const server = fakeServer();
  const a = createChat(server.remote, "prj_1");
  await settled();
  await a.getState().send(ask("one"));
  const b = createChat({ ...server.remote, listen: () => () => {} }, "prj_1");
  await settled();
  await a.getState().send(ask("from a"));
  await b.getState().send(ask("from b"));
  Object.assign(server.messages.at(-1)!, { status: "done" });
  // Both tabs hear that the answer ended.
  await Promise.all([a, b].map((tab) => tab.getState().open("cht_1")));
  await settled();
  expect(server.asked()).toEqual(["one", "from a"]);
  Object.assign(server.messages.at(-1)!, { status: "done" });
  await Promise.all([a, b].map((tab) => tab.getState().open("cht_1")));
  await settled();
  expect(server.asked()).toEqual(["one", "from a", "from b"]);
});

test("a message whose reply was lost is sent once, and then leaves the box", async () => {
  memoryStorage();
  const server = fakeServer();
  const { send } = server.remote;
  server.remote.send = async (...input) => {
    await send(...input);
    throw offline();
  };
  const chat = createChat(server.remote, "prj_1");
  await settled();
  chat.getState().write({ text: "one" });
  expect(await chat.getState().sendDraft(ask("one"))).toBe(false);
  expect(chat.getState().draft.text).toBe("one");
  server.remote.send = send;
  expect(await chat.getState().sendDraft(ask("one"))).toBe(true);
  expect(server.asked()).toEqual(["one"]);
  expect(chat.getState()).toMatchObject({ draft: { text: "" }, error: null });
});

test("a message whose reply was lost leaves the box when the chat shows it", async () => {
  memoryStorage();
  const server = fakeServer();
  const { send } = server.remote;
  server.remote.send = async (...input) => {
    await send(...input);
    throw offline();
  };
  const chat = createChat(server.remote, "prj_1");
  await settled();
  chat.getState().write({ text: "one" });
  await chat.getState().sendDraft(ask("one"));
  expect(chat.getState().error).not.toBeNull();
  server.connect();
  await settled();
  expect(chat.getState()).toMatchObject({ draft: { text: "" }, error: null });
});

test("a message whose reply was lost keeps its id over a reload", async () => {
  memoryStorage();
  const server = fakeServer();
  const { send, messages } = server.remote;
  server.remote.send = async (...input) => {
    await send(...input);
    throw offline();
  };
  const before = createChat(server.remote, "prj_1");
  await settled();
  before.getState().write({ text: "one" });
  await before.getState().sendDraft(ask("one"));
  before.getState().close();

  // Sent again before the messages are here: still the same message.
  server.remote.send = send;
  server.remote.messages = () => new Promise(() => {});
  const early = createChat(server.remote, "prj_1");
  await settled();
  expect(early.getState().draft.text).toBe("one");
  await early.getState().sendDraft(ask("one"));
  expect(server.asked()).toEqual(["one"]);
  expect(early.getState().draft.text).toBe("");
  early.getState().close();

  server.remote.messages = messages;
  const late = createChat(server.remote, "prj_1");
  await settled();
  server.finish();
  // Sent and answered, so the same words are a new message now.
  await late.getState().send(ask("one"));
  expect(server.asked()).toEqual(["one", "one"]);
});

test("who sent a message hears that it arrived after its reply was lost", async () => {
  const server = fakeServer();
  const { send } = server.remote;
  server.remote.send = async (...input) => {
    await send(...input);
    throw offline();
  };
  const chat = createChat(server.remote, "prj_1");
  await settled();
  const onArrived = vi.fn();
  expect(await chat.getState().send(ask("one"), onArrived)).toBe(false);
  expect(onArrived).not.toHaveBeenCalled();
  server.connect();
  await settled();
  expect(onArrived).toHaveBeenCalledOnce();
});

test("a waiting message whose reply was lost is not sent again", async () => {
  memoryStorage();
  const server = fakeServer();
  const chat = createChat(server.remote, "prj_1");
  await settled();
  await chat.getState().send(ask("one"));
  await chat.getState().send(ask("two"));
  const { send } = server.remote;
  server.remote.send = async (...input) => {
    await send(...input);
    throw offline();
  };
  server.finish();
  await settled();
  expect(chat.getState().queue).toHaveLength(1);
  server.remote.send = send;
  Object.assign(server.messages.at(-1)!, { status: "done" });
  server.connect();
  await settled();
  expect(server.asked()).toEqual(["one", "two"]);
  expect(chat.getState().queue).toEqual([]);
});

test("a refused first message stays in the box of the chat it started", async () => {
  memoryStorage();
  const server = fakeServer();
  server.remote.send = () =>
    Promise.reject(Object.assign(new Error("Your limit is used up."), { status: 402 }));
  const chat = createChat(server.remote, "prj_1");
  await settled();
  chat.getState().write({ text: "one" });
  await chat.getState().sendDraft(ask("one"));
  expect(chat.getState()).toMatchObject({ chatId: "cht_1", draft: { text: "one" } });
  const reloaded = createChat(server.remote, "prj_1");
  await settled();
  expect(reloaded.getState().draft.text).toBe("one");
});

test("words written while a message is on its way are kept", async () => {
  memoryStorage();
  const server = fakeServer();
  const chat = createChat(server.remote, "prj_1");
  await settled();
  chat.getState().write({ text: "one" });
  const sending = chat.getState().sendDraft(ask("one"));
  chat.getState().write({ text: "one and louder" });
  await sending;
  expect(chat.getState().draft.text).toBe("and louder");
});

test("a finished answer does not go back to running when older news arrives late", async () => {
  memoryStorage();
  const old = message({ id: "a", status: "running" });
  const done = message({ id: "a", status: "done", parts: [text("Done.")] });
  expect(mergeLoaded([old], [done])).toEqual([done]);
  expect(putMessage([done], old)).toEqual([done]);
  const again = message({ id: "a", status: "queued", groupId: "run_2" });
  expect(putMessage([done], again)).toEqual([again]);
  const asked = message({ id: "b", seq: 2 });
  expect(mergeLoaded([done], [done, asked])).toEqual([done, asked]);
});

test("a message sent before the chats are listed goes to the newest chat", async () => {
  memoryStorage();
  const server = fakeServer();
  await server.remote.create();
  const create = vi.spyOn(server.remote, "create");
  const { chats } = server.remote;
  server.remote.chats = async () => {
    await settled();
    return chats();
  };
  const chat = createChat(server.remote, "prj_1");
  chat.getState().write({ text: "one" });
  expect(await chat.getState().sendDraft(ask("one"))).toBe(true);
  expect(create).not.toHaveBeenCalled();
  expect(chat.getState()).toMatchObject({ chatId: "cht_1", draft: { text: "" } });
  expect(server.asked()).toEqual(["one"]);
});

test("an answer tried again is known by its own time", () => {
  const question = message({ id: "q", role: "user" });
  const answer = message({ id: "a", status: "done", costUsd: 0.002 });
  expect(toTurns([question, answer])[0]!.retried).toBe(false);
  const again = { ...answer, createdAt: "2026-12-27T20:01:00.000Z" };
  expect(toTurns([question, again])[0]!.retried).toBe(true);
});

test("a failed step is quiet when a later one of its kind worked", () => {
  const step = (id: string, name: string, status: "done" | "failed") => ({
    ...{ type: "tool" as const, id, name, title: name, status },
  });
  const [turn] = toTurns([
    message({ id: "q", role: "user" }),
    message({
      id: "a",
      status: "done",
      parts: [
        step("1", "add_text", "done"),
        step("2", "add_text", "failed"),
        text("Once more."),
        step("3", "add_text", "done"),
        step("4", "add_text", "failed"),
        step("5", "cut", "failed"),
      ],
    }),
  ]);
  const shown = turn!.parts.map((p) => (p.type === "step" ? p.status : p.text));
  expect(shown).toEqual(["done", "corrected", "Once more.", "done", "failed", "failed"]);
});

test("a film shows people its words, pictures, filming, and sound", () => {
  const phases = (...names: string[]) => {
    const parts = names.map((name, at) => {
      const status = "done" as const;
      return { type: "tool" as const, id: `${at}`, name, title: name, status };
    });
    const [turn] = toTurns([message({ id: "q", role: "user" }), message({ id: "a", parts })]);
    return turn!.parts.map((p) => (p.type === "step" ? p.phase : p.text));
  };
  expect(
    phases(
      ...["film_guide", "film_guide", "film_write", "film_write", "film_guide", "film_look"],
      ...["film_render", "film_look", "film_render", "look", "library_sound"],
      ...["film_guide", "find_sound", "film_sound"],
    ),
  ).toEqual([
    ...["Words", "Words", "Words", "Pictures", undefined, "Pictures"],
    ...["Filming", "Pictures", "Filming", undefined, "Sound"],
    ...[undefined, "Sound", "Sound"],
  ]);
  // One shot of a film that is there already has no new words.
  expect(phases("film_guide", "film_look", "film_write", "film_render")).toEqual([
    ...[undefined, "Pictures", "Pictures", "Filming"],
  ]);
  // Music for footage is no film.
  expect(phases("look", "library_sound")).toEqual([undefined, undefined]);
});

test("a turn that did not change stays the same object, so it is not drawn again", () => {
  const messages = [
    message({ id: "q", role: "user", parts: [text("Cut it")] }),
    message({ id: "a", status: "done" }),
  ];
  const more = [...messages, message({ id: "q2", role: "user" }), message({ id: "a2" })];
  expect(toTurns(more)[0]).toBe(toTurns(messages)[0]);
});

test("a message that is too long says by how much", () => {
  expect(tooLong("a".repeat(8000))).toBeNull();
  expect(tooLong("a".repeat(9200))).toContain("1,200 letters too long");
});

test("times and costs read like people write them", () => {
  expect([0, 65_200, 60_000].map(clock)).toEqual(["0:00", "1:05.2", "1:00"]);
  expect(["1:05.2", "12.5", "soon"].map((text) => readClock(text, { fps: 30 }))).toEqual([
    65_200,
    12_500,
    null,
  ]);
  expect([0, 0.0004, 0.012, 1.5].map(dollars)).toEqual(["$0", "under $0.001", "$0.012", "$1.50"]);
});

test("a time copied from the preview is the moment the preview showed", () => {
  for (const fps of [24, 25, 30, 50, 60] as const) {
    for (const ms of [5400, 61_000, 3_729_500]) {
      const shown = timecode(ms, fps);
      expect(Math.abs(readClock(shown, { fps })! - ms), shown).toBeLessThanOrEqual(500 / fps);
    }
  }
  expect(readClock("0:05.12", { fps: 30 })).toBe(5400);
});

test("more clips than fit in a message are refused in plain words", () => {
  const clips = (count: number) => [
    { type: "clips" as const, clipIds: Array.from({ length: count }, (_, i) => `clip_${i}`) },
  ];
  expect(tooMany(clips(500))).toBeNull();
  expect(tooMany(clips(501))).toMatch(/^Select up to 500 clips/);
});

test("an empty project gets no suggestions that need footage", () => {
  expect(suggestions(emptyProject(), false)).toEqual([]);
  // Uploaded, and not on the timeline yet.
  expect(suggestions(emptyProject(), true)).toContain("Make a first cut from my files");
});

test("what is being made is counted by its kind", () => {
  const file = (kind: string, status = "processing") => ({ kind, status });
  const clips = [file("video", "ready"), file("video")];
  expect(beingMade(1, [file("image")])).toBe(
    "1 picture is being made. I go on by myself when it is ready.",
  );
  expect(beingMade(2, clips)).toBe("1 of 2 clips are ready. I go on by myself when all are ready.");
  // One kind is not known yet.
  expect(beingMade(3, clips)).toMatch(/^1 of 3 files are ready/);
  expect(beingMade(2, [])).toMatch(/^2 files are being made/);
});
