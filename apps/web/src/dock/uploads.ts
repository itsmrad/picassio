import { del, get as getFile, set as keepFile, keys, createStore as openFiles } from "idb-keyval";
import { create } from "zustand";
import { ApiError, api, read } from "../lib/api.ts";
import { toast } from "../ui/toast.tsx";

/**
 * Sends files in parts, two files at a time. A lost connection pauses an upload; the file is kept
 * in the browser until it has arrived, so an upload also continues after the page is reloaded.
 */
export interface Upload {
  assetId: string;
  sentBytes: number;
  totalBytes: number;
  /** `lost`: this browser no longer has the file. The person has to choose it again. */
  state: "queued" | "sending" | "offline" | "failed" | "lost";
  error?: string;
}

/** Browsers disagree on some types and know nothing about others. */
const TYPE_BY_ENDING: Record<string, string> = {
  mp4: "video/mp4",
  m4v: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  mkv: "video/x-matroska",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  avif: "image/avif",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  aac: "audio/aac",
  wav: "audio/wav",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  opus: "audio/ogg",
  flac: "audio/flac",
};
export const ACCEPT = Object.keys(TYPE_BY_ENDING)
  .map((ending) => `.${ending}`)
  .join(",");

const AT_ONCE = 2;
/** Copying a bigger file into the browser takes long and may not fit. Those are chosen again. */
export const MAX_KEPT_BYTES = 2 * 1024 ** 3;

const files = openFiles("picassio-uploads", "files");
/** Files of this visit, by asset. */
const open = new Map<string, File>();
const running = new Map<string, AbortController>();

interface UploadState {
  uploads: Record<string, Upload>;
}
export const useUploads = create<UploadState>()(() => ({ uploads: {} }));

const uploadOf = (assetId: string) => useUploads.getState().uploads[assetId];
const change = (assetId: string, part: Partial<Upload>) =>
  useUploads.setState(({ uploads }) => {
    const upload = uploads[assetId];
    return upload ? { uploads: { ...uploads, [assetId]: { ...upload, ...part } } } : {};
  });
const forget = (assetId: string) => {
  open.delete(assetId);
  useUploads.setState(({ uploads: { [assetId]: _, ...rest } }) => ({ uploads: rest }));
  void del(assetId, files).catch(() => {});
};

/** The type to send for a file, or null when we cannot use it. */
export function mediaType(file: Pick<File, "name" | "type">): string | null {
  const ending = file.name.split(".").pop()?.toLowerCase() ?? "";
  if (Object.hasOwn(TYPE_BY_ENDING, ending)) return TYPE_BY_ENDING[ending]!;
  return Object.values(TYPE_BY_ENDING).includes(file.type) ? file.type : null;
}

/**
 * Starts uploading. Returns one sentence for each file that could not be added. `kept` ends when this
 * browser has its copy, or could not make one.
 */
export async function addFiles(
  chosen: File[],
  projectId: string | null,
  onStart?: (assetId: string, file: File, kept: Promise<void>) => void,
): Promise<string[]> {
  const problems: string[] = [];
  for (const file of chosen) {
    const mime = mediaType(file);
    if (!mime) {
      problems.push(
        /\.(zip|json)$/i.test(file.name)
          ? `To open ${file.name}, go to all projects and choose New project, Open a project file.`
          : `We can't read ${file.name}. Use MP4, MOV, WebM, JPG, PNG, MP3 or WAV.`,
      );
      continue;
    }
    // A folder can be named like a video. Only reading it tells.
    if (!(await canRead(file))) {
      problems.push(`We can't open ${file.name}. If it is a folder, add the files in it.`);
      continue;
    }
    if (!file.size) {
      problems.push(`${file.name} is empty.`);
      continue;
    }
    try {
      const { asset } = await read(
        api.assets.$post({ json: { name: file.name, mime, sizeBytes: file.size, projectId } }),
      );
      begin(asset.id, file);
      const kept =
        file.size > MAX_KEPT_BYTES
          ? Promise.resolve()
          : keepFile(asset.id, file, files)
              .then(() => {
                if (!uploadOf(asset.id)) return del(asset.id, files);
              })
              // A full disk or a private window only means the file must be chosen again after a reload.
              .catch(() => {});
      onStart?.(asset.id, file, kept);
    } catch (error) {
      problems.push(`${file.name} was not uploaded. ${(error as Error).message}`);
    }
  }
  return problems;
}

/** Says what `addFiles` returned: a message for each file, and never so many that they hide the work. */
export function sayProblems(problems: string[]) {
  const shown =
    problems.length > 3
      ? [...problems.slice(0, 2), `${problems.length - 2} more files were not added.`]
      : problems;
  for (const text of shown) toast(text, { kind: "error" });
}

function begin(assetId: string, file: File) {
  open.set(assetId, file);
  useUploads.setState(({ uploads }) => ({
    uploads: {
      ...uploads,
      [assetId]: { assetId, sentBytes: 0, totalBytes: file.size, state: "queued" },
    },
  }));
  startNext();
}

