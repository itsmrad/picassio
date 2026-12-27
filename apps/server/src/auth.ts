import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import type { Db } from "./db/client.ts";
import * as schema from "./db/schema.ts";
import type { Config } from "./env.ts";

export function createAuth(db: Db, config: Config) {
  const { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret } = config;
  return betterAuth({
    appName: "Picassio",
    baseURL: config.APP_URL,
    basePath: "/api/auth",
    secret: config.AUTH_SECRET,
    database: drizzleAdapter(db, { provider: "pg", schema }),
    // shortcut: no email verification or reset, add both when an email service is configured
    emailAndPassword: { enabled: true, minPasswordLength: 10 },
    socialProviders: clientId && clientSecret ? { google: { clientId, clientSecret } } : {},
    session: { expiresIn: 30 * 24 * 3600, cookieCache: { enabled: true, maxAge: 300 } },
    rateLimit: { enabled: config.NODE_ENV === "production", window: 60, max: 100 },
    telemetry: { enabled: false },
  });
}
export type Auth = ReturnType<typeof createAuth>;
