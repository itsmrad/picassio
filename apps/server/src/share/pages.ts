import { and, eq, isNull } from "drizzle-orm";
import { type Context, Hono } from "hono";
import { html } from "hono/html";
import type { Db } from "../db/client.ts";
import { assets, shares } from "../db/schema.ts";
import { sendFile } from "../routes/send-file.ts";
import type { Storage } from "../storage.ts";

/** Public page for a shared video. Runs as a Neon Function, and inside the API without one. */
export function sharePages(db: Db, storage: Storage) {
  const find = async (id: string) => {
    const [row] = await db
      .select({ title: shares.title, asset: assets })
      .from(shares)
      .innerJoin(assets, eq(assets.id, shares.assetId))
      .where(and(eq(shares.id, id), isNull(assets.deletedAt)));
    return row;
  };
  const file = async (c: Context, name: "original" | "thumb") => {
    const row = await find(c.req.param("id")!);
    const key = row?.asset.files[name];
    if (!row || !key) return c.notFound();
    const url = await storage.signedUrl(key);
    // Seeking keeps using this address, so it lasts as long as a long film.
    if (url) return c.redirect(url);
    const size = await storage.size(key);
    if (size === null) return c.notFound();
    const type = name === "thumb" ? "image/jpeg" : row.asset.mime;
    return sendFile(c, storage, key, size, { "content-type": type });
  };

  return new Hono()
    .notFound((c) => c.html(page("Video not found", missing), 404))
    .get("/:id/video", (c) => file(c, "original"))
    .get("/:id/poster", (c) => file(c, "thumb"))
    .get("/:id", async (c) => {
      const row = await find(c.req.param("id"));
      if (!row) return c.notFound();
      const { width, height, files } = row.asset;
      const here = new URL(c.req.url).href.replace(/[?#].*$|\/$/g, "");
      c.header("cache-control", "no-store");
      c.header("x-robots-tag", "noindex");
      return c.html(
        page(
          row.title,
          html`<main>
            <video controls playsinline preload="metadata" src="${here}/video"
              ${files.thumb ? html`poster="${here}/poster"` : ""}
              style="aspect-ratio:${width ?? 16}/${height ?? 9}"></video>
            <h1>${row.title}</h1>
            <p>Made with Picassio</p>
          </main>`,
          html`<meta property="og:type" content="video.other" />
            <meta property="og:image" content="${here}/poster" />
            <meta property="og:video" content="${here}/video" />`,
        ),
      );
    });
}

const missing = html`<main>
  <h1>This video is not available</h1>
  <p>The link may be wrong, or its owner stopped sharing it.</p>
</main>`;

const page = (title: string, body: unknown, meta: unknown = "") => html`<!doctype html>
  <html lang="en">
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <title>${title}</title>
      <meta property="og:title" content="${title}" />
      ${meta}
      <style>
        body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #0f0f0f;
          color: #ededed; font: 15px/1.5 system-ui, sans-serif; }
        main { width: min(92vw, 1100px); padding: 24px 0; }
        video { display: block; max-width: 100%; max-height: 78vh; margin: auto; background: #000; }
        h1 { margin: 20px 0 2px; font-size: 19px; font-weight: 600; overflow-wrap: anywhere; }
        p { margin: 0; color: #9a9a9a; font-size: 13px; }
      </style>
    </head>
    <body>${body}</body>
  </html>`;
