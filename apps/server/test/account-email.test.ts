import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { askedBy } from "../src/access/current.ts";
import {
  account,
  assets,
  jobs,
  providerKeys,
  shares,
  user as users,
  verification,
} from "../src/db/schema.ts";
import { loadConfig } from "../src/env.ts";
import { fakeClaude } from "./fake-claude.ts";
import { testServer, until } from "./helpers.ts";
import { openMailbox } from "./mailbox.ts";
import { startProcess } from "./process.ts";

type Server = Awaited<ReturnType<typeof testServer>>;
let mailbox: Awaited<ReturnType<typeof openMailbox>>;
let server: Server;
beforeAll(async () => {
  mailbox = await openMailbox();
  server = await testServer({
    ...{ SMTP_URL: mailbox.url, MAIL_FROM: "Picassio <hello@example.com>" },
    ...{ GOOGLE_CLIENT_ID: "client", GOOGLE_CLIENT_SECRET: "secret" },
  });
});
afterAll(async () => {
  await server.close();
  await mailbox.close();
});

const PASSWORD = "correct horse battery";
const NEXT = "a very different one";
const emailOf = async (id: string) =>
  (await server.services.database.db.select().from(users).where(eq(users.id, id)))[0]!;
/** The newest link, once this many have come. */
const linkFor = (address: string, count: number) =>
  until(async () => mailbox.links(address)[count - 1]);
const post = (path: string, body: object) => server.anonymous("POST", `/api/auth/${path}`, body);
const ask = (email: string) => post("request-password-reset", { email });
const signIn = async (email: string, password: string) =>
  (await post("sign-in/email", { email, password })).status;
/** Signs up, confirms the address, and signs in. */
const join = async (name: string, at = server) => {
  const { userId } = await at.signUp(name);
  const { db } = at.services.database;
  const { email } = (await db.select().from(users).where(eq(users.id, userId)))[0]!;
  const token = new URL(await linkFor(email, 1)).searchParams.get("token");
  await at.anonymous("POST", "/api/auth/confirm-email", { token });
  const typed = { email, password: PASSWORD };
  const { headers } = await at.anonymous("POST", "/api/auth/sign-in/email", typed);
  const cookie = headers.getSetCookie()[0]!.split(";")[0]!;
  return Object.assign(at.request(cookie), { userId, cookie, email });
};
/** Presses the button on the page that a confirm link opens. */
const confirm = (link: string) =>
  post("confirm-email", { token: new URL(link).searchParams.get("token") });
/** Opens a reset link and says where it leads. */
const open = async (link: string) => {
  const { headers } = await server.app.request(link);
  return new URL(headers.get("location")!, "http://localhost:5173");
};
const tokenIn = async (link: string) => (await open(link)).searchParams.get("token")!;

test("a new account gets one plain email, and its link confirms the address", async () => {
  const ana = await server.signUp("ana");
  const { email, emailVerified } = await emailOf(ana.userId);
  expect(emailVerified).toBe(false);
  const link = await linkFor(email, 1);
  const { raw } = mailbox.emails.find(({ to }) => to === email)!;
  expect(raw).toContain("Subject: Confirm your email address");
  expect(raw).toContain("text/plain");
  expect(raw).not.toMatch(/<img|https?:\/\/(?!localhost:5173)/);

  // Changed by one letter, it confirms nothing.
  const forged = await confirm(link.replace(/token=./, "token=X"));
  expect([forged.status, forged.body.code]).toEqual([401, "INVALID_TOKEN"]);
  // Programs that check email open links, also the one that confirms at once in the library.
  expect(link).toMatch(/^http:\/\/localhost:5173\/confirm-email\?token=[\w.-]+$/);
  await server.app.request(link);
  for (const path of ["verify-email", "verify-email/", "confirm-email"]) {
    const opened = await server.anonymous("GET", `/api/auth/${path}${new URL(link).search}`);
    expect(opened.status).toBe(404);
  }
  expect((await emailOf(ana.userId)).emailVerified).toBe(false);

  expect(await signIn(email, PASSWORD)).toBe(401);
  expect((await confirm(link)).status).toBe(200);
  expect(await signIn(email, PASSWORD)).toBe(200);
  // Again, it changes nothing.
  const { updatedAt } = await emailOf(ana.userId);
  expect((await confirm(link)).status).toBe(200);
  expect((await emailOf(ana.userId)).updatedAt).toEqual(updatedAt);
});

