import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { z } from "zod";
import { madeHere } from "../access/address.ts";
import { AppError } from "../errors.ts";
import type { Services } from "../services.ts";
import type { AppEnv } from "./context.ts";
import { valid } from "./valid.ts";

/** As in the chat: only whoever is at this computer may start its programs. */
const onThisComputer = createMiddleware(async (c, next) => {
  if (madeHere(c)) return next();
  const text = "Do this on the computer that runs Picassio, because Claude Code runs there.";
  throw new AppError(403, "other_computer", text);
});

const firstSentence =
  "Make a 10-second title film with sound on this computer, and put it in a new Picassio project.";

/** How to connect a program to this server. The page puts a new API key in place of YOUR_KEY. */
export const connectionRoutes = ({ config, programTokens }: Services) => {
  const url = new URL("/mcp", config.APP_URL).href;
  const programs = [
    {
      id: "claude-code",
      name: "Claude Code",
      command: `claude mcp add --scope user --transport http picassio ${url} --header "Authorization: Bearer YOUR_KEY"`,
      start: "In the folder with your files, type claude.",
    },
    {
      id: "codex",
      name: "Codex",
      command: `export PICASSIO_API_KEY=YOUR_KEY\ncodex mcp add picassio --url ${url} --bearer-token-env-var PICASSIO_API_KEY`,
      start:
        "In the folder with your files, type codex. It reads the key each time it starts, so add the export line to your shell's startup file too.",
    },
  ];
  return (
    new Hono<AppEnv>()
      .get("/", (c) => c.json({ url, programs, firstSentence }))
      /** The person's own token for Claude Code in the chat. Never for API keys. */
      .get("/token", async (c) =>
        c.json({ token: madeHere(c) ? await programTokens.state(c.get("userId")) : null }),
      )
      .put(
        "/token",
        onThisComputer,
        valid("json", z.strictObject({ token: z.string().trim().min(1).max(1000) })),
        async (c) => c.json(await programTokens.save(c.get("asker"), c.req.valid("json").token)),
      )
      .post("/token/test", onThisComputer, async (c) =>
        c.json(await programTokens.test(c.get("userId"))),
      )
      .delete("/token", async (c) => {
        await programTokens.remove(c.get("userId"));
        return c.json({ ok: true });
      })
  );
};
