import { BASE_ERROR_CODES, betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthEndpoint, verifyEmail } from "better-auth/api";
import { and, eq } from "drizzle-orm";
import type { Logger } from "pino";
import { z } from "zod";
import { CLIENT_ADDRESS } from "./access/address.ts";
import { slowGuessing } from "./access/guessing.ts";
import type { Db } from "./db/client.ts";
import * as schema from "./db/schema.ts";
import type { Config } from "./env.ts";
import { createMail } from "./mail.ts";

/** In `account.scope`, which only accounts of other services use otherwise: no sign-in before confirming. */
const CONFIRM_FIRST = "confirm-first";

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
  const link = (path: string) => new URL(path, config.APP_URL).href;
  return betterAuth({
    appName: "Picassio",
    baseURL: config.APP_URL,
    basePath: "/api/auth",
    secret: config.AUTH_SECRET,
    database: drizzleAdapter(db, { provider: "pg", schema }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 10,
      revokeSessionsOnPasswordReset: true,
      // Without signing in, a new address and a known one get the same answer.
      autoSignIn: !confirmFirst,
      onExistingUserSignUp:
        mail && (async ({ user }) => mail(user.email, "exists", link("/forgot-password"))),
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
        // The link came by email, so the address is theirs.
        await db
          .update(schema.user)
          .set({ emailVerified: true })
          .where(eq(schema.user.id, user.id));
        await endAccess(user.id);
        guessing.passwordReset(user.email, request);
      },
    },
    databaseHooks: {
      account: {
        create: {
          // Accounts made while no email was sent lack this mark, and need not confirm.
          before: async (account) => {
            if (!confirmFirst || account.providerId !== "credential") return;
            return { data: { ...account, scope: CONFIRM_FIRST } };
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
      errorURL: link("/"),
      onError: (err) => {
        const refused = (err as { statusCode?: number }).statusCode;
        if (!refused || refused >= 500) log.error({ err }, "signing in failed");
      },
    },
  });
}
export type Auth = ReturnType<typeof createAuth>;