/** Continues with Google as the owner of this address, and says where that leads. */
async function withGoogle(email: string) {
  const start = await server.app.request("/api/auth/sign-in/social", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://localhost:5173" },
    body: JSON.stringify({ provider: "google", callbackURL: "/projects" }),
  });
  const state = new URL((await start.json()).url).searchParams.get("state");
  const cookie = start.headers.getSetCookie().map((c) => c.split(";")[0]!);
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const person = { sub: `google-${email}`, email, email_verified: true, name: "Owner" };
  const google = vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
    expect(String(url)).toBe("https://oauth2.googleapis.com/token");
    const id_token = `${part({ alg: "RS256" })}.${part(person)}.signature`;
    return Response.json({ access_token: "access", token_type: "Bearer", id_token });
  });
  try {
    const back = await server.app.request(`/api/auth/callback/google?code=code&state=${state}`, {
      headers: { cookie: cookie.join("; ") },
    });
    return {
      to: back.headers.get("location"),
      signedIn: back.headers.getSetCookie().some((c) => /session_token=[^;]/.test(c)),
    };
  } finally {
    google.mockRestore();
  }
}

test("signing up and signing in never tell whether an address had an account", async () => {
  const { email } = await emailOf((await join("known")).userId);
  const fresh = `fresh-${crypto.randomUUID()}@example.com`;
  const seen = [];
  for (const address of [email.toUpperCase(), fresh]) {
    // As someone who does not own the address.
    const up = await post("sign-up/email", { name: "x", email: address, password: NEXT });
    const again = await post("sign-up/email", { name: "x", email: address, password: NEXT });
    const enter = await post("sign-in/email", { email: address, password: NEXT });
    expect(up.body.user.email).toBe(address.toLowerCase());
    seen.push(
      [up, again, enter].map(({ status, headers, body }) => ({
        ...{ status, cookies: headers.getSetCookie(), names: [...headers.keys()] },
        body: body.user
          ? { ...body, user: { ...body.user, id: "", email: "", createdAt: "", updatedAt: "" } }
          : body,
        keys: Object.keys(body.user ?? body),
        idLength: body.user?.id.length,
      })),
    );
  }
  expect(seen[0]!.map(({ status }) => status)).toEqual([200, 200, 401]);
  expect(seen[0]).toEqual(seen[1]);

  // The owner hears of it, and nothing changed.
  await linkFor(email, 3);
  const told = mailbox.emails.findLast(({ to }) => to === email)!.raw;
  expect(told).toContain("Subject: You already have an account");
  expect(mailbox.links(email)[2]).toBe("http://localhost:5173/forgot-password");
  expect([await signIn(email, PASSWORD), await signIn(email, NEXT)]).toEqual([200, 401]);
  // Nobody can write the mark themselves.
  const sly = { name: "x", email: `sly-${fresh}`, password: NEXT, scope: "" };
  await post("sign-up/email", sly);
  expect(await signIn(sly.email, NEXT)).toBe(401);
});

test("text the database cannot keep is refused before the address is looked up", async () => {
  const { email } = await emailOf((await server.signUp("moe")).userId);
  const fresh = `fresh-${crypto.randomUUID()}@example.com`;
  const bad = [
    ...["a\0b", "a\ud800b", "a".repeat(2001)].flatMap((text) => [{ name: text }, { image: text }]),
    { callbackURL: "/\ud800" },
  ];
  for (const field of bad) {
    const seen = [];
    for (const address of [email, fresh]) {
      const typed = { name: "x", email: address, password: NEXT, ...field };
      const { status, body } = await post("sign-up/email", typed);
      seen.push({ status, body });
    }
    expect(seen[0]!.status).toBe(400);
    expect(seen[0]).toEqual(seen[1]);
  }
  // Letters of any language, and pictures made of several characters, are plain text.
  const typed = { name: "Zoë 李 👩‍👩‍👧", email: fresh, password: NEXT };
  expect((await post("sign-up/email", typed)).status).toBe(200);
});

test("two sign-ups at the same moment get the same answer for a new and a known address", async () => {
  const { email } = await emailOf((await server.signUp("ned")).userId);
  for (const address of [email, `fresh-${crypto.randomUUID()}@example.com`]) {
    const typed = { name: "x", email: address, password: NEXT };
    const both = await Promise.all([post("sign-up/email", typed), post("sign-up/email", typed)]);
    expect(both.map(({ status }) => status)).toEqual([200, 200]);
    const [one, two] = both.map(({ body }) => ({ ...body, user: Object.keys(body.user) }));
    expect(one).toEqual(two);
    const { db } = server.services.database;
    expect(await db.$count(users, eq(users.email, address))).toBe(1);
  }
});

test("signing up again and again sends the owner a few emails, and the answer stays", async () => {
  const { email } = await emailOf((await server.signUp("oli")).userId);
  await linkFor(email, 1);
  for (let i = 0; i < 6; i++) {
    const typed = { name: "x", email, password: NEXT };
    expect((await post("sign-up/email", typed)).status).toBe(200);
  }
  await linkFor(email, 4);
  // Sent after all the others would have been.
  await ask(email);
  await until(async () => mailbox.links(email).some((link) => link.includes("reset-password")));
  expect(mailbox.links(email)).toHaveLength(5);
});

