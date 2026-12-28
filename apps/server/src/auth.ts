import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import type { Logger } from "pino";
import { CLIENT_ADDRESS } from "./access/address.ts";
import { slowGuessing } from "./access/guessing.ts";
import type { Db } from "./db/client.ts";
import * as schema from "./db/schema.ts";
import type { Config } from "./env.ts";

export function createAuth(db: Db, config: Config, log: Logger) {
  const { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret } = config;
  const guessing = slowGuessing();
  return betterAuth({
    appName: "Picassio",
    baseURL: config.APP_URL,
    basePath: "/api/auth",
    secret: config.AUTH_SECRET,
    database: drizzleAdapter(db, { provider: "pg", schema }),
    // shortcut: no email verification or reset, add both when an email service is configured
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 10,
      onPasswordReset: async ({ user }, request) => guessing.passwordReset(user.email, request),
    },
    socialProviders: clientId && clientSecret ? { google: { clientId, clientSecret } } : {},
    // No cookie cache: it would keep a session that was signed out working for minutes.
    session: { expiresIn: 30 * 24 * 3600 },
    rateLimit: { enabled: config.NODE_ENV === "production", window: 60, max: 100 },
    plugins: [guessing.plugin],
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
