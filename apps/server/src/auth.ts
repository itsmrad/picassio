import { BASE_ERROR_CODES, betterAuth, type GenericEndpointContext } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthEndpoint, createAuthMiddleware, verifyEmail } from "better-auth/api";
import { and, eq } from "drizzle-orm";
import type { Logger } from "pino";
import { z } from "zod";
import { CLIENT_ADDRESS } from "./access/address.ts";
import { slowGuessing } from "./access/guessing.ts";
import { Limits } from "./access/limits.ts";
import type { Db } from "./db/client.ts";
import * as schema from "./db/schema.ts";
import type { Config } from "./env.ts";
import { databaseCode } from "./errors.ts";
import { createMail } from "./mail.ts";

/** In `account.scope`, which only accounts of other services use otherwise: no sign-in before confirming. */
const CONFIRM_FIRST = "confirm-first";

/** "You already have an account" emails to one address in any 15 minutes. */
const TOLD = 3;

/** The database refuses these characters or changes them, which would tell a new address from a known one. */
const isPlain = (text: unknown) =>
  typeof text !== "string" || (text.length <= 2000 && !/[\p{Cc}\p{Cs}]/u.test(text));

/** `endAccess` ends what else can act for a person, after they reset their password. */
export function createAuth(
  db: Db,
  config: Config,
  log: Logger,
  endAccess: (userId: string) => Promise<void>,
) {
  const { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret } = config;
  const guessing = slowGuessing();
  const mail = createMail(config, log);
  /** With a mail server, an answer never tells that an address has an account. Its owner gets an email. */
  const confirmFirst = !!config.SMTP_URL;
  const told = new Limits();
  const stored = drizzleAdapter(db, { provider: "pg", schema });
  /** Two sign-ups at once can both find an address free. The second must get the answer for a known one. */
  const database: typeof stored = (options) => {
    const adapter = stored(options);
    const create: typeof adapter.create = async (data) => {
      try {
        return await adapter.create(data);
      } catch (err) {
        if (data.model !== "user" || databaseCode(err) !== "23505") throw err;
        // The library answers a 403 here as it answers a known address, when `autoSignIn` is off.
        const { USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: taken } = BASE_ERROR_CODES;
        throw APIError.from(confirmFirst ? "FORBIDDEN" : "UNPROCESSABLE_ENTITY", taken);
      }
    };
    // The library's own "transaction" would go around this. It is none: each write stands alone.
    const own: typeof adapter = { ...adapter, create, transaction: (run) => run(own) };
    return own;
  };
  const link = (path: string) => new URL(path, config.APP_URL).href;
  /** Sessions first, because `lockAsker` lets nobody in without one. */
  const signOutEverywhere = async (userId: string) => {
    await db.delete(schema.session).where(eq(schema.session.userId, userId));
    await endAccess(userId);
  };
  const passwordOf = async (userId: string) => {
    const { userId: owner, providerId, password } = schema.account;
    const mine = and(eq(owner, userId), eq(providerId, "credential"));
    return (await db.select({ hash: password }).from(schema.account).where(mine))[0]?.hash;
  };
  /** Whether this is the password now. Checking takes a while, so it looks again afterwards. */
  const isPassword = async (userId: string, password: string, c: GenericEndpointContext) => {
    const hash = await passwordOf(userId);
    if (!hash || !(await c.context.password.verify({ hash, password }))) return false;
    return hash === (await passwordOf(userId));
  };
  return betterAuth({
    appName: "Picassio",
    baseURL: config.APP_URL,
    basePath: "/api/auth",
    secret: config.AUTH_SECRET,
    database,
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 10,
      revokeSessionsOnPasswordReset: true,
      // Without signing in, a new address and a known one get the same answer.
      autoSignIn: !confirmFirst,
      onExistingUserSignUp:
        mail &&
        (async ({ user }) => {
          if (told.take(user.email, TOLD, 15 * 60_000)) return;
          mail(user.email, "exists", link("/forgot-password"));
        }),
      sendResetPassword:
        mail &&
        // Better Auth checks the link, then goes on to our page, with `error` when it is no longer good.
        (async ({ user, token }) =>
          mail(
            user.email,
            "reset",
            link(`/api/auth/reset-password/${token}?callbackURL=%2Fnew-password`),
          )),
      onPasswordReset: async ({ user }, request) => {
        // The other links this person asked for must not work either.
        await db.delete(schema.verification).where(eq(schema.verification.value, user.id));
        // Again, because the old password still worked until the new one was saved.
        await signOutEverywhere(user.id);
        // The link came by email, so the address is theirs.
        await db
          .update(schema.user)
          .set({ emailVerified: true })
          .where(eq(schema.user.id, user.id));
        guessing.passwordReset(user.email, request);
      },
    },
    hooks: {
      before: createAuthMiddleware(async ({ path, body }) => {
        if (path !== "/sign-up/email") return;
        if ([body?.name, body?.image, body?.callbackURL].every(isPlain)) return;
        throw new APIError("BAD_REQUEST", { code: "INVALID_TEXT", message: "Use plain text." });
      }),
    },
    databaseHooks: {
      verification: {
        delete: {
          // Before the link is used up and the password saved. If this fails, neither happens, and
          // the link still works. Expired links are not used: any reset clears those of everyone.
          before: async ({ value: userId, expiresAt }, c) => {
            if (c?.path === "/reset-password" && expiresAt > new Date())
              await signOutEverywhere(userId);
          },
        },
      },
      account: {
        create: {
          // Accounts made while no email was sent lack this mark, and need not confirm.
          before: async (account) => {
            if (!confirmFirst || account.providerId !== "credential") return;
            return { data: { ...account, scope: CONFIRM_FIRST } };
          },
        },
        update: {
          // A reset may have saved a new password since the current one was checked.
          // shortcut: a reset between this look and the save still loses, when the library can save
          // only over the password it checked.
          before: async (_, c) => {
            if (c?.path !== "/change-password") return;
            const { user } = c.context.session!;
            if (!(await isPassword(user.id, c.body.currentPassword, c)))
              throw APIError.from("BAD_REQUEST", BASE_ERROR_CODES.INVALID_PASSWORD);
          },
        },
      },
      session: {
        create: {
          // The same answer as for a wrong password. Another one would tell whoever just signed up
          // with the address that it had no account before.
          before: async ({ userId }) => {
            if (!confirmFirst) return;
            const [waiting] = await db
              .select({ id: schema.user.id })
              .from(schema.user)
              .innerJoin(schema.account, eq(schema.account.userId, schema.user.id))
              .where(
                and(
                  eq(schema.user.id, userId),
                  eq(schema.user.emailVerified, false),
                  eq(schema.account.scope, CONFIRM_FIRST),
                ),
              )
              .limit(1);
            if (waiting) {
              throw APIError.from("UNAUTHORIZED", BASE_ERROR_CODES.INVALID_EMAIL_OR_PASSWORD);
            }
          },
          // The password may have been changed after it was checked. A reset that saves it only
          // after this look ends the session itself, in `onPasswordReset`.
          after: async (session, c) => {
            const typed =
              c?.path === "/sign-in/email"
                ? c.body.password
                : c?.path === "/change-password" && c.body.newPassword;
            if (!c || !typed || (await isPassword(session.userId, typed, c))) return;
            await db.delete(schema.session).where(eq(schema.session.id, session.id));
            throw APIError.from("UNAUTHORIZED", BASE_ERROR_CODES.INVALID_EMAIL_OR_PASSWORD);
          },
        },
      },
    },
    emailVerification: {
      sendOnSignUp: !!mail,
      sendVerificationEmail:
        mail &&
        (async ({ user, token }) =>
          mail(user.email, "confirm", link(`/confirm-email?token=${token}`))),
    },
    // Confirms when a link is opened, which programs that check email do too. See /confirm-email below.
    disabledPaths: ["/verify-email"],
    // Whoever made the account with a password may not be the owner of the address.
    account: { accountLinking: { disableImplicitLinking: true } },
    verification: { storeIdentifier: "hashed" },
    socialProviders: clientId && clientSecret ? { google: { clientId, clientSecret } } : {},
    // No cookie cache: it would keep a session that was signed out working for minutes.
    session: { expiresIn: 30 * 24 * 3600 },
    rateLimit: {
      enabled: config.NODE_ENV === "production",
      window: 60,
      max: 100,
      // As for signing in. Asking for an email is limited to 3 a minute without being told.
      customRules: {
        "/reset-password": { window: 10, max: 3 },
        ...(confirmFirst && { "/sign-up/email": { window: 60, max: 3 } }),
      },
    },
    plugins: [
      guessing.plugin,
      {
        id: "mail",
        endpoints: {
          /** Where links go, so that the pages can say when no email will come. */
          mail: createAuthEndpoint("/mail", { method: "GET" }, async (c) =>
            c.json({ links: config.SMTP_URL ? "email" : mail ? "log" : "nowhere" }),
          ),
          /** For the button on our page. */
          confirm: createAuthEndpoint(
            "/confirm-email",
            { method: "POST", body: z.object({ token: z.string() }) },
            async (c) => {
              await verifyEmail({ ...c, method: "GET", body: undefined, query: c.body });
              return c.json({ ok: true });
            },
          ),
        },
      },
    ],
    // app.ts sets this header itself, so a caller cannot choose their own address.
    advanced: { ipAddress: { ipAddressHeaders: [CLIENT_ADDRESS] } },
    telemetry: { enabled: false },
    // Its own log is the console, which our filter for secrets never sees.
    logger: {
      log: (level, message, ...rest) =>
        log[level]({ err: rest.find((r) => r instanceof Error) }, message),
    },
    onAPIError: {
      // Our sign-in page says what went wrong with Google.
      errorURL: link("/sign-in"),
      onError: (err) => {
        const refused = (err as { statusCode?: number }).statusCode;
        if (!refused || refused >= 500) log.error({ err }, "signing in failed");
      },
    },
  });
}
export type Auth = ReturnType<typeof createAuth>;
