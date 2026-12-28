import { readFileSync } from "node:fs";
import { html, raw } from "hono/html";
import { PAGE } from "../db/page.ts";
import { KEEP_MESSAGES_DAYS } from "../webhooks/service.ts";
import type { Operation, Shape, Spec } from "./spec.ts";

/** The examples in the files talk to a server on this computer; the page names its own. */
const example = (file: string, server = "") =>
  readFileSync(new URL(file, import.meta.url), "utf8").replace("http://localhost:8787", server);

const WEBHOOK_BODY = `{
  "type": "export.finished",
  "createdAt": "2027-01-31T09:30:00.000Z",
  "data": { "jobId": "tsk_...", "projectId": "prj_...", "status": "succeeded", "result": {...}, "error": null }
}
{
  "type": "run.finished",
  "createdAt": "2027-01-31T09:30:00.000Z",
  "data": { "runId": "run_...", "projectId": "prj_...", "status": "failed", "message": "Scene 7 did not work: ..." }
}
{
  "type": "run.waiting",
  "createdAt": "2027-01-31T09:30:00.000Z",
  "data": { "runId": "run_...", "projectId": "prj_...", "status": "review", "message": "Read the script ..." }
}`;
const WEBHOOK_TEST = `{ "type": "test", "createdAt": "2027-01-31T09:30:00.000Z", "data": { "message": "It works." } }`;
const SCOPES = [
  ["read", "See projects, media, jobs, and runs."],
  ["edit", "Change projects and upload media."],
  ["generate", "Use AI models. This can spend money."],
  ["export", "Export finished videos and make public links."],
];
const PROBLEMS = [
  ["400", "The request is not valid. The message says what to change."],
  ["401", "The key is missing, wrong, expired, or revoked."],
  ["402", "A spending limit was reached."],
  ["403", "The key lacks a scope, or works in one project only."],
  ["404", "Not found, or not yours."],
  ["405", "This address does not take that method. The allow header lists the ones it takes."],
  ["409", "Something changed in the meantime. Read it again, then retry."],
  ["413", "Too large. A request can have 10 MB, and an upload part 16 MB."],
  ["422", "The request is valid, but cannot be done. The message says why."],
  ["429", "Too many requests. Wait for the seconds in retry-after."],
  ["502", "A service we asked did not answer. Try again."],
];

