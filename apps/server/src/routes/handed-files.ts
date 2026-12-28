import type { ReadableStream } from "node:stream/web";
import { type Context, Hono } from "hono";
import { actAs } from "../access/current.ts";
import { useAddress } from "../agent/file-addresses.ts";
import { AppError } from "../errors.ts";
import type { Services } from "../services.ts";
import { contentDisposition } from "../storage.ts";
import type { AppEnv } from "./context.ts";
import { sendFile } from "./send-file.ts";

/** Takes in and gives out the files of connected programs. The address is all they need to have. */
export const handedFileRoutes = (services: Services) =>
  new Hono<AppEnv>()
    .put("/:secret", async (c) => {
      const { assets } = services;
      const sizeBytes = Number(c.req.header("content-length"));
      const body = c.req.raw.body as ReadableStream | null;
      if (!sizeBytes || !body) {
        const text = "Send the file as the body, with its size in Content-Length.";
        throw new AppError(400, "empty", text);
      }
      const { keyId, ownerId, projectId, takes } = await useAddress(services, secretIn(c), "takes");
      const { mostBytes, ...file } = takes!;
      if (sizeBytes > mostBytes) {
        const text = `This address takes up to ${mostBytes} bytes, and the file has ${sizeBytes}. Ask for a new one with the right size.`;
        throw new AppError(413, "too_large", text);
      }
      return actAs(keyId, async () => {
        const asset = await assets.startUpload(ownerId, { ...file, sizeBytes, projectId });
        try {
          await assets.appendPart(asset, 0, body);
          await assets.finishUpload(asset);
        } catch (error) {
          // The address is used up, so nobody can go on with half a file.
          await assets.remove(asset.id, ownerId);
          throw error;
        }
        return c.text(
          `Received as file ${asset.id}. Call progress with this file until it is ready, then place it with add_media.\n`,
          201,
        );
      });
    })
    .get("/:secret", async (c) => {
      if (c.req.method === "HEAD") {
        throw new AppError(405, "wrong_method", "Use GET. It works once.");
      }
      const { assets, storage } = services;
      const { ownerId, gives } = await useAddress(services, secretIn(c), "gives");
      const asset = await assets.get(gives!, ownerId);
      const key = assets.fileKey(asset, "original");
      const size = await storage.size(key);
      if (size === null) throw new AppError(404, "not_found", "File was not found.");
      return sendFile(c, storage, key, size, {
        "content-type": asset.mime,
        "content-disposition": contentDisposition(asset.name),
        "cache-control": "no-store",
        "content-security-policy": "sandbox; default-src 'none'",
        "x-content-type-options": "nosniff",
      });
    });

const secretIn = (c: Context) => c.req.param("secret")!;
