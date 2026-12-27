import {
  AssetRef,
  Canvas,
  CaptionStyle,
  Clip,
  ColorAdjust,
  Marker,
  Op,
  ProjectDoc,
  TextStyle,
  Track,
  Transform,
  Transition,
} from "@picassio/core";
import { z } from "zod";
import { GenerateRequest, MediaKind } from "../generate/request.ts";

/** What the API answers. Tests hold real answers against these. */
const date = z.iso.datetime();
const nullableText = z.string().nullable();

export const Problem = z.strictObject({
  error: z.object({
    code: z.string().describe("For programs. Does not change."),
    message: z.string().describe("For people. May change."),
  }),
});
const Ok = z.strictObject({ ok: z.literal(true) });
const ProjectSummary = z.strictObject({
  id: z.string(),
  name: z.string(),
  durationMs: z.int(),
  coverAssetId: nullableText,
  canvas: Canvas,
  createdAt: date,
  updatedAt: date,
});
const Project = ProjectSummary.omit({ canvas: true }).extend({
  revision: z.int(),
  doc: ProjectDoc,
});
const Commit = z.strictObject({
  revision: z.int(),
  doc: ProjectDoc,
  kept: z.int().optional().describe("Undo and redo: fields left alone because they changed later."),
});
const Revision = z.strictObject({
  revision: z.int(),
  kind: z.enum(["edit", "undo", "redo"]),
  author: z.enum(["user", "agent", "system"]),
  label: z.string(),
  groupId: nullableText.describe("Edits with the same one are undone together."),
  undone: z.boolean(),
  createdAt: date,
});
const Change = Revision.omit({ createdAt: true, groupId: true, undone: true }).extend({
  clientId: nullableText.describe("What the program that made the edit called itself."),
  effects: z.array(z.unknown()),
});
const Version = z.strictObject({
  id: z.string(),
  revision: z.int(),
  name: z.string(),
  auto: z.boolean().describe("Saved by Picassio. The newest 50 of these are kept."),
  createdAt: date,
});
const Asset = z.strictObject({
  id: z.string(),
  projectId: nullableText,
  kind: z.enum(["video", "image", "audio"]),
  name: z.string(),
  status: z.enum(["uploading", "processing", "ready", "failed"]),
  error: nullableText,
  source: z.enum(["upload", "generated", "stock", "export"]),
  mime: z.string(),
  sizeBytes: z.number(),
  durationMs: z.int().nullable(),
  width: z.int().nullable(),
  height: z.int().nullable(),
  fps: z.number().nullable(),
  hasAudio: z.boolean(),
  tags: z.array(z.string()),
  files: z
    .array(z.enum(["original", "proxy", "thumb", "strip", "peaks"]))
    .describe("What can be read now, with Read a file made from the media."),
  hasTranscript: z.boolean(),
  createdAt: date,
});
const AssetDetails = Asset.extend({
  transcript: z
    .strictObject({
      language: z.string(),
      words: z.array(z.strictObject({ text: z.string(), startMs: z.int(), endMs: z.int() })),
    })
    .nullable(),
  request: GenerateRequest.required({ model: true, referenceAssetIds: true, params: true })
    .nullable()
    .describe("For generated media: what was asked for."),
});
const range = z.strictObject({ min: z.number(), max: z.number() });
const Model = z.strictObject({
  id: z.string(),
  kind: MediaKind,
  provider: z.string(),
  label: z.string(),
  note: z.string().describe("What it is good at."),
  maxPrompt: z.int().describe("Characters."),
  aspects: z.array(z.string()).optional().describe("The first is used when you name none."),
  resolutions: z.array(z.string()).optional().describe("The first is used when you name none."),
  durationMs: range.extend({ default: z.number(), whole: z.boolean().optional() }).optional(),
  references: z
    .strictObject({ image: range.optional(), video: z.boolean().optional() })
    .optional()
    .describe("Media it can start from. Models with video change a clip."),
  endFrame: z.boolean().optional().describe("Can end a video on a given picture."),
  sound: z.boolean().optional().describe("Can add sound to a video."),
  lyrics: z.boolean().optional().describe("Can sing given words."),
  voices: z
    .array(
      z.strictObject({
        id: z.string(),
        name: z.string(),
        languages: z.array(z.string()).optional().describe("Missing: many languages."),
        description: z.string(),
      }),
    )
    .optional(),
  price: z.string(),
  seconds: z.number().describe("How long it usually takes."),
  available: z.boolean().describe("There is a key for its provider."),
});
const Estimate = z.strictObject({
  model: z.string(),
  usd: z.number(),
  seconds: z.number().describe("How long it usually takes."),
});
const usd = z.number();
const calls = z.int();
const Usage = z.strictObject({
  total: z.strictObject({
    usd,
    setAsideUsd: usd.describe("For calls that are still running. Only part of it may be spent."),
    calls,
    ownKeysUsd: usd.describe("Paid with your own provider keys."),
    serverKeysUsd: usd.describe("Paid with the keys of this server."),
    unknownUsd: usd.describe("For calls that were cut off: the most they could cost."),
    unknownCalls: calls,
  }),
  serverKeys: z
    .array(
      z.strictObject({
        provider: z.string(),
        limitUsd: usd,
        usedShare: z.number().describe("0 to 1, in tenths, for everybody on this server."),
      }),
    )
    .describe("Keys that this server lets you use."),
  byProvider: z.array(z.strictObject({ provider: z.string(), usd, calls })),
  byProject: z.array(z.strictObject({ projectId: nullableText, name: nullableText, usd, calls })),
  byRun: z.array(
    z.strictObject({ runId: z.string(), purpose: z.string(), startedAt: date, usd, calls }),
  ),
  recent: z
    .array(
      z.strictObject({
        id: z.string(),
        projectId: nullableText,
        runId: nullableText,
        purpose: z.string(),
        provider: z.string(),
        model: z.string(),
        paidBy: z.enum(["user", "platform"]).describe("Whose provider key was used."),
        status: z
          .enum(["reserved", "sent", "spent", "unknown"])
          .describe("unknown was cut off, so it counts as much as it could have cost."),
        costUsd: usd,
        units: z
          .record(z.string(), z.number())
          .describe(
            "What was counted, such as tokens. unpriced: 1 means the price is not known, so the cost is 0.",
          ),
        createdAt: date,
      }),
    )
    .describe("The newest 100 calls."),
});
const Upload = z.strictObject({ asset: Asset, partBytes: z.int() });
const Received = z.strictObject({ received: z.int().describe("Bytes received so far.") });
const UploadState = Received.extend({ partBytes: z.int().describe("The largest part to send.") });
const Job = z.strictObject({
  id: z.string(),
  type: z.string(),
  projectId: nullableText,
  assetId: nullableText.describe("The media it works on."),
  status: z.enum(["queued", "running", "succeeded", "failed", "cancelled"]),
  progress: z.number().describe("0 to 1."),
  message: nullableText,
  result: z.record(z.string(), z.unknown()).nullable(),
  error: nullableText,
  createdAt: date,
  finishedAt: date.nullable(),
});
const Sound = z.strictObject({
  id: z.string(),
  kind: z.enum(["music", "effect"]),
  name: z.string(),
  group: z.string().describe("The mood of music, or what sort of effect it is."),
  tempo: z.number().nullable().describe("Beats per minute."),
  durationMs: z.int(),
  loop: z
    .strictObject({ startMs: z.int(), endMs: z.int() })
    .nullable()
    .describe("Playing on from endMs at startMs cannot be heard as a cut."),
});
const data = z.record(z.string(), z.unknown());
const RunSummary = z.strictObject({
  id: z.string(),
  status: z
    .enum(["active", "review", "paused", "succeeded", "failed", "cancelled"])
    .describe("review waits for you. paused stopped at a spending limit. Both can continue."),
  message: nullableText.describe("Why it stopped, or what to do next."),
  budgetUsd: z.number(),
  createdAt: date,
  finishedAt: date.nullable(),
});
const Task = z.strictObject({
  key: z.string().describe("Its name within the run, such as scene:s07."),
  kind: z.string(),
  title: z.string(),
  needs: z.array(z.string()).describe("Keys of the steps that must succeed first."),
  status: z
    .enum(["pending", "refused", "started", "succeeded", "failed"])
    .describe("refused had no money left while others were running. It starts again alone."),
  error: nullableText,
  jobId: nullableText,
  startedAt: date.nullable(),
  finishedAt: date.nullable(),
});
const Run = RunSummary.extend({
  projectId: z.string(),
  input: data.describe("What was asked for."),
  plan: data.nullable(),
  spentUsd: z.number(),
  updatedAt: date,
  tasks: z.array(
    Task.extend({
      progress: z.number().nullable().describe("0 to 1."),
      message: nullableText,
      attempts: z.int().nullable(),
    }),
  ),
});
const TaskDetails = Task.extend({ input: data, output: data.nullable() });
const Share = z.strictObject({
  id: z.string(),
  assetId: z.string(),
  title: z.string(),
  url: z.url(),
});

