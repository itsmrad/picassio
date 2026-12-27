import { type CallToolResult, createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { newId } from "@picassio/core";
import { Hono } from "hono";
import { z } from "zod";
import { actAs } from "../access/current.ts";
import { type Limits, limitCaller } from "../access/limits.ts";
import type { Grant, Scope } from "../access/service.ts";
import { AppError } from "../errors.ts";
import type { AppEnv } from "../routes/context.ts";
import type { Services } from "../services.ts";
import { forLog } from "./errors.ts";
import { HOW_TO_EDIT } from "./prompt.ts";
import { EditSession } from "./session.ts";
import { type AgentTool, agentTools, type ToolResult } from "./tools/index.ts";
import { quoted } from "./view.ts";

/** Edits by one program this close together share one automatic version. */
const VERSION_EVERY_MS = 10 * 60_000;

const INSTRUCTIONS = `Edit videos in Picassio, a video editor. The user sees every change at once in their browser and can undo each one. They may edit at the same time. So make one edit at a time, and give each the revision that the last read_project or edit answered with.

${HOW_TO_EDIT}`;

/**
 * The same tools as the chat, for programs a person connects with an API key. Every request stands
 * alone: it carries the key, names the project, and says which revision an edit was planned on, so
 * nothing is remembered between calls.
 */
export function mcpRoutes(services: Services, limits: Limits) {
  const handler = createMcpHandler(
    ({ authInfo, requestInfo }) =>
      serverFor(services, authInfo!.extra!.grant as Grant, programName(requestInfo)),
    { onerror: (error) => services.log.warn(forLog(error), "mcp request failed") },
  );
  return new Hono<AppEnv>()
    .use(async (c, next) => {
      try {
        const grant = await services.access.verify(c.req.header("authorization") ?? "");
        c.set("grant", grant);
        c.set("userId", grant.userId);
      } catch (error) {
        c.header("www-authenticate", "Bearer");
        throw error;
      }
      await next();
    })
    .use(limitCaller(limits))
    .all("/", (c) => {
      const grant = c.get("grant")!;
      const authInfo = {
        // The key itself is not passed on.
        token: grant.keyId,
        clientId: grant.keyId,
        scopes: [...grant.scopes],
        extra: { grant },
      };
      return actAs(grant.keyId, () => handler.fetch(c.req.raw, { authInfo }));
    });
}

/** Shown in the project's history, so a person knows who changed what. */
function programName(request?: Request) {
  const agent = request?.headers.get("user-agent") ?? "";
  if (/claude/i.test(agent)) return "Claude Code";
  if (/codex/i.test(agent)) return "Codex";
  return "Connected program";
}

function serverFor(services: Services, grant: Grant, actor: string) {
  const { projects, access } = services;
  const ownerId = grant.userId;
  const server = new McpServer(
    { name: "picassio", version: "1.0.0" },
    {
      instructions: grant.projectId
        ? INSTRUCTIONS
        : `${INSTRUCTIONS}\n\nStart with list_projects or create_project. Every other tool takes the project's id.`,
    },
  );

  /** Adds a tool if the key may use it. */
  const add = <Input extends z.ZodObject>(
    tool: { name: string; title: string; description: string; input: Input; needs: Scope },
    run: (input: z.output<Input>, signal: AbortSignal) => Promise<ToolResult>,
  ) => {
    if (!grant.scopes.has(tool.needs)) return;
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: tool.input as z.ZodObject,
        annotations: {
          readOnlyHint: tool.needs === "read",
          // Everything can be undone, and nothing outside the user's account is touched.
          destructiveHint: false,
          openWorldHint: false,
        },
      },
      async (input, { mcpReq }): Promise<CallToolResult> => {
        try {
          // An id can hide anywhere in the input, and none may lead out of the key's project.
          await access.requireInProject(grant, access.idsIn(input), { alsoUsed: true });
          return toContent(await run(input as z.output<Input>, mcpReq.signal));
        } catch (error) {
          if (!(error instanceof AppError)) {
            services.log.error(forLog(error), "mcp tool failed");
          }
          const text =
            error instanceof AppError ? error.message : "This tool failed on our side. Try again.";
          return { isError: true, content: [{ type: "text", text }] };
        }
      },
    );
  };

  if (!grant.projectId) {
    add(
      {
        name: "list_projects",
        title: "List projects",
        description: "The user's projects, the last changed first.",
        input: z.object({}),
        needs: "read",
      },
      async () => {
        const all = await projects.list(ownerId);
        const lines = all.slice(0, 100).map((p) => `${p.id} ${quoted(p.name)}`);
        return { text: lines.join("\n") || "There are no projects yet. Use create_project." };
      },
    );
    add(
      {
        name: "create_project",
        title: "Create a project",
        description: "Make a new, empty project.",
        input: z.object({ name: z.string().trim().min(1).max(200) }),
        needs: "edit",
      },
      async ({ name }) => {
        const { id } = await projects.create(ownerId, name);
        return { text: `Created project ${id} ${quoted(name)}. Revision: 0` };
      },
    );
  }

  const id = z.string().max(64);
  // Still accepted from a key for one project, so that naming another one is refused, not ignored.
  const project = grant.projectId
    ? id.optional().describe("Not needed: this key works in one project")
    : id.describe("The project's id, from list_projects");
  const revision = z
    .number()
    .int()
    .min(0)
    .describe("The revision your last read_project or edit of this project answered with");
  for (const tool of agentTools(services)) {
    const more = tool.does === "edit" ? { project, revision } : { project };
    add(
      { ...tool, input: tool.input.extend(more) as z.ZodObject, needs: tool.does },
      async ({ project, revision, ...rest }, signal) => {
        const projectId = grant.projectId ?? (project as string);
        const on = { ownerId, projectId, actor, revision: revision as number | undefined };
        return runTool(services, on, tool, rest, signal);
      },
    );
  }
  return server;
}

async function runTool(
  services: Services,
  { revision, ...on }: { ownerId: string; projectId: string; actor: string; revision?: number },
  tool: AgentTool,
  input: Record<string, unknown>,
  signal: AbortSignal,
): Promise<ToolResult> {
  const versionName = `Before edits by ${on.actor}`;
  const versions =
    tool.does === "read" ? [] : await services.projects.listVersions(on.projectId, on.ownerId);
  const recent = versions.some(
    (v) => v.name === versionName && v.createdAt.getTime() > Date.now() - VERSION_EVERY_MS,
  );
  const session = await EditSession.open(services, {
    ...on,
    groupId: newId("run"),
    ...(!recent && { versionName }),
  });
  if (tool.does === "edit") session.refuseIfNot(revision);
  const result = await tool.run(session, tool.input.parse(input), signal);
  // Without a revision to go on with, the program has to read the project again.
  const goOn = tool.does === "edit" || tool.name === "read_project";
  return goOn && !session.isOutdated
    ? { ...result, text: `${result.text}\nRevision: ${session.revision}` }
    : result;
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
