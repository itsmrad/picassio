import type { CallToolResult, McpServer } from "@modelcontextprotocol/server";
import type { z } from "zod";
import { AppError } from "../errors.ts";
import type { Services } from "../services.ts";
import { holdsZero } from "../text.ts";
import { forLog } from "./errors.ts";
import type { ToolResult } from "./tools/index.ts";

interface Offered {
  name: string;
  title: string;
  description: string;
  input: z.ZodObject;
  readOnly: boolean;
}

/** Offers a tool to a program over MCP. What goes wrong comes back as words it can act on. */
export function offerTool(
  { log }: Pick<Services, "log">,
  server: McpServer,
  { name, title, description, input, readOnly }: Offered,
  run: (input: Record<string, unknown>, signal: AbortSignal) => Promise<ToolResult>,
) {
  server.registerTool(
    name,
    {
      title,
      description,
      inputSchema: input,
      annotations: {
        readOnlyHint: readOnly,
        // Everything can be undone, and nothing outside the user's account is touched.
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    async (given, { mcpReq }): Promise<CallToolResult> => {
      try {
        if (holdsZero(given)) {
          const text = "Text cannot hold the zero character. Leave it out.";
          throw new AppError(422, "zero_character", text);
        }
        return toContent(await run(given, mcpReq.signal));
      } catch (error) {
        // Whoever asked has closed the call, so nobody reads the answer, and nothing went wrong.
        const isClosed = mcpReq.signal.aborted;
        if (!(error instanceof AppError || isClosed)) log.error(forLog(error), "mcp tool failed");
        const text =
          error instanceof AppError ? error.message : "This tool failed on our side. Try again.";
        return { isError: true, content: [{ type: "text", text }] };
      }
    },
  );
}

const toContent = ({ text, images = [] }: ToolResult): CallToolResult => ({
  content: [
    { type: "text", text },
    ...images.flatMap((image) => [
      { type: "text" as const, text: image.caption },
      { type: "image" as const, data: image.data.toString("base64"), mimeType: image.mime },
    ]),
  ],
});
