import { findWords, phrases } from "@picassio/core";
import { z } from "zod";
import { span, Time } from "../time.ts";
import { cutTo, oneLine, projectView, spoken, transcriptView } from "../view.ts";
import { defineTool } from "./tool.ts";

/** An hour of quick speech takes two calls. */
const LONG_TRANSCRIPT = 40_000;
/** Without full stops, everything somebody says is one line. */
const MAX_LINE = 500;
const part = { from: Time.optional(), to: Time.optional() };

export const readProject = defineTool({
  name: "read_project",
  title: "Looking at the timeline",
  description:
    "The project as it is now: tracks, clips with their short names and times, sound, markers, and files that can be added. You get this at the start of each message, so call it only after edits or to see one time range.",
  outside:
    "The project as it is now: tracks, clips with their short names and times, sound, markers, and files that can be added. Call it before the first edit, and again when an edit is refused because the project has changed.",
  input: z.object(part),
  does: "read",
  async run(session, { from, to }) {
    await session.readAgain();
    return {
      text: projectView(
        session,
        from === undefined ? undefined : session.at(from),
        to === undefined ? undefined : session.at(to),
      ),
    };
  },
});

export const readTranscript = defineTool({
  name: "read_transcript",
  title: "Reading what is said",
  description:
    "What is said on the timeline, with times. Give from and to for one part, or find to look up where words are said.",
  input: z.object({ ...part, find: z.string().max(200).optional() }),
  does: "read",
  async run(session, { from, to, find }) {
    if (!find) {
      return {
        text: transcriptView(session, {
          from: from === undefined ? undefined : session.at(from),
          to: to === undefined ? undefined : session.at(to),
          size: LONG_TRANSCRIPT,
          mark: spoken,
        }),
      };
    }
    const words = session.needWords();
    const matches = findWords(words, find).slice(0, 30);
    if (!matches.length) return { text: `Nobody says "${find}" in this video.` };
    const lines = phrases(words);
    const found = matches.map((m) => {
      const [first, last] = [m[0]!, m.at(-1)!];
      const line = lines.find((l) => l.words.includes(first));
      return `[${span(first.startMs, last.endMs)}] in: ${cutTo(oneLine(line?.text ?? ""), MAX_LINE)}`;
    });
    return { text: spoken(found.join("\n")) };
  },
});