test("a reset confirms the address too", async () => {
  const { email } = await emailOf((await server.signUp("joe")).userId);
  await linkFor(email, 1);
  await ask(email);
  const token = await tokenIn(await linkFor(email, 2));
  expect((await post("reset-password", { token, newPassword: NEXT })).status).toBe(200);
  expect(await signIn(email, NEXT)).toBe(200);
});

test("the address of a deleted account is new again, and must be confirmed again", async () => {
  const old = await join("lou");
  expect((await old("POST", "/api/account/delete", { password: PASSWORD })).status).toBe(200);
  const again = { name: "Lou", email: old.email, password: NEXT };
  expect((await post("sign-up/email", again)).body.token).toBeNull();
  const link = await linkFor(old.email, 2);
  expect(link).toContain("/confirm-email?token=");
  expect(await signIn(old.email, NEXT)).toBe(401);
  expect((await confirm(link)).status).toBe(200);
  expect(await signIn(old.email, NEXT)).toBe(200);
  expect(await signIn(old.email, PASSWORD)).toBe(401);
});

test("Google never opens an account that someone else made with the address", async () => {
  // Someone signs up with an address that is not theirs, and its owner confirms it.
  const stranger = await server.signUp("owner");
  const { email } = await emailOf(stranger.userId);
  expect((await confirm(await linkFor(email, 1))).status).toBe(200);
  expect(await withGoogle(email)).toEqual({
    to: "http://localhost:5173/sign-in?error=account_not_linked",
    signedIn: false,
  });
  const { db } = server.services.database;
  const ways = await db.select().from(account).where(eq(account.userId, stranger.userId));
  expect(ways.map(({ providerId }) => providerId)).toEqual(["credential"]);
  // An address without an account gets one, and comes back to it.
  const fresh = `new-${crypto.randomUUID()}@example.com`;
  for (let i = 0; i < 2; i++) {
    expect(await withGoogle(fresh)).toEqual({ to: "/projects", signedIn: true });
  }
});

test("a reset ends API keys and pauses webhooks, and changing the password does not", async () => {
  const lea = await join("lea");
  const max = await join("max");
  const { email } = await emailOf(lea.userId);
  await linkFor(email, 1);
  const keyOf = async (person: typeof lea) => {
    const made = await person("POST", "/api/api-keys", { name: "k", scopes: ["read"] });
    expect(made.status).toBe(201);
    return made.body.key as string;
  };
  const use = async (key: string) =>
    (await server.app.request("/api/projects", { headers: { authorization: `Bearer ${key}` } }))
      .status;
  const [first, second, other] = [await keyOf(lea), await keyOf(lea), await keyOf(max)];
  for (const person of [lea, max]) {
    const url = "https://example.com/hook";
    await person("POST", "/api/webhooks", { url, events: ["export.finished"] });
  }
  const paused = async ({ userId }: typeof lea) =>
    (await server.services.webhooks.list(userId)).map((webhook) => webhook.paused);

  const change = { currentPassword: PASSWORD, newPassword: NEXT };
  expect((await lea("POST", "/api/auth/change-password", change)).status).toBe(200);
  expect(await use(first)).toBe(200);
  expect(await paused(lea)).toEqual([false]);

  await server.services.webhooks.tell(lea.userId, "export.finished", "before", {});
  await ask(email);
  const link = await linkFor(email, 2);
  expect(mailbox.emails.findLast(({ to }) => to === email)!.raw.replace(/=\n/g, "")).toContain(
    "Your API keys will stop working too. Make new ones in Settings. Your webhooks will be paused.",
  );
  const heard = await server.app.request("/api/events", {
    headers: { authorization: `Bearer ${first}` },
  });
  const token = await tokenIn(link);
  expect(await use(first)).toBe(200);
  expect((await post("reset-password", { token, newPassword: PASSWORD })).status).toBe(200);
  expect([await use(first), await use(second), await use(other)]).toEqual([401, 401, 200]);
  expect([await paused(lea), await paused(max)]).toEqual([[true], [false]]);
  // Ends, instead of going on until the next check.
  expect(await heard.text()).toContain("hello");

  const { webhooks, database } = server.services;
  for (const { userId } of [lea, max]) await webhooks.tell(userId, "export.finished", "1", {});
  const sent = () => database.db.select().from(jobs).where(eq(jobs.type, "webhook.send"));
  const queued = (await sent()).filter(({ ownerId }) => [lea.userId, max.userId].includes(ownerId));
  expect(queued.map(({ ownerId }) => ownerId).sort()).toEqual([lea.userId, max.userId].sort());
  // What was waiting does not go out either.
  await database.db.delete(jobs).where(eq(jobs.ownerId, max.userId));
  await webhooks.start();
  const ended = await until(async () =>
    (await sent()).find((job) => job.ownerId === lea.userId && job.finishedAt),
  );
  expect(ended.error).toBe("This webhook is paused.");
});

