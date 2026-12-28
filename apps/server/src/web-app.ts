import { serveStatic } from "@hono/node-server/serve-static";
import type { Context } from "hono";
import { Hono } from "hono";

/** The built web app in `root`. Its build leaves a compressed copy beside each text file. */
export function webApp(root: string) {
  const files = { root, precompressed: true };
  /** The browser asks for the page each time, so that a new version reaches everyone at once. */
  const fresh = (_path: string, c: Context) => c.header("cache-control", "no-cache");
  return (
    new Hono()
      // The name of an asset changes with its content.
      .get(
        "/assets/*",
        serveStatic({
          ...files,
          onFound: (_path, c) => c.header("cache-control", "public, max-age=31536000, immutable"),
        }),
        // A file of an earlier version. Answering with the page would look like broken code.
        (c) => c.text("This file was not found.", 404),
      )
      .get("/*", serveStatic({ ...files, onFound: fresh }))
      .get("/*", (c, next) =>
        c.req.path.startsWith("/api/")
          ? next()
          : serveStatic({ ...files, path: "index.html", onFound: fresh })(c, next),
      )
  );
}
