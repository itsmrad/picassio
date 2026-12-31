import { YOUR_LIMIT } from "../access/usage-limits.ts";
import type { ChatMessage } from "./chats.ts";
import { contained } from "./view.ts";

/** On an answer that something stopped, so that the next one goes on where it was. */
export const CUT_OFF = "cut_off";
/** In characters. */
const MAX_READ = 12_000;

/** Every message brings the project as it is now. */
const stepsOf = ({ parts }: ChatMessage) =>
  parts.flatMap((p) =>
    p.type === "tool" && p.status === "done" && p.summary && p.name !== "read_project"
      ? [`${p.name}: ${p.summary}`]
      : [],
  );
const cameToItsEnd = ({ status, errorCode }: ChatMessage) =>
  status === "done" && errorCode !== CUT_OFF && errorCode !== YOUR_LIMIT;

/**
 * What tools told the last answer until it was stopped, or "" when it came to its end. Without this,
 * "go on" would begin with reading, and paying for, all of it again. An answer that failed before it
 * did anything is passed over. `history` begins with the oldest.
 */
export function learnedBefore(history: ChatMessage[]) {
  const answers = history.filter((m) => m.role === "assistant");
  const last = answers.findLast((m) => cameToItsEnd(m) || stepsOf(m).length);
  if (!last || cameToItsEnd(last)) return "";
  const read = contained(stepsOf(last).join("\n\n").slice(-MAX_READ));
  return `<your_last_results>\n${read}\n</your_last_results>\nYour last answer was stopped before it was finished, and this is what tools had told you until then. If the user wants you to go on, go on from there, and read again only what is cut short here.`;
}
