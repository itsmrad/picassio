import type { Context, MiddlewareHandler } from "hono";
import { createMiddleware } from "hono/factory";
import { matchedRoutes } from "hono/route";
import { AppError } from "../errors.ts";
import type { AppEnv } from "../routes/context.ts";
import type { Services } from "../services.ts";
import { madeHere } from "./address.ts";
import { actAs, askedBy } from "./current.ts";
import type { Scope } from "./service.ts";

/** Where a request names the project it is about, or an asset, job, or run inside it. */
export type Names = { param: string } | { query: string } | { body: string };

type Needed = Scope | Scope[] | ((c: Context<AppEnv>) => Promise<Scope[]>);
const scoped = new WeakMap<object, Needed>();
/** The scope a route's handler was given, for the check below, the API reference, and tests. */
export const scopeNeeded = (handler: object) => scoped.get(handler);

/**
 * Opens a route to API keys that have this scope, or all of these. A route without it takes signed-in people only.
 * Keys limited to one project are refused unless `names` says where the request names it.
 */
export function requireScope(scope: Needed, names?: Names | "filtered"): MiddlewareHandler<AppEnv> {
  const check = createMiddleware<AppEnv>(async (c, next) => {
    const grant = c.get("grant");
    if (!grant) return next();
    const { projectId, scopes } = grant;
    const need = (needed: Scope) => {
      if (scopes.has(needed)) return;
      throw new AppError(403, "missing_scope", `This API key needs the "${needed}" scope.`);
    };
    // First, so that a key without the scope cannot make us read a large body.
    if (typeof scope !== "function") [scope].flat().forEach(need);
    if (projectId && names !== "filtered") {
      const id = names && (await named(c, names));
      if (typeof id !== "string") {
        throw new AppError(
          403,
          "one_project",
          `This API key works only in project ${projectId}. ${
            names ? "Name that project in the request." : "Use a key for all projects."
          }`,
        );
      }
      const access = c.get("access");
      await access.requireInProject(grant, [id], { alsoUsed: c.req.method === "GET" });
      // An id elsewhere in the body, such as an asset placed by an edit, must not reach out either.
      await access.requireInProject(grant, access.idsIn(await jsonBody(c)), { alsoUsed: true });
    }
    if (typeof scope === "function") (await scope(c)).forEach(need);
    await next();
  });
  scoped.set(check, scope);
  return check;
}

/** The one route that takes a file. Its body is streamed to disk and never read as JSON. */
export const isUpload = (c: Context) =>
  c.req.method === "PUT" && /^\/api\/assets\/[^/]+\/upload$/.test(c.req.path);

async function named(c: Context<AppEnv>, names: Names): Promise<unknown> {
  if ("param" in names) return c.req.param(names.param);
  if ("query" in names) return c.req.query(names.query);
  return ((await jsonBody(c)) as Record<string, unknown> | undefined)?.[names.body];
}

async function jsonBody(c: Context<AppEnv>): Promise<unknown> {
  if (isUpload(c) || !/json/i.test(c.req.header("content-type") ?? "")) return undefined;
  return c.req.json().catch(() => {
    throw new AppError(400, "invalid", "The request body is not valid JSON.");
  });
}

/** The route that will answer, and its scope. A broader route behind it may match as well. */
function answering(c: Context) {
  const routes = matchedRoutes(c);
  const first = routes.find(
    (r) => r.path.startsWith("/api/") && (r.method !== "ALL" || !r.path.endsWith("*")),
  );
  if (!first) return undefined;
  const same = routes.filter((r) => r.method === first.method && r.path === first.path);
  return { scope: same.map((r) => scopeNeeded(r.handler)).find(Boolean) };
}

/**
 * The scopes that a request starts work under. None when it only reads, stops, or removes. A project
 * with its files is read, but making the zip is work.
 */
export async function startsWork(c: Context<AppEnv>): Promise<Scope[]> {
  const { method, path } = c.req;
  if (method === "GET" && !/\/package(\/|$)/.test(path)) return [];
  if (method === "DELETE" || path.endsWith("/cancel")) return [];
  const scope = answering(c)?.scope;
  return typeof scope === "function" ? scope(c) : [scope ?? []].flat();
}

/** Signs a request in by API key, or else by session cookie. */
export const signIn = (
  { access, auth }: Pick<Services, "access" | "auth">,
  /** What to answer when no route fits the request. */
  noRoute: (c: Context) => AppError,
) =>
  createMiddleware<AppEnv>(async (c, next) => {
    c.set("access", access);
    const header = c.req.header("authorization");
    if (!usesKey(c)) {
      const session = await auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) throw new AppError(401, "signed_out", "Please sign in.");
      c.set("userId", session.user.id);
      const asker = { userId: session.user.id, sessionId: session.session.id };
      c.set("asker", asker);
      return askedBy(asker, madeHere(c), next);
    }
    const grant = await access.verify(header!);
    const route = answering(c);
    if (!route) throw noRoute(c);
    if (!route.scope) {
      throw new AppError(403, "not_for_keys", "API keys cannot do this. Sign in to the website.");
    }
    c.set("userId", grant.userId);
    c.set("asker", grant);
    c.set("grant", grant);
    await askedBy(grant, madeHere(c), () => actAs(grant.keyId, next));
  });

/** Browsers never send this header by themselves, so such a request cannot be forged by a page. */
export const usesKey = (c: Context) => /^Bearer\s+pcs_/i.test(c.req.header("authorization") ?? "");
