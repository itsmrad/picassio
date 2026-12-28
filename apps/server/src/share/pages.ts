import { and, eq, isNull, sql } from "drizzle-orm";
import { type Context, Hono } from "hono";
import { html } from "hono/html";
import type { Db } from "../db/client.ts";
import { assets, shares } from "../db/schema.ts";
import { pagePolicy } from "../page-policy.ts";
import { sendFile } from "../routes/send-file.ts";
import type { Storage } from "../storage.ts";

/** Public page for a shared video. Runs as a Neon Function, and inside the API without one. */
export function sharePages(db: Db, storage: Storage) {
  const find = async (id: string) => {
    const [row] = await db
      .select({ title: sql<string>`${shares.title}`, asset: assets })
      .from(shares)
      .innerJoin(assets, eq(assets.id, shares.assetId))
      .where(and(eq(shares.id, id), isNull(assets.deletedAt)));
    return row;
  };
  // Its own answer, because inside the API `c.notFound()` gives the API's.
  const missing = (c: Context) => c.html(page("Video not found", gone), 404);
  const file = async (c: Context, name: "original" | "thumb") => {
    const row = await find(c.req.param("id")!);
    const key = row?.asset.files[name];
    if (!row || !key) return missing(c);
    const url = await storage.signedUrl(key);
    // Seeking keeps using this address, so it lasts as long as a long film.
    if (url) return c.redirect(url);
    const size = await storage.size(key);
    if (size === null) return missing(c);
    const type = name === "thumb" ? "image/jpeg" : row.asset.mime;
    return sendFile(c, storage, key, size, { "content-type": type });
  };

  return new Hono()
    .notFound(missing)
    .get("/:id/video", (c) => file(c, "original"))
    .get("/:id/poster", (c) => file(c, "thumb"))
    .get("/:id", async (c) => {
      const row = await find(c.req.param("id"));
      if (!row) return missing(c);
      const { width, height, files, mime } = row.asset;
      const shape = `--shape:${width ?? 16}/${height ?? 9}`;
      const here = new URL(c.req.url).href.replace(/[?#].*$|\/$/g, "");
      const stored = files.original && (await storage.signedUrl(files.original));
      // Behind a proxy `here` can say http where the page is https, which 'self' would not allow.
      const media = [here, stored].flatMap((url) => (url ? [new URL(url).origin] : []));
      c.header("content-security-policy", pagePolicy({ media }));
      c.header("cache-control", "no-store");
      c.header("x-robots-tag", "noindex");
      return c.html(
        page(
          row.title,
          html`<main style="${shape}">
            ${
              // A GIF is a picture to a browser, and does not play as a video.
              mime === "image/gif"
                ? html`<img src="${here}/video" alt="${row.title}" />`
                : html`<video aria-label="${row.title}" controls playsinline preload="metadata" src="${here}/video"
                    ${files.thumb ? html`poster="${here}/poster"` : ""}></video>`
            }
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

const gone = html`<main class="gone">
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
        /* As large as the window allows, and the words start where the picture does. */
        main { width: max(260px, min(92vw, 1600px, 78vh * (var(--shape)))); padding: 24px 0; }
        .gone { width: auto; padding: 24px; text-align: center; }
        video, img { display: block; width: 100%; aspect-ratio: var(--shape); background: #000; }
        h1 { margin: 20px 0 2px; font-size: 19px; font-weight: 600; overflow-wrap: anywhere; }
        p { margin: 0; color: #9a9a9a; font-size: 13px; }
      </style>
    </head>
    <body>${body}</body>
  </html>`;