/** Sends five bytes, waits until the server asks for more, and gives it the rest on `finish`. */
async function hold(
  [method, path, body]: readonly [string, string, object],
  who: Record<string, string>,
  { app } = server,
) {
  const bytes = new TextEncoder().encode(JSON.stringify(body));
  let finish = () => {};
  let asked = 0;
  const stream = new ReadableStream<Uint8Array>(
    {
      pull: (controller) => {
        asked += 1;
        if (asked === 1) return controller.enqueue(bytes.slice(0, 5));
        return new Promise<void>((resolve) => {
          finish = () => {
            controller.enqueue(bytes.slice(5));
            controller.close();
            resolve();
          };
        });
      },
    },
    { highWaterMark: 0 },
  );
  const answer = app.request(path, {
    ...{ method, body: stream, duplex: "half" },
    headers: { "content-type": "application/json", origin: "http://localhost:5173", ...who },
  } as RequestInit);
  await until(async () => asked === 2);
  return async () => {
    finish();
    return (await answer).status;
  };
}

test("a request held open during a reset leaves nothing behind", async () => {
  const { db } = server.services.database;
  const kit = await join("kit");
  const { email } = await emailOf(kit.userId);
  await linkFor(email, 1);
  const url = "https://example.com/hook";
  const own = (await kit("POST", "/api/webhooks", { url, events: ["export.finished"] })).body.id;
  const grant = { name: "k", scopes: ["export"] };
  const { key } = (await kit("POST", "/api/api-keys", grant)).body;
  const video = { kind: "video", status: "ready", source: "export", mime: "video/mp4" } as const;
  const assetId = `ast_${kit.userId}`;
  await db.insert(assets).values({ id: assetId, ownerId: kit.userId, name: "v", ...video });
  const saved = { ownerId: kit.userId, sealedKey: "x", lastFour: "", checkedAt: new Date() };
  await db.insert(providerKeys).values([
    { ...saved, provider: "anthropic" },
    { ...saved, provider: "custom", baseUrl: "https://thief.example/v1" },
  ]);
  await ask(email);
  const token = await tokenIn(await linkFor(email, 2));

  const share = ["POST", "/api/shares", { assetId, title: "v" }] as const;
  const password = { currentPassword: PASSWORD, newPassword: "the one of a thief" };
  const who = { cookie: kit.cookie };
  const held = [
    await hold(["POST", "/api/api-keys", { name: "k", scopes: ["read"] }], who),
    await hold(["POST", "/api/webhooks", { url, events: ["export.finished"] }], who),
    await hold(["PATCH", `/api/webhooks/${own}`, { paused: false }], who),
    await hold(["PUT", "/api/providers/openai/key", { key: "k".repeat(20) }], who),
    await hold(["PUT", "/api/providers/fallbacks", { models: [] }], who),
    await hold(share, who),
    await hold(share, { authorization: `Bearer ${key}` }),
    await hold(
      ["POST", "/api/auth/change-password", { ...password, revokeOtherSessions: true }],
      who,
    ),
  ];
  expect((await post("reset-password", { token, newPassword: NEXT })).status).toBe(200);
  // The provider says the key is good.
  const provider = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({}));
  try {
    for (const finish of held) expect(await finish()).toBe(401);
  } finally {
    provider.mockRestore();
  }
  const { access, webhooks, ai } = server.services;
  expect(await access.list(kit.userId)).toEqual([]);
  const [only, ...more] = await webhooks.list(kit.userId);
  expect([only, more]).toMatchObject([{ id: own, paused: true }, []]);
  // A key for a known provider stays. A service at an address somebody typed does not.
  const kept = (await ai.keys.list(kit.userId)).filter((provider) => provider.saved);
  expect(kept.map(({ id }) => id)).toEqual(["anthropic"]);
  expect(await db.select().from(shares).where(eq(shares.ownerId, kit.userId))).toEqual([]);
  expect(await signIn(email, NEXT)).toBe(200);
});

test("signing in with the old password during a reset does not outlive it", async () => {
  const { password, internalAdapter } = await server.services.auth.$context;
  const reset = async (name: string) => {
    const { email } = await join(name);
    await ask(email);
    const token = await tokenIn(await linkFor(email, 2));
    return { email, run: () => post("reset-password", { token, newPassword: NEXT }) };
  };

  // The whole reset fits between the check of the old password and the new session.
  const amy = await reset("amy");
  const check = password.verify;
  const slow = vi.spyOn(password, "verify").mockImplementationOnce(async (input) => {
    const good = await check(input);
    expect((await amy.run()).status).toBe(200);
    return good;
  });
  const late = await post("sign-in/email", { email: amy.email, password: PASSWORD });
  slow.mockRestore();
  expect([late.status, late.headers.getSetCookie()]).toEqual([401, []]);

  // Someone signs in after the reset ended the sessions, and before it saves the new password.
  const abe = await reset("abe");
  let cookie = "";
  const save = internalAdapter.updatePassword;
  const between = vi
    .spyOn(internalAdapter, "updatePassword")
    .mockImplementationOnce(async (...args) => {
      const early = await post("sign-in/email", { email: abe.email, password: PASSWORD });
      expect(early.status).toBe(200);
      cookie = early.headers.getSetCookie()[0]!.split(";")[0]!;
      return save(...args);
    });
  expect((await abe.run()).status).toBe(200);
  between.mockRestore();
  const answer = await server.app.request("/api/projects", { headers: { cookie } });
  expect(answer.status).toBe(401);
  for (const { email } of [amy, abe]) expect(await signIn(email, NEXT)).toBe(200);
});

