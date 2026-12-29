import { generateText, type ModelMessage } from "ai";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { filmCost, filmLimit } from "../src/ai/catalog.ts";
import type { ChatOffer } from "../src/db/schema.ts";
import { fakeClaude, stream } from "./fake-claude.ts";
import { saveKey, testServer, until } from "./helpers.ts";

/** A film in the chat for people with a key of their own, with models that we stand in for. */
const OPENROUTER = "https://openrouter.ai/api/v1";
const SONNET = "anthropic/claude-sonnet-5-6";
const BLIND = "openrouter/some/blind";
const SEEING = "openrouter/some/seeing";
const ROUTED = "openrouter/anthropic/claude-opus-5.6";

let server: Awaited<ReturnType<typeof testServer>>;
let ana: Awaited<ReturnType<typeof server.signUp>>;
let claude: ReturnType<typeof fakeClaude>;
// biome-ignore lint/suspicious/noExplicitAny: each test checks the shape it needs
const routed: { url: string; headers: Headers; body: any }[] = [];
/** What the model behind OpenRouter's usual address says next. */
let says: object[] = [];

const listed = (id: string, takes: string[], parameters = ["tools"]) => ({
  ...{ id, name: id, context_length: 1_000_000, supported_parameters: parameters },
  architecture: { input_modalities: takes },
  pricing: { prompt: "0.000001", completion: "0.000002" },
  top_provider: { max_completion_tokens: 9000 },
});

beforeAll(async () => {
  const real = globalThis.fetch;
  vi.stubGlobal("fetch", async (url: string | URL | Request, init?: RequestInit) => {
    const address = String(url);
    if (!address.startsWith(OPENROUTER)) return real(url, init);
    if (address.endsWith("/models")) {
      const data = [
        listed("some/blind", ["text"]),
        listed("some/seeing", ["text", "image"]),
        listed("some/toolless", ["text", "image"], []),
        listed("anthropic/claude-opus-5.6", ["text", "image"]),
        listed("anthropic/claude-haiku-5.5", ["text", "image"]),
        listed("anthropic/claude-sonnet-4.5", ["text", "image"]),
        listed("anthropic/claude-haiku-4.5", ["text", "image"]),
        listed("anthropic/claude-opus-4.1", ["text", "image"]),
      ];
      return Response.json({ data });
    }
    const body = JSON.parse(String(init?.body));
    routed.push({ url: address, headers: new Headers(init?.headers), body });
    if (address.endsWith("/messages")) {
      const usage = { input_tokens: 10, output_tokens: 5 };
      const content = [{ type: "text", text: "Seen." }];
      const message = { id: "m", type: "message", role: "assistant", model: "m", content };
      return body.stream
        ? new Response(stream({ blocks: ["Seen."] }))
        : Response.json({ ...message, stop_reason: "end_turn", stop_sequence: null, usage });
    }
    const usage = { prompt_tokens: 10, completion_tokens: 5 };
    if (!body.stream) {
      const message = { role: "assistant", content: "Seen." };
      const choices = [{ index: 0, message, finish_reason: "stop" }];
      return Response.json({ id: "c", model: "m", choices, usage });
    }
    const delta = says.shift() ?? { content: "Done." };
    const finish_reason = "content" in delta ? "stop" : "tool_calls";
    const parts = [{ delta }, { delta: {}, finish_reason }].map(
      (choice) =>
        `data: ${JSON.stringify({ id: "c", choices: [{ index: 0, ...choice }], usage })}\n\n`,
    );
    return new Response(`${parts.join("")}data: [DONE]\n\n`, {
      headers: { "content-type": "text/event-stream" },
    });
  });
  claude = fakeClaude();
  server = await testServer();
  ana = await server.signUp("ana");
  await saveKey(server.services, ana.userId, "anthropic", "sk-ant-anas-own-key-0123456789");
  await saveKey(server.services, ana.userId, "openrouter", "sk-or-anas-own-key-0123456789");
  await server.services.jobs.start(1);
});
afterAll(() => server?.close());

