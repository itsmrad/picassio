import { Hono } from "hono";
import type { Services } from "../services.ts";
import type { AppEnv } from "./context.ts";

/** How to connect a program to this server. The page puts a new API key in place of YOUR_KEY. */
export const connectionRoutes = ({ config }: Pick<Services, "config">) => {
  const url = new URL("/mcp", config.APP_URL).href;
  const programs = [
    {
      id: "claude-code",
      name: "Claude Code",
      command: `claude mcp add --scope user --transport http picassio ${url} --header "Authorization: Bearer YOUR_KEY"`,
      after: "Start Claude Code and ask it to list your Picassio projects.",
    },
    {
      id: "codex",
      name: "Codex",
      command: `export PICASSIO_API_KEY=YOUR_KEY\ncodex mcp add picassio --url ${url} --bearer-token-env-var PICASSIO_API_KEY`,
      after:
        "Codex reads the key from PICASSIO_API_KEY each time it starts, so add the first line to your shell's startup file.",
    },
  ];
  return new Hono<AppEnv>().get("/", (c) => c.json({ url, programs }));
};