/** The API reference as one page: no scripts, and nothing loaded from elsewhere. */
export function referencePage(spec: Spec) {
  const { schemas } = spec.components;
  const server = new URL(spec.servers[0]!.url).origin;
  const all = Object.entries(spec.paths).flatMap(([path, methods]) =>
    Object.entries(methods).map(([method, operation]) => ({ path, method, operation })),
  );
  const groups = Map.groupBy(all, ({ operation }) => operation.tags[0]!);
  // Bodies and answers used once are shown with their endpoint.
  const named = Object.keys(schemas).filter((id) => id !== "Op" && !/^[a-z]/.test(id));
  const fields = (shape: Shape) => fieldList(shape, schemas);

  const endpoint = ({ path, method, operation }: (typeof all)[number]) => html`<details
    id="${operation.operationId}">
    <summary><b>${operation.summary}</b> <code><i>${method.toUpperCase()}</i> ${path}</code></summary>
    ${operation.description && html`<p>${operation.description}</p>`}
    <p>Scope: <code>${operation["x-scope"]}</code></p>
    ${parameters(operation)}
    ${section("Send", operation.requestBody, fields)}
    ${section("Answer", operation.responses["2XX"], fields)}
  </details>`;

  return html`<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>Picassio API</title>
        <meta name="description" content="${spec.info.description}" />
        <style>${raw(STYLE)}</style>
      </head>
      <body>
        <nav aria-label="Contents">
          <a href="/"><b>Picassio</b></a>
          <a href="#start">Start</a>
          <a href="#keys">Keys</a>
          <a href="#problems">Errors</a>
          <a href="#webhooks">Webhooks</a>
          <a href="#lists">Long lists</a>
          <a href="#operations">Edits</a>
          ${[...groups.keys()].map((name) => html`<a href="#${name}">${title(name)}</a>`)}
          <a href="#schemas">Types</a>
          <a href="/api/openapi.json">OpenAPI file</a>
        </nav>
        <main>
          <h1>Picassio API</h1>
          <p>${spec.info.description} The address is <code>${spec.servers[0]!.url}</code>.</p>

          <h2 id="start">Start</h2>
          <p>
            Create a key in Settings with the scopes read, edit, and export. Then run one of these
            with a video file. It takes about five minutes.
          </p>
          <details open>
            <summary><b>curl</b></summary>
            <pre tabindex="0"><code>${example("quickstart.sh", server)}</code></pre>
          </details>
          <details>
            <summary><b>TypeScript</b></summary>
            <pre tabindex="0"><code>${example("quickstart.ts", server)}</code></pre>
          </details>

          <h2 id="keys">Keys</h2>
          <p>Send the key with every request. Never put it in a web page or an app you give away.</p>
          <pre tabindex="0"><code>Authorization: Bearer pcs_live_...</code></pre>
          ${table(["Scope", "Allows"], SCOPES)}
          <p>
            A key can also be limited to one project, a date, and an amount of money a month.
            Requests with a key for one project must name that project, or something in it. Such a
            key can put the project in a style whose id you give it, but cannot list or change
            styles. Keys cannot manage keys or the account.
          </p>

          <h2 id="problems">Errors</h2>
          <p>
            Every error has the same form:
            <code>{"error": {"code": "not_found", "message": "Project was not found."}}</code>
          </p>
          ${table(["Status", "Meaning"], PROBLEMS)}

          <h2 id="webhooks">Webhooks</h2>
          <p>
            Picassio can send a POST to your own https address when an export or a creative run has
            finished or failed, and when a run waits for you: its status is review when there is a
            script to read, and paused at a spending limit or when your balance at a provider is
            empty. One that you cancel sends nothing. A signed-in person adds the address, with
            <code>POST /api/webhooks</code>; an API key cannot. The answer holds the secret, which
            is shown only then.
          </p>
          <pre tabindex="0"><code>${WEBHOOK_BODY}</code></pre>
          <p>
            Answer with any 2xx status within 10 seconds. Otherwise the message is sent again, up to
            6 times over about 11 minutes. The same message can arrive twice: its webhook-id is the
            same each time.
          </p>
          <p>
            <code>GET /api/webhooks/{id}/deliveries</code> lists the last 20 messages. A failed one can be
            sent again with <code>POST /api/webhooks/{id}/deliveries/{deliveryId}/retry</code>.
            Messages are kept for ${KEEP_MESSAGES_DAYS} days after they were sent or given up.
          </p>
          <p>
            To pause, send <code>{"paused": true}</code> to <code>PATCH /api/webhooks/{id}</code>. What
            happens while paused is not sent later. A message that was already
            waiting fails, and you can send it again after the pause.
          </p>
          <p><code>POST /api/webhooks/{id}/test</code> sends this once, to try your server:</p>
          <pre tabindex="0"><code>${WEBHOOK_TEST}</code></pre>
          <p>Check that a message is really from Picassio before you act on it:</p>
          <pre tabindex="0"><code>${example("verify-webhook.ts")}</code></pre>

          <h2 id="lists">Long lists</h2>
          <p>
            Lists start with the newest. Media comes ${PAGE.assets} at a time, jobs
            ${PAGE.jobs}, runs ${PAGE.runs}, and history ${PAGE.history}. If
            you get that many, ask again with <code>before</code>, set to the id of the last one, or
            for history its revision. Changes start with the oldest, ${PAGE.changes} at a time: send the last
            revision you got as <code>after</code>.
          </p>

          <h2 id="operations">Edits</h2>
          <p>
            Every change to a project is a list of operations sent to
            <a href="#postProjectsIdCommits">Edit a project</a>. Time is in whole milliseconds. You
            choose the ids of new clips, tracks, and markers: up to 64 characters, each used once in
            a project.
          </p>
          ${schemas.Op!.oneOf!.map(
            (shape) => html`<details id="${String(shape.properties!.type!.const)}">
              <summary><code>${String(shape.properties!.type!.const)}</code></summary>
              ${fields(shape)}
            </details>`,
          )}

          ${[...groups].map(
            ([name, operations]) =>
              html`<h2 id="${name}">${title(name)}</h2>
                ${operations.map(endpoint)}`,
          )}

          <h2 id="schemas">Types</h2>
          ${named.map(
            (id) => html`<details id="type-${id}">
              <summary><code>${id}</code></summary>
              ${fields(schemas[id]!)}
            </details>`,
          )}
        </main>
      </body>
    </html>`;
}