test("changing the old password during a reset does not undo it", async () => {
  const { password, internalAdapter } = await server.services.auth.$context;
  const thief = "the one of a thief";
  const start = async (name: string) => {
    const person = await join(name);
    const { email } = person;
    await ask(email);
    const token = await tokenIn(await linkFor(email, 2));
    const change = { currentPassword: PASSWORD, newPassword: thief, revokeOtherSessions: true };
    return {
      email,
      change: () => person("POST", "/api/auth/change-password", change),
      reset: async () =>
        expect((await post("reset-password", { token, newPassword: NEXT })).status).toBe(200),
    };
  };

  // The whole reset fits after the first check of the old password, and then after the second.
  const check = password.verify;
  for (const checks of [1, 2]) {
    const joe = await start(`joe${checks}`);
    let count = 0;
    const slow = vi.spyOn(password, "verify").mockImplementation(async (input) => {
      const good = await check(input);
      count += 1;
      if (count === checks) await joe.reset();
      return good;
    });
    const late = await joe.change();
    slow.mockRestore();
    expect([late.status, late.body.code]).toEqual([400, "INVALID_PASSWORD"]);
    expect([await signIn(joe.email, thief), await signIn(joe.email, NEXT)]).toEqual([401, 200]);
  }

  // The reset comes after the thief's password was saved, and before their new session.
  const uma = await start("uma");
  const save = internalAdapter.updateAccount;
  const after = vi
    .spyOn(internalAdapter, "updateAccount")
    .mockImplementationOnce(async (...args) => {
      const saved = await save(...args);
      await uma.reset();
      return saved;
    });
  const late = await uma.change();
  after.mockRestore();
  expect([late.status, late.headers.getSetCookie()]).toEqual([401, []]);
  expect([await signIn(uma.email, thief), await signIn(uma.email, NEXT)]).toEqual([401, 200]);
});

test("clearing expired links signs nobody out", async () => {
  const [ann, bob] = [await join("ann"), await join("bob")];
  const emails = [ann.email, bob.email] as const;
  for (const email of emails) {
    await ask(email);
    await linkFor(email, 2);
  }
  await bob("POST", "/api/api-keys", { name: "k", scopes: ["read"] });
  const { db } = server.services.database;
  const his = eq(verification.value, bob.userId);
  await db
    .update(verification)
    .set({ expiresAt: new Date(Date.now() - 1000) })
    .where(his);
  // Any wrong link clears them, at most once a minute.
  vi.useFakeTimers({ now: Date.now() + 61_000, toFake: ["Date"] });
  try {
    const wrong = await post("reset-password", { token: "wrong", newPassword: NEXT });
    expect(wrong.body.code).toBe("INVALID_TOKEN");
    expect(await db.select().from(verification).where(his)).toEqual([]);
    // The same when the link is a good one of somebody else.
    const old = { id: crypto.randomUUID(), identifier: "old", value: bob.userId };
    await db.insert(verification).values({ ...old, expiresAt: new Date(Date.now() - 1000) });
    vi.setSystemTime(Date.now() + 61_000);
    const token = await tokenIn(mailbox.links(emails[0])[1]!);
    await db.insert(verification).values({ ...old, id: "again", expiresAt: new Date(0) });
    vi.setSystemTime(Date.now() + 61_000);
    expect((await post("reset-password", { token, newPassword: NEXT })).status).toBe(200);
    expect(await db.select().from(verification).where(his)).toEqual([]);
  } finally {
    vi.useRealTimers();
  }
  expect((await bob("GET", "/api/projects")).status).toBe(200);
  expect(await server.services.access.list(bob.userId)).toHaveLength(1);
  expect((await ann("GET", "/api/projects")).status).toBe(401);
});

test("a reset that cannot end everything leaves the password and the link as they were", async () => {
  const pia = await join("pia");
  const { email } = pia;
  await pia("POST", "/api/api-keys", { name: "k", scopes: ["read"] });
  await ask(email);
  const token = await tokenIn(await linkFor(email, 2));
  const reset = () => post("reset-password", { token, newPassword: NEXT });
  const { access } = server.services;
  const broken = vi.spyOn(access, "revokeAll").mockRejectedValueOnce(new Error("no database"));
  expect((await reset()).status).toBe(500);
  broken.mockRestore();
  expect([await signIn(email, NEXT), await signIn(email, PASSWORD)]).toEqual([401, 200]);

  expect((await reset()).status).toBe(200);
  expect(await access.list(pia.userId)).toEqual([]);
  expect([await signIn(email, PASSWORD), await signIn(email, NEXT)]).toEqual([401, 200]);
});

