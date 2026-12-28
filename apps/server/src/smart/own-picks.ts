import type { Asset } from "../assets/service.ts";
import { AppError } from "../errors.ts";
import type { Services } from "../services.ts";
import {
  chooseHighlights,
  drafts,
  editRules,
  type Highlight,
  loudness,
  type Pick,
  parts,
  pickRules,
  problemsWith,
  sentences,
  type Wishes,
} from "./highlights.ts";

/**
 * The best parts of a talk, picked by the model that answers in the chat. It costs nothing more, so a
 * person who has only linked a program gets clips too. The model reads the lines, names its picks,
 * reads each one again as a stranger would, and code does the rest.
 */

/** About an hour of talk. Programs cut off longer answers of a tool. */
const PART_CHARACTERS = 50_000;

const linesOf = ({ transcript }: Asset) => sentences(transcript!.words);

/** The lines of one part of the talk, with their numbers, and how to pick. */
export function linesToPickFrom(asset: Asset, wishes: Wishes, part: number) {
  const all = parts(linesOf(asset), PART_CHARACTERS);
  const lines = all[part - 1];
  if (!lines) throw new AppError(422, "no_part", `The talk has ${all.length} parts.`);
  return { rules: pickRules(wishes), lines, parts: all.length };
}

/** Each pick between the lines around it, and how to give it its last cut. */
export function picksToEdit(asset: Asset, wishes: Wishes, picks: Pick[]) {
  const lines = linesOf(asset);
  refuseIfWrong(picks, lines, wishes);
  return { rules: editRules(wishes), lines: drafts(picks, lines) };
}

/** Exact times for the picks, best first. */
export async function highlightsFrom(
  services: Services,
  asset: Asset,
  wishes: Wishes,
  picks: Pick[],
  signal: AbortSignal,
): Promise<Highlight[]> {
  const lines = linesOf(asset);
  refuseIfWrong(picks, lines, wishes);
  const peaks = await loudness(services, asset, signal);
  const found = chooseHighlights(lines, picks, asset.durationMs!, peaks, wishes);
  const wanted = Math.min(picks.length, wishes.count ?? picks.length);
  if (found.length >= wanted) return found;
  const lost = picks.filter(({ title }) => !found.some((f) => f.title === title.trim()));
  const names = lost.map(({ title }) => `"${title}"`).join(", ");
  throw refusal([`${names}: overlaps a better clip, or is too short or too long. Cut it again.`]);
}

function refuseIfWrong(picks: Pick[], lines: ReturnType<typeof sentences>, wishes: Wishes) {
  const problems = picks.flatMap((pick) => problemsWith(pick, lines, wishes));
  if (problems.length) throw refusal(problems);
}

const refusal = (problems: string[]) =>
  new AppError(
    422,
    "bad_picks",
    `Mend these picks and call make_clips again:\n${problems.join("\n")}`,
  );
