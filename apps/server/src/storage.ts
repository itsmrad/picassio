import { randomUUID } from "node:crypto";
import { constants, createReadStream, createWriteStream } from "node:fs";
import { access, link, mkdir, rename, rm, stat } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { PassThrough, type Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import {
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

/** Where media files live. Keys are opaque and never built from anything a user typed. */
export interface Storage {
  /** `finished`: nobody writes to the file again, so a disk can share it instead of copying it. */
  putFile(key: string, path: string, mime: string, options?: { finished?: boolean }): Promise<void>;
  /** Copies an object to a local file, for FFmpeg. */
  getFile(key: string, path: string, signal?: AbortSignal): Promise<void>;
  /** Address a browser can read directly, or null when the API has to serve the file itself. */
  signedUrl(
    key: string,
    options?: { downloadAs?: string; seconds?: number },
  ): Promise<string | null>;
  size(key: string): Promise<number | null>;
  read(key: string, range?: { start: number; end: number }): Readable;
  remove(keys: string[]): Promise<void>;
  /** Throws if files cannot be stored right now. */
  check(): Promise<unknown>;
}

/** Long enough to watch a film. Links are handed out per request to the owner only. */
const SIGNED_URL_SECONDS = 6 * 3600;

export class DiskStorage implements Storage {
  private readonly root: string;
  constructor(root: string) {
    this.root = resolve(root);
  }

  private path(key: string) {
    const path = resolve(this.root, key);
    if (!path.startsWith(this.root + sep))
      throw new Error("Storage key leaves the storage folder.");
    return path;
  }

  async putFile(key: string, path: string, _mime?: string, { finished = false } = {}) {
    const target = this.path(key);
    await mkdir(dirname(target), { recursive: true });
    if (finished) {
      const second = `${target}.${randomUUID()}`;
      const linked = await link(path, second).then(
        () => true,
        () => false,
      );
      if (linked) {
        await rename(second, target);
        // Still there when both were already the same file.
        return rm(second, { force: true });
      }
    }
    // Written beside the target first, so a reader never sees half a file.
    const partial = `${target}.partial`;
    try {
      await pipeline(createReadStream(path), createWriteStream(partial));
      await rename(partial, target);
    } catch (error) {
      // On a full disk, what was written so far would stay in the way.
      await rm(partial, { force: true });
      throw error;
    }
  }

  async getFile(key: string, path: string, signal?: AbortSignal) {
    await mkdir(dirname(path), { recursive: true });
    await rm(path, { force: true });
    // A second name for the same file costs nothing. Files here are replaced, never changed.
    const linked = await link(this.path(key), path).then(
      () => true,
      () => false,
    );
    if (linked) return;
    await pipeline(createReadStream(this.path(key)), createWriteStream(path), { signal });
  }

  async signedUrl() {
    return null;
  }

  async size(key: string) {
    return stat(this.path(key)).then(
      (s) => s.size,
      () => null,
    );
  }

  read(key: string, range?: { start: number; end: number }) {
    return createReadStream(this.path(key), range);
  }

  async check() {
    await mkdir(this.root, { recursive: true });
    await access(this.root, constants.W_OK);
  }

  async remove(keys: string[]) {
    // With what `putFile` left when the server stopped in the middle of it.
    const paths = keys.map((key) => this.path(key)).flatMap((path) => [path, `${path}.partial`]);
    await Promise.all(paths.map((path) => rm(path, { force: true })));
  }
}

/** Neon Object Storage, R2, S3, or anything else that speaks S3. Credentials come from AWS_*. */
export class S3Storage implements Storage {
  private readonly bucket: string;
  private readonly client: S3Client;
  constructor(bucket: string) {
    this.bucket = bucket;
    this.client = new S3Client({ forcePathStyle: true });
  }

  async putFile(key: string, path: string, mime: string) {
    await new Upload({
      client: this.client,
      params: { Bucket: this.bucket, Key: key, Body: createReadStream(path), ContentType: mime },
    }).done();
  }

  async getFile(key: string, path: string, signal?: AbortSignal) {
    await mkdir(dirname(path), { recursive: true });
    const object = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }), {
      abortSignal: signal,
    });
    await pipeline(object.Body as Readable, createWriteStream(path), { signal });
  }

  signedUrl(key: string, options: { downloadAs?: string; seconds?: number } = {}): Promise<string> {
    const name = options.downloadAs;
    return getSignedUrl(
      this.client,
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: key,
        ...(name && { ResponseContentDisposition: contentDisposition(name) }),
      }),
      { expiresIn: options.seconds ?? SIGNED_URL_SECONDS },
    );
  }

  async size(key: string) {
    try {
      const head = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return head.ContentLength ?? null;
    } catch (error) {
      if ((error as { name?: string }).name === "NotFound") return null;
      throw error;
    }
  }

  read(key: string, range?: { start: number; end: number }) {
    const command = new GetObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ...(range && { Range: `bytes=${range.start}-${range.end}` }),
    });
    // A reader that leaves early must free the connection at once, even while the store is silent.
    const stop = new AbortController();
    const out = new PassThrough();
    out.once("close", () => stop.abort());
    this.client
      .send(command, { abortSignal: stop.signal })
      .then((object) => pipeline(object.Body as Readable, out))
      .catch((error) => out.destroy(error));
    return out;
  }

  check() {
    return this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
  }

  async remove(keys: string[]) {
    for (let i = 0; i < keys.length; i += 1000) {
      const { Errors: [problem] = [] } = await this.client.send(
        new DeleteObjectsCommand({
          Bucket: this.bucket,
          Delete: { Objects: keys.slice(i, i + 1000).map((Key) => ({ Key })) },
        }),
      );
      if (problem) throw new Error(`Could not delete ${problem.Key}: ${problem.Message}`);
    }
  }
}

const LIBRARY = "library/";

/**
 * Adds the sounds that come with the server. Their keys start with `library/`, every account shares
 * them, and nothing can change or delete them.
 */
function withLibrary(storage: Storage): Storage {
  const library = new DiskStorage(fileURLToPath(new URL("..", import.meta.url)));
  const from = (key: string) => (key.startsWith(LIBRARY) ? library : storage);
  return {
    async putFile(key, path, mime, options) {
      if (key.startsWith(LIBRARY)) throw new Error("The sound library cannot be changed.");
      await storage.putFile(key, path, mime, options);
    },
    getFile: (key, path, signal) => from(key).getFile(key, path, signal),
    signedUrl: (key, options) => from(key).signedUrl(key, options),
    size: (key) => from(key).size(key),
    read: (key, range) => from(key).read(key, range),
    check: () => storage.check(),
    remove: (keys) => storage.remove(keys.filter((key) => !key.startsWith(LIBRARY))),
  };
}

export function openStorage(config: { S3_BUCKET?: string; DATA_DIR: string }): Storage {
  return withLibrary(
    config.S3_BUCKET
      ? new S3Storage(config.S3_BUCKET)
      : new DiskStorage(join(config.DATA_DIR, "files")),
  );
}

/** A download header that survives any file name. */
export const contentDisposition = (name: string) =>
  `attachment; filename="${name.replace(/[^\w.() -]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(name)}`;
