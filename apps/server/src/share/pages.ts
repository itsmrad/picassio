import { and, eq, isNull, not, sql } from "drizzle-orm";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { html } from "hono/html";
import type { Logger } from "pino";
import type { Db } from "../db/client.ts";
import { assets, shares } from "../db/schema.ts";
import { pagePolicy } from "../page-policy.ts";
import { sendFile } from "../routes/send-file.ts";
import type { Storage } from "../storage.ts";
import { form as commentForm, SCRIPT, takesComments } from "./comment-form.ts";
import { addReport, hidden, removed } from "./reports.ts";

/** Only the API has a log. */
type Env = { Variables: { log?: Logger } };

/**
 * Public page for a shared video, where anyone can report it. Runs as a Neon Function, and inside
 * the API without one. Only the API can take comments.
 */
export function sharePages(db: Db, storage: Storage, canComment = false) {
  const find = async (id: string, shown = not(hidden)) => {
    const [row] = await db
      .select({ title: sql<string>`${shares.title}`, comments: shares.comments, asset: assets })
      .from(shares)
      .innerJoin(assets, eq(assets.id, shares.assetId))
      .where(and(eq(shares.id, id), isNull(assets.deletedAt), shown));
    return row;
  };
  /** Also while a report waits: the next one may be the one that counts. */
  const findToReport = (id: string) => find(id, not(removed));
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

  /** Says which policy holds, because a Neon Function has nobody else to say it. */
  const answer = (c: Context, title: string, body: unknown, status: 200 | 422 | 429 = 200) => {
    c.header("content-security-policy", pagePolicy({}));
    c.header("cache-control", "no-store");
    c.header("x-robots-tag", "noindex");
    return c.html(page(title, body), status);
  };

  return new Hono<Env>()
    .notFound(missing)
    .get("/:id/video", (c) => file(c, "original"))
    .get("/:id/poster", (c) => file(c, "thumb"))
    .get("/:id/report", async (c) =>
      (await findToReport(c.req.param("id")))
        ? answer(c, "Report this video", reportForm)
        : missing(c),
    )
    .post("/:id/report", bodyLimit({ maxSize: 16 * 1024 }), async (c) => {
      const shareId = c.req.param("id");
      const row = await findToReport(shareId);
      if (!row) return missing(c);
      const { reason: said } = await c.req.parseBody();
      // Postgres does not take the character zero.
      const reason = typeof said === "string" ? said.replaceAll("\0", "").trim() : "";
      if (!reason) return answer(c, "Report this video", reportForm, 422);
      const { title, asset } = row;
      const { id: assetId, ownerId } = asset;
      const report = { ownerId, assetId, shareId, title, reason: reason.slice(0, 1000) };
      if (!(await addReport(db, report))) return answer(c, "Not reported", tooMany, 429);
      c.get("log")?.warn({ assetId }, "a public link was reported, see docs/sharing.md");
      return answer(c, "Thank you", thanks);
    })
    .get("/:id", async (c) => {
      const row = await find(c.req.param("id"));
      if (!row) return missing(c);
      const { width, height, files, mime } = row.asset;
      const comments = canComment && row.comments && takesComments(row.asset);
      const shape = `--shape:${width ?? 16}/${height ?? 9}`;
      const here = new URL(c.req.url).href.replace(/[?#].*$|\/$/g, "");
      const stored = files.original && (await storage.signedUrl(files.original));
      // Behind a proxy `here` can say http where the page is https, which 'self' would not allow.
      const media = [here, stored].flatMap((url) => (url ? [new URL(url).origin] : []));
      c.header("content-security-policy", pagePolicy({ media, inline: comments ? [SCRIPT] : [] }));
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
            <p>Made with Picassio. <a href="${new URL(here).pathname}/report">Report this video</a></p>
            ${comments ? commentForm : ""}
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
  <p>The link may be wrong, its owner stopped sharing it, or somebody reported it.</p>
</main>`;

/** Goes to the address of the page it is on. */
const reportForm = html`<main class="words">
  <h1>Report this video</h1>
  <p>For example, because it shows you, or sounds like you, and you did not agree. The owner
    of this server will look at your report. Until then nobody can watch the video, unless they have
    looked at it before.</p>
  <form method="post">
    <label>What is wrong with it?
      <textarea name="reason" required maxlength="1000"></textarea></label>
    <p>To get an answer, write how to reach you. The owner of this server reads this. Nobody else who shares videos here can see it.</p>
    <button>Report</button>
  </form>
</main>`;

const thanks = html`<main class="words">
  <h1>Thank you</h1>
  <p>Your report has arrived. The owner of this server will look at the video.</p>
</main>`;

const tooMany = html`<main class="words">
  <h1>Your report was not saved</h1>
  <p>Too many reports about this video are waiting. Try again tomorrow.</p>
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
        a { color: inherit; }
        .words { width: min(92vw, 480px); }
        form { display: grid; gap: 10px; max-width: 560px; margin-top: 28px; }
        h2 { margin: 0; font-size: 15px; font-weight: 600; }
        label { display: grid; gap: 4px; font-size: 13px; color: #9a9a9a; }
        input, textarea { box-sizing: border-box; width: 100%; padding: 9px 11px; border: 1px solid #6b6b6b;
          border-radius: 6px; background: #1a1a1a; color: #ededed; font: 16px/1.4 system-ui, sans-serif; }
        textarea { min-height: 88px; resize: vertical; }
        button { justify-self: start; min-height: 44px; padding: 0 18px; border: 0; border-radius: 6px;
          background: #ededed; color: #0f0f0f; font: 600 15px system-ui, sans-serif; }
        button[aria-disabled] { opacity: .5; }
        :focus-visible { outline: 2px solid #8ab4ff; outline-offset: 2px; }
      </style>
    </head>
    <body>${body}</body>
  </html>`;