/** Picks up uploads that a reload or another visit left unfinished. */
export async function resumeUploads(unfinished: { id: string; sizeBytes: number }[]) {
  const kept = new Set(await keys<string>(files).catch(() => []));
  for (const { id, sizeBytes } of unfinished) {
    if (uploadOf(id)) continue;
    const file = kept.has(id) ? await getFile<File>(id, files).catch(() => undefined) : undefined;
    if (uploadOf(id)) continue;
    if (file) {
      begin(id, file);
      continue;
    }
    const received = await read(api.assets[":id"].upload.$get({ param: { id } })).then(
      (r) => r.received,
      () => 0,
    );
    // Asked last: the upload may have finished, here or in another tab, since the list was read.
    const status = await read(api.assets[":id"].$get({ param: { id } })).then(
      (asset) => asset.status,
      () => "uploading",
    );
    if (uploadOf(id) || status !== "uploading") continue;
    useUploads.setState(({ uploads }) => ({
      uploads: {
        [id]: { assetId: id, sentBytes: received, totalBytes: sizeBytes, state: "lost" },
        ...uploads,
      },
    }));
  }
}

/**
 * Continues with a file the person chose again. False when it is a different file: every part the
 * server has must be the same, or two files would become one.
 */
export async function continueWith(assetId: string, file: File): Promise<boolean> {
  if (file.size !== uploadOf(assetId)?.totalBytes) return false;
  const { hashes, received, partBytes } = await read(
    api.assets[":id"].upload.hashes.$get({ param: { id: assetId } }),
  );
  for (const [i, hash] of hashes.entries()) {
    const part = file.slice(i * partBytes, Math.min(received, (i + 1) * partBytes));
    if ((await sha256(part)) !== hash) return false;
  }
  // Someone may have chosen the file twice, or cancelled, while it was compared.
  if (uploadOf(assetId)?.state === "lost") begin(assetId, file);
  return true;
}

async function sha256(part: Blob): Promise<string> {
  // Browsers offer this only on secure pages.
  if (!crypto.subtle) throw new Error("Remove this file and upload it again.");
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", await part.arrayBuffer()));
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function retryUpload(assetId: string) {
  change(assetId, { state: "queued", error: undefined });
  startNext();
}

/** Stops sending. Removing the asset itself is up to the caller. */
export function cancelUpload(assetId: string) {
  running.get(assetId)?.abort();
  forget(assetId);
}

function startNext() {
  for (const { assetId, state } of Object.values(useUploads.getState().uploads)) {
    if (running.size >= AT_ONCE) return;
    if (state !== "queued" || running.has(assetId)) continue;
    const stop = new AbortController();
    running.set(assetId, stop);
    void onlyHere(assetId, () => send(assetId, open.get(assetId)!, stop.signal)).finally(() => {
      running.delete(assetId);
      startNext();
    });
  }
}

/** Two tabs may find the same unfinished upload. The second waits, then sees that it is done. */
const onlyHere = (assetId: string, task: () => Promise<void>) =>
  navigator.locks ? navigator.locks.request(`upload:${assetId}`, task) : task();

const canRead = (file: File) =>
  file
    .slice(0, 1)
    .arrayBuffer()
    .then(Boolean, () => false);

async function send(assetId: string, file: File, signal: AbortSignal) {
  const param = { id: assetId };
  for (let wait = 1000; !signal.aborted; ) {
    try {
      const asset = await read(api.assets[":id"].$get({ param }));
      if (asset.status !== "uploading") return forget(assetId);
      let { received, partBytes } = await read(api.assets[":id"].upload.$get({ param }));
      while (received < file.size) {
        const offset = received;
        change(assetId, { state: "sending", sentBytes: offset });
        const part = file.slice(offset, offset + partBytes);
        const onProgress = (bytes: number) => change(assetId, { sentBytes: offset + bytes });
        received = await sendPart(assetId, offset, part, onProgress, signal);
        wait = 1000;
      }
      await read(api.assets[":id"].upload.finish.$post({ param }));
      return forget(assetId);
    } catch (error) {
      if (signal.aborted) return;
      const { status = 0, message } = error as ApiError;
      // 409: the server has a different amount than we thought. Ask it again.
      const temporary = status === 0 || status === 409 || status === 429 || status >= 500;
      if (!temporary) return change(assetId, { state: "failed", error: message });
      // One that was changed, moved, or unplugged fails like a lost connection, but waiting is no use.
      if (!(await canRead(file))) return change(assetId, { state: "lost" });
      change(assetId, { state: "offline" });
      await connection(wait, signal);
      wait = Math.min(wait * 2, 15_000);
    }
  }
}

/** `fetch` cannot tell how much of a part has been sent. */
function sendPart(
  assetId: string,
  offset: number,
  part: Blob,
  onProgress: (bytes: number) => void,
  signal: AbortSignal,
): Promise<number> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    const lost = () => reject(new ApiError(0, "offline", "The connection was lost."));
    request.open("PUT", `/api/assets/${assetId}/upload?offset=${offset}`);
    request.responseType = "json";
    request.upload.onprogress = (event) => onProgress(event.loaded);
    request.onload = () => {
      const { status, response } = request;
      if (status === 200) return resolve(response.received);
      const { code, message } = response?.error ?? {};
      reject(new ApiError(status, code ?? "unknown", message ?? "The upload stopped. Try again."));
    };
    request.onerror = lost;
    request.onabort = lost;
    signal.addEventListener("abort", () => request.abort(), { once: true });
    request.send(part);
  });
}

/** Waits, or less long when the browser says the connection is back. */
function connection(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      window.removeEventListener("online", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    window.addEventListener("online", done);
    signal.addEventListener("abort", done, { once: true });
  });
}

window.addEventListener("beforeunload", (event) => {
  if (running.size) event.preventDefault();
});
