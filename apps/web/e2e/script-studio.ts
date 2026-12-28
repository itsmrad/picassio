import { streamed } from "../../server/test/provider.ts";

/** What the scripted model answers while it makes a whole video. The brief chooses what goes wrong. */

const LINES = [
  "Rivers never run straight for very long, and there is a good reason for every bend",
  "One bank is a little softer than the other, so the water slowly eats into it",
  "The far side fills with sand, and the curve grows a little wider every single year",
  "Come back in a century, and the whole river will have moved to another place",
];
const SCRIPT = {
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
        headline: `Point number ${i + 1}`,
        show: "A river that bends",
        templates: ["title"],
      })),
    },
  ],
};

/** Briefs whose first request was refused already. */
const refused = new Set<string>();

/** null when the request is not for the studio. */
export function answerForStudio(system: string, request: string): Response | null {
  if (system.startsWith("You are the lead")) {
    const [brief] = request.match(/empty account \w+/) ?? [];
    if (brief && !refused.has(brief)) {
      refused.add(brief);
      const message = "Your credit balance is too low to access the API.";
      const error = { type: "invalid_request_error", message };
      return Response.json({ type: "error", error }, { status: 400 });
    }
    return streamed(JSON.stringify(SCRIPT));
  }
  if (system.startsWith("You make the pictures")) {
    const title = request.includes("Show a map") ? "A map of" : "Bend in";
    const scenes = [...request.matchAll(/^## (s\d+)/gm)].map(([, id]) => ({
      ...{ id, template: "title", content: { title: `${title} ${id}` } },
    }));
    return streamed(JSON.stringify({ scenes }));
  }
  if (system.startsWith("You see a finished video"))
    return streamed(JSON.stringify({ scenes: [] }));
  return null;
}