const story = {
  title: "The hole",
  cast: { rex: { kind: "animal", animal: "fox" } },
  places: { yard: { ground: "grass", people: { rex: { at: [0, 0], facing: 0 } } } },
  shots: [
    {
      ...{ id: "dig", place: "yard", camera: { on: "rex", size: "medium" } },
      does: [{ who: "rex", do: "shiver" }],
      says: [{ who: "narrator", text: "The fox digs up a golden bone." }],
    },
  ],
};
const writes = { tool: "scene", input: story };

/** One person's chat about a new project, and the price that its newest answer shows. */
async function chatOf(who: typeof ana, mode?: string) {
  const { body: project } = await who("POST", "/api/projects", { name: "Story" });
  const { body: chat } = await who("POST", "/api/chats", { projectId: project.id });
  const address = `/api/chats/${chat.id}`;
  const answered = () =>
    until(async () => {
      const last = (await who("GET", address)).body.messages.at(-1);
      return !["queued", "running"].includes(last.status) && last;
    }, 25_000);
  const ask = async (text: string, model?: string) => {
    const sent = await who("POST", `${address}/messages`, { text, model, mode });
    expect(sent.status, JSON.stringify(sent.body)).toBe(201);
    return answered();
  };
  const priceIn = (answer: Answered) => answer.parts.findLast((p) => p.offer)!;
  const press = (answer: Answered, more = {}) => {
    const { id: partId, offer } = priceIn(answer);
    const json = { accept: true, partId, upToUsd: offer!.upToUsd, ...more };
    return who("POST", `${address}/messages/${answer.id}/offer`, json);
  };
  const scenes = () => server.services.scenes.list(who.userId, project.id);
  const budget = async () => (await server.services.chats.work(chat.id, who.userId)).budget;
  return { address, project, ask, press, priceIn, answered, scenes, budget };
}
type Part = { id: string; status: string; name?: string; text?: string; offer?: ChatOffer };
type Answered = { id: string; parts: Part[] };
/** Output tokens that cost this much with the model. */
const worth = (usd: number, model: string) =>
  Math.round((usd / server.services.ai.info(model).price.output) * 1_000_000);
const FILM = "make a funny 3d story reel";

test("a film that will pass the limit is made only after a yes to its price", async () => {
  const { ask, press, priceIn, answered, scenes, budget } = await chatOf(ana);
  claude.will([writes], [writes], ["Press the button."]);
  const asks = await ask(FILM, SONNET);
  const info = server.services.ai.info(SONNET);
  const { offer } = priceIn(asks);
  expect(offer).toMatchObject({ kind: "plan", status: "open", upToUsd: filmLimit(info) });
  expect(offer!.items).toEqual([
    {
      ...{ kind: "words", count: 1, model: SONNET, usd: filmCost(info) },
      what: "Writing and checking a 3D film of about 40 s, with Claude Sonnet 5.6",
    },
  ]);
  // Asked once, also when the model tries again.
  expect(asks.parts.filter((p: Part) => p.offer)).toHaveLength(1);
  expect(await scenes()).toHaveLength(0);

  // Another amount, and a yes to an answer that named no price.
  expect((await press(asks, { upToUsd: 1 })).status).toBe(409);
  expect((await press(asks, { partId: "none" })).status).toBe(409);

  // The yes was for Sonnet, whatever is chosen in the other tab. 60 cents pass the usual limit.
  claude.will({ blocks: [writes], outputTokens: worth(0.6, SONNET) }, ["Written."]);
  const again = await press(asks, { model: "anthropic/claude-opus-5-6" });
  expect(again.status).toBe(200);
  const made = await answered();
  expect(made).toMatchObject({ status: "done", errorCode: null, model: SONNET });
  expect(await scenes()).toHaveLength(1);
  const { spending } = server.services;
  expect(await spending.budgetTotal((await budget())!.id)).toBeGreaterThan(0.6);

  // A yes counts once, and is not one for another model, nor for the next film.
  const all = async () => (await ana("GET", `/api/chats/${made.chatId}`)).body.messages.length;
  const before = await all();
  await press(asks);
  expect(await all()).toBe(before);
  const second = { tool: "scene", input: { ...story, scene: "second" } };
  claude.will([second], ["Press the button."]);
  expect(priceIn(await ask("And another film", SONNET)).offer!.status).toBe("open");
  const opus = "anthropic/claude-opus-5-6";
  claude.will([second], ["Press the button."]);
  expect(priceIn(await ask("With Opus then", opus))).toBeUndefined();
  expect(await scenes()).toHaveLength(1);
});