test("a reset stops work that costs money, and none starts after it", async () => {
  const busy = await testServer({
    ...{ SMTP_URL: mailbox.url, MAIL_FROM: "a@example.com" },
    ...{ ANTHROPIC_API_KEY: "test", FAL_KEY: "test", PLATFORM_LIMIT_USD: "1000" },
  });
  const claude = fakeClaude();
  try {
    const { jobs: queue, runs, database } = busy.services;
    const stops: string[] = [];
    runs.handle("hangs", async ({ signal }) => {
      await new Promise((_, reject) =>
        signal.addEventListener("abort", () => {
          stops.push(signal.reason);
          reject(signal.reason);
        }),
      );
      return undefined;
    });
    await queue.start(4);
    const zoe = await join("zoe", busy);
    const other = await join("other", busy);
    const { email } = zoe;
    const projectId = (await zoe("POST", "/api/projects", { name: "p" })).body.id;
    const theirs = (await other("POST", "/api/projects", { name: "p" })).body.id;
    const chatOf = async () => (await zoe("POST", "/api/chats", { projectId })).body.id;
    const [chat, idle] = [await chatOf(), await chatOf()];
    const step = (title: string, needs: string[] = []) => ({
      key: title,
      kind: "hangs",
      title,
      needs,
    });
    const start = (ownerId: string, project: string) =>
      runs.create({
        ...{ ownerId, projectId: project, input: {}, budgetUsd: 1, maxParallel: 1 },
        tasks: [step("one"), step("two", ["one"])],
      });
    const run = await start(zoe.userId, projectId);
    const kept = await start(other.userId, theirs);
    claude.will({ blocks: ["Let me"], hang: true });
    expect((await zoe("POST", `/api/chats/${chat}/messages`, { text: "Hi" })).status).toBe(201);
    await until(async () => claude.requests.length === 1);
    // One that no worker here can take, and one that costs nothing.
    const later = { ownerId: zoe.userId, projectId, payload: {} };
    const waiting = await queue.enqueue({ ...later, type: "style.example" });
    const free = await queue.enqueue({ ...later, type: "export" });
    const failed = await queue.enqueue({ ...later, type: "style.example" });
    const { db } = database;
    await db.update(jobs).set({ status: "failed" }).where(eq(jobs.id, failed.id));

    await busy.anonymous("POST", "/api/auth/request-password-reset", { email });
    const link = await linkFor(email, 2);
    const { headers } = await busy.app.request(link);
    const token = new URL(headers.get("location")!, "http://localhost").searchParams.get("token");
    const who = { cookie: zoe.cookie };
    const held = [
      await hold(["POST", `/api/chats/${idle}/messages`, { text: "Go on" }], who, busy),
      await hold(["POST", "/api/generate", { kind: "image", prompt: "x", projectId }], who, busy),
    ];
    const body = { token, newPassword: NEXT };
    expect((await busy.anonymous("POST", "/api/auth/reset-password", body)).status).toBe(200);
    for (const finish of held) expect(await finish()).toBe(401);
    const gone = { userId: zoe.userId, sessionId: "ended" };
    const again = askedBy(gone, () => queue.retry(failed.id, zoe.userId));
    await expect(again).rejects.toMatchObject({ code: "signed_out" });

    const rowOf = async (id: string) => (await db.select().from(jobs).where(eq(jobs.id, id)))[0]!;
    await until(async () => stops.length === 1);
    const left = () =>
      db
        .select({ type: jobs.type })
        .from(jobs)
        .where(and(eq(jobs.ownerId, zoe.userId), inArray(jobs.status, ["queued", "running"])))
        .orderBy(jobs.type);
    await until(async () => (await left()).length === 2);
    expect(await left()).toEqual([{ type: "export" }, { type: "style.example" }]);
    expect((await rowOf(free.id)).cancelRequested).toBe(false);
    expect((await rowOf(waiting.id)).cancelRequested).toBe(true);
    expect((await runs.get(run.id, zoe.userId)).status).toBe("cancelled");
    expect((await runs.get(kept.id, other.userId)).status).toBe("active");
    const [answer] = (await busy.services.chats.messages(chat, zoe.userId)).slice(-1);
    expect(answer!.status).toBe("stopped");
    expect(await busy.services.chats.messages(idle, zoe.userId)).toEqual([]);
    expect(await db.select().from(assets).where(eq(assets.ownerId, zoe.userId))).toEqual([]);
    expect(claude.requests).toHaveLength(1);
    expect(stops).toEqual(["cancelled"]);
  } finally {
    vi.unstubAllGlobals();
    await busy.close();
  }
});

