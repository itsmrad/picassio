import { addFiles, cancelUpload, useUploads } from "../dock/uploads.ts";
import { ApiError, api, read } from "../lib/api.ts";
import { openZip } from "../lib/zip.ts";

export interface Step {
  label: string;
  /** 0 to 1. */
  share: number;
}
type Files = Map<string, () => Promise<Blob>>;

/**
 * Makes a new project from the zip, or from a project file alone or with its media, and answers its
 * id. Media that is not in the account yet
 * is uploaded first, when it was chosen too.
 */
export async function openProject(
  chosen: File[],
  onStep: (step: Step) => void,
  signal: AbortSignal,
): Promise<string> {
  onStep({ label: "Reading the project", share: 0 });
  const files = await everyFile(chosen);
  const project = await projectIn(files);
  signal.throwIfAborted();
  const make = () =>
    read(api.projects.import.$post({ json: project as never })).catch((error: ApiError) => {
      if (error.status !== 400) throw error;
      throw new Error("This project file is damaged or was changed. Download it again.");
    });
  try {
    return (await make()).id;
  } catch (error) {
    if (!(error instanceof ApiError) || error.code !== "missing_media") throw error;
    await sendMedia(error.files, files, onStep, signal);
  }
  signal.throwIfAborted();
  onStep({ label: "Making the project", share: 1 });
  return (await make()).id;
}

/** By name alone: a zip made again may have another folder around everything. */
async function everyFile(chosen: File[]): Promise<Files> {
  const files: Files = new Map();
  for (const file of chosen) {
    if (!/\.zip$/i.test(file.name)) files.set(file.name.normalize(), async () => file);
    else {
      for (const [path, open] of await openZip(file)) {
        files.set(path.split("/").pop()!.normalize(), open);
      }
    }
  }
  return files;
}

async function projectIn(files: Files): Promise<unknown> {
  const name = files.has("project.json")
    ? "project.json"
    : [...files.keys()].find((name) => /\.json$/i.test(name));
  if (!name)
    throw new Error(
      "There is no project file here. Choose the zip, or the .json file you downloaded.",
    );
  try {
    return JSON.parse(await (await files.get(name)!()).text());
  } catch {
    throw new Error(`We can't read ${name}. Download the project again.`);
  }
}

/** Uploads media and waits until it can be used. What was not finished is taken away again. */
async function sendMedia(
  names: string[],
  files: Files,
  onStep: (step: Step) => void,
  signal: AbortSignal,
) {
  const absent = names.filter((name) => !files.has(name.normalize()));
  if (absent.length) {
    const more = absent.length > 5 ? `, and ${absent.length - 5} more` : "";
    throw new Error(
      `These files are not in your library: ${absent.slice(0, 5).join(", ")}${more}. Choose the zip, or the project file together with them.`,
    );
  }
  const sizes = new Map<string, number>();
  const waiting = new Set<string>();
  try {
    for (const name of names) {
      const file = new File([await files.get(name.normalize())!()], name);
      signal.throwIfAborted();
      const [problem] = await addFiles([file], null, (id) => {
        sizes.set(id, file.size);
        waiting.add(id);
      });
      if (problem) throw new Error(problem);
    }
    const total = [...sizes.values()].reduce((sum, size) => sum + size, 0);
    while (waiting.size) {
      signal.throwIfAborted();
      const { uploads } = useUploads.getState();
      let sent = total;
      for (const id of waiting) {
        const upload = uploads[id];
        if (upload?.state === "failed") throw new Error(upload.error);
        if (upload) sent -= upload.totalBytes - upload.sentBytes;
      }
      const offline = Object.keys(uploads).some(
        (id) => waiting.has(id) && uploads[id]!.state === "offline",
      );
      onStep({
        label: offline
          ? "No connection. The upload goes on when it is back"
          : sent < total
            ? "Uploading the media"
            : "Preparing the media",
        share: sent / total,
      });
      const next = [...waiting].find((id) => !uploads[id]);
      if (next && (await isReady(next))) waiting.delete(next);
      else await new Promise((resolve) => setTimeout(resolve, 500));
    }
  } finally {
    for (const id of waiting) {
      cancelUpload(id);
      void read(api.assets[":id"].$delete({ param: { id } })).catch(() => {});
    }
  }
}

async function isReady(id: string): Promise<boolean> {
  try {
    const { status, name } = await read(api.assets[":id"].$get({ param: { id } }));
    if (status === "failed") throw new Error(`${name} could not be prepared. Is it damaged?`);
    return status === "ready";
  } catch (error) {
    // Without a connection for a moment. The media is prepared all the same.
    if (error instanceof ApiError && (error.status === 0 || error.status >= 500)) return false;
    throw error;
  }
}