test("what is agreed is the most that the whole film can cost, voices and words", async () => {
  const { ask, press, priceIn, answered, budget } = await chatOf(ana);
  claude.will([writes], ["Press the button."]);
  const asks = await ask(FILM, SONNET);
  const { upToUsd } = priceIn(asks).offer!;
  // Voices took all but ten cents. Words must stop there, although this answer cost nothing yet.
  claude.will(["Going on."]);
  await press(asks);
  await answered();
  const { id } = (await budget())!;
  const { spending } = server.services;
  const voices = { ownerId: ana.userId, purpose: "voice", budgetId: id };
  const call = { provider: "elevenlabs" as const, model: "v", paidBy: "user" as const };
  const left = upToUsd - (await spending.budgetTotal(id));
  const voice = await spending.reserve(voices, { ...call, maxUsd: left - 0.1 });
  await voice.settle(left - 0.1, {});

  claude.will([writes], ["Press the button."]);
  const cut = await ask("go on", SONNET);
  expect(await spending.budgetTotal(id)).toBeLessThanOrEqual(upToUsd);
  const { offer } = priceIn(cut);
  expect(offer).toMatchObject({ kind: "more", status: "open", budgetId: id });
  // One more yes raises the same sum by the number on the button.
  claude.will([writes], ["Written."]);
  expect((await press(cut)).status).toBe(200);
  expect((await answered()).parts[0]).toMatchObject({ name: "scene", status: "done" });
  expect((await budget())!.limitUsd).toBeCloseTo(upToUsd + offer!.upToUsd);
});

test("the server's own key pays no more than 50 cents of what was agreed", async () => {
  const { budget, ask, press, answered } = await chatOf(ana);
  claude.will([writes], ["Press the button."], ["Going on."]);
  await press(await ask(FILM, SONNET));
  await answered();
  const { spending } = server.services;
  const { id } = (await budget())!;
  const words = { ownerId: ana.userId, purpose: "chat", budgetId: id, sharedLimitUsd: 0.5 };
  const call = { provider: "anthropic" as const, model: "m", paidBy: "platform" as const };
  const first = await spending.reserve(words, { ...call, maxUsd: 0.4 });
  await expect(spending.reserve(words, { ...call, maxUsd: 0.2 })).rejects.toThrow(
    "This server pays at most $0.50 for this.",
  );
  await first.release();
});

test("an API key can agree to no price", async () => {
  const { ask, address, priceIn, budget } = await chatOf(ana);
  claude.will([writes], ["Press the button."]);
  const asks = await ask(FILM, SONNET);
  const scopes = ["read", "edit", "generate", "export"];
  const { body: made } = await ana("POST", "/api/api-keys", { name: "robot", scopes });
  const { id: partId, offer } = priceIn(asks);
  const pressed = await server.app.request(`${address}/messages/${asks.id}/offer`, {
    method: "POST",
    headers: { authorization: `Bearer ${made.key}`, "content-type": "application/json" },
    body: JSON.stringify({ accept: true, partId, upToUsd: offer!.upToUsd }),
  });
  expect(pressed.status).toBe(403);
  expect(await budget()).toBeUndefined();
});

test("in review the price also says that a yes edits the video", async () => {
  const { ask, priceIn } = await chatOf(ana, "propose");
  claude.will([writes], ["Press the button."]);
  const { offer } = priceIn(await ask(FILM, SONNET));
  expect(offer!.notes).toContain("After your yes I edit the video directly. You can undo it.");
});

