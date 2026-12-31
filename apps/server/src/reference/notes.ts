import {
  AssetRef,
  Canvas,
  CaptionStyle,
  Clip,
  ColorAdjust,
  Marker,
  Op,
  ProjectDoc,
  RemoveColor,
  TextStyle,
  Track,
  Transform,
  Transition,
} from "@picassio/core";
import { z } from "zod";
import { ExportSettings } from "../media/export-settings.ts";
import { STOCK_SOURCES } from "../stock/sources.ts";
import { FIELD_KEYS, FIELDS } from "../style/fields.ts";
import { PARTS as STYLE_PARTS } from "../style/parts.ts";
import { Recipe } from "../style/recipe.ts";

/** What the API answers. Tests hold real answers against these. */
const date = z.iso.datetime();
const nullableText = z.string().nullable();

export const Problem = z.strictObject({
  error: z.object({
    code: z.string().describe("For programs. Does not change."),
    message: z.string().describe("For people. May change."),
    files: z
      .array(z.string())
      .optional()
      .describe("Importing a project: names of the files to upload first."),
  }),
});
const Ok = z.strictObject({ ok: z.literal(true) });
const ProjectSummary = z.strictObject({
  id: z.string(),
  name: z.string(),
  durationMs: z.int(),
  coverAssetId: nullableText,
  canvas: Canvas,
  role: z
    .enum(["owner", "editor", "viewer"])
    .describe("What you are in it. Viewers cannot change anything."),
  createdAt: date,
  updatedAt: date,
});
const Project = ProjectSummary.omit({ canvas: true }).extend({
  ownerId: z.string().describe("The account it belongs to."),
  revision: z.int(),
  doc: ProjectDoc,
  seriesId: nullableText.describe("The series that it is an episode of."),
});
const Episode = z.strictObject({
  id: z.string().describe("An episode is a project. Read and edit it by this id."),
  name: z.string(),
  season: z.int().describe("With episodeNo, its place in the story, not when it comes out."),
  episodeNo: z.int().describe("Numbers of removed episodes stay taken."),
  durationMs: z.int(),
  coverAssetId: nullableText,
  canvas: Canvas,
  updatedAt: date,
});
const Series = z.strictObject({
  id: z.string(),
  name: z.string(),
  episodes: z.array(Episode).describe("In the order of the story."),
  createdAt: date,
  updatedAt: date,
});
const SeriesParent = ProjectSummary.pick({ id: true, name: true, role: true });
const Revision = z.strictObject({
  revision: z.int(),
  kind: z.enum(["edit", "undo", "redo"]),
  author: z.enum(["user", "agent", "system"]),
  label: z.string(),
  groupId: nullableText.describe("Edits with the same one are undone together."),
  undone: z.boolean(),
  mine: z
    .boolean()
    .describe("Whether it is an edit of yours. Undo and redo go only through these."),
  person: nullableText.describe("The name of whoever made it, or whose agent did."),
  createdAt: date,
});
const effects = z
  .array(
    z.strictObject({
      target: z.string(),
      before: z.record(z.string(), z.unknown()).nullable(),
      after: z.record(z.string(), z.unknown()).nullable(),
    }),
  )
  .describe("The fields that changed, before and after.");
