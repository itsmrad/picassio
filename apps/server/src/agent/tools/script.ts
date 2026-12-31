import { z } from "zod";
import { checkWords, numbersToCheck, secondsOf } from "../../script/check.ts";
import { GUIDES, guideText, KIND_NAMES } from "../../script/index.ts";
import { defineTool } from "./tool.ts";

const Line = z.string().max(500);
const kinds = KIND_NAMES.map((name) => `${name}: ${GUIDES[name].about}`).join(". ");

export const script = defineTool({
  name: "script",
  title: "Working on the words",
  description: `How the words of a new video are written, and a check of them. Call it with only kind before you write what is said or shown. Then call it with your words, before you make a voice or a picture. Kinds: ${kinds}.`,
  input: z.object({
    kind: z.enum(KIND_NAMES),
    said: z.array(Line).max(200).default([]).describe("What is said, one entry a sentence"),
    shown: z
      .array(Line)
      .max(50)
      .default([])
      .describe("Texts on the picture, without captions of what is said"),
    seconds: z.number().min(1).max(3600).optional().describe("How long the video has to be"),
    given: z
      .string()
      .max(5000)
      .default("")
      .describe(
        "Word for word: what the user, or a picture or page of theirs, says about it that is not in this chat, such as a price on a label",
      ),
  }),
  does: "read",
  async run(session, { kind, given, ...words }) {
    if (!words.said.length && !words.shown.length) return { text: guideText(kind) };
    const known = {
      given: [session.options.asked, given].filter(Boolean).join("\n"),
      transcript: session
        .words()
        .map((word) => word.text)
        .join(" "),
    };
    const faults = checkWords(kind, words, known);
    const unsure = GUIDES[kind].limits.numbers === "known" ? numbersToCheck(words, known) : [];
    return {
      text: [
        faults.length
          ? `Repair this, then go on. Once is enough, unless you wrote new sentences:\n${faults.map((fault) => `- ${fault}`).join("\n")}`
          : "Nothing that can be counted is wrong.",
        faults.length > 0 &&
          !known.given &&
          "Nothing that the user wrote is known here. Pass it in given, word for word, and check again.",
        unsure.length &&
          `Nobody gave you these figures: ${unsure.join(", ")}. Take out each one that you are not sure of.`,
        words.said.length > 0 && `Said at a usual speed, it takes about ${secondsOf(words.said)}s.`,
        !faults.length && `Do the last test of the guide once more: ${lastTest(GUIDES[kind].text)}`,
      ]
        .filter(Boolean)
        .join("\n"),
      said: faults.length ? "Found words to repair" : "Checked the words",
    };
  },
});

const lastTest = (text: string) => text.split("LAST TEST: ")[1]!.trim();
