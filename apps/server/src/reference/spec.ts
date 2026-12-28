import type { Hono } from "hono";
import { z } from "zod";
import { scopeNeeded } from "../access/scope.ts";
import type { AppEnv } from "../routes/context.ts";
import { checkedBy } from "../routes/valid.ts";
import { ANSWERS, NOTES, type Note, PARTS, Problem, REQUESTS } from "./notes.ts";

/** The parts of JSON Schema that the page shows. */
export interface Shape {
  $ref?: string;
  type?: string;
  const?: unknown;
  enum?: unknown[];
  description?: string;
  default?: unknown;
  format?: string;
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  properties?: Record<string, Shape>;
  required?: string[];
  items?: Shape;
  anyOf?: Shape[];
  oneOf?: Shape[];
  additionalProperties?: Shape | boolean;
}
interface Content {
  description?: string;
  required?: boolean;
  content?: Record<string, { schema: Shape }>;
}
export interface Operation {
  operationId: string;
  summary: string;
  description?: string;
  tags: string[];
  "x-scope": string;
  parameters: { name: string; in: "path" | "query" | "header"; required: boolean; schema: Shape }[];
  requestBody?: Content;
  responses: Record<string, Content>;
}
export interface Spec {
  openapi: string;
  info: { title: string; version: string; description: string };
  servers: { url: string }[];
  security: Record<string, string[]>[];
  paths: Record<string, Record<string, Operation>>;
  components: { schemas: Record<string, Shape>; securitySchemes: Record<string, unknown> };
}

const ONCE = {
  name: "Idempotency-Key",
  in: "header" as const,
  required: false,
  schema: {
    type: "string",
    minLength: 1,
    maxLength: 200,
    description:
      "Made by you, for each thing you want. Sent again with the same key, a request is answered with the first result and paid for once.",
  },
};
const FILE = { "application/octet-stream": { schema: { type: "string", format: "binary" } } };

/** Describes every route that API keys can use, from the same schemas that check the requests. */
export function describeApi(routes: Hono<AppEnv>["routes"], server: string): Spec {
  const found = new Map<
    string,
    { method: string; path: string; scope: string; json?: z.ZodType; query?: z.ZodType }
  >();
  for (const { method, path, handler } of routes) {
    if (!path.startsWith("/api/") || method === "ALL") continue;
    const name = `${method} ${path.slice(4)}`;
    const scope = scopeNeeded(handler);
    if (scope) {
      const fixed =
        typeof scope === "function"
          ? "the scope that started the job"
          : [scope].flat().join(" and ");
      found.set(name, { method, path: path.slice(4), scope: fixed });
    }
    const check = checkedBy(handler);
    const route = found.get(name);
    if (check && route) Object.assign(route, { [check.target]: check.schema });
  }

  const requests = z.registry<{ id: string }>();
  const answers = z.registry<{ id: string }>();
  for (const [id, schema] of Object.entries({ ...PARTS, ...REQUESTS }))
    requests.add(schema, { id });
  for (const [id, schema] of Object.entries({ ...PARTS, ...ANSWERS })) answers.add(schema, { id });
  const operations = [...found].map(([name, route]) => {
    const id = operationId(route.method, route.path);
    const note = NOTES[name];
    if (route.json) requests.add(route.json, { id: `${id}Body` });
    if (route.query) requests.add(route.query, { id: `${id}Query` });
    if (note?.answer && !answers.has(note.answer)) answers.add(note.answer, { id: `${id}Answer` });
    return { id, note, ...route };
  });

  // A part is described as it is sent: fields with a default may be left out.
  const schemas = { ...shapes(answers, "output"), ...shapes(requests, "input") };
  const paths: Spec["paths"] = {};
  for (const { id, method, path, scope, note, json, query } of operations) {
    const at = path.replace(/:(\w+)/g, "{$1}");
    paths[at] ??= {};
    paths[at][method.toLowerCase()] = {
      operationId: id,
      summary: note?.title ?? `${method} ${path}`,
      ...(note?.about && { description: note.about }),
      tags: [path.split("/")[1]!],
      "x-scope": scope,
      parameters: [
        ...[...path.matchAll(/:(\w+)/g)].map(([, name]) => ({
          name: name!,
          in: "path" as const,
          required: true,
          schema: { type: "string" },
        })),
        ...(query ? queryParameters(schemas[`${id}Query`]!) : []),
        ...(note?.once ? [ONCE] : []),
      ],
      ...(json && {
        requestBody: {
          required: true,
          content: { "application/json": { schema: ref(`${id}Body`) } },
        },
      }),
      ...(note?.sends && { requestBody: { required: true, content: FILE } }),
      responses: {
        "2XX": answerOf(note, note?.answer && answers.get(note.answer)?.id),
        "4XX": {
          description: "The request was refused.",
          content: { "application/json": { schema: ref(answers.get(Problem)!.id) } },
        },
      },
    };
    if (query) delete schemas[`${id}Query`];
  }

  return {
    openapi: "3.1.0",
    info: {
      title: "Picassio API",
      version: "1",
      description: "Create, edit, and export videos from your own programs.",
    },
    servers: [{ url: `${server}/api/v1` }],
    security: [{ key: [] }],
    paths,
    components: {
      schemas,
      securitySchemes: {
        key: {
          type: "http",
          scheme: "bearer",
          description: "An API key from Settings. It starts with pcs_live_.",
        },
      },
    },
  };
}

const ref = (id: string): Shape => ({ $ref: `#/components/schemas/${id}` });

function shapes(registry: z.core.$ZodRegistry<{ id: string }>, io: "input" | "output") {
  const { schemas } = z.toJSONSchema(registry, { io, uri: (id) => ref(id).$ref! });
  return Object.fromEntries(
    Object.entries(schemas).map(([id, { $schema, $id, ...shape }]) => [id, shape as Shape]),
  );
}

const queryParameters = ({ properties = {}, required = [] }: Shape) =>
  Object.entries(properties).map(([name, schema]) => ({
    name,
    in: "query" as const,
    required: required.includes(name),
    schema,
  }));

function answerOf(note: Note | undefined, id: string | undefined): Content {
  if (note?.answers === "events") {
    return {
      description: "A stream of events.",
      content: { "text/event-stream": { schema: { type: "string" } } },
    };
  }
  if (note?.answers === "file") return { description: "The file.", content: FILE };
  return {
    description: "Done.",
    ...(id && { content: { "application/json": { schema: ref(id) } } }),
  };
}

/** "POST /projects/:id/commits" becomes "postProjectsIdCommits". */
const operationId = (method: string, path: string) =>
  method.toLowerCase() +
  path.replace(/[/:-]+(\w)/g, (_, letter: string) => letter.toUpperCase()).replace(/\W/g, "");
