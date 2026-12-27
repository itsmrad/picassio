import { type Clip, isSourced } from "@picassio/core";
import { z } from "zod";
import { AppError } from "../../errors.ts";
import { Draft } from "../draft.ts";
import { retime } from "../retime.ts";
import type { EditSession } from "../session.ts";
import {
  type Cut,
  findCleanUp,
  findWords,
  mergeRanges,
  type Range,
  rangeOfWords,
  totalMs,
} from "../speech.ts";
import { clock, sec, span, Time } from "../time.ts";
import { defineTool } from "./tool.ts";

const TimeRange = z.object({ from: Time, to: Time });

/**
 * How many cuts one call makes. The server does nothing else meanwhile.
 * shortcut: a thousand cuts take five calls, until many cuts at once are fast in core.
 */
const MAX_CUTS = 200;

/** The last cuts go first, so that the same call again finds the others where they were. */
const cutsForNow = <T>(cuts: T[]) => cuts.slice(-MAX_CUTS);

const goOn = (left: number, change = "") =>
  left > 0
    ? ` ${left} more cuts are left, all earlier in the video. Call this again with the same input${change} to make them.`
    : "";

/** Removes the ranges in one edit and says so. */
async function removeRanges(session: EditSession, ranges: Range[], label: string) {
  const all = mergeRanges(ranges);
  const merged = cutsForNow(all);
  if (!merged.length) return "Nothing to cut.";
  if (totalMs(merged) >= session.durationMs) {
    throw new AppError(422, "empties_video", "That would remove the whole video.");
  }
  const draft = new Draft(session.doc);
  draft.removeTime(merged);
  const change = await session.edit(label, draft.ops);
  return `Removed ${sec(totalMs(merged))}s. ${change}${goOn(all.length - merged.length)}`;
}

const readRange = (session: EditSession, { from, to }: z.output<typeof TimeRange>): Range => {
  const range: Range = [session.at(from), session.at(to)];
  if (range[1] <= range[0]) {
    throw new AppError(
      422,
      "bad_range",
      `The range ${span(...range)} ends before it starts. Give from first, then to.`,
    );
  }
  return range;
};

export const cut = defineTool({
  name: "cut",
  title: "Cutting",
  description:
    'Remove time from the whole video and close the gap. Everything after moves earlier and stays in step. Give one of: ranges to remove, words to remove (exact words as spoken), or keep (the only parts that stay). All times are as the timeline is now, before this cut. First three seconds: ranges [{from: 0, to: 3}]. Last five: [{from: "end-5", to: "end"}]. To remove only one clip or overlay use arrange.',
  input: z.object({
    ranges: z.array(TimeRange).max(MAX_CUTS).optional(),
    words: z.array(z.string().min(1).max(1000)).max(50).optional(),
    every_match: z
      .boolean()
      .default(false)
      .describe("With words: remove every place where they are said"),
    near: Time.optional().describe("With words said more than once: about when"),
    // One less than the cuts around them.
    keep: z
      .array(TimeRange)
      .max(MAX_CUTS - 1)
      .optional(),
  }),
  does: "edit",
  async run(session, { ranges = [], words = [], every_match, near, keep }) {
    if (keep?.length) {
      if (ranges.length || words.length) {
        throw new AppError(422, "unclear", "Give only one of ranges, words, or keep.");
      }
      const kept = mergeRanges(keep.map((r) => readRange(session, r)));
      let cursor = 0;
      const gaps: Range[] = [];
      for (const [start, end] of kept) {
        gaps.push([cursor, start]);
        cursor = end;
      }
      gaps.push([cursor, session.durationMs]);
      const text = await removeRanges(session, gaps, `Keep ${kept.length} parts`);
      return { text: `Kept ${kept.map((r) => span(...r)).join(", ")}. ${text}` };
    }
    const remove = ranges.map((r) => readRange(session, r));
    if (words.length) {
      const said = session.needWords();
      for (const quote of words) {
        const matches = findWords(said, quote);
        if (!matches.length) {
          throw new AppError(
            422,
            "not_said",
            `Nobody says "${quote}". Use the exact words from the transcript.`,
          );
        }
        let chosen = matches;
        if (matches.length > 1 && !every_match) {
          if (near === undefined) {
            const times = matches.map((m) => `${sec(m[0]!.startMs)}s`).join(", ");
            throw new AppError(
              422,
              "said_often",
              `"${quote}" is said ${matches.length} times: at ${times}. Set near, or every_match.`,
            );
          }
          const wanted = session.at(near);
          const distance = (m: (typeof matches)[number]) => Math.abs(m[0]!.startMs - wanted);
          chosen = [matches.reduce((best, m) => (distance(m) < distance(best) ? m : best))];
        }
        remove.push(...chosen.map((m) => rangeOfWords(said, m)));
      }
    }
    if (!remove.length) {
      throw new AppError(422, "nothing_given", "Give ranges, words, or keep.");
    }
    const label = words.length
      ? `Cut "${words[0]!.slice(0, 40)}"${words.length > 1 ? " and more" : ""}`
      : `Cut ${clock(remove[0]![0])} to ${clock(remove[0]![1])}${remove.length > 1 ? " and more" : ""}`;
    return { text: await removeRanges(session, remove, label) };
  },
});