/** Schemas with a name of their own in the reference. Answers contain these parts too. */
export const PARTS = {
  Canvas,
  AssetRef,
  Track,
  Clip,
  Transform,
  ColorAdjust,
  Transition,
  TextStyle,
  CaptionStyle,
  Marker,
};
export const ANSWERS = {
  Problem,
  ProjectSummary,
  Project,
  ProjectDoc,
  Commit,
  Revision,
  Version,
  Asset,
  Job,
  RunSummary,
  Run,
  Share,
};
export const REQUESTS = { Op };

export interface Note {
  title: string;
  about?: string;
  answer?: z.ZodType;
  /** For requests or answers that are a file instead of JSON. */
  sends?: "file";
  answers?: "file" | "events";
}

/** Words for each route open to API keys. A route without an entry is still listed. */
export const NOTES: Record<string, Note> = {
  "GET /projects": { title: "List projects", answer: z.array(ProjectSummary) },
  "GET /projects/removed": {
    title: "List removed projects",
    answer: z.array(z.strictObject({ id: z.string(), name: z.string(), deletedAt: date })),
  },
  "POST /projects": {
    title: "Create a project",
    about:
      "Starts empty, with tracks trk_main, trk_overlay, trk_captions, trk_voice, and trk_music.",
    answer: Project,
  },
  "GET /projects/:id": { title: "Read a project", answer: Project },
  "PATCH /projects/:id": { title: "Rename a project", answer: Ok },
  "DELETE /projects/:id": {
    title: "Remove a project",
    about: "Restore brings it back for 7 days.",
    answer: Ok,
  },
  "POST /projects/:id/restore": { title: "Restore a removed project", answer: Ok },
  "POST /projects/:id/duplicate": { title: "Duplicate a project", answer: Project },
  "POST /projects/:id/commits": {
    title: "Edit a project",
    about:
      "Applies all operations, or none. Send the revision you read as baseRevision to be refused with 409 when a person has changed the same thing since. Send a commitId of your own, and the same one again if no answer came: the edit is then saved once.",
    answer: Commit,
  },
  "GET /projects/:id/changes": {
    title: "Read changes after a revision",
    answer: z.array(Change),
  },
  "POST /projects/:id/undo": {
    title: "Undo",
    about:
      "Reverses the last edit, or the group of edits you name. Answers 409 undo_blocked when later edits are in the way. Send skip to pass over those.",
    answer: Commit,
  },
  "POST /projects/:id/redo": { title: "Redo", answer: Commit },
  "GET /projects/:id/history": { title: "Read the history", answer: z.array(Revision) },
  "GET /projects/:id/versions": { title: "List saved versions", answer: z.array(Version) },
  "POST /projects/:id/versions": { title: "Save a version", answer: Version },
  "POST /projects/:id/versions/:versionId/restore": {
    title: "Go back to a version",
    about: "This is a new edit, so it can be undone.",
    answer: Commit,
  },
  "GET /projects/:id/jobs": { title: "List a project's jobs", answer: z.array(Job) },
  "GET /assets": { title: "List media", answer: z.array(Asset) },
  "POST /assets": {
    title: "Start an upload",
    about: "Then send the file in parts of up to partBytes, and finish.",
    answer: Upload,
  },
  "GET /assets/:id": {
    title: "Read media details",
    about: "After an upload, wait until status is ready.",
    answer: AssetDetails,
  },
  "GET /assets/:id/upload": {
    title: "See how much has arrived",
    about: "Continue an interrupted upload from here.",
    answer: UploadState,
  },
  "PUT /assets/:id/upload": {
    title: "Send a part",
    about: "The offset must be where the last part ended. Sending a part twice does no harm.",
    sends: "file",
    answer: Received,
  },
  "POST /assets/:id/upload/finish": { title: "Finish an upload", answer: Asset },
  "PATCH /assets/:id": { title: "Rename or tag media", answer: Asset },
  "DELETE /assets/:id": { title: "Remove media", answer: Ok },
  "GET /assets/:id/download": {
    title: "Download the original file",
    about:
      "Answers with a redirect to an address that works for up to 15 minutes, even if the key is revoked meanwhile. Follow it at once.",
    answers: "file",
  },
  "GET /assets/:id/files/:file": {
    title: "Read a file made from the media",
    about: "file is original, proxy, thumb, strip, or peaks.",
    answers: "file",
  },
  "GET /generate/models": {
    title: "List models",
    about: "With their limits, prices, and voices.",
    answer: z.array(Model),
  },
  "POST /generate/estimate": {
    title: "See what a request costs",
    about: "Takes the same body as Generate media, and makes nothing.",
    answer: Estimate,
  },
  "POST /generate": {
    title: "Generate media",
    about:
      "Makes a picture, a video, a voice, music, or a sound. This costs money. Answers at once with media that has the status processing. Wait until it is ready.",
    answer: Asset,
  },
  "POST /generate/:assetId/retry": {
    title: "Try failed media again",
    about: "This costs money, unless the provider still has what the first try paid for.",
    answer: Asset,
  },
  "POST /generate/:assetId/vary": {
    title: "Make another version",
    about: "Uses the same request, with the changes you send. This costs money.",
    answer: Asset,
  },
  "POST /generate/:assetId/transcript": {
    title: "Write down what is said",
    about: "This costs money. When the job has succeeded, read the media details.",
    answer: Job,
  },
  "GET /usage": {
    title: "See what was spent",
    about: "In total, and for each provider, project, and run.",
    answer: Usage,
  },
  "GET /sounds": {
    title: "List music and effects",
    about: "They come with Picassio, and you may use them in any video.",
    answer: z.array(Sound),
  },
  "GET /sounds/:id/file": { title: "Listen to a sound", answers: "file" },
  "POST /sounds/:id": {
    title: "Add a sound to your media",
    about: "It is ready at once. Asking again answers with the same media.",
    answer: Asset,
  },
  "GET /jobs/:id": { title: "Read a job", about: "Slow work is a job.", answer: Job },
  "POST /jobs/:id/cancel": { title: "Cancel a job", answer: Job },
  "POST /jobs/:id/retry": { title: "Run a failed job again", answer: Job },
  "GET /runs": {
    title: "List a project's runs",
    about: "A run makes a video in steps.",
    answer: z.array(RunSummary),
  },
  "GET /runs/:id": { title: "Read a run and its steps", answer: Run },
  "GET /runs/:id/tasks/:key": {
    title: "Read a step",
    about: "With what it was given and what it made.",
    answer: TaskDetails,
  },
  "POST /runs/:id/cancel": {
    title: "Stop a run",
    about: "Finished steps are kept. Continue a run goes on from there.",
    answer: Run,
  },
  "POST /runs/:id/resume": {
    title: "Continue a run",
    about:
      "After a review, a spending limit, a failure, or a stop. Send budgetUsd to change the limit for the whole run.",
    answer: Run,
  },
  "POST /runs/:id/redo": {
    title: "Do steps again",
    about: "Name them by key. Steps that build on them are done again too. This can cost money.",
    answer: Run,
  },
  "GET /events": {
    title: "Listen for changes",
    about: "Server-sent events for one project, or for the account without projectId.",
    answers: "events",
  },
  "GET /shares": { title: "Read a video's public link", answer: Share.nullable() },
  "POST /shares": {
    title: "Make a public link to a video",
    about: "Anyone with the link can watch.",
    answer: Share,
  },
  "DELETE /shares/:id": { title: "Remove a public link", answer: Ok },
};
