import { generateText, type ModelMessage } from "ai";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { fakeClaude, stream } from "./fake-claude.ts";
import { saveKey, testServer, until } from "./helpers.ts";

/** The chat for people with a key of their own, with models that we stand in for. */
const OPENROUTER = "https://openrouter.ai/api/v1";
const BLIND = "openrouter/some/blind";
const SEEING = "openrouter/some/seeing";
const ROUTED = "openrouter/anthropic/claude-opus-5.6";

let server: Awaited<ReturnType<typeof testServer>>;
let ana: Awaited<ReturnType<typeof server.signUp>>;
let claude: ReturnType<typeof fakeClaude>;
// biome-ignore lint/suspicious/noExplicitAny: each test checks the shape it needs
const routed: { url: string; headers: Headers; body: any }[] = [];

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
    throw new Error("No test streams this.");
  });
  claude = fakeClaude();
  server = await testServer();
  ana = await server.signUp("ana");
  await saveKey(server.services, ana.userId, "anthropic", "sk-ant-anas-own-key-0123456789");
  await saveKey(server.services, ana.userId, "openrouter", "sk-or-anas-own-key-0123456789");
  await server.services.jobs.start(1);
});
afterAll(() => server?.close());

async function newChat() {
  const { body: project } = await ana("POST", "/api/projects", { name: "Story" });
  const { body: chat } = await ana("POST", "/api/chats", { projectId: project.id });
  const address = `/api/chats/${chat.id}`;
  const ask = async (text: string, model?: string) => {
    const sent = await ana("POST", `${address}/messages`, { text, model });
    if (sent.status !== 201) return sent.body;
    return until(async () => {
      const last = (await ana("GET", address)).body.messages.at(-1);
      return !["queued", "running"].includes(last.status) && last;
    }, 25_000);
  };
  const markers = async () => {
    const { doc } = await server.services.projects.get(project.id, ana.userId);
    return doc.markers.length;
  };
  return { ask, markers };
}
const marks = { tool: "markers", input: { markers: [{ at: 0, name: "Turn" }] } };
const reads = { tool: "graphic_templates", input: { templates: ["list"] } };

test("go on begins where the limit stopped the answer", async () => {
  const { ask, markers } = await newChat();
  // 49 cents on the cheapest model, so the next step does not fit.
  claude.will({ blocks: [marks, reads], outputTokens: 980_000 }, ["Not reached."]);
  const cut = await ask("Plan a story");
  expect(cut).toMatchObject({ status: "done", errorCode: "cut_off" });
  expect(cut.parts.at(-1).text).toContain('Say "go on" and I will continue');
  expect(await markers()).toBe(1);

  // A "go on" that fails at once must not lose it.
  claude.will({ blocks: [], status: 401 });
  expect((await ask("go on")).status).toBe("failed");
  claude.will(["Going on."]);
  expect((await ask("go on")).status).toBe("done");
  expect(claude.lastRequest()).toContain("<your_last_results>\\nmarkers: ");
  expect(claude.lastRequest()).toContain("graphic_templates: ");
  // An answer that came to its end leaves nothing to go on with.
  claude.will(["You are welcome."]);
  await ask("thanks");
  expect(claude.lastRequest()).not.toContain("<your_last_results>");
});

test("a provider that is busy in the middle of an answer does not take the work back", async () => {
  const { ask, markers } = await newChat();
  claude.will([marks], { blocks: [], status: 500 });
  const cut = await ask("Mark the turn");
  expect(cut).toMatchObject({ status: "done", errorCode: "cut_off" });
  expect(cut.parts.at(-1).text).toContain("What is done is kept.");
  expect(cut.parts.at(-1).text).not.toContain("Try again");
  expect(await markers()).toBe(1);
});

test("the list says which models see no pictures, and leaves out those without tools", async () => {
  const { models, default: usual } = (await ana("GET", "/api/chats/models")).body;
  const note = (id: string) => models.find((m: { id: string }) => m.id === id)?.note;
  expect(usual).toBe("anthropic/claude-haiku-5-5");
  expect(note(BLIND)).toBe("It cannot see pictures.");
  expect(note(SEEING)).toBeNull();
  expect(note("openrouter/some/toolless")).toBeUndefined();
  const { ask } = await newChat();
  expect((await ask("hi", "openrouter/some/toolless")).error.message).toBe(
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
    content: [{ type: "tool-call", toolCallId: "c1", toolName: "look", input: {} }],
  },
  {
    role: "tool",
    content: [
      {
        ...{ type: "tool-result", toolCallId: "c1", toolName: "look" },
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
