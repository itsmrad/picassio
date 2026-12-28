import type { Readable } from "node:stream";
import {
  CAPTION_LANGUAGES,
  findSound,
  type ProjectDoc,
  ProjectDoc as ProjectDocSchema,
} from "@picassio/core";
import { downloadZip } from "client-zip";
import { z } from "zod";
import { type Asset, soundAssetId } from "../assets/service.ts";
import { AppError } from "../errors.ts";
import { captionFile } from "../media/captions.ts";
import type { Services } from "../services.ts";
import { storable } from "../text.ts";
import { fcpxmlFile } from "./fcpxml.ts";
import { otioFile } from "./otio.ts";
import type { Project } from "./service.ts";
import { leftOut } from "./timeline.ts";

const MAX_MEDIA = 10_000;
const TOO_MANY = `A project file can list up to ${MAX_MEDIA} media files.`;
const fits = (listed: object) => Object.keys(listed).length <= MAX_MEDIA;

/** A project outside Picassio. `media` says what each asset holds, because ids mean nothing there. */
export const ProjectFile = z
  .object({
    name: z.string().trim().min(1).max(200),
    doc: ProjectDocSchema.refine(({ assets }) => fits(assets), TOO_MANY),
    media: z
      .record(
        z.string(),
        z.object({
          file: z.string().max(300).describe("Where it is in the zip."),
          sha256: z.string().regex(/^[0-9a-f]{64}$/),
          sizeBytes: z.number().int().min(0),
          sound: z.string().max(64).optional().describe("For a sound that comes with Picassio."),
        }),
      )
      .refine(fits, TOO_MANY),
  })
  .transform(storable);
export type ProjectFile = z.infer<typeof ProjectFile>;

/** The files that can also be downloaded without the media. */
export const TextFile = z.enum(["project.json", "timeline.otio", "timeline.fcpxml"]);

/** What is written about a project, and the media that goes with it. */
export async function projectFiles(
  { assets, storage }: Services,
  { name, doc }: Project,
  /** Who asks. The document may name files that this person cannot see. */
  userId: string,
) {
  const taken = new Set<string>();
  const media: { asset: Asset; key: string; file: string; size: number }[] = [];
  const held = await assets.getMany(Object.keys(doc.assets), userId);
  const sizes = await Promise.all(
    held.map(({ files }) => (files.original ? storage.size(files.original) : null)),
  );
  held.forEach((asset, i) => {
    const size = sizes[i];
    if (size == null) return;
    media.push({ asset, key: asset.files.original!, size, file: fileName(asset, taken) });
  });
  const listed: ProjectFile["media"] = {};
  for (const { asset, key, file, size } of media) {
    const sound = key.match(/^library\/(.+)\.webm$/)?.[1];
    const sha256 = await assets.contentHash(asset);
    listed[asset.id] = { file, sha256, sizeBytes: size, ...(sound && { sound }) };
  }

  const beside = new Map(
    media.map(({ asset, file }) => [
      asset.id,
      { url: file.split("/").map(encodeURIComponent).join("/"), fps: asset.fps },
    ]),
  );
  const captions = captionFile(doc, "srt");
  const translated = CAPTION_LANGUAGES.map(
    (language) => [`captions.${language}.srt`, captionFile(doc, "srt", { language })] as const,
  ).filter(([, text]) => text);
  const texts = {
    "project.json": JSON.stringify({ name, doc, media: listed } satisfies ProjectFile),
    "timeline.otio": otioFile(name, doc, beside),
    "timeline.fcpxml": fcpxmlFile(name, doc, beside),
    ...(captions && { "captions.srt": captions }),
    ...Object.fromEntries(translated),
    "notes.txt": notes(leftOut(doc, beside)),
  };
  return { texts, media };
}

/** The project with everything it uses, as a zip that is made while it is sent. */
export async function projectPackage(
  services: Services,
  project: Project,
  userId: string,
): Promise<{ body: ReadableStream<Uint8Array<ArrayBuffer>>; size: string }> {
  const { texts, media } = await projectFiles(services, project, userId);
  const written = Object.entries(texts).map(([name, input]) => ({
    name,
    input,
    size: Buffer.byteLength(input),
  }));

  let reading: Readable | undefined;
  async function* entries() {
    yield* written;
    for (const { key, file, size } of media) {
      // Opened when its turn comes: a store closes a connection that waits for long.
      reading = services.storage.read(key);
      yield { name: file, input: reading, size };
    }
  }
  const zip = downloadZip(entries(), {
    metadata: [...written, ...media.map(({ file, size }) => ({ name: file, size }))],
  });
  const reader = zip.body!.getReader();
  const body = new ReadableStream({
    async pull(controller) {
      const { done, value } = await reader.read();
      if (done) controller.close();
      else controller.enqueue(value);
    },
    // The person left. The zip does not close the file it is reading by itself.
    cancel() {
      reading?.destroy();
      reader.cancel().catch(() => {});
    },
  });
  return { body, size: zip.headers.get("content-length")! };
}

const notes = (lines: string[]) =>
  [
    "timeline.otio and timeline.fcpxml open in other editors. Keep them beside the media folder.",
    "project.json makes this project again in Picassio, with everything in it.",
    ...(lines.length ? ["", "What the timeline files leave out:"] : []),
    ...lines.map((line) => `- ${line}`),
    "",
  ].join("\n");

