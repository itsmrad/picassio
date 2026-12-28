import { addFiles, cancelUpload, useUploads } from "../dock/uploads.ts";
import { ApiError, api, read } from "../lib/api.ts";
import { type Open, openZip } from "../lib/zip.ts";

export interface Step {
  label: string;
  /** 0 to 1. */
  share: number;
}
type Files = Map<string, Open>;
/** The part of a project file that is read here. The server checks all of it. */
interface Project {
  doc: object;
  media: Record<string, { file: string; sizeBytes: number }>;
}
/** The server takes no more than this. */
const MAX_PROJECT_BYTES = 10 * 1024 ** 2;
/** One file is prepared in less, however large it is. */
const STUCK_MS = 60_000;

/**
 * Makes a new project from the zip, or from a project file alone or with its media, and answers its
 * id. Media that is not in the account yet is uploaded first, when it was chosen too.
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
  const make = async () => {
    const { id } = await read(api.projects.import.$post({ json: project as never })).catch(
      (error: ApiError) => {
        if (error.status !== 400) throw error;
        throw new Error("This project file is damaged or was changed. Download it again.");
      },
    );
    // Cancelled while the server was making it.
    if (signal.aborted) await read(api.projects[":id"].$delete({ param: { id } }));
    signal.throwIfAborted();
    return id;
  };
  let sent: string[];
  try {
    return await make();
  } catch (error) {
    if (!isMissingMedia(error)) throw error;
    sent = await sendMedia(error.files, project, files, onStep, signal);
  }
  signal.throwIfAborted();
  onStep({ label: "Making the project", share: 1 });
  try {
    return await make();
  } catch (error) {
    if (!isMissingMedia(error)) throw error;
    // The names were right, but not what is in the files.
    sent.forEach(remove);
    throw new Error(otherFiles(error.files));
  }
}

const isMissingMedia = (error: unknown): error is ApiError =>
  error instanceof ApiError && error.code === "missing_media";

const named = (names: string[]) =>
  names.slice(0, 5).join(", ") + (names.length > 5 ? `, and ${names.length - 5} more` : "");

const otherFiles = (names: string[]) =>
  names.length === 1
    ? `${names[0]} is not the same file as in the project.`
    : `These are not the same files as in the project: ${named(names)}.`;

function remove(assetId: string) {
  cancelUpload(assetId);
  void read(api.assets[":id"].$delete({ param: { id: assetId } })).catch(() => {});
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

async function projectIn(files: Files): Promise<Project> {
  const name = files.has("project.json")
    ? "project.json"
    : [...files.keys()].find((name) => /\.json$/i.test(name));
  if (!name)
    throw new Error(
      "There is no project file here. Choose the zip, or the .json file you downloaded.",
    );
  let project: Partial<Project> | null;
  try {
    const file = await files.get(name)!(MAX_PROJECT_BYTES);
    if (file.size > MAX_PROJECT_BYTES) throw new Error("Too large.");
    project = JSON.parse(await file.text());
  } catch {
    throw new Error(`We can't read ${name}. Download the project again.`);
  }
  if (!project?.doc || !project.media) {
    throw new Error(
      `${name} is not a Picassio project. Choose the zip, or the .json file you downloaded.`,
    );
  }
  return project as Project;
}

/**
 * Uploads media, waits until it can be used, and answers the ids. What was not finished is taken
 * away again.
 */
async function sendMedia(
  names: string[],
  project: Project,
  files: Files,
  onStep: (step: Step) => void,
  signal: AbortSignal,
): Promise<string[]> {
  const absent = names.filter((name) => !files.has(name.normalize()));
  if (absent.length) {
    throw new Error(
      `These files are not in your library: ${named(absent)}. Choose the zip, or the project file together with them.`,
    );
  }
  const listed = new Map(
    Object.values(project.media).map(({ file, sizeBytes }) => [
      file.replace(/^media\//, ""),
      sizeBytes,
    ]),
  );
  const sizes = new Map<string, number>();
  const waiting = new Set<string>();
  try {
    for (const name of names) {
      const size = listed.get(name) ?? 0;
      const file = new File([await files.get(name.normalize())!(size)], name);
      signal.throwIfAborted();
      if (file.size !== size) throw new Error(otherFiles([name]));
      const [problem] = await addFiles([file], null, (id) => {
        sizes.set(id, file.size);
        waiting.add(id);
      });
      if (problem) throw new Error(problem);
    }
    const total = [...sizes.values()].reduce((sum, size) => sum + size, 0);
    let movedAt = Date.now();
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
      if (sent < total) movedAt = Date.now();
      if (next && (await isReady(next))) {
        waiting.delete(next);
        movedAt = Date.now();
      } else if (Date.now() - movedAt > STUCK_MS) {
        throw new Error("The server does not get on with the media. Try again in a few minutes.");
      } else await new Promise((resolve) => setTimeout(resolve, 500));
    }
  } finally {
    waiting.forEach(remove);
  }
  return [...sizes.keys()];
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