const title = (name: string) => name[0]!.toUpperCase() + name.slice(1);

const table = (head: string[], rows: string[][]) => html`<div class="scroll"><table>
  <thead><tr>${head.map((h) => html`<th scope="col">${h}</th>`)}</tr></thead>
  <tbody>${rows.map(
    ([first, ...rest]) =>
      html`<tr><td><code>${first}</code></td>${rest.map((cell) => html`<td>${cell}</td>`)}</tr>`,
  )}</tbody>
</table></div>`;

function parameters({ parameters }: Operation) {
  const list = (title: string, some: Operation["parameters"]) =>
    some.length > 0 &&
    html`<h3>${title}</h3><ul>${some.map(({ name, required, schema }) =>
      row(name, required, html`${typeName(schema)}`, schema),
    )}</ul>`;
  const isHeader = (p: Operation["parameters"][number]) => p.in === "header";
  return html`${list(
    "Address",
    parameters.filter((p) => !isHeader(p)),
  )}${list("Header", parameters.filter(isHeader))}`;
}

function section(
  name: string,
  content: Operation["requestBody"],
  fields: (shape: Shape) => unknown,
) {
  const [type, body] = Object.entries(content?.content ?? {})[0] ?? [];
  if (!type || !body) return "";
  const { $ref } = body.schema;
  return html`<h3>${name}</h3>${
    $ref?.match(/\/[a-z]\w+$/) || !$ref
      ? type === "application/json"
        ? fields(body.schema)
        : html`<p>${type === "text/event-stream" ? "A stream of events." : "The bytes of the file."}</p>`
      : html`<p>${typeName(body.schema)}</p>`
  }`;
}

const row = (name: string, required: boolean, type: unknown, shape: Shape, inner: unknown = "") =>
  html`<li>
    <code>${name}</code> <span>${type}${limits(shape)}${required ? "" : ", optional"}</span>
    ${shape.description && html`<p>${shape.description}</p>`}${inner}
  </li>`;

/** The fields of an object, or the choices of a union. Named types are links. */
function fieldList(shape: Shape, schemas: Spec["components"]["schemas"]): unknown {
  if (shape.$ref) return fieldList(schemas[shape.$ref.split("/").at(-1)!]!, schemas);
  if (shape.items && !shape.properties) {
    return shape.items.$ref
      ? html`<p>${typeName(shape)}</p>`
      : html`<p>A list of:</p>${fieldList(shape.items, schemas)}`;
  }
  const choices = shape.oneOf ?? shape.anyOf;
  if (choices) {
    return choices.map((choice) =>
      choice.properties
        ? html`<h4><code>${String(choice.properties.type?.const ?? "One of")}</code></h4>
            ${fieldList(choice, schemas)}`
        : html`<p>${typeName(choice)}</p>`,
    );
  }
  if (!shape.properties) return html`<p>${typeName(shape)}</p>`;
  return html`<ul>${Object.entries(shape.properties).map(([name, field]) => {
    const inner = nested(field);
    return row(
      name,
      !!shape.required?.includes(name) && field.default === undefined,
      typeName(field),
      field,
      inner && fieldList(inner, schemas),
    );
  })}</ul>`;
}

/** An unnamed object inside a field, also inside a list or beside null. */
const nested = (shape: Shape): Shape | undefined =>
  shape.properties
    ? shape
    : shape.items
      ? nested(shape.items)
      : shape.anyOf?.length === 2
        ? shape.anyOf.map(nested).find(Boolean)
        : undefined;