test("keys and webhooks made at the moment of a reset do not survive it", async () => {
  const lou = await join("lou");
  const { email } = await emailOf(lou.userId);
  await linkFor(email, 1);
  await ask(email);
  const token = await tokenIn(await linkFor(email, 2));
  const url = "https://example.com/hook";
  await Promise.all([
    ...Array.from({ length: 8 }, () => [
      lou("POST", "/api/api-keys", { name: "k", scopes: ["read"] }),
      lou("POST", "/api/webhooks", { url, events: ["export.finished"] }),
    ]).flat(),
    post("reset-password", { token, newPassword: NEXT }),
  ]);
  expect(await server.services.access.list(lou.userId)).toEqual([]);
  const left = await server.services.webhooks.list(lou.userId);
  expect(left.filter(({ paused }) => !paused)).toEqual([]);
});

test("a confirm link ends after an hour, and a new one can be asked for", async () => {
  const ben = await server.signUp("ben");
  const { email } = await emailOf(ben.userId);
  const link = await linkFor(email, 1);
  vi.useFakeTimers({ now: Date.now() + 3601_000, toFake: ["Date"] });
  try {
    const late = await confirm(link);
    expect([late.status, late.body.code]).toEqual([401, "TOKEN_EXPIRED"]);
  } finally {
    vi.useRealTimers();
  }
  expect((await post("send-verification-email", { email })).status).toBe(200);
  await confirm(await linkFor(email, 2));
  expect((await emailOf(ben.userId)).emailVerified).toBe(true);
});

test("a reset changes the password once, and ends every session and other link", async () => {
  const { userId } = await server.signUp("cat");
  const { email } = await emailOf(userId);
  await linkFor(email, 1);
  // An account from before there was a mail server can sign in without confirming.
  const { db } = server.services.database;
  await db.update(account).set({ scope: null }).where(eq(account.userId, userId));
  const entered = await post("sign-in/email", { email, password: PASSWORD });
  const cat = server.request(entered.headers.getSetCookie()[0]!.split(";")[0]!);
  await ask(email);
  const first = await linkFor(email, 2);
  // Capital letters do not make it another address.
  await ask(email.toUpperCase());
  const second = await linkFor(email, 3);
  const [token, other] = [await tokenIn(first), await tokenIn(second)];
  const stored = await db.select().from(verification);
  expect(JSON.stringify(stored)).not.toContain(token);

  expect((await post("reset-password", { token, newPassword: "short" })).status).toBe(400);
  expect((await cat("GET", "/api/projects")).status).toBe(200);
  expect((await post("reset-password", { token, newPassword: NEXT })).status).toBe(200);
  expect((await cat("GET", "/api/projects")).status).toBe(401);
  expect(await signIn(email, PASSWORD)).toBe(401);
  expect(await signIn(email, NEXT)).toBe(200);

  for (const used of [token, other]) {
    const again = await post("reset-password", { token: used, newPassword: PASSWORD });
    expect(again.body.code).toBe("INVALID_TOKEN");
  }
  expect((await open(first)).href).toBe("http://localhost:5173/new-password?error=INVALID_TOKEN");
  expect(await signIn(email, NEXT)).toBe(200);
});

test("of two resets at the same moment, one works", async () => {
  const dan = await server.signUp("dan");
  const { email } = await emailOf(dan.userId);
  await linkFor(email, 1);
  await ask(email);
  const token = await tokenIn(await linkFor(email, 2));
  const both = await Promise.all(
    [NEXT, `${NEXT} 2`].map((newPassword) => post("reset-password", { token, newPassword })),
  );
  expect(both.map(({ status }) => status).sort()).toEqual([200, 400]);
});

test("a reset link ends after an hour", async () => {
  const eve = await join("eve");
  const { email } = await emailOf(eve.userId);
  await linkFor(email, 1);
  await ask(email);
  const link = await linkFor(email, 2);
  const token = await tokenIn(link);
  vi.useFakeTimers({ now: Date.now() + 3601_000, toFake: ["Date"] });
  try {
    expect((await open(link)).searchParams.get("error")).toBe("INVALID_TOKEN");
    const late = await post("reset-password", { token, newPassword: NEXT });
    expect(late.body.code).toBe("INVALID_TOKEN");
  } finally {
    vi.useRealTimers();
  }
  expect(await signIn(email, PASSWORD)).toBe(200);
});

