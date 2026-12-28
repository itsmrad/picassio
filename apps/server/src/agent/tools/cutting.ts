import {
  type Clip,
  type Cut,
  clipEnd,
  cutThrough,
  findCleanUp,
  findWords,
  isSourced,
  leftBehind,
  mergeRanges,
  overlaps,
  type ProjectDoc,
  phrases,
  type Range,
  rangeOfWords,
  totalMs,
} from "@picassio/core";
import { z } from "zod";
import { AppError } from "../../errors.ts";
import { sceneOf } from "../../scenes/film.ts";
import { Draft } from "../draft.ts";
import { retime } from "../retime.ts";
import type { EditSession } from "../session.ts";
import { clock, sec, span, Time } from "../time.ts";
import { oneLine, quoted, spoken } from "../view.ts";
import { defineTool } from "./tool.ts";

const TimeRange = z.object({ from: Time, to: Time });

const nameOf = (doc: ProjectDoc, clip: Clip) =>
  clip.name || ("assetId" in clip && doc.assets[clip.assetId]?.name) || "a clip";

/** What else happens when this time goes, for the model to pass on. Ask before the edit. */
export function sideEffects({ doc }: EditSession, ranges: Range[], chosen: Clip[] = []): string {
  const spans = mergeRanges(ranges).map(([startMs, endMs]) => ({ startMs, endMs }));
  const behind = new Set(spans.flatMap((s) => leftBehind(doc, s)));
  const main = doc.tracks.find((t) => t.role === "main")?.clips ?? [];
  // Where the main track shows something, what lies over it was meant to go.
  const gaps = spans.filter(
    ({ startMs, endMs }) =>
      main.some((c) => c.startMs >= endMs) &&
      !main.some((c) => overlaps(startMs, endMs, c.startMs, clipEnd(c))),
  );
  const gone = doc.tracks
    .filter((t) => !t.locked && t.role !== "music")
    .flatMap((t) => t.clips)
    .filter((c) => !chosen.includes(c))
    .filter((c) => gaps.some((g) => c.startMs >= g.startMs && clipEnd(c) <= g.endMs)).length;
  const cut = new Set(gaps.flatMap((g) => cutThrough(doc, g)).map((c) => quoted(nameOf(doc, c))));
  const facts = [
    gone && `${gone} clip${gone > 1 ? "s" : ""} over the gap went too.`,
    cut.size && `The middle of ${[...cut].join(" and ")} was over the gap and is cut out.`,
    behind.size &&
      `${[...behind].map((t) => quoted(t.name)).join(" and ")} stayed behind, because locked tracks do not move, and may no longer fit the picture.`,
  ].filter(Boolean);
  return facts.length ? ` Tell the user: ${facts.join(" ")}` : "";
}

/** Removes the ranges in one edit and says so. */
async function removeRanges(session: EditSession, ranges: Range[], label: string) {
  const merged = mergeRanges(ranges);
  if (!merged.length) return "Nothing to cut.";
  if (totalMs(merged) >= session.durationMs) {
    throw new AppError(422, "empties_video", "That would remove the whole video.");
  }
  const draft = new Draft(session.doc);
  draft.removeTime(merged);
  const also = sideEffects(session, merged);
  const change = await session.edit(label, draft.ops);
  return `Removed ${sec(totalMs(merged))}s. ${change}${also}`;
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
    ranges: z.array(TimeRange).max(200).optional(),
    words: z.array(z.string().min(1).max(1000)).max(50).optional(),
    every_match: z
      .boolean()
      .default(false)
      .describe("With words: remove every place where they are said"),
    near: Time.optional().describe("With words said more than once: about when"),
    keep: z.array(TimeRange).max(200).optional(),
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
    let left = "";
    if (words.length) {
      const said = session.needWords();
      const gone = new Set<(typeof said)[number]>();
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
        for (const word of chosen.flat()) gone.add(word);
      }
      const broken = phrases(said)
        .filter((p) => p.words.some((w) => gone.has(w)) && !p.words.every((w) => gone.has(w)))
        .map((p) => p.words.flatMap((w) => (gone.has(w) ? [] : [w.text])).join(" "));
      if (broken.length) {
        const rest = broken.slice(0, 5).map((line) => quoted(line, 200));
        left = ` These sentences lost only some of their words. Still there: ${rest.join(", ")}. If the user meant the whole line, cut that too.`;
      }
    }
    if (!remove.length) {
      throw new AppError(422, "nothing_given", "Give ranges, words, or keep.");
    }
    const label = words.length
      ? `Cut "${words[0]!.slice(0, 40)}"${words.length > 1 ? " and more" : ""}`
      : `Cut ${clock(remove[0]![0])} to ${clock(remove[0]![1])}${remove.length > 1 ? " and more" : ""}`;
    return { text: (await removeRanges(session, remove, label)) + left };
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
            `${i + 1}. ${NAMES[c.reason]} ${span(c.startMs, c.endMs)}: ${oneLine(c.text).slice(0, 120)}`,
        );
      if (cuts.length > 80) list.push(`... and ${cuts.length - 80} more`);
      return {
        text: `Found ${describeCuts(cuts)}, ${sec(saved)}s in all. Not cut yet.\n${spoken(list.join("\n"))}`,
        said: `Found ${describeCuts(cuts)}`,
      };
    }
    const skip = new Set(input.except);
    const chosen = cuts.filter((_, i) => !skip.has(i + 1));
    const what = describeCuts(chosen);
    const text = await removeRanges(
      session,
      chosen.map((c): Range => [c.startMs, c.endMs]),
      `Cut ${what}`,
    );
    return { text: `Cut ${what}. ${text}` };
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
      const films = new Set(session.library.filter(sceneOf).map((asset) => asset.id));
      if (
        session.doc.tracks.some((t) => t.clips.some((c) => "assetId" in c && films.has(c.assetId)))
      ) {
        throw new AppError(
          422,
          "filmed_scene",
          "This film is drawn from a scene, and another speed would spoil its voices. Its length may differ from the wish by a few seconds. For more, add or take out shots with scene, and call film_scene again.",
        );
      }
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
    const short = now - wanted - totalMs(chosen);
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
