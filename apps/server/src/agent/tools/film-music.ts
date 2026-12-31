import { z } from "zod";
import type { Asset } from "../../assets/service.ts";
import type { FilmPhase } from "../../db/schema.ts";
import { AppError } from "../../errors.ts";
import {
  fitOf,
  layMusic,
  otherMusic,
  type Part,
  partsOf,
  pieceOf,
  SHORTEST_PART_MS,
  sayMusic,
} from "../film-music.ts";
import { fetchSound } from "../free-sound.ts";
import type { EditSession } from "../session.ts";
import { sec } from "../time.ts";
import { FilmName, filmCalled, ShotId, usableSound } from "./films.ts";
import { defineTool, refuseInReview } from "./tool.ts";

const Phase = z.object({
  part: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .describe("What the story does: hook, problem, turn, explanation, end, or your own word"),
  shot: ShotId.describe("The shot in which this part begins"),
  word: z.string().max(60).optional().describe("The word on which it begins. Else with the shot"),
  nth: z.number().int().min(1).max(50).optional().describe("Which one, if it is said again"),
  after: z.number().min(-5).max(30).optional().describe("Seconds after the word"),
  feeling: z.string().trim().min(2).max(80).describe('Such as "alone, waiting"'),
  bpm: z.number().min(40).max(200).describe("Beats a minute: 60 to 80 calm, 120 and more driving"),
  fullness: z
    .number()
    .min(0)
    .max(10)
    .describe("How much plays: 0 silence, 2 one quiet instrument, 9 everything"),
  pause: z.number().min(0).max(3).optional().describe("Seconds of silence before it"),
  find: z
    .string()
    .trim()
    .min(2)
    .max(80)
    .optional()
    .describe(
      "2 to 4 English words that find its piece: feeling, pace, instrument. Without find and file, another passage of the piece before it, as full as you ask",
    ),
  file: z.string().optional().describe("Or music of the project"),
});
type Phase = z.infer<typeof Phase>;

export const filmMusic = defineTool({
  name: "film_music",
  title: "Fitting the music to the story",
  description:
    "Give a film music that follows its script, when its shots are on the timeline. Read film_guide page sound first. Send the whole plan, one entry for each part of the story in its order: the music changes where the part begins, on a beat, keeps under the voice, and fits itself again when shots change. The same find words keep their piece, other words bring a new one. Searches are few each day: one or two pieces are enough for a short film. It answers with what it measured. You cannot hear it, so do not say how it sounds.",
  input: z.object({
    film: FilmName,
    phases: z.array(Phase).min(1).max(12),
    why_no_change: z
      .string()
      .min(10)
      .max(300)
      .optional()
      .describe("Only if the music never changes: why that is right for this story"),
  }),
  does: "edit",
  async run(session, input, signal = new AbortController().signal) {
    refuseInReview(session);
    const film = await filmCalled(session, input.film);
    const before = film.shots.flatMap(({ music = [] }) => music);
    refuseOneTune(input.phases, input.why_no_change);
    for (const { shot } of input.phases) {
      if (!film.shots.some(({ id }) => id === shot)) {
        const text = `There is no shot ${shot}. The shots are: ${film.shots.map(({ id }) => id).join(", ")}.`;
        throw new AppError(422, "no_shot", text);
      }
    }
    const planned = input.phases.map((phase) => ({ phase, saved: savedAs(phase) }));
    const planOf = (id: string) =>
      planned.filter(({ phase }) => phase.shot === id).map(({ saved }) => saved);
    const wanted = { ...film, shots: film.shots.map((s) => ({ ...s, music: planOf(s.id) })) };
    const parts = await partsOf(session, wanted);
    refuseShort(parts, planned.length);

    const problems: string[] = [];
    const credits: string[] = [];
    let last: Asset | undefined;
    for (const part of parts) {
      const { phase } = planned.find(({ saved }) => saved === part.phase)!;
      if (!phase.fullness) continue;
      try {
        last = await pieceFor(session, part, phase, { before, parts, last, credits }, signal);
      } catch (error) {
        if (!(error instanceof AppError)) throw error;
        problems.push(`${phase.part}: ${error.message}`);
      }
      part.phase.assetId = last?.id;
    }
    if (!last && problems.length) throw new AppError(422, "no_music", problems.join("\n"));

    const heard = await layMusic(session, wanted, before, signal);
    const others = otherMusic(session.doc, await filmCalled(session, input.film));
    return {
      text: [
        `The music, as measured:\n${sayMusic(heard)}`,
        ...credits,
        problems.length &&
          `No piece of their own, so the one before goes on there:\n${problems.join("\n")}`,
        others.length &&
          `Two pieces play at once: ${others.map(({ id }) => session.clips.of(id)).join(", ")} was there before. Remove it, unless the user put it there: then ask them.`,
      ]
        .filter(Boolean)
        .join("\n\n"),
    };
  },
});

const savedAs = ({ shot: _, file: __, ...phase }: Phase): FilmPhase => phase;

/** Films whose music never changes all sound the same. */
function refuseOneTune(phases: Phase[], why?: string) {
  const kinds = new Set(phases.map(({ fullness, find, file }) => [fullness, find, file].join()));
  if (kinds.size > 1 || why) return;
  const text =
    "The music never changes in this plan. Let it follow the script: give the hook, the turn, or the end another fullness, a stop, or a piece of its own. If one tune without a change is right for this story, say why in why_no_change.";
  throw new AppError(422, "one_tune", text);
}

function refuseShort(parts: Part[], planned: number) {
  if (parts.length < planned) {
    const text =
      "Some shots are not on the timeline yet. Film them with film_render first, then plan the music.";
    throw new AppError(422, "not_there", text);
  }
  const short = parts.filter(({ fromMs, toMs }) => toMs - fromMs < SHORTEST_PART_MS);
  if (!short.length) return;
  const list = short.map(
    ({ phase, fromMs, toMs }) => `${phase.part}, ${sec(fromMs)}s to ${sec(toMs)}s`,
  );
  const text = `Too short for music of their own: ${list.join("; ")}. A part has at least ${sec(SHORTEST_PART_MS)}s. Join them with the part before, or use one hit with film_sound.`;
  throw new AppError(422, "too_short", text);
}

interface Plan {
  before: FilmPhase[];
  parts: Part[];
  last?: Asset;
  credits: string[];
}

/** The piece of a part: named, known from the last plan, found, or the one before. */
async function pieceFor(
  session: EditSession,
  part: Part,
  { find, file }: Phase,
  { before, parts, last, credits }: Plan,
  signal: AbortSignal,
): Promise<Asset> {
  if (file) return usableSound(session, file);
  if (!find) {
    if (last) return last;
    throw new AppError(422, "no_piece", "The first part that is heard needs find or file.");
  }
  const known = [...parts.map(({ phase }) => phase), ...before].find(
    (phase) => phase.find === find && phase.assetId,
  );
  const there = known && session.library.find(({ id }) => id === known.assetId);
  if (there) return there;
  const neighbour = last && (await pieceOf(session, last, signal));
  const { asset, credit } = await fetchSound(session, find, "music", signal, async (one) => {
    const piece = await pieceOf(session, one, signal);
    return fitOf(piece, part.phase, part.toMs - part.fromMs, neighbour);
  });
  if (credit) credits.push(credit.trim());
  return asset;
}
