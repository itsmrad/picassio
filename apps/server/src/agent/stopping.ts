import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import type { Asset } from "../assets/service.ts";
import type { Tx } from "../db/client.ts";
import { assets as assetTable, type ChatContext, jobs as jobTable } from "../db/schema.ts";
import { allUnlessFinished, type Job, ofKind } from "../jobs/queue.ts";
import type { Services } from "../services.ts";
import { CLIPS_JOB } from "../smart/index.ts";
import type { Chat, ChatMessage } from "./chats.ts";
import { mediaRun } from "./session.ts";
import { dollars, isUnfinished } from "./tools/waiting.ts";

type Work = Pick<Chat, "ownerId" | "projectId">;
/** What a stop found that was still being made. */
export type Stopping = NonNullable<ChatContext["stopping"]>;

const listed = (names: string[]) =>
  new Intl.ListFormat("en").format([...new Set(names)].map((name) => `"${name}"`));
const named = (files: Asset[]) => listed(files.map(({ name }) => name));
const both = (before: string[] = [], now: { id: string }[]) => [
  ...new Set([...before, ...now.map(({ id }) => id)]),
];

/**
 * A stop ends the spending of a chat, whose answers have these groups. What no service has yet is
 * cancelled and costs nothing. The rest is paid for, so it is kept. Answers with one line for the
 * person, which the next answer reads too.
 */
export async function stopMaking(
  services: Omit<Services, "chats">,
  work: Work,
  groupIds: string[],
): Promise<string> {
  const { db } = services.database;
  const { isWriting, ...found } = await db.transaction((tx) =>
    cancelOrders(services, tx, work, groupIds),
  );
  return afterStop(services, work, groupIds, found);
}

/**
 * The first half, for the transaction that saves the stop: when that is saved, no worker sends any of
 * the orders, whatever happens next. The job of `answer` ends with them, and what an earlier stop of
 * the same answer found is kept. `isWriting`: a worker has that job.
 */
export async function cancelOrders(
  { jobs }: Pick<Services, "jobs">,
  tx: Tx,
  { ownerId }: Work,
  groupIds: string[],
  answer?: Pick<ChatMessage, "jobId" | "context">,
): Promise<Stopping & { isWriting: boolean }> {
  const { jobId, context } = answer ?? {};
  const [writing] = jobId ? await jobs.cancelWith(tx, ownerId, eq(jobTable.id, jobId)) : [];
  const runs = groupIds.map(mediaRun);
  // Held, so that what counts as sent stays the same until the end of the transaction.
  const open = await tx
    .select({
      id: assetTable.id,
      isSent: sql<boolean>`${assetTable.generation}->>'sent' is not null`,
    })
    .from(assetTable)
    .where(
      and(
        eq(assetTable.ownerId, ownerId),
        inArray(assetTable.status, ["processing", "uploading"]),
        isNull(assetTable.deletedAt),
        inArray(sql`${assetTable.generation}->'context'->>'runId'`, runs),
      ),
    )
    .orderBy(assetTable.id)
    .for("update");
  const waiting = open.flatMap(({ id, isSent }) => (isSent ? [] : [id]));
  const isOrder = and(ofKind("generate"), inArray(sql`${jobTable.payload}->>'assetId'`, waiting));
  const isHearing = and(
    ofKind("asset.transcribe"),
    sql`${jobTable.payload}->>'sent' is distinct from 'true'`,
  );
  const isOther = and(
    or(eq(jobTable.type, CLIPS_JOB), isHearing),
    inArray(sql`${jobTable.payload}->>'runId'`, runs),
  );
  await jobs.cancelWith(tx, ownerId, isOrder);
  const others = await jobs.cancelWith(tx, ownerId, isOther);
  return {
    files: both(context?.stopping?.files, open),
    jobs: both(context?.stopping?.jobs, others),
    isWriting: writing?.status === "running",
  };
}

/** The second half: ends at once what waits for a worker, and says what became of everything. */
export async function afterStop(
  { assets, jobs, spending }: Omit<Services, "chats">,
  { ownerId }: Work,
  groupIds: string[],
  { files, jobs: others }: Stopping,
): Promise<string> {
  if (!files.length && !others.length) return "";
  const read = () => assets.getMany(files, ownerId, { words: false });
  const unsent = (await read()).filter(({ generation }) => !generation?.sent);
  const theirs = await Promise.all(
    unsent.map((file) => jobs.ofAsset(ownerId, file.id, { type: "generate" })),
  );
  const ended = await Promise.all(others.map((id) => jobs.get(id, ownerId)));
  await allUnlessFinished(
    [...theirs.flat(), ...ended].flatMap((job) =>
      isUnfinished(job) ? [jobs.cancel(job.id, ownerId)] : [],
    ),
  );
  // Read again, because one can have been sent at the last moment.
  const now = await read();
  const { waiting = [], sent = [] } = Object.groupBy(now, ({ generation }) =>
    generation?.sent ? "sent" : "waiting",
  );
  const cost = sent.reduce((sum, { generation }) => sum + (Number(generation?.costUsd) || 0), 0);
  const spent = await spending.spentIn(groupIds.map(mediaRun));
  const { cutting, hearing } = Object.groupBy(ended, ({ type }) =>
    type === CLIPS_JOB ? "cutting" : "hearing",
  );
  const from = async (work: Job[]) => {
    const ids = work.map((job) => job.payload.assetId as string);
    return named(await assets.getMany(ids, ownerId, { words: false })) || "a video";
  };
  return [
    waiting.length && `Not made, and not paid: ${named(waiting)}.`,
    cutting && `Stopped making clips from ${await from(cutting)}.`,
    hearing && `Stopped writing down what is said in ${await from(hearing)}.`,
    sent.length && `Still being made${cost ? `, for about ${dollars(cost)}` : ""}: ${named(sent)}.`,
    spent && `Spent on files before that: ${dollars(spent)}.`,
    'Say "continue", and I make only what is missing.',
  ]
    .filter(Boolean)
    .join(" ");
}
