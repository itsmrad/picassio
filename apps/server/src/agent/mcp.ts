import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { AssetKind, newId } from "@picassio/core";
import { type Context, Hono } from "hono";
import { z } from "zod";
import { madeHere } from "../access/address.ts";
import { actAs, askedBy } from "../access/current.ts";
import { type Limits, limitCaller, takeWork, tooMany } from "../access/limits.ts";
import type { Grant, Scope } from "../access/service.ts";
import { notFound } from "../errors.ts";
import type { AppEnv } from "../routes/context.ts";
import type { Services } from "../services.ts";
import { forLog } from "./errors.ts";
import { offerTool } from "./mcp-tool.ts";
import { HOW_TO_EDIT } from "./prompt.ts";
import { EditSession, isUsable } from "./session.ts";
import { sec } from "./time.ts";
import { type AgentTool, agentTools, type ToolResult, withRevision } from "./tools/index.ts";
import { quoted } from "./view.ts";

/** Edits by one program this close together share one automatic version. */
const VERSION_EVERY_MS = 10 * 60_000;

const MAX_PROJECTS = 100;
const MAX_FILES = 100;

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
      serverFor(services, limits, authInfo!.extra!.grant as Grant, programName(requestInfo)),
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
    .all("/", async (c) => {
      const body: unknown = await c.req.raw
        .clone()
        .json()
        .catch(() => undefined);
      // The limits above count requests, so a list of calls would slip through as one.
      if (Array.isArray(body))
        return refuse(c, 400, -32600, "Send one call in each request, not a list.");
      // An open stream would keep the server from restarting, and there is nothing to announce.
      if ((body as { method?: unknown } | null)?.method === "subscriptions/listen") {
        const text = "This server sends no notifications. Call read_project to see what changed.";
        return refuse(c, 404, -32601, text, (body as { id?: string | number }).id);
      }
      const grant = c.get("grant")!;
      const authInfo = {
        // The key itself is not passed on.
        token: grant.keyId,
        clientId: grant.keyId,
        scopes: [...grant.scopes],
        extra: { grant },
      };
      return askedBy(grant, madeHere(c), () =>
        actAs(grant.keyId, () => handler.fetch(c.req.raw, { authInfo })),
      );
    });
}

const refuse = (
  c: Context,
  status: 400 | 404,
  code: number,
  message: string,
  id?: string | number,
) => c.json({ jsonrpc: "2.0", id: id ?? null, error: { code, message } }, status);

/** Shown in the project's history, so a person knows who changed what. */
function programName(request?: Request) {
  const agent = request?.headers.get("user-agent") ?? "";
  if (/claude/i.test(agent)) return "Claude Code";
  if (/codex/i.test(agent)) return "Codex";
  return "Connected program";
}

function serverFor(services: Services, limits: Limits, grant: Grant, actor: string) {
  const { assets, projects, access } = services;
  const ownerId = grant.userId;
  const server = new McpServer(
    { name: "picassio", version: "1.0.0" },
    {
      capabilities: { tools: { listChanged: false } },
      instructions: grant.projectId
        ? INSTRUCTIONS
        : `${INSTRUCTIONS}\n\nStart with list_projects or create_project. The other tools take the project's id, except list_files.`,
    },
  );

  /** Adds a tool if the key may use it. */
  const add = <Input extends z.ZodObject>(
    tool: { name: string; title: string; description: string; input: Input; needs: Scope },
    run: (input: z.output<Input>, signal: AbortSignal) => Promise<ToolResult>,
  ) => {
    if (!grant.scopes.has(tool.needs)) return;
    offerTool(
      services,
      server,
      { ...tool, readOnly: tool.needs === "read" },
      async (input, signal) => {
        // An id can hide anywhere in the input, and none may lead out of the key's project.
        await access.requireInProject(grant, access.idsIn(input), { alsoUsed: true });
        const wait = takeWork(limits, ownerId, tool.needs);
        if (wait) throw tooMany(wait);
        return run(input as z.output<Input>, signal);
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
        const lines = all.slice(0, MAX_PROJECTS).map((p) => `${p.id} ${quoted(p.name)}`);
        const more = all.length - lines.length;
        if (more)
          lines.push(
            `... ${more} more, changed longer ago. For one of those, ask the user for its id, which is in the address of its page.`,
          );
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
    add(
      {
        name: "list_files",
        title: "List files",
        description:
          "The user's videos, pictures, and sounds from all projects, the newest first. add_media takes any of them by its id.",
        input: z.object({
          search: z.string().trim().max(200).optional().describe("Part of the file's name"),
          kind: AssetKind.optional(),
        }),
        needs: "read",
      },
      async ({ search, kind }) => {
        const all = (await assets.list(ownerId, { search, kind })).filter(isUsable);
        const lines = all
          .slice(0, MAX_FILES)
          .map(
            (a) =>
              `${a.id} ${a.kind} ${quoted(a.name)}${a.durationMs ? ` ${sec(a.durationMs)}s` : ""}`,
          );
        if (all.length > MAX_FILES) lines.push("... and more, which are older. Use search.");
        return { text: lines.join("\n") || "There are no such files." };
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
    if (tool.makesProjects && (grant.projectId || !grant.scopes.has("edit"))) continue;
    const more = tool.does === "edit" ? { project, revision } : { project };
    add(
      {
        ...tool,
        description: tool.outside ?? tool.description,
        input: tool.input.extend(more) as z.ZodObject,
        needs: tool.needs ?? tool.does,
      },
      async ({ project, revision, ...rest }, signal) => {
        // Anything else it names would be ignored, and the edit would land in the key's own project.
        if (grant.projectId && project !== undefined && project !== grant.projectId) {
          throw notFound("This project");
        }
        const projectId = grant.projectId ?? (project as string);
        const on = {
          ...{ ownerId, projectId, actor, revision: revision as number | undefined },
          // Finding a file by its name also tells that it is there.
          ownLibrary: !grant.projectId && grant.scopes.has("read"),
        };
        return runTool(services, on, tool, rest, signal);
      },
    );
  }
  return server;
}

async function runTool(
  services: Services,
  {
    revision,
    ...on
  }: {
    ownerId: string;
    projectId: string;
    actor: string;
    revision?: number;
    ownLibrary: boolean;
  },
  tool: AgentTool,
  input: Record<string, unknown>,
  signal: AbortSignal,
): Promise<ToolResult> {
  const versionName = `Before edits by ${on.actor}`;
  const versions =
    tool.does !== "edit" ? [] : await services.projects.listVersions(on.projectId, on.ownerId);
  const recent = versions.some(
    (v) => v.name === versionName && v.createdAt.getTime() > Date.now() - VERSION_EVERY_MS,
  );
  const session = await EditSession.open(services, {
    ...on,
    isProgram: true,
    groupId: newId("run"),
    ...(!recent && { versionName }),
  });
  if (tool.does === "edit") session.refuseIfNot(revision);
  return withRevision(session, tool, await tool.run(session, tool.input.parse(input), signal));
}
