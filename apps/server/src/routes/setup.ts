import { Hono } from "hono";
import type { Services } from "../services.ts";
import type { AppEnv } from "./context.ts";

/** What this server offers. Readable before signing in, so it must stay harmless. */
export const setupRoutes = ({ config }: Services) =>
  new Hono<AppEnv>().get("/", (c) =>
    c.json({
      google: !!(config.GOOGLE_CLIENT_ID && config.GOOGLE_CLIENT_SECRET),
      /** New accounts confirm their address before they can sign in. */
      confirmFirst: !!config.SMTP_URL,
    }),
  );
