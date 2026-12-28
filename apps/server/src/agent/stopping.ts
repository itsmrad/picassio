import { eq } from "drizzle-orm";
import type { Asset } from "../assets/service.ts";
import { chatMessages } from "../db/schema.ts";
import { allUnlessFinished } from "../jobs/queue.ts";
import type { Services } from "../services.ts";
import type { Chat } from "./chats.ts";
import { mediaRun } from "./session.ts";
import { dollars, isBeingMade, isUnfinished } from "./tools/waiting.ts";

const named = (files: Asset[]) =>
  new Intl.ListFormat("en").format(files.map(({ name }) => `"${name}"`));

/**
 * A stop ends the spending of a chat. What no service has yet is cancelled and costs nothing. The rest
 * is paid for, so it is kept. Answers with one line for the person, which the next answer reads too.
 */
export async function stopMaking(
  services: Omit<Services, "chats">,
  { id, ownerId, projectId }: Chat,
) {
  const { assets, database, jobs, spending } = services;
  const answers = await database.db
    .select({ groupId: chatMessages.groupId })
    .from(chatMessages)
    .where(eq(chatMessages.chatId, id));
  const runs = [...new Set(answers.flatMap(({ groupId }) => (groupId ? mediaRun(groupId) : [])))];
  const runOf = ({ generation }: Asset) => (generation?.context as { runId?: string })?.runId ?? "";
  const open = (await assets.list(ownerId, { projectId })).filter(
    (file) => isBeingMade(file) && runs.includes(runOf(file)),
  );
  if (!open.length) return "";
  const { waiting = [], sent = [] } = Object.groupBy(open, ({ generation }) =>
    generation?.sent ? "sent" : "waiting",
  );
  const theirs = await Promise.all(
    waiting.map((file) => jobs.ofAsset(ownerId, file.id, { type: "generate" })),
  );
  await allUnlessFinished(
    theirs.flat().flatMap((job) => (isUnfinished(job) ? [jobs.cancel(job.id, ownerId)] : [])),
  );
  const cost = sent.reduce((sum, { generation }) => sum + (Number(generation?.costUsd) || 0), 0);
  const spent = await spending.spentIn(runs);
  return [
    waiting.length && `Not made, and not paid: ${named(waiting)}.`,
    sent.length && `Still being made${cost ? `, for about ${dollars(cost)}` : ""}: ${named(sent)}.`,
    spent && `Spent before that: ${dollars(spent)}.`,
    'Say "continue", and I make only what is missing.',
  ]
    .filter(Boolean)
    .join(" ");
}