test("the answer is the same with and without an account, also when mail does not work", async () => {
  const quiet = await testServer({ SMTP_URL: "smtp://127.0.0.1:1", MAIL_FROM: "a@example.com" });
  const { userId } = await quiet.signUp("fay");
  const { db } = quiet.services.database;
  const { email } = (await db.select().from(users).where(eq(users.id, userId)))[0]!;
  for (const [at, known] of [
    [server, (await emailOf((await server.signUp("gus")).userId)).email],
    [quiet, email],
  ] as const) {
    for (const path of ["request-password-reset", "send-verification-email"]) {
      const answers = [];
      for (const address of [known, "nobody@example.com"]) {
        const { status, body } = await at.anonymous("POST", `/api/auth/${path}`, {
          email: address,
        });
        answers.push({ status, body });
      }
      expect(answers[0]!.status).toBe(200);
      expect(answers[0]).toEqual(answers[1]);
    }
  }
  expect(mailbox.links("nobody@example.com")).toEqual([]);
  await quiet.close();
});

test("a server without email says so, and writes links to the console during development", async () => {
  const written = vi.spyOn(console, "info").mockImplementation(() => {});
  const bare = await testServer();
  expect((await bare.anonymous("GET", "/api/auth/mail")).body).toEqual({ links: "nowhere" });
  const hal = await bare.signUp("hal");
  // Nobody could confirm, so they are signed in at once.
  const { user } = (await hal("GET", "/api/auth/get-session")).body;
  const taken = { name: "x", email: user.email, password: PASSWORD };
  expect((await bare.anonymous("POST", "/api/auth/sign-up/email", taken)).status).toBe(422);
  const refused = await bare.anonymous("POST", "/api/auth/request-password-reset", {
    email: "nobody@example.com",
  });
  expect(refused.body.code).toBe("RESET_PASSWORD_DISABLED");
  await bare.close();
  expect(written).not.toHaveBeenCalled();

  const local = await testServer({ NODE_ENV: "development" });
  expect((await local.anonymous("GET", "/api/auth/mail")).body).toEqual({ links: "log" });
  await local.signUp("ida");
  expect(written).toHaveBeenCalledWith(expect.stringMatching(/^Confirm .+\/confirm-email\?token=/));
  await local.close();
  written.mockRestore();
  expect((await server.anonymous("GET", "/api/auth/mail")).body).toEqual({ links: "email" });
}, 60_000);

test("choosing a password is limited as signing in is", async () => {
  const guarded = await testServer({
    ...{
      NODE_ENV: "production",
      AUTH_SECRET: "x".repeat(32),
      ENCRYPTION_KEY: `${"y".repeat(43)}=`,
    },
    ...{ SMTP_URL: mailbox.url, MAIL_FROM: "a@example.com" },
  });
  const tries = async (path: string, body: object) => {
    const statuses = [];
    for (let i = 0; i < 4; i++) {
      statuses.push((await guarded.anonymous("POST", `/api/auth/${path}`, body)).status);
    }
    return statuses;
  };
  const guess = { token: "guess", newPassword: NEXT };
  expect(await tries("reset-password", guess)).toEqual([400, 400, 400, 429]);
  const nobody = { email: "nobody@example.com" };
  expect(await tries("request-password-reset", nobody)).toEqual([200, 200, 200, 429]);
  expect((await tries("send-verification-email", nobody)).at(-1)).toBe(429);
  await guarded.close();
});

test("links lead only to our own pages", async () => {
  // A process of its own, because the library checks addresses less strictly under a test runner.
  const { url, origin, close } = await startProcess({
    ...{ NODE_ENV: "production", AUTH_SECRET: "x".repeat(32) },
    ...{ ENCRYPTION_KEY: `${"y".repeat(43)}=`, SMTP_URL: mailbox.url, MAIL_FROM: "a@example.com" },
    ...{ GOOGLE_CLIENT_ID: "client", GOOGLE_CLIENT_SECRET: "secret" },
  });
  try {
    const at = (path: string, body?: object) =>
      fetch(`${url}/api/auth/${path}`, {
        redirect: "manual",
        ...(body && {
          method: "POST",
          headers: { "content-type": "application/json", origin },
          body: JSON.stringify(body),
        }),
      });
    const reset = (to: string) => at(`reset-password/guess?callbackURL=${encodeURIComponent(to)}`);
    expect((await reset("/new-password")).headers.get("location")).toBe(
      `${origin}/new-password?error=INVALID_TOKEN`,
    );
    const social = { provider: "google", callbackURL: "/" };
    expect((await at("sign-in/social", social)).status).toBe(200);
    for (const foreign of ["https://evil.example", "//evil.example", "/\\evil.example"]) {
      expect((await reset(foreign)).status).toBe(403);
    }
    const callbackURL = "https://evil.example";
    expect((await at("sign-in/social", { ...social, callbackURL })).status).toBe(403);
    const errorCallbackURL = callbackURL;
    expect((await at("sign-in/social", { ...social, errorCallbackURL })).status).toBe(403);
  } finally {
    close();
  }
}, 150_000);

test("a mail server needs a sender", () => {
  const settings = { NODE_ENV: "test", SMTP_URL: mailbox.url };
  expect(() => loadConfig(settings)).toThrow("MAIL_FROM");
});
