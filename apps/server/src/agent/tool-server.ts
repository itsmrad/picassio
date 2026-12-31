import { randomBytes, timingSafeEqual } from "node:crypto";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { createAdaptorServer } from "@hono/node-server";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { Services } from "../services.ts";
import { offerTool } from "./mcp-tool.ts";
import { type AgentTool, agentTools, type ToolResult } from "./tools/index.ts";

const revision = z
  .number()
  .int()
  .min(0)
  .describe("The revision your last read_project or edit answered with");

export type Call = (
  tool: AgentTool,
  input: Record<string, unknown>,
  signal: AbortSignal,
) => Promise<ToolResult>;

/**
 * Serves the tools of one answer to a program on this computer. Only this computer can reach it,
 * only with the token, and only while the answer is written. So the program needs no API key.
 */
export async function serveTools(services: Services, call: Call) {
  const token = randomBytes(32).toString("base64url");
  const expected = Buffer.from(`Bearer ${token}`);
  // Who asked is known here, and no longer when the program calls.
  const tools = agentTools(services);
  const handler = createMcpHandler(() => {
    const server = new McpServer(
      { name: "picassio", version: "1.0.0" },
      { capabilities: { tools: { listChanged: false } } },
    );
    for (const tool of tools) {
      const input = tool.does === "edit" ? tool.input.extend({ revision }) : tool.input;
      offerTool(services, server, { ...tool, input, readOnly: tool.does === "read" }, (...args) =>
        call(tool, ...args),
      );
    }
    return server;
  });
  const http = createAdaptorServer({
    fetch: (request: Request) => {
      const given = Buffer.from(request.headers.get("authorization") ?? "");
      return given.length === expected.length && timingSafeEqual(given, expected)
        ? handler.fetch(request)
        : new Response(null, { status: 401 });
    },
  });
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  return {
    url: `http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`,
    token,
    close: () => {
      http.close();
      if ("closeAllConnections" in http) http.closeAllConnections();
    },
  };
}
