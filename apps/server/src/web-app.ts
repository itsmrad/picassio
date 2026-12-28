import { readFileSync } from "node:fs";
import { join } from "node:path";
import { brotliCompressSync, gzipSync } from "node:zlib";
import { serveStatic } from "@hono/node-server/serve-static";
import type { Context } from "hono";
import { Hono } from "hono";

/** The built web app in `root`. Its build leaves a compressed copy beside each text file. */
export function webApp(root: string, address: string) {
  const files = { root, precompressed: true };
  const keep = (seconds: string) => (_path: string, c: Context) =>
    c.header("cache-control", seconds);
  const page = pageAt(join(root, "index.html"), address);
  return (
    new Hono()
      // The name of an asset changes with its content.
      .get(
        "/assets/*",
        serveStatic({ ...files, onFound: keep("public, max-age=31536000, immutable") }),
        // A file of an earlier version. Answering with the page would look like broken code.
        (c) => c.text("This file was not found.", 404),
      )
      // Films and pictures, which do not change with each version.
      .get("/landing/*", serveStatic({ ...files, onFound: keep("public, max-age=86400") }), (c) =>
        c.text("This file was not found.", 404),
      )
      .get("/", page)
      .get("/index.html", page)
      .get("/*", serveStatic({ ...files, onFound: keep("no-cache") }))
      .get("/*", (c, next) => (c.req.path.startsWith("/api/") ? next() : page(c)))
  );
}

/** The one page for all addresses. Its sharing picture needs the address that people see. */
function pageAt(path: string, address: string) {
  const text = readFileSync(path, "utf8").replace(
    '"og:image" content="/',
    `"og:image" content="${new URL("/", address)}`,
  );
  const small = { br: brotliCompressSync(text), gzip: gzipSync(text) };
  return (c: Context) => {
    const accepted = c.req.header("accept-encoding") ?? "";
    const encoding = (["br", "gzip"] as const).find((name) => accepted.includes(name));
    c.header("vary", "Accept-Encoding");
    // The browser asks for the page each time, so that a new version reaches everyone at once.
    c.header("cache-control", "no-cache");
    if (!encoding) return c.html(text);
    c.header("content-encoding", encoding);
    c.header("content-type", "text/html; charset=UTF-8");
    return c.body(new Uint8Array(small[encoding]));
  };
}
