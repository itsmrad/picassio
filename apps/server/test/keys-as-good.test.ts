import { generateText, type ModelMessage } from "ai";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { filmCost, filmLimit } from "../src/ai/catalog.ts";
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

async function newChat() {
  const { body: project } = await ana("POST", "/api/projects", { name: "Story" });
  const { body: chat } = await ana("POST", "/api/chats", { projectId: project.id });
  const address = `/api/chats/${chat.id}`;
  const answered = () =>
    until(async () => {
      const last = (await ana("GET", address)).body.messages.at(-1);
      return !["queued", "running"].includes(last.status) && last;
    }, 25_000);
  const ask = async (text: string, model?: string) => {
    const sent = await ana("POST", `${address}/messages`, { text, model });
    expect(sent.status, JSON.stringify(sent.body)).toBe(201);
    return answered();
  };
  const again = (id: string, how: object) => ana("POST", `${address}/messages/${id}/retry`, how);
  const scenes = () => server.services.scenes.list(ana.userId, project.id);
  return { address, ask, again, answered, scenes };
}

test("a film that will pass the limit is made only after a yes to its price", async () => {
  const { ask, again, answered, scenes } = await newChat();
  claude.will([writes], ["This must not be asked."]);
  const asks = await ask("make a funny 3d story reel", SONNET);
  const info = server.services.ai.info(SONNET);
  expect(asks).toMatchObject({ status: "failed", errorCode: "needs_agreement" });
  expect(asks.error).toContain(`usually costs about $${filmCost(info).toFixed(2)}`);
  expect(asks.error).toContain(`Agree to pay at most $${filmLimit(info).toFixed(2)}`);
  expect(claude.requests).toHaveLength(1);
  expect(await scenes()).toHaveLength(0);

  // A yes is for the model that the price was for.
  expect((await again(asks.id, { agree: true, model: SONNET })).status).toBe(400);

  // 60 cents, which is more than a message may cost without a yes.
  claude.will({ blocks: [writes], outputTokens: 60_000 }, ["Written."]);
  expect((await again(asks.id, { agree: true })).status).toBe(200);
  expect(await answered()).toMatchObject({ status: "done", errorCode: null });
  expect(await scenes()).toHaveLength(1);
});

test("what this server pays for cannot be agreed to", async () => {
  const eve = await server.signUp("eve");
  server.services.config.ANTHROPIC_API_KEY = "test";
  try {
    const { body: project } = await eve("POST", "/api/projects", { name: "Story" });
    const { body: chat } = await eve("POST", "/api/chats", { projectId: project.id });
    claude.will([writes]);
    await eve("POST", `/api/chats/${chat.id}/messages`, { text: "a 3d story", model: SONNET });
    const answer = await until(async () => {
      const last = (await eve("GET", `/api/chats/${chat.id}`)).body.messages.at(-1);
      return last.status === "failed" && last;
    });
    expect(answer.errorCode).toBe("platform_limit");
    expect(answer.error).toContain("this server pays at most $0.50 for one message");
  } finally {
    server.services.config.ANTHROPIC_API_KEY = undefined;
  }
});

test("go on begins where the limit stopped the film", async () => {
  const { ask } = await newChat();
  // 49 cents on the cheapest model, so the next step does not fit.
  claude.will({ blocks: [writes], outputTokens: 980_000 }, ["Not reached."]);
  const cut = await ask("make a funny 3d story reel");
  expect(cut).toMatchObject({ status: "done", errorCode: "cut_off" });
  claude.will(["Going on."], ["Nothing to add."]);
  expect((await ask("go on")).status).toBe("done");
  const told = claude.lastRequest();
  expect(told).toContain("What scene_kit answered");
  expect(told).toContain("The fox digs up a golden bone.");
  // An answer that came to its end leaves nothing to go on with.
  await ask("thanks");
  expect(claude.lastRequest()).not.toContain("What scene_kit answered");
});

test("a model that cannot make a film says so before the work begins", async () => {
  const { models, default: usual } = (await ana("GET", "/api/chats/models")).body;
  const film = (id: string) => models.find((m: { id: string }) => m.id === id)?.film;
  expect(usual).toBe("anthropic/claude-haiku-5-5");
  expect(film(usual)).toBe("A 3D film of 40 seconds costs about $0.04.");
  expect(film(BLIND)).toBe("some/blind cannot see pictures, so it cannot make 3D films.");
  expect(film("openrouter/some/toolless")).toBeUndefined();

  const { address, ask, scenes } = await newChat();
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
