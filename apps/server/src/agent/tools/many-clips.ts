import { z } from "zod";
import { currentKeyId } from "../../access/current.ts";
import type { Asset } from "../../assets/service.ts";
import { AppError } from "../../errors.ts";
import type { Job } from "../../jobs/queue.ts";
import type { Clip } from "../../smart/clips.ts";
import type { Highlight } from "../../smart/highlights.ts";
import {
  ClipsRequest,
  estimateClips,
  FIELDS,
  highlightsFrom,
  linesToPickFrom,
  mustHaveParts,
  newestClips,
  Pick,
  picksToEdit,
  startClips,
} from "../../smart/index.ts";
import { type EditSession, MEDIA_LIMIT_USD, mediaRun } from "../session.ts";
import { clock } from "../time.ts";
import { quoted, spoken } from "../view.ts";
import { transcribe } from "./making.ts";
import { defineTool } from "./tool.ts";
import { dollars, isUnfinished, waitFor } from "./waiting.ts";

/** How many times clips were made that `progress` tells about. */
const MAX_TOLD = 3;

const { aspect, about, length, count, language, captionStyle } = ClipsRequest.shape;

/** Clips become projects of their own, which a key for one project may neither make nor see. */
async function mayMakeProjects({ services }: EditSession) {
  const keyId = currentKeyId();
  return !keyId || (await services.access.allows(keyId, "edit", true));
}

export const makeClips = defineTool({
  name: "make_clips",
  title: "Making clips from a long video",
  description:
    'Make shorts, clips, or reels out of a long video: pick its best parts by what is said, and make each one a new project of its own, with a title, captions, and in its new shape. For requests such as "make 3 shorts out of this" or "5 clips about pricing from this video". The open project stays as it is, so to make this video itself shorter use cut. It writes down what is said first if needed. It can cost the user money: call it only when they ask for shorts or clips, and tell them the price. When it answers with the lines of the talk, you pick the parts: follow the rules in its answer and call it again with picks. The score compares the clips with each other. Never promise that one will be popular.',
  input: z.object({
    file: z.string().describe("The long video"),
    aspect,
    about: about.describe("What the clips should be about, if the user said so"),
    length: length.describe(
      "Of each clip. short: under 30 s, medium: 30 to 60 s, long: 60 to 90 s. Leave out if the user did not say",
    ),
    count: count.describe("How many. Leave out if the user did not say"),
    captions: captionStyle.describe("How the captions look"),
    language: language.describe('What is spoken, such as "en". Leave out if you do not know'),
    part: z.int().min(1).default(1).describe("Of a talk that is shown in several parts"),
    picks: z
      .array(Pick.omit({ unclear: true }))
      .min(1)
      .max(30)
      .optional()
      .describe("Your picks, only after this tool has shown you the lines"),
    edited: z
      .boolean()
      .default(false)
      .describe("True when you have read each pick again and given it its last cut"),
  }),
  does: "generate",
  makesProjects: true,
  async run(session, { file, captions, part, picks, edited, ...wish }, signal) {
    const { ownerId } = session.options;
    if (!(await mayMakeProjects(session))) {
      const text =
        "The API key in use may not make projects, which clips need. Tell the user to use a key that may edit in all projects.";
      throw new AppError(403, "missing_scope", text);
    }
    const video = await session.file(file);
    const request = ClipsRequest.parse({ ...wish, captionStyle: captions, assetId: video.id });
    const name = quoted(video.name);
    const stop = signal ?? new AbortController().signal;
    if (await picksItself(session)) {
      // Before anybody listens to a video that has no parts to pick.
      mustHaveParts(video);
      if (!video.transcript) {
        const { language } = request;
        const { text, said } = await transcribe.run(session, {
          file,
          ...(language && { language }),
        });
        const next = "When the words are there, call make_clips again the same way.";
        return { text: `${text} ${next}`, said };
      }
      if (!picks) return linesFor(video, request, part);
      if (!edited) return draftsFor(session, video, request, picks, stop);
      const found = await highlightsFrom(session.services, video, request, picks, stop);
      return begun(session, name, 0, signal, request, found);
    }
    const { usd } = await estimateClips(session.services, ownerId, request);
    if (usd > MEDIA_LIMIT_USD) {
      const text = `This would cost about ${dollars(usd)}. For one message you may spend ${dollars(MEDIA_LIMIT_USD)}. Tell the user to use "Make clips from a long video" on the projects page.`;
      throw new AppError(402, "too_expensive", text);
    }
    return begun(session, name, usd, signal, request);
  },
});

/** Starts the clips, and waits for them a little. */
async function begun(
  session: EditSession,
  name: string,
  usd: number,
  signal: AbortSignal | undefined,
  request: ClipsRequest,
  found?: Highlight[],
) {
  const { ownerId, groupId } = session.options;
  const run = { runId: mediaRun(groupId), runLimitUsd: MEDIA_LIMIT_USD };
  const { id } = await startClips(session.services, ownerId, request, run, found);
  const job = await waitFor(session, id, signal);
  await session.reloadFiles();
  // Writing down the words may have cost something. Its own answer told that.
  const free = found ? "Picking and making them is free." : "It is free.";
  const price = usd ? `It costs about ${dollars(usd)}.` : free;
  if (job.status === "succeeded") {
    const made = clipsOf(job).filter((clip) => clip.projectId).length;
    const said = `Made ${made === 1 ? "1 clip" : `${made} clips`} from ${name}`;
    return { text: `${price} ${clipsState(session, job)}`, said };
  }
  if (isUnfinished(job)) {
    const text = `${clipsState(session, job)} ${price}`;
    return { text, said: `Making clips from ${name}, ${usd ? `about ${dollars(usd)}` : "free"}` };
  }
  throw new AppError(502, "no_clips", job.error ?? "Making the clips was stopped.");
}

