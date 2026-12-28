import { streamed } from "../../server/test/provider.ts";

/** What the scripted model answers while it makes a whole video. The brief chooses what goes wrong. */

const LINES = [
  "Rivers never run straight for very long, and there is a good reason for every bend",
  "One bank is a little softer than the other, so the water slowly eats into it",
  "The far side fills with sand, and the curve grows a little wider every single year",
  "Come back in a century, and the whole river will have moved to another place",
];
const HEADS =
  process.env.README_SHOTS === "1"
    ? ["Why rivers bend", "The soft bank", "Sand on the far side", "A century later"]
    : undefined;
const script = (show: string) => ({
  title: "Why rivers bend",
  bible: {
    ...{ message: "Rivers bend because banks differ", audience: "Curious adults", tone: ["calm"] },
    ...{ arc: "Question, cause, result", theme: "newsprint", pace: "steady", music: "Soft piano" },
    ...{ cast: [], facts: [], avoid: [], say: [] },
  },
  chapters: [
    {
      title: "Bends",
      goal: "Explain bends",
      scenes: LINES.map((line, i) => ({
        narration: `${line}.`,
        headline: HEADS?.[i] ?? `Point number ${i + 1}`,
        show,
        templates: ["title"],
      })),
    },
  ],
});

/** The clip whose project fails the first time, in `scripted-server.ts`. */
export const UNREADABLE = "What it cost in the end";
/** What is heard in any file: a line every six seconds. */
export const HEARD = ["Hello", "Nobody", "Always", "So", "Here", "Two", "It", "That", "Then", "Bye"]
  .flatMap((first, line) => [first, ...[1, 2, 3, 4].map((i) => `word${line * 6 + i}`), "end."])
  .map((text, i) => ({ type: "word", text, start: i + 0.2, end: i + 0.7 }));

/** The lines are those of the talk in `moments.spec.ts`. The last one is only in `HEARD`. */
const MOMENTS = [
  { firstLine: 1, lastLine: 2, firstWords: "Nobody", title: "The one rule nobody tells you" },
  { firstLine: 4, lastLine: 5, firstWords: "Here", title: "Two pans are enough" },
  { firstLine: 7, lastLine: 8, firstWords: "That", title: UNREADABLE },
].map((clip, i) => ({
  ...{ ...clip, unclear: "", reason: "It opens on a surprising claim." },
  scores: { hook: 96 - i, flow: 90 - i, value: 88 - i, share: 84 - i },
}));

/** Words with an id that a brief can hold. The first request with them is refused. */
const TROUBLE = /(empty account|broken pictures) \w+/;
const refused = new Set<string>();
const isFirst = (words = "") => !!words && !refused.has(words) && !!refused.add(words);
const refuse = (message: string) => {
  const error = { type: "invalid_request_error", message };
  return Response.json({ type: "error", error }, { status: 400 });
};

/** null when the request is not for the studio. */
export async function answerForStudio(system: string, request: string): Promise<Response | null> {
  const trouble = request.match(TROUBLE)?.[0];
  if (system.startsWith("You are the lead")) {
    if (trouble?.startsWith("empty") && isFirst(trouble))
      return refuse("Your credit balance is too low to access the API.");
    // The artist does not see the brief, only what each scene should show.
    const show = trouble ?? request.match(/drawn slowly/)?.[0] ?? "A river that bends";
    return streamed(JSON.stringify(script(show)));
  }
  if (system.startsWith("You make the pictures")) {
    if (request.includes("Refuse this")) {
      // Long enough to go back to the chat first: what was seen here is not said again there.
      await new Promise((done) => setTimeout(done, 3000));
      return refuse("Not like this.");
    }
    if (trouble?.startsWith("broken") && isFirst(trouble)) return refuse("Not like this.");
    if (request.includes("drawn slowly")) await new Promise((done) => setTimeout(done, 4000));
    const title = request.includes("Show a map") ? "A map of" : "Bend in";
    const scenes = [...request.matchAll(/^## (s\d+)/gm)].map(([, id]) => ({
      ...{
        id,
        template: "title",
        content: { title: HEADS?.[Number(id!.slice(1)) - 1] ?? `${title} ${id}` },
      },
    }));
    return streamed(JSON.stringify({ scenes }));
  }
  if (system.startsWith("You translate the captions")) {
    const urdu = "ہم 2026 میں ایک ساتھ ویڈیو بنائیں گے۔";
    const hindi = "हम 2026 में एक साथ वीडियो बनाएँगे।";
    const lines = [...request.matchAll(/^(\d+) \| max/gm)].map(([, n]) => ({
      ...{ n: Number(n), text: request.includes("into Urdu") ? urdu : hindi },
    }));
    return streamed(JSON.stringify({ lines }));
  }
  if (/^You (pick the parts of a long recording|are the last editor)/.test(system)) {
    if (request.includes("nothing")) return streamed(JSON.stringify({ clips: [] }));
    const all = request.includes("trouble") || request.includes(UNREADABLE);
    return streamed(JSON.stringify({ clips: MOMENTS.slice(0, all ? 3 : 2) }));
  }
  if (system.startsWith("You see a finished video"))
    return streamed(JSON.stringify({ scenes: [] }));
  return null;
}