function typeName(shape: Shape): unknown {
  if (shape.$ref) {
    const id = shape.$ref.split("/").at(-1)!;
    return html`<a href="#${id === "Op" ? "operations" : `type-${id}`}">${id}</a>`;
  }
  if (shape.const !== undefined) return JSON.stringify(shape.const);
  if (shape.enum) return shape.enum.map((v) => JSON.stringify(v)).join(" | ");
  const choices = shape.anyOf ?? shape.oneOf;
  if (choices) return html`${choices.map((c, i) => html`${i ? " | " : ""}${typeName(c)}`)}`;
  if (shape.type === "array") return html`list of ${typeName(shape.items ?? {})}`;
  return shape.format === "date-time" ? "date and time" : (shape.type ?? "any value");
}

function limits({ type, minimum, maximum, minLength, maxLength, default: usual }: Shape) {
  const real = (n?: number) => (Math.abs(n ?? Infinity) < Number.MAX_SAFE_INTEGER ? n : undefined);
  const low = real(type === "string" ? minLength : minimum);
  const top = real(type === "string" ? maxLength : maximum);
  const range =
    low !== undefined && top !== undefined
      ? `, ${low} to ${top}`
      : top !== undefined
        ? `, up to ${top}`
        : low
          ? `, at least ${low}`
          : "";
  const value = JSON.stringify(usual);
  return `${range}${type === "string" && range ? " characters" : ""}${
    value && value.length < 40 ? `, ${value} if left out` : ""
  }`;
}

const STYLE = `
:root{color-scheme:dark;--bg:#0f0f0f;--panel:#181818;--code:#222;--line:#2a2a2a;--text:#ededed;--soft:#b0b0b0;--mark:#f2c14e}
@media (prefers-color-scheme:light){:root{color-scheme:light;--bg:#f6f6f6;--panel:#fff;--code:#ececec;--line:#d9d9d9;--text:#1a1a1a;--soft:#4d4d4d;--mark:#7a5600}}
*{box-sizing:border-box}
html{scroll-padding-top:16px}
body{margin:0;background:var(--bg);color:var(--text);font:16px/1.55 system-ui,sans-serif;display:grid;grid-template-columns:200px minmax(0,820px);gap:48px;padding:0 32px}
nav{position:sticky;top:0;height:100vh;overflow:auto;padding:32px 0;display:flex;flex-direction:column}
nav a{color:var(--soft);text-decoration:none;padding:5px 0}
nav a:hover{color:var(--text)}
nav b{color:var(--text)}
main{padding:24px 0 96px}
h1{font-size:32px;line-height:1.2;margin:8px 0}
h2{font-size:22px;margin:48px 0 12px}
h3{font-size:14px;margin:20px 0 4px}
h4{font-size:14px;margin:16px 0 0}
p{margin:8px 0}
a{color:var(--mark)}
:focus-visible{outline:2px solid var(--mark);outline-offset:2px}
code,pre{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:13px}
:not(pre)>code{background:var(--code);padding:2px 5px;border-radius:4px;overflow-wrap:anywhere}
pre{background:var(--code);padding:16px;border-radius:6px;overflow:auto;line-height:1.5;margin:12px 0}
details{background:var(--panel);border:1px solid var(--line);border-radius:6px;padding:0 16px;margin:8px 0}
details[open]{padding-bottom:12px}
summary{cursor:pointer;padding:11px 0}
summary i{font-style:normal;color:var(--mark)}
summary b{font-weight:600;margin-right:8px}
ul{list-style:none;margin:4px 0;padding:0}
li{border-top:1px solid var(--line);padding:8px 0}
li ul{margin-left:16px}
li span,li p{color:var(--soft);font-size:14px;margin:0}
.scroll{overflow-x:auto}
table{border-collapse:collapse;width:100%}
td,th{border-top:1px solid var(--line);padding:8px 16px 8px 0;text-align:left;vertical-align:top}
@media (max-width:760px){body{display:block;padding:0 16px}nav{position:static;height:auto;flex-flow:row wrap;gap:0 16px;padding:16px 0 0}nav a{padding:8px 0}}
`;
