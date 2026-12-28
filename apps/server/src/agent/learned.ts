import { WAY_NAMES } from "@picassio/scenes";
import { kitText } from "@picassio/scenes/kit";
import { wayText } from "@picassio/scenes/ways";
import { YOUR_LIMIT } from "../access/usage-limits.ts";
import type { ChatMessage } from "./chats.ts";
import type { EditSession } from "./session.ts";
import { FILM_TOOLS } from "./tools/scenes.ts";
import { contained, cutTo } from "./view.ts";

/** On an answer that reached a limit, so that the next one goes on where it stopped. */
export const CUT_OFF = "cut_off";
/** In characters. */
const MAX_FILM = 24_000;
const MAX_READ = 12_000;

/** What it did, without the prices it showed. */
const stepsOf = ({ parts }: ChatMessage) =>
  parts.flatMap((p) => (p.type === "tool" && p.status === "done" && !p.offer ? [p] : []));

/** Also when it was refused more, because it had reached what was agreed to. */
const cameToItsEnd = ({ status, errorCode, parts }: ChatMessage) =>
  status === "done" &&
  errorCode !== CUT_OFF &&
  errorCode !== YOUR_LIMIT &&
  !parts.some((p) => p.type === "tool" && p.offer?.kind === "more");

/**
 * What the last answer had read when it was stopped, or "" when it came to its end. Without this,
 * "go on" would begin with reading, and paying for, all of it again. An answer that failed before it
 * did anything is passed over. `history` begins with the oldest.
 */
export async function learnedBefore(session: EditSession, history: ChatMessage[]) {
  const answers = history.filter((m) => m.role === "assistant");
  const last = answers.findLast((m) => cameToItsEnd(m) || stepsOf(m).length);
  if (!last || cameToItsEnd(last)) return "";
  const steps = stepsOf(last);
  const isOfFilm = (name: string) => FILM_TOOLS.includes(name);
  const others = steps.flatMap((s) => (isOfFilm(s.name) || !s.summary ? [] : [s]));
  const read = others.map(({ name, summary }) => `${name}: ${summary}`).join("\n\n");
  const parts: (string | false | undefined)[] = [
    read && `<your_last_results>\n${contained(read.slice(-MAX_READ))}\n</your_last_results>`,
  ];
  if (steps.some((s) => isOfFilm(s.name))) {
    const { ownerId, projectId } = session.options;
    const scenes = await session.services.scenes.list(ownerId, projectId);
    const name = steps.findLast((s) => s.scene)?.scene;
    const scene = scenes.find((s) => s.name === name) ?? scenes[0];
    // Saved steps are cut short, but how one begins says which way was read.
    const chosen =
      scene?.film.way ??
      WAY_NAMES.find((way) => steps.some((s) => s.summary?.startsWith(wayText(way).slice(0, 200))));
    parts.push(
      `What scene_kit answered:\n${kitText()}`,
      chosen && wayText(chosen),
      scene &&
        `<scene name="${scene.name}">\n${contained(cutTo(JSON.stringify(scene.film), MAX_FILM))}\n</scene>`,
    );
  }
  const known = parts.filter(Boolean).join("\n\n");
  return (
    known &&
    `${known}\n\nYour last answer was stopped before it was finished. All of this is what you had read and written until then, so do not read it again. If the user wants you to go on, go on from there.`
  );
}