const ENDINGS: Record<string, string[]> = {
  "video/mp4": ["mp4", "m4v"],
  "video/quicktime": ["mov"],
  "video/webm": ["webm"],
  "video/x-matroska": ["mkv"],
  "image/jpeg": ["jpg", "jpeg"],
  "image/png": ["png"],
  "image/webp": ["webp"],
  "image/gif": ["gif"],
  "image/avif": ["avif"],
  "audio/mpeg": ["mp3"],
  "audio/mp4": ["m4a", "mp4"],
  "audio/x-m4a": ["m4a"],
  "audio/aac": ["aac"],
  "audio/wav": ["wav"],
  "audio/x-wav": ["wav"],
  "audio/ogg": ["ogg", "oga", "opus"],
  "audio/flac": ["flac"],
  "audio/webm": ["webm"],
};

/** What a file is by its name. A film comes first where a sound can have the same ending. */
export function mimeOf(name: string) {
  const ending = /\.(\w+)$/.exec(name)?.[1]?.toLowerCase();
  return Object.keys(ENDINGS).find((mime) => ending && ENDINGS[mime]!.includes(ending));
}

/** A name that every system can store, that stays in the folder, and that no other file has. */
export function fileName({ name, mime }: Pick<Asset, "name" | "mime">, taken: Set<string>) {
  const endings = ENDINGS[mime] ?? [];
  const given = name.match(/^(.*)\.(\w+)$/s);
  const known = given && endings.includes(given[2]!.toLowerCase());
  const ending = known ? given[2]! : endings[0];
  const stem =
    [...(known ? given[1]! : name)]
      .slice(0, 50)
      .join("")
      .replace(/[\p{Cc}\p{Cs}\\/:*?"<>|]/gu, "_")
      .replace(/^[. ]+|[. ]+$/g, "")
      // Windows keeps these names for devices, whatever follows the dot.
      .replace(/^(con|prn|aux|nul|conin\$|conout\$|(com|lpt)[\d¹²³]) *(\.|$)/i, "_$&") || "file";
  for (let n = 1; ; n++) {
    const file = `media/${stem}${n > 1 ? ` (${n})` : ""}${ending ? `.${ending}` : ""}`;
    // Some systems see no difference between A and a.
    const same = file.normalize().toLowerCase();
    if (taken.has(same)) continue;
    taken.add(same);
    return file;
  }
}

/** Makes a new project from a project file, with the owner's own copies of its media. */
export async function importProject(
  { assets, projects }: Services,
  ownerId: string,
  { name, doc, media }: ProjectFile,
): Promise<Project> {
  // What was already missing when the file was made stays missing.
  const wanted = Object.keys(doc.assets).filter((id) => Object.hasOwn(media, id));
  const isSound = (id: string) => !!findSound(media[id]!.sound ?? "");
  const uploads = wanted.filter((id) => !isSound(id));
  const found = await assets.findByContent(
    ownerId,
    uploads.map((id) => media[id]!),
  );
  const ids = new Map<string, string>();
  const missing: string[] = [];
  for (const id of uploads) {
    const same = found.get(media[id]!.sha256);
    if (same) ids.set(id, (same.find((asset) => asset.id === id) ?? same[0]!).id);
    else missing.push(media[id]!.file.replace(/^media\//, ""));
  }
  if (missing.length) {
    const more = missing.length > 10 ? `, and ${missing.length - 10} more` : "";
    throw new AppError(
      422,
      "missing_media",
      `Upload these files, wait until they are ready, and try again: ${missing.slice(0, 10).join(", ")}${more}.`,
      { files: missing },
    );
  }
  const sounds = new Set<string>();
  for (const id of wanted.filter(isSound)) {
    const sound = media[id]!.sound!;
    sounds.add(sound);
    ids.set(id, soundAssetId(ownerId, sound));
  }
  return projects.createFrom(ownerId, name, withMedia(doc, ids), async () => {
    for (const sound of sounds) await assets.addSound(ownerId, sound);
  });
}

/** Points clips, and the images inside graphics, at other assets. */
function withMedia(doc: ProjectDoc, ids: ReadonlyMap<string, string>): ProjectDoc {
  const other = (id: string) => ids.get(id) ?? id;
  // Finds what `imagesIn` finds: an image can also be a list of them.
  const inGraphic = (value: unknown, key = ""): unknown => {
    if (typeof value === "string") return key === "image" ? other(value) : value;
    if (Array.isArray(value)) return value.map((item) => inGraphic(item, key));
    if (!value || typeof value !== "object") return value;
    return inFields(value);
  };
  const inFields = (fields: object) =>
    Object.fromEntries(Object.entries(fields).map(([name, item]) => [name, inGraphic(item, name)]));
  const assets = Object.entries(doc.assets).map(([key, ref]) => {
    const id = other(key);
    return [id, { ...ref, id }];
  });
  const tracks = doc.tracks.map((track) => ({
    ...track,
    clips: track.clips.map((clip) => {
      if ("assetId" in clip) return { ...clip, assetId: other(clip.assetId) };
      return clip.type === "graphic" ? { ...clip, graphic: inFields(clip.graphic) } : clip;
    }),
  }));
  return { ...doc, assets: Object.fromEntries(assets), tracks };
}
