import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { createAuthEndpoint } from "better-auth/api";
import { eq } from "drizzle-orm";
import type { Logger } from "pino";
import { CLIENT_ADDRESS } from "./access/address.ts";
import type { Db } from "./db/client.ts";
import * as schema from "./db/schema.ts";
import type { Config } from "./env.ts";
import { createMail } from "./mail.ts";

export function createAuth(db: Db, config: Config, log: Logger) {
  const { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret } = config;
  const mail = createMail(config, log);
  /** Better Auth checks the link, then goes on to our page, with `error` when it is no longer good. */
  const link = (path: string, page: string) => {
    const url = new URL(`/api/auth/${path}`, config.APP_URL);
    url.searchParams.set("callbackURL", page);
    return url.href;
  };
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
      sendResetPassword:
        mail &&
        (async ({ user, token }) =>
          mail(user.email, "reset", link(`reset-password/${token}`, "/new-password"))),
      // The other links this person asked for must not work either.
      onPasswordReset: async ({ user }) => {
        await db.delete(schema.verification).where(eq(schema.verification.value, user.id));
      },
    },
    // Signing in does not wait for this, so that older accounts keep working.
    emailVerification: {
      sendOnSignUp: !!mail,
      sendVerificationEmail:
        mail &&
        (async ({ user, token }) =>
          mail(user.email, "confirm", link(`verify-email?token=${token}`, "/confirm-email"))),
    },
    verification: { storeIdentifier: "hashed" },
    socialProviders: clientId && clientSecret ? { google: { clientId, clientSecret } } : {},
    // Without a copy in the cookie, which would keep working after a session has ended.
    session: { expiresIn: 30 * 24 * 3600 },
    rateLimit: {
      enabled: config.NODE_ENV === "production",
      window: 60,
      max: 100,
      // As for signing in. Asking for an email is limited to 3 a minute without being told.
      customRules: { "/reset-password": { window: 10, max: 3 } },
    },
    plugins: [
      {
        id: "mail",
        endpoints: {
          /** Where links go, so that the pages can say when no email will come. */
          mail: createAuthEndpoint("/mail", { method: "GET" }, async (c) =>
            c.json({ links: config.SMTP_URL ? "email" : mail ? "log" : "nowhere" }),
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
      onError: (err) => {
        const refused = (err as { statusCode?: number }).statusCode;
        if (!refused || refused >= 500) log.error({ err }, "signing in failed");
      },
    },
  });
}
export type Auth = ReturnType<typeof createAuth>;
