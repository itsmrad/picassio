import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import { seal } from "../src/ai/seal.ts";
import { providerKeys } from "../src/db/schema.ts";
import { loadConfig } from "../src/env.ts";
import { createLog } from "../src/log.ts";
import { testServer, until } from "./helpers.ts";

const FAKE = fileURLToPath(new URL("./fixtures/fake-program.mjs", import.meta.url));
const CLAUDE = "local/claude-code";
const made = (word: string) => `sk-ant-oat01-${word}-0123456789abcdefghij-WXYZ`;
const GOOD = made("good");
const AT = "/api/connections/token";
vi.setConfig({ testTimeout: 30_000 });

type Person = Awaited<ReturnType<Awaited<ReturnType<typeof testServer>>["signUp"]>>;
let server: Awaited<ReturnType<typeof testServer>>;
let ana: Person;
let bob: Person;
let logged = "";
beforeAll(async () => {
  const log = createLog(loadConfig({ LOG_LEVEL: "debug", NODE_ENV: "test" }), {
    write: (line) => {
      logged += line;
    },
  });
  server = await testServer({ LOCAL_AGENTS: "true", CLAUDE_PATH: FAKE, CODEX_PATH: FAKE }, { log });
  ana = await server.signUp("ana");
  bob = await server.signUp("bob");
  await server.services.jobs.start(3);
});
afterEach(async () => {
  for (const who of [ana, bob]) await who("DELETE", AT);
});
afterAll(() => server.close());

const save = (who: Person, token: string) => who("PUT", AT, { token });
const state = async (who: Person) => (await who("GET", AT)).body.token;
const inMenu = async (who: Person) =>
  (await who("GET", "/api/chats/models")).body.models.find((m: { id: string }) => m.id === CLAUDE)
    .unavailable;
async function answerTo(who: Person, plan: object[], model = CLAUDE) {
  const project = await server.services.projects.create(who.userId, "Talk");
  const chat = (await who("POST", "/api/chats", { projectId: project.id })).body;
  const text = `Do this: PLAN${JSON.stringify(plan)}`;
  expect((await who("POST", `/api/chats/${chat.id}/messages`, { text, model })).status).toBe(201);
  return until(async () => {
    const message = (await who("GET", `/api/chats/${chat.id}`)).body.messages.at(-1);
    return !["queued", "running"].includes(message.status) && message;
  }, 20_000);
}
const shown = async (who: Person, model?: string) =>
  JSON.parse((await answerTo(who, [{ show: true }], model)).parts[0].text);

test("a token goes to Claude Code, for its owner's messages only", async () => {
  expect(await state(ana)).toEqual({ saved: null, problem: null, limits: null });
  expect((await shown(ana)).token).toBeUndefined();
  expect(await save(ana, GOOD)).toMatchObject({ status: 200, body: {} });
  expect(await state(ana)).toMatchObject({ saved: { lastFour: "WXYZ" }, problem: null });
  // Each person sees only what their own token has left.
  expect((await state(ana)).limits.windows[0]).toMatchObject({ id: "hours", used: 0.25 });
  expect((await state(bob)).limits).toBeNull();

  const { token, args, settings, hasSettings } = await shown(ana);
  expect(token).toBe(GOOD);
  expect(args.join(" ")).not.toContain(GOOD);
  // The sign-in of the computer is in the usual folder, and stays out of reach.
  expect(settings).toMatch(/picassio-program-.*settings$/);
  expect(hasSettings).toBe(false);
  // Everything else we start gets its environment from this one.
  expect(JSON.stringify(process.env)).not.toContain(GOOD);
  expect((await shown(bob)).token).toBeUndefined();
  expect((await shown(ana, "local/codex")).token).toBeUndefined();

  expect((await ana("DELETE", AT)).status).toBe(200);
  expect((await shown(ana)).token).toBeUndefined();
});

test("a token never comes back out, and nobody else can use or remove it", async () => {
  // As a terminal breaks it.
  const answers = [await save(ana, `${GOOD.slice(0, 30)}\n  ${GOOD.slice(30)}`)];
  answers.push(await ana("GET", AT), await ana("POST", `${AT}/test`));
  answers.push(await save(ana, made("refused")), await ana("GET", "/api/providers"));
  expect(answers.map((a) => a.status)).toEqual([200, 200, 200, 422, 200]);
  const rows = await server.services.database.db.select().from(providerKeys);
  expect(rows).toHaveLength(1);
  expect(logged).toContain(AT);
  for (const place of [JSON.stringify(answers), JSON.stringify(rows), logged]) {
    expect(place).not.toContain("sk-ant-oat01-");
  }
  expect((await bob("POST", `${AT}/test`)).status).toBe(404);
  await bob("DELETE", AT);
  expect((await state(ana)).saved.lastFour).toBe("WXYZ");
  expect((await server.anonymous("GET", AT)).status).toBe(401);
  const { key } = (await ana("POST", "/api/api-keys", { name: "k", scopes: ["read", "edit"] }))
    .body;
  for (const method of ["GET", "PUT", "DELETE"]) {
    const headers = { authorization: `Bearer ${key}`, cookie: "" };
    const body = method === "PUT" ? { token: GOOD } : undefined;
    expect((await server.anonymous(method, AT, body, headers)).status).toBe(403);
  }
});