/** A program is paid for already, and without a key there is nobody else who could pick. */
async function picksItself({ services, options }: EditSession) {
  return options.isProgram || !(await services.ai.hasKey(options.ownerId, "anthropic"));
}

function linesFor(video: Asset, request: ClipsRequest, part: number) {
  const { rules, lines, parts } = linesToPickFrom(video, request, part);
  const more =
    part < parts
      ? `This is part ${part} of ${parts}. Read the next one with part ${part + 1} before you pick.`
      : `Call make_clips again the same way, with picks. Nothing is made yet: you will see each pick once more.`;
  const about = request.about ? `The subject is ${quoted(request.about)}.\n` : "";
  return {
    text: `You pick the clips, for free.\n\n${rules}\n${about}\nWhat a pick is:\n${FIELDS}\n\n${spoken(lines)}\n\n${more}`,
    said: `Read what is said in ${quoted(video.name)}`,
  };
}

async function draftsFor(
  { services }: EditSession,
  video: Asset,
  request: ClipsRequest,
  picks: Pick[],
  signal: AbortSignal,
) {
  const { rules, lines } = await picksToEdit(services, video, request, picks, signal);
  return {
    text: `Now give each pick its last cut.\n\n${rules}\n\n${spoken(lines)}\n\nCall make_clips again the same way, with the picks as they are now and edited true.`,
    said: "Read each clip again as a stranger",
  };
}

/** A file from outside the project has no short name here. */
const refOf = ({ assets, library }: EditSession, id: string) =>
  library.some((a) => a.id === id) ? assets.of(id) : id;

/**
 * A long video takes many minutes, and an answer that waits keeps a place that others need. A program
 * runs on the user's own computer, where nobody else is waiting.
 */
export const mayWait = ({ options }: EditSession) => !!(options.actor || options.isProgram);
const howToFollow = (session: EditSession, id: string) =>
  mayWait(session)
    ? `Call progress with file ${refOf(session, id)} for the links, again until they are there.`
    : "Do not wait for it. Tell the user that the clips appear on the projects page one by one, and that you can list them when they ask again.";

/** The newest times that clips were made from these files. */
export async function clipsFrom(session: EditSession, assetIds: string[]): Promise<Job[]> {
  if (!assetIds.length || !(await mayMakeProjects(session))) return [];
  const jobs = await newestClips(session.services, session.options.ownerId);
  return jobs.filter((job) => assetIds.includes(job.payload.assetId as string)).slice(0, MAX_TOLD);
}

/** Clips that these answers paid for, in words for the model. */
export async function clipsPaidIn(session: EditSession, groupIds: string[]) {
  const runs = groupIds.map(mediaRun);
  const jobs = runs.length ? await newestClips(session.services, session.options.ownerId) : [];
  return jobs
    .filter((job) => runs.includes(job.payload.runId as string))
    .filter((job) => job.status === "succeeded" || isUnfinished(job))
    .map(
      (job) =>
        `${whatOf(session.library, job)}: call progress with file ${refOf(session, job.payload.assetId as string)} for the links`,
    );
}

const clipsOf = (job: Job) => (job.result as { clips: Clip[] }).clips;

/** Titles come from a model that read the video, so they must not end or change a link. */
const inLink = (title: string) => quoted(title.replace(/[[\]\\<>`]/g, "")).slice(1, -1);

function whatOf(library: EditSession["library"], { payload }: Job) {
  const { assetId, about } = payload as { assetId: string; about?: string };
  const file = library.find((a) => a.id === assetId);
  return `clips from ${file ? quoted(file.name) : assetId}${about ? ` about ${quoted(about)}` : ""}`;
}

export function clipsState(session: EditSession, job: Job) {
  const { config } = session.services;
  const what = whatOf(session.library, job);
  if (isUnfinished(job)) {
    const next = howToFollow(session, job.payload.assetId as string);
    return `Still making ${what}, ${Math.round(job.progress * 100)}% done. ${next}`;
  }
  if (job.status !== "succeeded") return `Making ${what}: ${job.status}. ${job.error ?? ""}`;
  const lines = clipsOf(job).map(
    ({ title, startMs, endMs, lengthMs, score, reason, projectId, note, problem }) =>
      projectId
        ? `- [${inLink(title)}](${config.APP_URL}/project/${projectId}), ${clock(lengthMs ?? endMs - startMs)} long, score ${Math.round(score)}. ${quoted(reason)}${note ? ` ${note}` : ""}`
        : `- ${inLink(title)}: could not be made. ${problem ?? ""}`,
  );
  return `Made ${what}, best first. Each is a project of its own. In your answer, list every one as a link, exactly as it is here:\n${lines.join("\n")}`;
}