const NAMES = { pause: "pause", filler: "filler word", repeat: "repeated take" };

function describeCuts(cuts: Cut[]) {
  const counts = (["pause", "filler", "repeat"] as const).flatMap((reason) => {
    const n = cuts.filter((c) => c.reason === reason).length;
    return n ? [`${n} ${NAMES[reason]}${n > 1 ? "s" : ""}`] : [];
  });
  return counts.join(", ");
}

export const cleanUpSpeech = defineTool({
  name: "clean_up_speech",
  title: "Finding pauses and filler words",
  description:
    "Find long pauses, filler words (um, uh), and repeated takes in what is said, and cut them. With apply false it only lists them, numbered. Look at the list first when repeats is on, then call again with the same settings, apply true, and except for any that should stay.",
  input: z.object({
    pauses_over: z
      .number()
      .min(0.1)
      .max(30)
      .optional()
      .describe("Shorten pauses longer than this many seconds. 0.5 is a good start"),
    leave: z
      .number()
      .min(0)
      .max(5)
      .default(0.3)
      .describe("Seconds of each shortened pause that stay. 0.15 feels fast, 0.4 calm"),
    fillers: z.boolean().default(false),
    repeats: z.boolean().default(false),
    from: Time.optional(),
    to: Time.optional(),
    apply: z.boolean(),
    except: z.array(z.number().int()).default([]).describe("Numbers from the list to leave alone"),
  }),
  does: "edit",
  async run(session, input) {
    if (input.pauses_over === undefined && !input.fillers && !input.repeats) {
      throw new AppError(422, "nothing_given", "Set pauses_over, fillers, or repeats.");
    }
    const from = input.from === undefined ? 0 : session.at(input.from);
    const to = input.to === undefined ? session.durationMs : session.at(input.to);
    const cuts = findCleanUp(session.doc, session.needWords(), {
      pausesOverMs: input.pauses_over === undefined ? undefined : input.pauses_over * 1000,
      leaveMs: input.leave * 1000,
      fillers: input.fillers,
      repeats: input.repeats,
    }).filter((c) => c.startMs >= from && c.endMs <= to);
    if (!cuts.length) return { text: "Found none, so nothing was cut." };
    if (!input.apply) {
      const saved = cuts.reduce((sum, c) => sum + c.endMs - c.startMs, 0);
      const list = cuts
        .slice(0, 80)
        .map(
          (c, i) =>
            `${i + 1}. ${NAMES[c.reason]} ${span(c.startMs, c.endMs)}: ${c.text.slice(0, 120)}`,
        );
      if (cuts.length > 80) list.push(`... and ${cuts.length - 80} more`);
      return {
        text: `Found ${describeCuts(cuts)}, ${sec(saved)}s in all. Not cut yet.\n${list.join("\n")}`,
        said: `Found ${describeCuts(cuts)}`,
      };
    }
    const skip = new Set(input.except);
    const wanted = cuts.filter((_, i) => !skip.has(i + 1));
    const chosen = cutsForNow(wanted);
    const what = describeCuts(chosen);
    const text = await removeRanges(
      session,
      chosen.map((c): Range => [c.startMs, c.endMs]),
      `Cut ${what}`,
    );
    const removed = totalMs(chosen.map((c) => [c.startMs, c.endMs]));
    const sameEnd = input.to === undefined ? "" : `, but to ${sec(to - removed)},`;
    return { text: `Cut ${what}. ${text}${goOn(wanted.length - chosen.length, sameEnd)}` };
  },
});