test.each([
  ["refused", "bad_token", "did not accept your token"],
  ["expired", "bad_token", "has expired"],
  ["ended", "no_subscription", "plan has ended"],
])("a token that is %s is not saved, and does not replace a good one", async (word, code, why) => {
  await save(ana, GOOD);
  const { status, body } = await save(ana, made(word));
  expect([status < 500, body.error.code]).toEqual([true, code]);
  expect(body.error.message).toContain(why);
  expect(body.error.message).not.toContain("another model");
  expect(await inMenu(ana)).toBeNull();
  expect((await shown(ana)).token).toBe(GOOD);
});

test("a saved token that is refused later says so in the chat, and leads to Settings", async () => {
  await save(ana, GOOD);
  const { config, database } = server.services;
  const sealedKey = seal(made("refused"), config.ENCRYPTION_KEY, [ana.userId, CLAUDE]);
  await database.db.update(providerKeys).set({ sealedKey });
  const answer = await answerTo(ana, [{ say: "From somebody else's plan." }]);
  expect(answer).toMatchObject({ status: "failed", errorCode: "bad_token", parts: [] });
  expect(answer.error).toContain("did not accept your token");
  expect(await inMenu(ana)).toBe(answer.error);
  expect((await state(ana)).problem).toBe(answer.error);
  // From the next message on, what is saved now counts.
  await save(ana, GOOD);
  expect(await inMenu(ana)).toBeNull();
  expect((await shown(ana)).token).toBe(GOOD);
});

test("a token whose allowance is used up is saved, and everything says when it is back", async () => {
  const until3 =
    "Your Claude Code subscription allows no more for now. It resets 3pm (Asia/Kolkata).";
  expect((await save(ana, made("limited"))).body).toEqual({ note: until3 });
  expect((await state(ana)).problem).toBe(until3);
  expect(await inMenu(ana)).toBe(until3);
  expect(await inMenu(bob)).toBeNull();
  const answer = await answerTo(ana, []);
  expect(answer).toMatchObject({ status: "failed", errorCode: "subscription_limit" });
  expect(answer.error).toBe(`${until3} Or pick another model.`);
  await save(ana, GOOD);
  expect(await inMenu(ana)).toBeNull();
});

test.each([
  ["sk-ant-api03-0123456789012345678901234567890", "This is an API key."],
  ["claude setup-token", "This is not the token."],
])("%s is refused before anything runs", async (text, why) => {
  const { status, body } = await save(ana, text);
  expect(status).toBe(422);
  expect(body.error.message).toContain(why);
});

test("nobody else on the network can start Claude Code with a token", async () => {
  const from = (method: string, path: string, body?: object) =>
    server.app.request(
      path,
      {
        method,
        headers: {
          ...{ cookie: ana.cookie, origin: "http://localhost:5173" },
          ...{ "content-type": "application/json", "x-forwarded-for": "192.0.2.7" },
        },
        body: body && JSON.stringify(body),
      },
      { incoming: { socket: { remoteAddress: "127.0.0.1" } } },
    );
  expect((await from("PUT", AT, { token: GOOD })).status).toBe(403);
  expect((await from("POST", `${AT}/test`)).status).toBe(403);
  expect(await (await from("GET", AT)).json()).toEqual({ token: null });
});

test("a refusal of the earlier token does not count against the new one", async () => {
  await save(ana, GOOD);
  // This answer began with the earlier token, and is refused after the new one is saved.
  const late = answerTo(ana, [{ waits: 6000 }, { fails: "Your subscription has ended." }]);
  await sleep(1500);
  expect((await save(ana, GOOD)).status).toBe(200);
  expect(await late).toMatchObject({ status: "failed" });
  expect(await inMenu(ana)).toBeNull();
  expect((await state(ana)).problem).toBeNull();
}, 30_000);

test("an answer with the earlier token changes nothing of what the new one said", async () => {
  await save(ana, GOOD);
  const late = answerTo(ana, [{ waits: 6000 }, { used: 0.97 }, { fails: "Your plan has ended." }]);
  await sleep(1500);
  const { note } = (await save(ana, made("limited"))).body;
  expect(note).toContain("It resets 3pm");
  expect(await late).toMatchObject({ status: "failed" });
  expect(await state(ana)).toMatchObject({ problem: note, limits: null });
}, 30_000);

test("a token that is refused leaves the numbers of the saved one", async () => {
  await save(ana, GOOD);
  expect((await save(ana, made("refused"))).status).toBe(422);
  expect(await state(ana)).toMatchObject({
    problem: null,
    limits: { windows: [{ used: 0.25 }, {}] },
  });
});

test("a server that runs no programs takes no token", async () => {
  server.services.config.LOCAL_AGENTS = false;
  try {
    expect(await state(ana)).toBeNull();
    expect((await save(ana, GOOD)).body.error.code).toBe("no_programs");
  } finally {
    server.services.config.LOCAL_AGENTS = true;
  }
});
