import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { account, jobs, user as users, verification } from "../src/db/schema.ts";
import { loadConfig } from "../src/env.ts";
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

  expect((await confirm(link)).status).toBe(200);
  // At once, not when a copy in the cookie runs out.
  expect((await ana("GET", "/api/auth/get-session")).body.user.emailVerified).toBe(true);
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

test("Google never opens an account that someone else made with the address", async () => {
  // Someone signs up with an address that is not theirs, and its owner confirms it.
  const stranger = await server.signUp("owner");
  const { email } = await emailOf(stranger.userId);
  expect((await confirm(await linkFor(email, 1))).status).toBe(200);
  expect(await withGoogle(email)).toEqual({
    to: "http://localhost:5173/?error=account_not_linked",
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
  const lea = await server.signUp("lea");
  const max = await server.signUp("max");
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

  await ask(email);
  const link = await linkFor(email, 2);
  expect(mailbox.emails.findLast(({ to }) => to === email)!.raw.replace(/=\n/g, "")).toContain(
    "Your API keys will stop working too. Make new ones in Settings.",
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
  const queued = await database.db.select().from(jobs).where(eq(jobs.type, "webhook.send"));
  expect(queued.map(({ ownerId }) => ownerId)).toEqual([max.userId]);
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
  expect((await ben("POST", "/api/auth/send-verification-email", { email })).status).toBe(200);
  await confirm(await linkFor(email, 2));
  expect((await emailOf(ben.userId)).emailVerified).toBe(true);
});

test("a reset changes the password once, and ends every session and other link", async () => {
  const cat = await server.signUp("cat");
  const { email } = await emailOf(cat.userId);
  await linkFor(email, 1);
  // An account that never confirmed its address can sign in.
  expect(await signIn(email, PASSWORD)).toBe(200);
  await ask(email);
  const first = await linkFor(email, 2);
  // Capital letters do not make it another address.
  await ask(email.toUpperCase());
  const second = await linkFor(email, 3);
  const [token, other] = [await tokenIn(first), await tokenIn(second)];
  const stored = await server.services.database.db.select().from(verification);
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

test("an open stream of events ends with its session", async () => {
  const kim = await server.signUp("kim");
  const { body } = await server.app.request("/api/events", { headers: { cookie: kim.cookie } });
  const reader = body!.pipeThrough(new TextDecoderStream()).getReader();
  expect((await reader.read()).value).toContain("hello");
  await kim("POST", "/api/auth/sign-out", {});
  vi.useFakeTimers({ now: Date.now() + 15_000, toFake: ["Date"] });
  try {
    const secret = { ownerId: kim.userId, projectId: null, type: "secret", data: {} };
    await server.services.events.publish(secret);
    expect(await reader.read()).toEqual({ value: undefined, done: true });
  } finally {
    vi.useRealTimers();
  }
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
  const eve = await server.signUp("eve");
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
  const fay = await quiet.signUp("fay");
  const { email } = (await fay("GET", "/api/auth/get-session")).body.user;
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
  await bare.signUp("hal");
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
  const { url, close } = await startProcess({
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
          headers: { "content-type": "application/json", origin: url },
          body: JSON.stringify(body),
        }),
      });
    const reset = (to: string) => at(`reset-password/guess?callbackURL=${encodeURIComponent(to)}`);
    expect((await reset("/new-password")).headers.get("location")).toBe(
      `${url}/new-password?error=INVALID_TOKEN`,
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
}, 90_000);

test("a mail server needs a sender", () => {
  const settings = { NODE_ENV: "test", SMTP_URL: mailbox.url };
  expect(() => loadConfig(settings)).toThrow("MAIL_FROM");
});