const Commit = z.strictObject({
  revision: z.int(),
  effects: effects.describe(
    "The fields this edit changed, before and after. Empty if it changed nothing or was already saved. If effects is empty and revision is above yours, or if revision is more than one above yours, read the changes after yours.",
  ),
  kept: z.int().optional().describe("Undo and redo: fields left alone because they changed later."),
});
const Change = Revision.omit({
  createdAt: true,
  groupId: true,
  undone: true,
  mine: true,
  person: true,
}).extend({
  clientId: nullableText.describe("What the program that made the edit called itself."),
  effects,
});
const Version = z.strictObject({
  id: z.string(),
  revision: z.int(),
  name: z.string(),
  auto: z.boolean().describe("Saved by Picassio. The newest 50 of these are kept."),
  createdAt: date,
});
const Comment = z.strictObject({
  id: z.string(),
  name: nullableText.describe(
    "What somebody who watched through a public link calls themselves. null: the owner wrote it.",
  ),
  atMs: z.int().describe("Where on the timeline."),
  text: z.string(),
  done: z.boolean(),
  createdAt: date,
  mayDelete: z.boolean().describe("Whether you may: an editor only their own, the owner any."),
});
const Asset = z.strictObject({
  id: z.string(),
  ownerId: z.string().describe("Whoever added it. Only they can try again what failed."),
  projectId: nullableText,
  kind: z.enum(["video", "image", "audio"]),
  name: z.string(),
  status: z.enum(["uploading", "processing", "ready", "failed"]),
  error: nullableText.describe(
    "Why it failed. On a file that is ready: what is missing, such as its preview or its sound.",
  ),
  source: z
    .enum(["upload", "generated", "stock", "export", "edited", "reference"])
    .describe("reference is a video to learn a style from. Projects cannot use it."),
  mime: z.string(),
  sizeBytes: z.number(),
  durationMs: z.int().nullable(),
  width: z.int().nullable(),
  height: z.int().nullable(),
  fps: z.number().nullable(),
  hasAudio: z.boolean(),
  tags: z.array(z.string()),
  files: z
    .array(z.enum(["original", "proxy", "parts", "thumb", "strip", "peaks"]))
    .describe(
      "What can be read now, with Read a file made from the media. parts has its own address: Read a preview that is still being made.",
    ),
  hasTranscript: z.boolean(),
  generation: z
    .strictObject({
      request: z.record(z.string(), z.unknown()),
      costUsd: z.number().nullable().describe("Null for a file that another person made."),
    })
    .nullable()
    .describe("How it was made here, or null."),
  copyOf: z
    .strictObject({ assetId: z.string(), edit: z.enum(["cleanVoice", "cutOut"]) })
    .nullable()
    .describe("The file that a one-click edit made this copy of, or null."),
  attribution: z
    .strictObject({
      source: z.string().optional(),
      id: z.string().optional().describe("Which item of that source it is."),
      title: z.string().optional(),
      author: z.string().optional(),
      license: z.string(),
      licenseUrl: z.string().optional(),
      sourceUrl: z.string(),
    })
    .nullable()
    .describe("Who made it and under which licence, for stock media."),
  createdAt: date,
});
const AssetDetails = Asset.extend({
  transcript: z
    .strictObject({
      language: z.string(),
      words: z.array(z.strictObject({ text: z.string(), startMs: z.int(), endMs: z.int() })),
    })
    .nullable(),
});
const Model = z.looseObject({
  id: z.string().describe("Send this as model."),
  kind: z.string(),
  label: z.string(),
  note: z.string(),
  price: z.string(),
  seconds: z.number().describe("How long it usually takes."),
  available: z.boolean().describe("False until a key for its provider is added."),
  old: z.boolean().optional().describe("Replaced by a newer one. It still works."),
  atOnce: z.int().optional().describe("How many are made at the same time. The rest wait."),
});
const usd = z.number();
const calls = z.int();
const unpricedCalls = calls.describe("Calls to your own service without a price. They count as 0.");
const Usage = z.strictObject({
  total: z.strictObject({
    usd,
    setAsideUsd: usd.describe("For calls that are still running. Only part of it may be spent."),
    calls,
    ownKeysUsd: usd.describe("Paid with your own provider keys."),
    serverKeysUsd: usd.describe("Paid with the keys of this server."),
    unknownUsd: usd.describe("For calls that were cut off: the most they could cost."),
    unknownCalls: calls,
    unpricedCalls,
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
  byProvider: z.array(z.strictObject({ provider: z.string(), usd, calls, unpricedCalls })),
  byProject: z.array(
    z.strictObject({ projectId: nullableText, name: nullableText, usd, calls, unpricedCalls }),
  ),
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
const Estimate = z.strictObject({ model: z.string(), usd: z.number(), seconds: z.number() });
const StockItem = z.strictObject({
  source: z.enum(STOCK_SOURCES),
  id: z.string(),
  kind: z.enum(["video", "image", "audio"]),
  title: z.string(),
  author: z.string().optional(),
  license: z.string(),
  licenseUrl: z.string().optional(),
  sourceUrl: z.string().describe("Its page. Show this and the author wherever you list it."),
  thumbUrl: z.string().optional(),
  previewUrl: z.string().optional().describe("A small copy to watch or listen to."),
  width: z.number().optional(),
  height: z.number().optional(),
  durationMs: z.number().optional(),
});
const Upload = z.strictObject({ asset: Asset, partBytes: z.int() });
const Received = z.strictObject({ received: z.int().describe("Bytes received so far.") });
const UploadState = Received.extend({ partBytes: z.int().describe("The largest part to send.") });
const PartHashes = UploadState.extend({ hashes: z.array(z.string()) });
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
  canRetry: z.boolean().describe("It failed, and trying again may help."),
  createdAt: date,
  finishedAt: date.nullable(),
});
const Export = Job.pick({
  ...{ id: true, status: true, progress: true, message: true, error: true },
  ...{ createdAt: true, finishedAt: true },
}).extend({
  settings: ExportSettings,
  assetId: nullableText.describe("The finished file, as media."),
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
const SmartEdit = z.strictObject({
  name: z.string(),
  title: z.string(),
  description: z.string(),
  note: z.string().optional().describe("What a person should know first."),
  input: data.describe("A JSON Schema of the options."),
});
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
  reviewSteps: z.array(z.string()).describe("Keys of the steps to read before you continue."),
  pausedBy: z
    .enum(["run_limit", "key_limit", "platform_limit", "no_credit", "first_part"])
    .nullable()
    .describe(
      "Why it paused. first_part: look at what is made so far, then continue for the rest. Otherwise which limit it was: the run's own budget, the API key's monthly limit, the server's allowance, or an empty balance at a provider. Only a higher budgetUsd helps with run_limit.",
    ),
  updatedAt: date,
  tasks: z.array(
    Task.extend({
      scenes: z.array(z.string()).describe("Ids of the scenes in the plan that it is about."),
      progress: z.number().nullable().describe("0 to 1."),
      message: nullableText,
      attempts: z.int().nullable(),
    }),
  ),
});
const PartPrices = z
  .strictObject({
    ...{ script: z.number(), pictures: z.number(), clips: z.number() },
    ...{ voices: z.number(), sounds: z.number(), checks: z.number() },
  })
  .describe("The most that each part costs. Pictures made on this server cost nothing.");
const VideoEstimate = z.strictObject({
  mode: z.enum(["single", "team"]),
  reason: z.string().describe("Why one model or a team makes it."),
  lowUsd: z.number(),
  highUsd: z.number(),
  minutes: z.number(),
  budgetUsd: z.number().describe("The limit the run gets when you name none."),
  leastUsd: z.number().describe("A lower limit is refused: the script could not be written."),
  priceUnknown: z
    .boolean()
    .describe("One of the models is your own and has no price, so its cost is not counted here."),
  shots: z.number().optional().describe("Only for a video made like a reference."),
  picturesUsd: z
    .number()
    .optional()
    .describe("The most it costs to see all pictures first, with the script."),
  parts: PartPrices.optional(),
  firstShotUsd: z
    .number()
    .optional()
    .describe("The most it costs to see one finished shot first, with the script."),
});
const TaskDetails = Task.extend({ input: data, output: data.nullable() });
const Share = z.strictObject({
  id: z.string(),
  assetId: nullableText.describe("The video it opens."),
  styleId: nullableText.describe("The style it opens."),
  title: z.string(),
  comments: z.boolean().describe("Whether whoever watches may leave a comment."),
  url: z.url(),
  hidden: z
    .boolean()
    .describe(
      "Somebody reported the video, so nobody can watch it unless the server's owner allows it.",
    ),
});
const StyleValues = z.strictObject(
  Object.fromEntries(
    FIELD_KEYS.map((key) => [key, FIELDS[key].schema.optional().describe(FIELDS[key].label)]),
  ),
);
const Measures = z.record(
  z.string(),
  z.strictObject({
    value: z.unknown(),
    confidence: z.number().describe("0 is a guess, 1 is certain."),
    evidence: z.array(
      z.strictObject({
        exampleId: z.string().optional(),
        atMs: z.number(),
        note: z.string().optional(),
      }),
    ),
  }),
);
const Style = z.strictObject({
  id: z.string(),
  name: z.string(),
  preset: nullableText.describe("The built-in style it started from."),
  values: StyleValues.describe(
    "What counts: your values, then the measured ones, then those of the preset.",
  ),
  measured: Measures.describe("What the videos show, and where."),
  chosen: StyleValues.describe("Values you set. New videos do not change them."),
  parts: z
    .array(
      z.strictObject({
        part: z.enum(STYLE_PARTS),
        name: z.string(),
        ready: z.boolean().describe("Whether the style says clearly enough what to do."),
        why: nullableText.describe("Why it is not ready."),
      }),
    )
    .describe("What this style can change in a project."),
  createdAt: date,
  updatedAt: date,
});
const StyleExample = z.strictObject({
  id: z.string(),
  styleId: z.string(),
  name: z.string(),
  sourceUrl: nullableText,
  assetId: nullableText,
  keep: z.boolean().describe("Whether the video stays after it was measured."),
  status: z.enum(["waiting", "analysing", "ready", "failed"]),
  error: nullableText,
  jobId: nullableText,
  durationMs: z.number().nullable(),
  costUsd: z.number().describe("What looking at it has cost so far."),
  notes: z.array(z.string()).describe("What could not be measured."),
  canRetry: z.boolean().describe("Whether it failed, or its pictures are not described yet."),
  hasRecipe: z.boolean().describe("Whether analysis.recipe says what kind of video it is."),
  createdAt: date,
});
const Chat = z.strictObject({
  id: z.string(),
  ownerId: z.string(),
  projectId: z.string(),
  title: z.string().describe("The first question, shortened."),
  createdAt: date,
  updatedAt: date,
});
const Offer = z
  .strictObject({
    kind: z.enum(["plan", "more"]).describe("A plan, or more money for one that stopped."),
    lines: z.array(z.strictObject({ label: z.string(), text: z.string() })),
    items: z.array(
      z.strictObject({
        kind: z.string(),
        count: z.int(),
        what: z.string(),
        usd: z.number(),
        model: z.string(),
      }),
    ),
    free: z.string().optional().describe("The parts that cost nothing."),
    notes: z.array(z.string()),
    usd: z.number(),
    upToUsd: z.number().describe("The most it will cost."),
    status: z.enum(["open", "agreed", "declined"]),
    budgetId: z.string().optional(),
  })
  .describe("A price that waits for a yes. Only a person can agree to it, in the chat.");
const ChatMessage = z.strictObject({
  id: z.string(),
  chatId: z.string(),
  seq: z.int(),
  role: z.enum(["user", "assistant"]),
  parts: z.array(
    z.discriminatedUnion("type", [
      z.strictObject({ type: z.literal("text"), text: z.string() }),
      z.strictObject({
        type: z.literal("tool"),
        id: z.string(),
        name: z.string(),
        title: z.string(),
        status: z.enum(["running", "done", "failed"]),
        summary: z.string().optional(),
        said: z.string().optional().describe("What it did, in one line."),
        why: z.string().optional().describe("Why it failed, when you can do something about it."),
        offer: Offer.optional(),
      }),
    ]),
  ),
  status: z.enum(["queued", "running", "done", "stopped", "failed"]),
  error: nullableText,
  errorCode: nullableText,
  context: data.nullable().describe("What was selected when the question was asked."),
  sentId: nullableText.describe("The id you sent the question with."),
  model: nullableText,
  mode: z.enum(["apply", "propose"]).nullable(),
  jobId: nullableText,
  groupId: nullableText.describe("All edits of this answer. Name it to undo them together."),
  proposal: z
    .strictObject({
      labels: z.array(z.string()),
      ops: z.array(data).describe("Operations, as in Edit a project."),
      baseRevision: z.int(),
      status: z.enum(["open", "applied", "dismissed"]),
    })
    .nullable()
    .describe("Edits that wait for a yes."),
  waitsFor: z
    .array(z.string())
    .nullable()
    .describe(
      "Files that are being made for a plan. The chat goes on by itself when they are ready.",
    ),
  costUsd: z.number().nullable(),
  durationMs: z.int().nullable(),
  createdAt: date,
});
const ChatModels = z.strictObject({
  default: z.string(),
  defaultOutsideChat: z
    .string()
    .describe(
      "The usual one for texts, translations, and scripts. Without a key, a linked program.",
    ),
  models: z.array(
    z.strictObject({
      id: z.string(),
      label: z.string(),
      tier: z.string(),
      typicalUsd: z
        .number()
        .nullable()
        .describe(
          "What an ordinary answer costs. null for a subscription, and when you gave no price for your own model.",
        ),
      paidBy: z
        .enum(["key", "subscription"])
        .describe("subscription: a program on your own computer, with your own sign-in."),
      unavailable: nullableText.describe("Why it cannot answer now."),
      note: nullableText.describe("What it is good for."),
      limits: z
        .strictObject({
          at: z.number().describe("When it said so, in milliseconds since 1970."),
          windows: z.array(
            z.strictObject({
              id: z.enum(["hours", "week"]),
              used: z.number().describe("0 to 1."),
              resetsAt: z.number(),
            }),
          ),
        })
        .nullable()
        .describe("How much of a subscription was used at its last answer."),
      alsoOutsideChat: z.boolean().describe("Also writes texts, translations, and scripts."),
    }),
  ),
});

/** Schemas with a name of their own in the reference. Answers contain these parts too. */
export const PARTS = {
  Canvas,
  AssetRef,
  Track,
  Clip,
  Transform,
  ColorAdjust,
  RemoveColor,
  Transition,
  TextStyle,
  CaptionStyle,
  Marker,
};
export const ANSWERS = {
  Problem,
  ProjectSummary,
  Project,
  Series,
  Episode,
  ProjectDoc,
  Commit,
  Revision,
  Version,
  Comment,
  Asset,
  Job,
  Export,
  RunSummary,
  Run,
  Share,
  StyleValues,
  Style,
  StyleExample,
  Chat,
  ChatMessage,
};
const Film = z.strictObject({
  id: z.string(),
  name: z.string(),
  shape: z.enum(["9:16", "16:9"]),
  shots: z.array(
    z.strictObject({
      id: z.string(),
      line: z.string().describe("What is said in it."),
      voice: nullableText.describe("The media that says the line."),
      voiceAtMs: z.int().describe("When the voice starts, from the start of the shot."),
      durationMs: z.int().nullable(),
      hash: nullableText.describe("Another one after every change."),
      problem: nullableText.describe("Why it cannot be played or filmed."),
      canPlay: z.boolean(),
      isDraft: z.boolean().describe("It is new or changed, and that is not on the timeline."),
      words: z.array(z.strictObject({ at: z.int(), text: z.string() })),
      colours: z.array(z.strictObject({ value: z.string(), isOfWords: z.boolean() })),
      takes: z
        .array(
          z.strictObject({
            assetId: z.string(),
            createdAt: z.string(),
            isNow: z.boolean().describe("Filmed from the shot as it is now."),
            isOnTimeline: z.boolean(),
          }),
        )
        .describe("Its filmed versions, the newest first."),
    }),
  ),
});

export const REQUESTS = { Op };

export interface Note {
  title: string;
  about?: string;
  answer?: z.ZodType;
  /** For requests or answers that are a file instead of JSON. */
  sends?: "file";
  answers?: "file" | "events";
  /** Takes an Idempotency-Key. */
  once?: true;
}

/** Words for each route open to API keys. A route without an entry is still listed. */
export const NOTES: Record<string, Note> = {
  "GET /projects": {
    title: "List projects",
    about: "Without episodes. Those are listed in their series.",
    answer: z.array(ProjectSummary),
  },
  "GET /projects/removed": {
    title: "List removed projects",
    about:
      "Also episodes, unless their series or its project is removed: restoring that brings them back.",
    answer: z.array(
      z.strictObject({
        ...{ id: z.string(), name: z.string(), deletedAt: date },
        seriesName: nullableText.describe("For an episode. Also the next two."),
        season: z.int().nullable(),
        episodeNo: z.int().nullable(),
      }),
    ),
  },
  "GET /projects/:id/series": {
    title: "List a project's series",
    about: "Each with its episodes. Keys for one project cannot use series.",
    answer: z.strictObject({
      project: SeriesParent.extend({
        rootId: z.string().describe("Its own id. For an episode, the project that has the series."),
      }),
      series: z.array(Series),
    }),
  },
  "POST /projects/:id/series": { title: "Create a series", answer: Series },
  "GET /series/:id": { title: "Read a series", answer: Series.extend({ project: SeriesParent }) },
  "GET /series/removed": {
    title: "List removed series",
    answer: z.array(
      z.strictObject({
        ...{ id: z.string(), name: z.string(), deletedAt: date },
        projectName: z.string(),
      }),
    ),
  },
  "PATCH /series/:id": { title: "Rename a series", answer: Ok },
  "DELETE /series/:id": {
    title: "Remove a series",
    about: "Its episodes go with it. Restore brings all of them back for 7 days.",
    answer: Ok,
  },
  "POST /series/:id/restore": { title: "Restore a removed series", answer: Ok },
  "POST /series/:id/episodes": {
    title: "Add an episode",
    about: "An empty project at the end of a season, in the shape of the newest episode.",
    answer: Episode,
  },
  "POST /series/:id/episodes/:episodeId/move": {
    title: "Move an episode",
    about: "The other episodes of both seasons get new numbers.",
    answer: Ok,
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
      "Applies all operations, or none. Send the revision you read as baseRevision to be refused with 409 when someone has changed the same thing, or moved, added, or removed a clip, since. Send a commitId of your own, and the same one again if no answer came: the edit is then saved once.",
    answer: Commit,
  },
  "GET /projects/:id/changes": {
    title: "Read changes after a revision",
    answer: z.array(Change),
  },
  "POST /projects/:id/undo": {
    title: "Undo",
    about:
      "Reverses the edit whose revision you send, or the group of edits you name. Without either, it reverses the last edit made by a program or the chat, never one a person made by hand. Answers 409 undo_blocked when later edits are in the way. Send skip to pass over those. Send a new commitId, not that of the edit, and the same one again if no answer came: the undo is then done once.",
    answer: Commit,
  },
  "POST /projects/:id/redo": {
    title: "Redo",
    about:
      "Brings back what a program undid last, unless a program or the chat has made an edit since. Send a new commitId, and the same one again if no answer came: the redo is then done once.",
    answer: Commit,
  },
  "GET /projects/:id/history": { title: "Read the history", answer: z.array(Revision) },
  "GET /projects/:id/versions": { title: "List saved versions", answer: z.array(Version) },
  "POST /projects/:id/versions": { title: "Save a version", answer: Version },
  "POST /projects/:id/versions/:versionId/restore": {
    title: "Go back to a version",
    about: "This is a new edit, so it can be undone.",
    answer: Commit,
  },
  "GET /projects/:id/comments": {
    title: "List comments",
    about: "By their time. They are not part of the project document, so no export has them.",
    answer: z.array(Comment),
  },
  "POST /projects/:id/comments": { title: "Write a comment", answer: Comment },
  "PATCH /projects/:id/comments/:commentId": {
    title: "Mark a comment as done or not done",
    answer: Comment,
  },
  "DELETE /projects/:id/comments/:commentId": { title: "Delete a comment", answer: Ok },
  "GET /projects/:id/jobs": { title: "List a project's jobs", answer: z.array(Job) },
  "POST /projects/:id/exports": {
    title: "Export a project",
    about:
      "Makes a file from the project as it is now. When the job has succeeded, result.assetId is the finished file.",
    answer: Job,
  },
  "GET /projects/:id/films": {
    title: "List a project's films",
    about: "Films that the chat makes as moving pictures. Only on your own computer.",
    answer: z.array(Film),
  },
  "POST /projects/:id/films/:filmId/shots/:shotId/play": {
    title: "Play a shot before it is filmed",
    about: "url is a page for one frame of the app. It stops working after ten minutes.",
    answer: z.strictObject({ url: z.string() }),
  },
  "POST /projects/:id/films/:filmId/shots/:shotId/change": {
    title: "Change words and colours of a shot",
    about:
      "Send the hash of the shot you saw. The timeline stays as it is until the shot is filmed.",
    answer: z.strictObject({ hash: z.string() }),
  },
  "POST /projects/:id/films/:filmId/shots/:shotId/film": {
    title: "Film a shot",
    about: "When the media with this assetId is ready, ask for its place.",
    answer: z.strictObject({ assetId: z.string() }),
  },
  "POST /projects/:id/films/:filmId/shots/:shotId/place": {
    title: "Find the place of a filmed shot",
    about: "Send the ops to the project's commits. Nothing is changed before that.",
    answer: z.strictObject({ ops: z.array(Op) }),
  },
  "GET /projects/:id/exports": { title: "List a project's exports", answer: z.array(Export) },
  "GET /projects/:id/package": {
    title: "Download a project with its files",
    about:
      "A zip with the project as project.json, its timeline as timeline.otio and timeline.fcpxml, captions.srt, a file such as captions.hi.srt for a translation that is shown beside them, the original media, and notes.txt, which says what the timeline files leave out.",
    answers: "file",
  },
  "GET /projects/:id/package/:file": {
    title: "Download a project or its timeline without the media",
    about:
      "file is project.json, timeline.otio, or timeline.fcpxml. The timeline files look for their media in a folder named media beside them.",
    answers: "file",
  },
  "POST /projects/import": {
    title: "Make a project from a file",
    about:
      "Send the content of project.json. The media must be in your account, with any name: it is found by its content. Answers 422 missing_media with the names of files to upload first, in error.files.",
    answer: Project,
  },
  "POST /projects/:id/captions/translate": {
    title: "Translate captions",
    about:
      "This costs money. language is a code such as hi or ur. The times stay as they are. With show: replace or both, the project changes when the job succeeds, and undo takes it back in one step. With file, the project stays as it is, and the job's result has the subtitles as srt. A note in the result names times where a number needs a look.",
    answer: Job,
  },
  "POST /projects/:id/captions/translate/estimate": {
    title: "Ask what translating captions would cost",
    about: "About what it costs in dollars, and how many seconds it takes. Nothing is charged.",
    answer: Estimate.extend({
      mostUsd: z
        .number()
        .describe("About the most: mistakes are sent back to be corrected up to twice."),
      priceUnknown: z
        .boolean()
        .describe("The model is your own and has no price, so its cost is not known here."),
    }),
  },
  "GET /projects/:id/captions/:format": {
    title: "Download captions",
    about:
      "format is srt or vtt. One file has one language: the original, or with language, such as hi, the translation that is shown beside it.",
    answers: "file",
  },
  "GET /assets": {
    title: "List media",
    about: "With projectId: what was added in that project, and what it uses from elsewhere.",
    answer: z.array(Asset),
  },
  "POST /assets": {
    title: "Start an upload",
    about: "Then send the file in parts of up to partBytes, and finish.",
    answer: Upload,
  },
  "POST /assets/from-link": {
    title: "Add a video from a link",
    about:
      "One YouTube or Instagram video of up to 3 hours. Use videos you own or may reuse. The media is there at once: wait until its status is ready, or failed, with the reason as error.",
    answer: z.strictObject({ asset: Asset, job: Job }),
  },
  "GET /assets/:id": {
    title: "Read media details",
    about: "After an upload, wait until status is ready.",
    answer: AssetDetails,
  },
  "GET /assets/:id/jobs": {
    title: "List the jobs of one file",
    about:
      "The newest 100, from every project the key can reach. For example, type=highlights.find.",
    answer: z.array(Job),
  },
  "GET /assets/:id/upload": {
    title: "See how much has arrived",
    about: "Continue an interrupted upload from here.",
    answer: UploadState,
  },
  "GET /assets/:id/upload/hashes": {
    title: "Check the parts that arrived",
    about:
      "A SHA-256 for each part of partBytes received so far, to see that you continue with the same file.",
    answer: PartHashes,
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
  "GET /assets/:id/parts/:name": {
    title: "Read a preview that is still being made",
    about:
      "While files lists parts. name is parts.m3u8, a playlist that grows, or a file named in it. They go away an hour or two after the proxy file is made.",
    answers: "file",
  },
  "GET /smart": {
    title: "List the one-click edits",
    about: "A key limited to one project has to name it as projectId.",
    answer: z.array(SmartEdit),
  },
  "GET /smart/clips": {
    title: "List the clips you had made",
    about: "Your newest 20 jobs from POST /smart/clips.",
    answer: z.array(Job),
  },
  "POST /smart/clips/estimate": {
    title: "Ask what making clips would cost",
    about:
      "Everything together, also the transcript if there is none. About what it costs in dollars, and how many seconds it takes. Nothing is charged.",
    answer: Estimate.omit({ model: true }),
  },
  "POST /smart/clips": {
    title: "Make clips from a long video",
    about:
      "One job that writes down what is said if nobody has, picks the best parts, and makes a project of each, with captions. This can cost money. When it is done, its result has aspect, captionStyle, and clips, best first. A clip has what a highlight has, and projectId, or problem with the reason why it has no project. Asking for the same again while it runs answers with the same job.",
    answer: Job,
  },
  "POST /smart/highlights": {
    title: "Find the best short clips in a long video",
    about:
      "The video needs a transcript. This can cost money. When the job is done, its result has highlights: startMs, endMs, title, opening, reason, score, and scores, best first. scores has four sides, each 0 to 100: hook, flow, value, and share. score is worked out from them.",
    answer: Job,
  },
  "POST /smart/highlights/estimate": {
    title: "Ask what finding clips would cost",
    about: "About what it costs in dollars, and how many seconds it takes. Nothing is charged.",
    answer: Estimate,
  },
  "POST /smart/highlights/projects": {
    title: "Make projects from short clips",
    about:
      "One job for each clip. Each makes a project in the new shape, with captions, and has its projectId in the result, and a note when nobody was found to keep in view.",
    answer: z.array(Job),
  },
  "POST /smart/publish/estimate": {
    title: "Ask what the text to publish with would cost",
    about:
      "usd is null when the price of the model is not known. unheard counts the files without a transcript: what is said there is left out. Nothing is charged.",
    answer: z.strictObject({
      model: z.string(),
      usd: z.number().nullable(),
      unheard: z.number(),
    }),
  },
  "POST /smart/publish": {
    title: "Write the text to publish a video with",
    about:
      "The video needs a transcript or captions. This can cost money. When the job is done, its result has titles, description, tags, chapters (atMs and title), and the revision it was written from. chapters is empty when the video is too short for them. Nothing is posted anywhere.",
    answer: Job,
  },
  "POST /smart/:name": {
    title: "Run a one-click edit",
    about:
      "Changes the project when the job succeeds. Undo takes it back in one step. The job's result has a summary, and a note if something needs a look, such as a clip in which nobody was found.",
    answer: Job,
  },
  "GET /generate/models": { title: "List models", answer: z.array(Model) },
  "POST /generate/estimate": {
    title: "Ask what a request would cost",
    about: "Nothing is made or charged.",
    answer: Estimate,
  },
  "POST /generate": {
    title: "Generate media",
    once: true,
    about: "This costs money. Wait until the status of the media is ready.",
    answer: Asset,
  },
  "POST /generate/:assetId/retry": {
    title: "Try again after a failure",
    once: true,
    about: "This costs money.",
    answer: Asset,
  },
  "POST /generate/:assetId/vary": {
    title: "Make another version",
    once: true,
    about: "Uses the same settings, except for those you send. This costs money.",
    answer: Asset,
  },
  "GET /generate/voices/:voiceId/sample": {
    title: "Listen to a voice",
    about: "Free. Only for voices whose sample is true in the list of models.",
    answers: "file",
  },
  "POST /generate/:assetId/transcript/estimate": {
    title: "Ask what a transcript would cost",
    about: "Nothing is made or charged.",
    answer: Estimate.extend({
      provider: z.string().nullable().describe("Null when this server does it, for free."),
    }),
  },
  "POST /generate/:assetId/transcript": {
    title: "Write down what is said",
    about:
      "This can cost money. Without a key for it, English is written down for free: send language en, or it is refused with choose_language. A transcript that is there already is not paid for again, unless again is true. The words are in the media details when the job is done.",
    answer: Job,
  },
  "GET /usage": {
    title: "See what was spent",
    about: "In total, and for each provider, project, and run.",
    answer: Usage,
  },
  "GET /stock": {
    title: "Find free pictures, clips, and sounds",
    about: "Others made these and let everyone use them.",
    answer: z.strictObject({
      source: z.enum(STOCK_SOURCES).describe("Where these come from."),
      items: z.array(StockItem),
      more: z.boolean().describe("There is another page."),
    }),
  },
  "POST /stock": {
    title: "Add one of them to your media",
    about: "Send the source, kind, and id of a result. Wait until its status is ready.",
    answer: Asset,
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
  "POST /runs": {
    title: "Make a video from a brief",
    once: true,
    about:
      "Writes a script, then voices, pictures, captions, and music, and puts them in the project. It stops for you to read the script unless justMakeIt is true. This costs money, up to budgetUsd.",
    answer: Run,
  },
  "POST /runs/estimate": {
    title: "Estimate the cost of a video",
    about: "Send what you would send to make it. Nothing is spent.",
    answer: VideoEstimate,
  },
  "PUT /runs/:id/plan": {
    title: "Change the script",
    about:
      "Send the whole plan, with the version you read. Only while the run's status is review. Then continue the run.",
    answer: Run,
  },
  "POST /runs/:id/scenes": {
    title: "Make scenes again",
    about:
      "Once the video is on the timeline. Send new words for the narrator, or a note about the picture. Clips you moved or added stay where they are. If it does not work, the video stays as it was. This costs money.",
    answer: Run,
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
      "After a review, a spending limit, a failure, or a stop. You can have three runs going at a time. After a review, send the version of the plan you read: it is refused if the plan has changed since. Send budgetUsd to change the limit for the whole run.",
    answer: Run,
  },
  "POST /runs/:id/redo": {
    title: "Do steps again",
    about:
      "Name them by key. Steps that build on them are done again too. Once the video is on the timeline, only voices, drawings, pictures, or the review can be done again. This can cost money.",
    answer: Run,
  },
  "GET /chats/models": { title: "List models for chats", answer: ChatModels },
  "GET /chats": { title: "List a project's chats", answer: z.array(Chat) },
  "POST /chats": { title: "Start a chat", answer: Chat },
  "GET /chats/:id": {
    title: "Read a chat",
    answer: Chat.extend({ messages: z.array(ChatMessage) }),
  },
  "DELETE /chats/:id": { title: "Remove a chat", answer: Ok },
  "POST /chats/:id/messages": {
    title: "Ask for an edit",
    about:
      "The answer is written in the background and costs money. Read the chat until its status is done, or listen to events. With mode propose the edits wait for a yes. Send an id of your own, and the same one again if no answer came: the question is then asked once.",
    answer: z.strictObject({ question: ChatMessage, answer: ChatMessage }),
  },
  "POST /chats/:id/messages/:messageId/stop": {
    title: "Stop an answer",
    about: "Edits it has already made stay.",
    answer: ChatMessage,
  },
  "POST /chats/:id/messages/:messageId/retry": {
    title: "Answer again",
    about: "Only the last answer. What it changed is taken back first.",
    answer: ChatMessage,
  },
  "POST /chats/:id/messages/:messageId/proposal": {
    title: "Accept or drop proposed edits",
    about: "Refused with 409 when the project has changed since.",
    answer: ChatMessage,
  },
  "GET /events": {
    title: "Listen for changes",
    about: "Server-sent events for one project, or for the account without projectId.",
    answers: "events",
  },
  "GET /shares": {
    title: "Read the public link of a video or a style",
    about: "Name one of the two.",
    answer: Share.nullable(),
  },
  "POST /shares": {
    title: "Make a public link to a video or a style",
    about:
      "Anyone with the link can watch the video, or see the style and take a copy. A style's link shows its name and values, never its videos. With comments: true they can also leave a comment, for a video exported from a project. Ask again to change the title or comments; without comments, that stays as it is.",
    answer: Share,
  },
  "POST /shares/:id/copy": {
    title: "Copy a shared style",
    about:
      "id is the last part of the link. The copy is yours, and stays when the link ends. Its values count as chosen, so new videos do not change them.",
    answer: Style,
  },
  "DELETE /shares/:id": { title: "Remove a public link", answer: Ok },
  "GET /styles": {
    title: "List styles",
    answer: z.array(
      Style.pick({ id: true, name: true, preset: true, createdAt: true, updatedAt: true }).extend({
        examples: z.int().describe("How many videos it learned from."),
        recreates: z.boolean().describe("Whether it has a video to make one like."),
      }),
    ),
  },
  "GET /styles/fields": {
    title: "List what a style is made of",
    about: "accepts is the JSON Schema of the value.",
    answer: z.array(z.strictObject({ key: z.string(), label: z.string(), accepts: data })),
  },
  "GET /styles/presets": {
    title: "List built-in styles",
    answer: z.array(
      Style.pick({ id: true, name: true, values: true, parts: true }).extend({ about: z.string() }),
    ),
  },
  "POST /styles": {
    title: "Create a style",
    about: "Start from a preset, or from nothing and add videos or set values.",
    answer: Style,
  },
  "GET /styles/:id": {
    title: "Read a style and its videos",
    answer: Style.extend({ examples: z.array(StyleExample) }),
  },
  "PATCH /styles/:id": {
    title: "Rename a style or set its values",
    about: "chosen sets values. release lists the keys that follow the videos again.",
    answer: Style,
  },
  "DELETE /styles/:id": { title: "Remove a style and its videos", answer: Ok },
  "POST /styles/:id/apply": {
    title: "Edit a project in a style",
    about:
      "One edit that can be undone. The job's result has the new revision, and for each part what happened: closer to the style by the project's settings, changed (what was done, without a claim that it is closer), the same, or left alone and why. Without parts, all parts that are ready are changed. A part you name is changed even when the style is unsure of it.",
    answer: Job,
  },
  "GET /styles/:id/corrections": {
    title: "Learn from what a person changed",
    about:
      "Values that fit the project better after edits by hand. Send the ones to keep as chosen.",
    answer: StyleValues,
  },
  "POST /styles/:id/compare": {
    title: "See how close a video comes to a style",
    about: "The job's result has the distance, from 0 for the same to 1, and the fields behind it.",
    answer: Job,
  },
  "POST /styles/:id/examples": {
    title: "Learn from a video",
    about:
      "Upload the video with reference set to true, or send the link of one YouTube or Instagram video. Then wait until status is ready. With recipe set to true it also reads what kind of video it is, for videos of up to three minutes. This can cost money.",
    answer: StyleExample,
  },
  "POST /styles/:id/examples/:exampleId/retry": {
    title: "Try a video again",
    about:
      "After a failure, or to describe the pictures when canRetry is true. The video keeps its place. This can cost money.",
    answer: StyleExample,
  },
  "GET /styles/:id/examples/:exampleId": {
    title: "Read what a video shows",
    answer: StyleExample.extend({ analysis: data.nullable() }),
  },
  "GET /styles/recipe": {
    title: "List what a recipe is made of",
    about:
      "A recipe says what kind of video a reference is: its characters, look, story, and shots. accepts is the JSON Schema of a correction. mostUsd is the most that reading one video can cost, counting every try, and mostUsdWithoutRecipe the same when only its style is learned. longestMs says how long a video may be. The server deletes its copy as soon as the video is read, unless keep is true. After a failure an upload stays until you try again or remove the video. An upload that is never added goes after unusedUploadGoesAfterMs.",
    answer: z.strictObject({
      mediums: z.record(z.string(), z.string()),
      accepts: data,
      mostUsd: z.number(),
      mostUsdWithoutRecipe: z.number(),
      longestMs: z.strictObject({ recipe: z.number(), link: z.number(), upload: z.number() }),
      unusedUploadGoesAfterMs: z.number(),
    }),
  },
  "GET /styles/recipe/estimate": {
    title: "See what a recipe will probably cost",
    about:
      "Free. Send durationMs, and shots when you know how many there are. Without durationMs, as for a link, it answers for videos of 10 to 60 seconds, and lengthKnown is false. usd is a guess from real runs for one try, and mostUsd is the limit for all tries.",
    answer: z.strictObject({
      usd: z.strictObject({ low: z.number(), high: z.number() }),
      mostUsd: z.number(),
      lengthKnown: z.boolean(),
    }),
  },
  "GET /styles/:id/examples/:exampleId/shots/:shotId": {
    title: "See one shot of a video",
    about:
      "A small JPEG. shotId is the id of a shot in the recipe. It goes when the video is forgotten.",
    answers: "file",
  },
  "PATCH /styles/:id/examples/:exampleId/recipe": {
    title: "Correct a recipe",
    about: "Each part you send replaces that whole part, and counts as certain.",
    answer: Recipe,
  },
  "POST /styles/:id/examples/:exampleId/make": {
    title: "Make a video like this one",
    once: true,
    about:
      "The example needs a recipe. It stops for you to read the script unless justMakeIt is true. first says what is made before you look and continue the run: every picture, one whole shot, or everything. This costs money, never more than budgetUsd.",
    answer: z.strictObject({ projectId: z.string(), runId: z.string() }),
  },
  "POST /styles/:id/examples/:exampleId/make/estimate": {
    title: "See what a video like this one costs",
    about: "With the same body. This is free.",
    answer: z.strictObject({
      pictures: z
        .number()
        .describe("The most it costs to see all pictures first, with the script."),
      shot: z
        .number()
        .describe("The most it costs to see one finished shot first, with the script."),
      all: z
        .tuple([z.number(), z.number()])
        .describe("What everything usually costs, and the most."),
      minutes: z.number(),
      parts: PartPrices,
      leastUsd: z.number().describe("A lower budgetUsd is refused."),
    }),
  },
  "DELETE /styles/:id/examples/:exampleId": { title: "Forget a video", answer: Ok },
  "POST /imports/check": {
    title: "Check a video link",
    about: "Nothing is fetched yet.",
    answer: z.strictObject({ site: z.enum(["YouTube", "Instagram"]), url: z.url() }),
  },
};
