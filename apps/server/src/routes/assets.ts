import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import type { ReadableStream } from "node:stream/web";
import { AssetKind } from "@picassio/core";
import { Hono } from "hono";
import { z } from "zod";
import { requireScope } from "../access/scope.ts";
import { addFromLink } from "../assets/from-link.ts";
import { MAX_PART_BYTES } from "../assets/service.ts";
import { AppError, notFound } from "../errors.ts";
import { filmAgain } from "../scenes/film.ts";
import type { Services } from "../services.ts";
import { shownAsset, shownJob } from "../shown.ts";
import { plainName } from "../text.ts";
import type { AppEnv } from "./context.ts";
import { hasCopy, sendFile } from "./send-file.ts";
import { before, valid } from "./valid.ts";

const DERIVED_TYPES = {
  proxy: null,
  thumb: "image/jpeg",
  strip: "image/jpeg",
  peaks: "application/octet-stream",
};

export const assetRoutes = (
  services: Services,
  { assets, database, jobs, projects, storage } = services,
) =>
  new Hono<AppEnv>()
    .get(
      "/",
      requireScope("read", { query: "projectId" }),
      valid(
        "query",
        z.object({
          projectId: z.string().optional(),
          kind: AssetKind.optional(),
          search: z.string().max(200).optional(),
          before,
        }),
      ),
      async (c) => {
        const rows = await assets.list(c.get("userId"), c.req.valid("query"), { words: false });
        // Transcripts can be long; they are read one at a time.
        return c.json(rows.map((row) => shownAsset(row, c.get("userId"))));
      },
    )
    .post(
      "/",
      requireScope("edit", { body: "projectId" }),
      valid(
        "json",
        z.object({
          name: z.string().min(1).max(300),
          mime: z.string().max(100),
          sizeBytes: z.number().int().min(1),
          projectId: z.string().min(1).nullish(),
          /** Only for learning a style. It stays out of the library and is deleted afterwards. */
          reference: z.boolean().optional(),
        }),
      ),
      async (c) => {
        const input = c.req.valid("json");
        if (input.projectId) await projects.get(input.projectId, c.get("userId"), "edit");
        const asset = await assets.startUpload(c.get("userId"), input);
        return c.json(
          { asset: shownAsset(asset, c.get("userId")), partBytes: MAX_PART_BYTES },
          201,
        );
      },
    )
    .post(
      "/from-link",
      requireScope("edit", { body: "projectId" }),
      valid(
        "json",
        z.object({ url: z.string().max(2000), projectId: z.string().min(1).nullish() }),
      ),
      async (c) => {
        const input = c.req.valid("json");
        if (input.projectId) await projects.get(input.projectId, c.get("userId"), "edit");
        const { asset, job } = await addFromLink(
          { assets, database, jobs },
          c.get("userId"),
          input,
        );
        return c.json({ asset: shownAsset(asset, c.get("userId")), job: shownJob(job) }, 202);
      },
    )
    .get("/:id", requireScope("read", { param: "id" }), async (c) => {
      const asset = await assets.get(c.req.param("id"), c.get("userId"));
      return c.json({ ...shownAsset(asset, c.get("userId")), transcript: asset.transcript });
    })
    .get(
      "/:id/jobs",
      requireScope("read", { param: "id" }),
      valid("query", z.object({ type: z.string().optional() })),
      async (c) => {
        const { id } = await assets.get(c.req.param("id"), c.get("userId"));
        const { type } = c.req.valid("query");
        // A key for one project may read a file of another that is used there, but not its work.
        const projectId = c.get("grant")?.projectId;
        const rows = await jobs.ofAsset(c.get("userId"), id, { type, projectId });
        return c.json(rows.map(shownJob));
      },
    )
    .get("/:id/upload", requireScope("read", { param: "id" }), async (c) => {
      const asset = await assets.get(c.req.param("id"), c.get("userId"));
      return c.json({ received: await assets.received(asset), partBytes: MAX_PART_BYTES });
    })
    .get("/:id/upload/hashes", requireScope("read", { param: "id" }), async (c) => {
      const asset = await assets.get(c.req.param("id"), c.get("userId"));
      return c.json({ ...(await assets.receivedHashes(asset)), partBytes: MAX_PART_BYTES });
    })
    .put(
      "/:id/upload",
      requireScope("edit", { param: "id" }),
      valid("query", z.object({ offset: z.coerce.number().int().min(0) })),
      async (c) => {
        const asset = await assets.getToEdit(c.req.param("id"), c.get("userId"));
        if (Number(c.req.header("content-length") ?? 0) > MAX_PART_BYTES) {
          throw new AppError(413, "part_too_large", `Send parts of up to ${MAX_PART_BYTES} bytes.`);
        }
        if (!c.req.raw.body) throw new AppError(400, "empty", "The part has no data.");
        const body = c.req.raw.body as ReadableStream;
        return c.json({
          received: await assets.appendPart(asset, c.req.valid("query").offset, body),
        });
      },
    )
    .post("/:id/upload/finish", requireScope("edit", { param: "id" }), async (c) => {
      const asset = await assets.getToEdit(c.req.param("id"), c.get("userId"));
      return c.json(shownAsset(await assets.finishUpload(asset), c.get("userId")));
    })
    .patch(
      "/:id",
      requireScope("edit", { param: "id" }),
      valid(
        "json",
        z
          .object({
            name: z.string().trim().min(1).max(300).optional(),
            tags: z.array(z.string().trim().min(1).max(40)).max(30).optional(),
          })
          .refine((change) => change.name || change.tags, "Send a name or tags."),
      ),
      async (c) => {
        await assets.getToEdit(c.req.param("id"), c.get("userId"));
        const { name, tags } = c.req.valid("json");
        const change = { ...(name && { name: plainName(name) }), ...(tags && { tags }) };
        return c.json(shownAsset(await assets.update(c.req.param("id"), change), c.get("userId")));
      },
    )
    .delete("/:id", requireScope("edit", { param: "id" }), async (c) => {
      await assets.remove(c.req.param("id"), c.get("userId"));
      return c.json({ ok: true });
    })
    .post("/:id/film-again", requireScope("generate", { param: "id" }), async (c) => {
      const asset = await filmAgain(services, c.req.param("id"), c.get("userId"));
      return c.json(shownAsset(asset, c.get("userId")), 202);
    })
    .get("/:id/download", requireScope("read", { param: "id" }), async (c) => {
      const asset = await assets.get(c.req.param("id"), c.get("userId"));
      const key = assets.fileKey(asset, "original");
      // The address keeps working after a key is revoked or a person is removed, so those are short.
      const isTheirs = !c.get("grant") && asset.ownerId === c.get("userId");
      const seconds = isTheirs ? undefined : 15 * 60;
      const url = await storage.signedUrl(key, { downloadAs: asset.name, seconds });
      return c.redirect(url ?? `/api/assets/${asset.id}/files/original?download=1`);
    })
    // Same-origin on purpose: the preview draws these on a canvas and reads their sound.
    .get("/:id/files/:file", requireScope("read", { param: "id" }), async (c) => {
      const file = c.req.param("file");
      if (file !== "original" && !Object.hasOwn(DERIVED_TYPES, file)) throw notFound("File");
      const name = file as "original" | keyof typeof DERIVED_TYPES;
      // Asked for each piece of a video while it plays.
      const asset = await assets.getKept(c.req.param("id"), c.get("userId"), { words: false });
      const key = assets.fileKey(asset, name);
      const kept = {
        // Files never change under a key.
        etag: `"${createHash("sha256").update(key).digest("base64url")}"`,
        // The browser keeps a copy, but asks before each use: the next person at it may not see it.
        "cache-control": "private, no-cache",
      };
      if (hasCopy(c, kept.etag)) return c.body(null, 304, kept);
      const size = await storage.size(key);
      if (size === null) throw notFound("File");

      const derived =
        name === "original" || key === asset.files.original ? asset.mime : DERIVED_TYPES[name];
      const container = key.endsWith(".webm") ? "webm" : "mp4";
      const type = derived ?? `${asset.kind}/${container}`;
      const headers: Record<string, string> = {
        "content-type": type,
        ...kept,
        "content-security-policy": "sandbox; default-src 'none'",
        "x-content-type-options": "nosniff",
      };
      if (c.req.query("download")) {
        headers["content-disposition"] =
          `attachment; filename*=UTF-8''${encodeURIComponent(asset.name)}`;
      }
      return sendFile(c, storage, key, size, headers);
    })
    .get("/:id/parts/:name", requireScope("read", { param: "id" }), async (c) => {
      const name = c.req.param("name");
      if (!/^(parts\.m3u8|init\.mp4|parts\d+\.m4s)$/.test(name)) throw notFound("File");
      const asset = await assets.getKept(c.req.param("id"), c.get("userId"), { words: false });
      // Read at once, because the list is replaced while the copy is made. A part has a few seconds.
      const data = await readFile(join(assets.partsPath(asset.id), name)).catch(() => null);
      if (!data) throw notFound("File");
      const read = (_: string, range = { start: 0, end: data.length - 1 }) =>
        Readable.from([data.subarray(range.start, range.end + 1)]);
      return sendFile(c, { read }, name, data.length, {
        "content-type": name.endsWith("u8") ? "application/vnd.apple.mpegurl" : "video/mp4",
        // Another try makes them again under the same names.
        "cache-control": "no-store",
        "content-security-policy": "sandbox; default-src 'none'",
        "x-content-type-options": "nosniff",
      });
    });
