import { isTall } from "@picassio/core";
import { withCover } from "@picassio/render";
import { z } from "zod";
import { AppError } from "../../errors.ts";
import { lookAt } from "../../media/export.ts";
import { openingProblems, SOON_MS } from "../../media/opening.ts";
import { keepPublishText } from "../../smart/index.ts";
import type { EditSession } from "../session.ts";
import { sec, Time } from "../time.ts";
import { looking } from "./making.ts";
import { defineTool, refuseInReview } from "./tool.ts";

/** A title on YouTube has no more letters, and a text on Instagram no more than MOST_TEXT with its hashtags. */
const MOST_TITLE = 100;
const MOST_TEXT = 600;
const HASHTAG = /^[\p{L}\p{M}\p{N}_]{2,40}$/u;
/** Instagram takes nothing shorter. YouTube calls nothing longer a Short. */
const SHORTEST_MS = 3000;
const LONGEST_MS = 180_000;

export const toPost = defineTool({
  name: "to_post",
  title: "Getting it ready to post",
  description:
    "The last step for every finished video: what the user needs to post it themselves. You write a title, a short text, and hashtags in the language of the video, and choose the picture for its cover. It shows you the cover, checks the first second, and keeps all of it under Export, To publish. Nothing is posted.",
  input: z.object({
    title: z.string().trim().min(1).max(MOST_TITLE).describe("Makes a stranger curious. No emojis"),
    text: z
      .string()
      .trim()
      .min(1)
      .max(MOST_TEXT)
      .describe("One or two short sentences, and a question that people want to answer"),
    hashtags: z
      .array(z.string().max(60))
      .min(3)
      .max(8)
      .describe("What the video is about, from narrow to wide. Single words or joined ones"),
    cover: Time.describe(
      "The best picture: one face, large and clear, with a strong feeling, or the thing itself. Not during a cut",
    ),
    cover_words: z
      .string()
      .trim()
      .max(40)
      .default("")
      .describe("Two to five words written on the cover. Leave out if the picture says it"),
  }),
  does: "edit",
  async run(session, input, signal = new AbortController().signal) {
    refuseInReview(session);
    const { services, options, durationMs } = session;
    if (!durationMs) throw new AppError(422, "empty", "The timeline is empty.");
    const hashtags = hashtagsFrom(input.hashtags);
    const atMs = Math.min(session.at(input.cover), Math.max(0, durationMs - 100));
    const cover = { atMs, title: input.cover_words };
    const pictures = await picturesOf(session, cover, signal);
    const written = {
      titles: [input.title],
      description: `${input.text}\n\n${hashtags.map((tag) => `#${tag}`).join(" ")}`,
      ...{ tags: hashtags, chapters: [], revision: session.revision, cover },
    };
    await keepPublishText(services, options, written);
    const problems = [
      ...lengthProblems(session),
      ...(pictures ? await openingProblems([pictures[0]!, pictures[1]!], session.words()) : []),
    ];
    return {
      text: [
        pictures
          ? "This is the cover. If the face is small, hidden, blurred, or has its eyes shut, call this again with another moment."
          : "The cover cannot be shown before the files are ready.",
        problems.length &&
          `The first second and the length decide who stays:\n${problems.map((one) => `- ${one}`).join("\n")}\nRepair it if it is not meant so.`,
        `End your answer with this, as it stands. Only the bold words may be in the language of the user:\n\n${toCopy(written)}`,
      ]
        .filter(Boolean)
        .join("\n\n"),
      said: "Wrote the text to post, and chose the cover",
      ...(pictures && {
        images: [
          { mime: "image/jpeg", data: pictures[2]!, caption: `The cover, at ${sec(atMs)}s:` },
        ],
      }),
    };
  },
});

export function hashtagsFrom(all: string[]): string[] {
  const tags = all.map((tag) => tag.normalize("NFC").replace(/^#+|[\s-]+/g, ""));
  const bad = tags.find((tag) => !HASHTAG.test(tag));
  if (bad !== undefined)
    throw new AppError(422, "bad_hashtag", `"${bad}" cannot be a hashtag. Use letters and digits.`);
  return [...new Map(tags.map((tag) => [tag.toLowerCase(), tag])).values()];
}

/** In blocks, because the chat has a button to copy each of them. */
const toCopy = ({ titles, description }: { titles: string[]; description: string }) =>
  [
    `**Title**\n${block(titles[0]!)}`,
    `**Text**\n${block(description)}`,
    "**Cover**\nIt is under Export, To publish.",
  ].join("\n\n");
const block = (text: string) => `\`\`\`text\n${text.replaceAll("```", "")}\n\`\`\``;

function lengthProblems({ durationMs, doc }: EditSession): string[] {
  if (durationMs < SHORTEST_MS)
    return ["It is shorter than 3 seconds, and Instagram does not take that."];
  if (isTall(doc.canvas) && durationMs > LONGEST_MS)
    return ["It is longer than 3 minutes, so YouTube does not show it as a Short."];
  return [];
}

/** The start, half a second later, and the cover. Nothing while a file is not ready. */
async function picturesOf(
  { services, options, doc }: EditSession,
  cover: { atMs: number; title: string },
  signal: AbortSignal,
) {
  const { ownerId, projectId } = options;
  if (looking.has(ownerId)) {
    throw new AppError(429, "one_at_a_time", "Wait until look has answered.");
  }
  looking.add(ownerId);
  try {
    const times = [0, SOON_MS, cover.atMs];
    const shown = withCover(doc, cover.title, cover.atMs);
    return await lookAt(services, { doc: shown, ownerId, projectId, times }, signal);
  } catch (error) {
    if (error instanceof AppError && error.code === "not_ready") return undefined;
    throw error;
  } finally {
    looking.delete(ownerId);
  }
}
