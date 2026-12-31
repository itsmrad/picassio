import type { Asset } from "../assets/service.ts";
import { AppError } from "../errors.ts";
import type { Services } from "../services.ts";
import {
  chooseHighlights,
  drafts,
  editRules,
  type Highlight,
  loudness,
  MOST,
  mustHaveParts,
  type Pick,
  parts,
  pickRules,
  problemsWith,
  sentences,
  type Wishes,
} from "./highlights.ts";
import { type Busy, loudIn } from "./short.ts";

/**
 * The best parts of a talk, picked by the model that answers in the chat. It costs nothing more, so a
 * person who has only linked a program gets clips too. The model reads the lines, names its picks,
 * reads each one again as a stranger would, and code does the rest.
 */

/**
 * About an hour of English. Programs cut off longer answers of a tool by how many tokens they have,
 * and Hindi or Chinese has several times as many for each letter. Bytes come close to that.
 */
const PART_BYTES = 50_000;

const linesOf = ({ transcript }: Asset) => sentences(transcript!.words);

/** The lines of one part of the talk, with their numbers, and how to pick. */
export function linesToPickFrom(asset: Asset, wishes: Wishes, part: number) {
  mustHaveParts(asset);
  const all = parts(linesOf(asset), PART_BYTES, Buffer.byteLength);
  const lines = all[part - 1];
  if (!lines)
    throw new AppError(
      422,
      "no_part",
      `The talk has ${all.length === 1 ? "only one part" : `only ${all.length} parts`}.`,
    );
  return { rules: pickRules(wishes), lines, parts: all.length };
}

/** Each pick between the lines around it, and how to give it its last cut. */
export async function picksToEdit(
  services: Services,
  asset: Asset,
  wishes: Wishes,
  picks: Pick[],
  signal: AbortSignal,
) {
  mustHaveParts(asset);
  const lines = linesOf(asset);
  const isLoud = loudIn(await loudness(services, asset, signal));
  refuseIfWrong(picks, lines, wishes, isLoud);
  return { rules: editRules(wishes), lines: drafts(picks, lines, isLoud) };
}

/** Exact times for the picks, best first. */
export async function highlightsFrom(
  services: Services,
  asset: Asset,
  wishes: Wishes,
  picks: Pick[],
  signal: AbortSignal,
): Promise<Highlight[]> {
  mustHaveParts(asset);
  const lines = linesOf(asset);
  const peaks = await loudness(services, asset, signal);
  refuseIfWrong(picks, lines, wishes, loudIn(peaks));
  const found = chooseHighlights(lines, picks, asset.durationMs!, peaks, wishes);
  const wanted = Math.min(picks.length, wishes.count ?? MOST);
  if (found.length >= wanted) return found;
  const lost = picks.filter(({ title }) => !found.some((f) => f.title === title.trim()));
  const names = lost.map(({ title }) => `"${title}"`).join(", ");
  throw refusal([`${names}: overlaps a better clip, or is too short or too long. Cut it again.`]);
}

function refuseIfWrong(
  picks: Pick[],
  lines: ReturnType<typeof sentences>,
  wishes: Wishes,
  isLoud: Busy,
) {
  const problems = picks.flatMap((pick) => problemsWith(pick, lines, wishes, isLoud));
  if (problems.length) throw refusal(problems);
}

const refusal = (problems: string[]) =>
  new AppError(
    422,
    "bad_picks",
    `Mend these picks and call make_clips again:\n${problems.join("\n")}`,
  );
