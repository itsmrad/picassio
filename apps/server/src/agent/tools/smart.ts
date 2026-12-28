import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import { AppError } from "../../errors.ts";
import { PermanentError } from "../../jobs/queue.ts";
import {
  SMART_EDITS,
  type SmartEdit,
  type SmartEditName,
  type SmartResult,
} from "../../smart/index.ts";
import type { EditSession } from "../session.ts";
import { defineTool } from "./tool.ts";

/** Programs give up on a tool after a minute, and a model's answer after two. */
const PATIENCE_MS = { program: 45_000, chat: 100_000 };

interface Work {
  key: string;
  result: Promise<SmartResult>;
  stop: AbortController;
  done: number;
  /** Calls that wait for it now. */
  waiting: number;
}
/**
 * One for each person, because this keeps the machine busy. It goes on when a call ends before it
 * does, so that calling again waits for the rest instead of starting over.
 */
const working = new Map<string, Work>();

export const reframe = defineTool({
  name: "reframe",
  title: "Keeping people in view",
  description:
    "Change the picture's shape and move the frame so that whoever is speaking stays in view. Use it instead of the shape in project_settings when the user wants a person followed, centred, or not cut off. Free, but slow: up to minutes for a long video.",
  input: z.object({
    shape: SMART_EDITS.reframe.input.shape.aspect,
    people: SMART_EDITS.reframe.input.shape.people,
  }),
  does: "edit",
  run: (session, { shape, people }, signal) =>
    smartEdit(session, "reframe", { aspect: shape, people }, signal),
});

export const cleanVoice = defineTool({
  name: "clean_voice",
  title: "Cleaning the voice",
  description:
    "Remove background noise, hiss, and hum from speech, and even out how loud people are. Music in the same recording goes too. Free, but slow: up to minutes for a long recording.",
  input: z.object({
    clips: z
      .array(z.string())
      .min(1)
      .max(500)
      .optional()
      .describe("Short names of clips. Leave out for every voice"),
    on: z.boolean().default(true).describe("false brings the original sound back"),
  }),
  does: "edit",
  async run(session, { clips, on }, signal) {
    const clipIds = clips && session.pick(clips).map(({ clip }) => clip.id);
    // An empty list would mean every voice.
    if (clipIds && !clipIds.length) return { text: "There are no clips there." };
    return smartEdit(session, "cleanVoice", { on, clipIds }, signal);
  },
});

/** Works out a one-click edit and makes it a part of this answer. */
export async function smartEdit(
  session: EditSession,
  name: SmartEditName,
  input: object,
  signal?: AbortSignal,
  patienceMs = session.options.isProgram ? PATIENCE_MS.program : PATIENCE_MS.chat,
) {
  const { title } = SMART_EDITS[name];
  const { ownerId } = session.options;
  const key = keyOf(session, name, input);
  const until = Date.now() + patienceMs;
  let work = working.get(ownerId);
  while (work && work.key !== key) {
    if (!(await finished(work, until, signal))) {
      const text = "Another slow edit is still being worked out. Call this again to wait for it.";
      return { text };
    }
    work = working.get(ownerId);
  }
  work ??= start(session, name, input, key);
  const current = work;
  current.waiting++;
  const isFinished = await finished(current, until, signal)
    .finally(() => current.waiting--)
    .catch((error) => {
      // Nobody else waits for it, and nobody should join it any more.
      if (!current.waiting) {
        current.stop.abort(signal?.reason);
        forget(ownerId, current);
      }
      throw error;
    });
  if (!isFinished) {
    return {
      text: `Not done yet, and nothing has changed: ${Math.round(work.done * 100)}% is worked out. Call this again with the same input to go on.`,
      said: `${title}: ${Math.round(work.done * 100)}% done`,
    };
  }
  const { ops, summary, note } = await work.result.catch((error: unknown) => {
    // Its words are meant for people, so the model can pass them on.
    if (error instanceof PermanentError) throw new AppError(422, "not_possible", error.message);
    throw error;
  });
  if (!ops.length) return { text: [summary, note].filter(Boolean).join(" ") };
  const change = await session.edit(title, ops);
  // A clip may play another copy of its file now, and what is said in it is stored with the copy.
  await session.reloadFiles();
  return { text: [summary, note, change].filter(Boolean).join(" ") };
}

/** Another one may have taken its place already. */
function forget(ownerId: string, work: Work) {
  if (working.get(ownerId) === work) working.delete(ownerId);
}

/** The same edit of the same project. A proposal is a project of its own. */
const keyOf = ({ options, revision, proposed }: EditSession, name: string, input: object) =>
  JSON.stringify([
    options.projectId,
    revision,
    options.propose ? [options.groupId, proposed.length] : [],
    name,
    input,
  ]);

function start(session: EditSession, name: SmartEditName, input: object, key: string): Work {
  const { services, doc, options } = session;
  const { ownerId } = options;
  const { input: schema, plan } = SMART_EDITS[name] as unknown as SmartEdit;
  const stop = new AbortController();
  const work: Work = { key, stop, done: 0, waiting: 0, result: undefined as never };
  const context = {
    ...{ ownerId, project: { doc }, signal: stop.signal },
    progress: (done: number) => {
      work.done = done;
    },
  };
  work.result = plan(services, context, schema.parse(input)).finally(() => forget(ownerId, work));
  // Nobody may be waiting any more when it fails.
  work.result.catch(() => {});
  working.set(ownerId, work);
  return work;
}

/** Waits for it until then. Throws only when the signal says to stop waiting. */
async function finished({ result }: Work, until: number, signal?: AbortSignal): Promise<boolean> {
  const over = new AbortController();
  const waiting = signal ? AbortSignal.any([signal, over.signal]) : over.signal;
  const ended = () => true;
  try {
    return await Promise.race([
      result.then(ended, ended),
      sleep(Math.max(0, until - Date.now()), false, { signal: waiting }),
    ]);
  } finally {
    over.abort();
  }
}
