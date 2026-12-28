import { Hono } from "hono";
import type { Services } from "../services.ts";
import type { AppEnv } from "./context.ts";

const firstSentence =
  "Make a 10-second title film with sound on this computer, and put it in a new Picassio project.";

/** How to connect a program to this server. The page puts a new API key in place of YOUR_KEY. */
export const connectionRoutes = ({ config }: Pick<Services, "config">) => {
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
  return new Hono<AppEnv>().get("/", (c) => c.json({ url, programs, firstSentence }));
};