test("a fallback answers when the chosen model has no key, and its own price counts", async () => {
  const cy = await server.signUp("cy");
  await saveKey(server.services, cy.userId, "anthropic", "sk-ant-cys-own-key-0123456789");
  await cy("PUT", "/api/providers/fallbacks", { models: [SONNET] });
  const { ask, priceIn } = await chatOf(cy);
  claude.will(["Hello."]);
  expect(await ask("hi", "openai/gpt-6-luna")).toMatchObject({ status: "done" });
  claude.will([writes], ["Press the button."]);
  const { offer } = priceIn(await ask(FILM, "openai/gpt-6-luna"));
  expect(offer!.items[0]).toMatchObject({ kind: "words", model: SONNET });
});

test("what this server pays for cannot be agreed to", async () => {
  const eve = await server.signUp("eve");
  server.services.config.ANTHROPIC_API_KEY = "test";
  try {
    const { ask, priceIn, scenes } = await chatOf(eve);
    claude.will([writes], ["It costs too much here."]);
    const answer = await ask(FILM, SONNET);
    expect(priceIn(answer)).toBeUndefined();
    expect(answer.parts[0]).toMatchObject({ status: "failed" });
    expect(answer.parts[0].summary).toContain("this server pays at most $0.50 for one message");
    expect(await scenes()).toHaveLength(0);
  } finally {
    server.services.config.ANTHROPIC_API_KEY = undefined;
  }
});

test("go on begins where the limit stopped the film", async () => {
  const { ask, priceIn, project } = await chatOf(ana);
  // 49 cents on the cheapest model, so the next step does not fit.
  claude.will({ blocks: [writes], outputTokens: 980_000 }, ["Not reached."]);
  const cut = await ask(FILM);
  expect(cut).toMatchObject({ status: "done", errorCode: "cut_off" });
  // The film is there already, so the price is offered for the rest of it.
  expect(priceIn(cut).offer).toMatchObject({ kind: "more", status: "open" });
  // Newer, but not the one that was worked on.
  const { scenes } = server.services;
  const [mine] = await scenes.list(ana.userId, project.id);
  const other = { ...mine!.film, title: "Another story" };
  await scenes.save(ana.userId, project.id, "other", other, true);

  // A "go on" that fails at once must not lose it.
  claude.will({ blocks: [], status: 401 });
  expect((await ask("go on")).status).toBe("failed");
  claude.will(["Going on."], ["Nothing to add."]);
  expect((await ask("go on")).status).toBe("done");
  const told = claude.lastRequest();
  expect(told).toContain("What scene_kit answered");
  expect(told).toContain('<scene name=\\"film\\">');
  expect(told).not.toContain("Another story");
  // An answer that came to its end leaves nothing to go on with.
  await ask("thanks");
  expect(claude.lastRequest()).not.toContain("What scene_kit answered");
});

test("a provider that is busy in the middle of a film does not take it back", async () => {
  const { ask, scenes } = await chatOf(ana);
  claude.will([writes], { blocks: [], status: 500 });
  const cut = await ask(FILM);
  expect(cut.parts.at(-1).text).toContain("What is done is kept.");
  expect(cut).toMatchObject({ status: "done", errorCode: "cut_off" });
  expect(await scenes()).toHaveLength(1);
});

test("a model that cannot make a film says so before the work begins", async () => {
  const { models, default: usual } = (await ana("GET", "/api/chats/models")).body;
  const film = (id: string) => models.find((m: { id: string }) => m.id === id)?.film;
  expect(usual).toBe("anthropic/claude-haiku-5-5");
  expect(film(usual)).toBe("A 3D film of 40 seconds costs about $0.04.");
  expect(film(BLIND)).toBe("some/blind cannot see pictures, so it cannot make 3D films.");
  expect(film("openrouter/some/toolless")).toBeUndefined();

  const { address, ask, scenes } = await chatOf(ana);
  const args = JSON.stringify(story);
  says = [
    { tool_calls: [{ index: 0, id: "c1", function: { name: "scene", arguments: args } }] },
    { content: "I cannot see pictures." },
  ];
  await ask("make a funny 3d story reel", BLIND);
  expect(await scenes()).toHaveLength(0);
  expect(JSON.stringify(routed.at(-1)!.body.messages)).toContain("cannot see pictures, so it");
  const model = "openrouter/some/toolless";
  const { body } = await ana("POST", `${address}/messages`, { text: "hi", model });
  expect(body.error.message).toBe(
    "some/toolless cannot use tools, so it cannot edit videos. Pick another model.",
  );
});

