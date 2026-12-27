import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { user as users, verification } from "../src/db/schema.ts";
import { loadConfig } from "../src/env.ts";
import { testServer, until } from "./helpers.ts";
import { openMailbox } from "./mailbox.ts";

type Server = Awaited<ReturnType<typeof testServer>>;
let mailbox: Awaited<ReturnType<typeof openMailbox>>;
let server: Server;
beforeAll(async () => {
  mailbox = await openMailbox();
  server = await testServer({ SMTP_URL: mailbox.url, MAIL_FROM: "Picassio <hello@example.com>" });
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
/** Opens a link from an email and says where it leads. */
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
  const forged = link.replace(/token=./, "token=X");
  expect((await open(forged)).href).toBe("http://localhost:5173/confirm-email?error=INVALID_TOKEN");
  expect((await emailOf(ana.userId)).emailVerified).toBe(false);

  const confirmed = "http://localhost:5173/confirm-email";
  expect((await open(link)).href).toBe(confirmed);
  // At once, not when a copy in the cookie runs out.
  expect((await ana("GET", "/api/auth/get-session")).body.user.emailVerified).toBe(true);
  // Opened again, it changes nothing. Programs that check email open links first.
  const { updatedAt } = await emailOf(ana.userId);
  expect((await open(link)).href).toBe(confirmed);
  expect((await emailOf(ana.userId)).updatedAt).toEqual(updatedAt);
});

test("a confirm link ends after an hour, and a new one can be asked for", async () => {
  const ben = await server.signUp("ben");
  const { email } = await emailOf(ben.userId);
  const link = await linkFor(email, 1);
  vi.useFakeTimers({ now: Date.now() + 3601_000, toFake: ["Date"] });
  try {
    expect((await open(link)).searchParams.get("error")).toBe("TOKEN_EXPIRED");
  } finally {
    vi.useRealTimers();
  }
  expect((await ben("POST", "/api/auth/send-verification-email", { email })).status).toBe(200);
  await open(await linkFor(email, 2));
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
  expect(written).toHaveBeenCalledWith(expect.stringMatching(/^Confirm .+verify-email\?token=/));
  await local.close();
  written.mockRestore();
  expect((await server.anonymous("GET", "/api/auth/mail")).body).toEqual({ links: "email" });
});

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

test("a mail server needs a sender", () => {
  const settings = { NODE_ENV: "test", SMTP_URL: mailbox.url };
  expect(() => loadConfig(settings)).toThrow("MAIL_FROM");
});
