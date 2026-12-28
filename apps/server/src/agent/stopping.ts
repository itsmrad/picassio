import type { Asset } from "../assets/service.ts";
import { allUnlessFinished } from "../jobs/queue.ts";
import type { Services } from "../services.ts";
import { newestClips } from "../smart/index.ts";
import type { Chat } from "./chats.ts";
import { mediaRun } from "./session.ts";
import { dollars, isBeingMade, isUnfinished } from "./tools/waiting.ts";

const listed = (names: string[]) =>
  new Intl.ListFormat("en").format([...new Set(names)].map((name) => `"${name}"`));
const named = (files: Asset[]) => listed(files.map(({ name }) => name));

/**
 * A stop ends the spending of a chat, whose answers have these groups. What no service has yet is
 * cancelled and costs nothing. The rest is paid for, so it is kept. Answers with one line for the
 * person, which the next answer reads too.
 */
export async function stopMaking(
  services: Omit<Services, "chats">,
  { ownerId, projectId }: Pick<Chat, "ownerId" | "projectId">,
  groupIds: string[],
) {
  const { assets, jobs, spending } = services;
  const runs = groupIds.map(mediaRun);
  const runOf = ({ generation }: Asset) => (generation?.context as { runId?: string })?.runId ?? "";
  const open = (await assets.list(ownerId, { projectId })).filter(
    (file) => isBeingMade(file) && runs.includes(runOf(file)),
  );
  const cutting = (await newestClips(services, ownerId)).filter(
    (job) => isUnfinished(job) && runs.includes(job.payload.runId as string),
  );
  if (!open.length && !cutting.length) return "";
  const theirs = await Promise.all(
    open
      .filter(({ generation }) => !generation?.sent)
      .map((file) => jobs.ofAsset(ownerId, file.id, { type: "generate" })),
  );
  await allUnlessFinished(
    [...theirs.flat(), ...cutting].flatMap((job) =>
      isUnfinished(job) ? [jobs.cancel(job.id, ownerId)] : [],
    ),
  );
  // Read again, because one can have been sent at the last moment.
  const ids = open.map(({ id }) => id);
  const now = await assets.getMany(ids, ownerId, { words: false });
  const { waiting = [], sent = [] } = Object.groupBy(now, ({ generation }) =>
    generation?.sent ? "sent" : "waiting",
  );
  const cost = sent.reduce((sum, { generation }) => sum + (Number(generation?.costUsd) || 0), 0);
  const spent = await spending.spentIn(runs);
  const long = await assets.getMany(
    cutting.map((job) => job.payload.assetId as string),
    ownerId,
    { words: false },
  );
  return [
    waiting.length && `Not made, and not paid: ${named(waiting)}.`,
    cutting.length && `Stopped making clips from ${named(long) || "a video"}.`,
    sent.length && `Still being made${cost ? `, for about ${dollars(cost)}` : ""}: ${named(sent)}.`,
    spent && `Spent on files before that: ${dollars(spent)}.`,
    'Say "continue", and I make only what is missing.',
  ]
    .filter(Boolean)
    .join(" ");
}