test("with only a key of OpenRouter, its Haiku is the usual model", async () => {
  const bea = await server.signUp("bea");
  await saveKey(server.services, bea.userId, "openrouter", "sk-or-beas-own-key-0123456789");
  const { body } = await bea("GET", "/api/chats/models");
  expect(body.default).toBe("openrouter/anthropic/claude-haiku-5.5");
});

const PICTURE = "/9j/4AAQSkZJRg==";
const looked: ModelMessage[] = [
  { role: "user", content: "Look at it" },
  {
    role: "assistant",
    content: [{ type: "tool-call", toolCallId: "c1", toolName: "scene_look", input: {} }],
  },
  {
    role: "tool",
    content: [
      {
        ...{ type: "tool-result", toolCallId: "c1", toolName: "scene_look" },
        output: {
          type: "content",
          value: [
            { type: "text", text: "Each shot stands under its words." },
            { type: "text", text: "Shots:" },
            { type: "file", mediaType: "image/jpeg", data: { type: "data", data: PICTURE } },
          ],
        },
      },
    ],
    providerOptions: { anthropic: { cacheControl: { type: "ephemeral" } } },
  },
];
async function sentTo(modelId: string) {
  const model = await server.services.ai.model({ ownerId: ana.userId, purpose: "test" }, modelId);
  await generateText({ model, messages: looked, reasoning: "medium", maxOutputTokens: 12_000 });
  return routed.at(-1)!;
}

test("Claude through OpenRouter gets pictures, cache marks, and effort as with its own key", async () => {
  const { url, headers, body } = await sentTo(ROUTED);
  expect(url).toBe(`${OPENROUTER}/messages`);
  expect(headers.get("authorization")).toBe("Bearer sk-or-anas-own-key-0123456789");
  expect(body).toMatchObject({
    model: "anthropic/claude-opus-5.6",
    thinking: { type: "adaptive" },
    output_config: { effort: "medium" },
    max_tokens: 9000,
  });
  const [result] = body.messages.at(-1).content;
  expect(result).toMatchObject({ type: "tool_result", cache_control: { type: "ephemeral" } });
  expect(result.content.at(-1)).toMatchObject({ type: "image", source: { data: PICTURE } });
});

test("older Claude models think inside what is set aside for them", async () => {
  const reserve = vi.spyOn(server.services.spending, "reserve");
  for (const name of ["claude-sonnet-4.5", "claude-haiku-4.5", "claude-opus-4.1"]) {
    const { url, body } = await sentTo(`openrouter/anthropic/${name}`);
    expect(url).toBe(`${OPENROUTER}/messages`);
    expect(body.thinking).toEqual({ type: "enabled", budget_tokens: 4500 });
    expect(body.max_tokens).toBe(9000);
    // At $2 for a million tokens, the longest answer alone.
    expect(reserve.mock.lastCall![1].maxUsd).toBeGreaterThan((body.max_tokens * 2) / 1e6);
  }
  reserve.mockRestore();
});

test("other models get pictures as pictures, not as letters", async () => {
  const { url, body } = await sentTo(SEEING);
  expect(url).toBe(`${OPENROUTER}/chat/completions`);
  expect(body.cache_control).toBeUndefined();
  const [answer, pictures] = body.messages.slice(-2);
  expect(answer).toMatchObject({ role: "tool", tool_call_id: "c1" });
  expect(answer.content).toContain("Each shot stands under its words.");
  expect(answer.content).not.toContain(PICTURE);
  expect(pictures.role).toBe("user");
  expect(pictures.content.at(-1).image_url.url).toBe(`data:image/jpeg;base64,${PICTURE}`);

  const blind = await sentTo(BLIND);
  expect(JSON.stringify(blind.body)).not.toContain(PICTURE);
  expect(blind.body.messages.at(-1).content).toContain("You cannot see its pictures.");
});