export const setLength = defineTool({
  name: "set_length",
  title: "Changing the length",
  description:
    'Make the video an exact length. how: "pauses" shortens the longest pauses and keeps every word; "speed" plays everything faster or slower; "end" cuts off the end. To choose which content stays, first use cut with keep, then this for the last bit.',
  input: z.object({
    seconds: z.number().min(0.5).max(86_400),
    how: z.enum(["pauses", "speed", "end"]),
  }),
  does: "edit",
  async run(session, { seconds, how }) {
    const now = session.durationMs;
    const wanted = Math.round(seconds * 1000);
    if (!now) throw new AppError(422, "empty", "The timeline is empty.");
    if (now === wanted) return { text: `It is already ${sec(now)}s long.` };
    if (how === "speed") {
      const factor = now / wanted;
      const ops = retime(session.doc, [[0, now]], factor, isSourced);
      const change = await session.edit(`Fit to ${sec(wanted)}s by speed`, ops);
      const warning = factor > 1.35 ? " That is fast for speech, so tell the user." : "";
      return {
        text: `Everything except the music plays at ${factor.toFixed(2)}x. ${change}${warning}`,
      };
    }
    if (wanted > now) {
      throw new AppError(
        422,
        "already_shorter",
        `The video is ${sec(now)}s, shorter than ${sec(wanted)}s. Use how "speed" to slow it down, or add something.`,
      );
    }
    if (how === "end") {
      const text = await removeRanges(session, [[wanted, now]], `Trim to ${sec(wanted)}s`);
      return { text };
    }
    const chosen = shortenPauses(session, now - wanted);
    const text = await removeRanges(session, chosen, `Tighten pauses to ${sec(wanted)}s`);
    const short = chosen.length > MAX_CUTS ? 0 : now - wanted - totalMs(chosen);
    return {
      text: `${text}${short > 20 ? ` Still ${sec(short)}s too long: the pauses are as short as they can be. Cut some content, or use speed.` : ""}`,
    };
  },
});

/** Finds the pause length that, left everywhere, removes just enough. */
function shortenPauses(session: EditSession, removeMs: number): Range[] {
  const words = session.needWords();
  const cutTo = (leaveMs: number) =>
    findCleanUp(session.doc, words, { pausesOverMs: leaveMs + 40, leaveMs }).map(
      (c): Range => [c.startMs, c.endMs],
    );
  let low = 120;
  let high = 5000;
  if (totalMs(cutTo(low)) <= removeMs) return cutTo(low);
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (totalMs(cutTo(middle)) >= removeMs) low = middle;
    else high = middle;
  }
  const ranges = cutTo(low);
  // Give back the last few milliseconds, so the length is exact.
  let extra = totalMs(ranges) - removeMs;
  for (const range of ranges) {
    const back = Math.min(extra, range[1] - range[0]);
    range[1] -= back;
    extra -= back;
  }
  return ranges;
}

/** The clips to speed up, with detached sound that belongs to them. */
export function withTheirSound(session: EditSession, clips: Clip[]): Set<string> {
  const ids = new Set(clips.map((c) => c.id));
  for (const clip of clips) {
    if (!isSourced(clip)) continue;
    for (const track of session.doc.tracks) {
      for (const other of track.clips) {
        if (
          isSourced(other) &&
          other.assetId === clip.assetId &&
          other.startMs === clip.startMs &&
          other.inMs === clip.inMs &&
          other.speed === clip.speed
        ) {
          ids.add(other.id);
        }
      }
    }
  }
  return ids;
}
