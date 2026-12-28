import { isAPIError } from "better-auth/api";
import { Hono } from "hono";
import { z } from "zod";
import { AppError } from "../errors.ts";
import type { Services } from "../services.ts";
import type { AppEnv } from "./context.ts";
import { valid } from "./valid.ts";

/** Without scopes, so API keys reach none of this. */
export const accountRoutes = ({ accounts, auth }: Services) =>
  new Hono<AppEnv>()
    .get("/", async (c) => c.json(await accounts.summary(c.get("asker"))))
    .post(
      "/delete",
      valid(
        "json",
        z.object({
          password: z.string().max(128).default(""),
          email: z.string().max(320).default(""),
        }),
      ),
      async (c) => {
        const { password, email } = c.req.valid("json");
        const isPassword = () =>
          auth.api.verifyPassword({ body: { password }, headers: c.req.raw.headers });
        await accounts.close(c.get("asker"), email, isPassword).catch((error) => {
          if (!isAPIError(error) || error.statusCode >= 500) throw error;
          if (error.statusCode !== 429)
            throw new AppError(403, "wrong_password", "This is not your password.");
          c.header("retry-after", new Headers(error.headers).get("x-retry-after") ?? undefined);
          throw new AppError(429, "too_many", error.message);
        });
        return c.json({ ok: true });
      },
    );
