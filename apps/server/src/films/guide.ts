import { readFile } from "node:fs/promises";
import type { Services } from "../services.ts";
import type { Waiting } from "./line.ts";
import { imageFile } from "./locked.ts";

/** Pages of ours, and pages of the skills that come with HyperFrames, in the version that films. */
const SKILLS = "node_modules/hyperframes/dist/skills/hyperframes/references";
const PAGES = {
  explainer: `${SKILLS}/types/explainer.md`,
  character: `${SKILLS}/types/character.md`,
  data: `${SKILLS}/types/data.md`,
  story: `${SKILLS}/story.md`,
  motion: `${SKILLS}/motion.md`,
  vertical: `${SKILLS}/types/vertical.md`,
  launch: `${SKILLS}/types/launch.md`,
};
/** Skills of others that lie here as they are, see NOTICES.md. */
const COPIED = ["short-form", "ad", "text", "chart"] as const;
export const GUIDES = [
  ...(["3d", "living"] as const),
  ...COPIED,
  ...(Object.keys(PAGES) as (keyof typeof PAGES)[]),
] as const;

const isCopied = (page: string): page is (typeof COPIED)[number] =>
  (COPIED as readonly string[]).includes(page);
/** Their code is for another renderer, and so is what they say about handing over. */
const withoutCode = (text: string) =>
  text
    .replace(/^---\n[\s\S]*?\n---\n/, "")
    .replace(/\n## Deliver & verify[\s\S]*/, "")
    .replace(/```[\s\S]*?```/g, "");

/** Lines about commands, accounts, and an editor that the model does not have here. */
const NOT_HERE =
  /npx |remotion|useCurrentFrame|references\/|heygen|\bstudio\b|gsap|catalog|registry|sub-composition|snapshot|\/hyperframes|SPEC\.md|data-motion|data-automation|data-playback|\.motion\.json/i;

export async function guidePage(
  services: Pick<Services, "config" | "log">,
  page?: (typeof GUIDES)[number],
  waiting?: Waiting,
): Promise<string> {
  const ours = (name: string) =>
    readFile(new URL(`../../films/guide/${name}.md`, import.meta.url), "utf8");
  if (!page) return (await ours("film")).replace("{direction}", direction());
  if (page === "3d" || page === "living") return ours(page);
  if (isCopied(page)) return inOurWords(withoutCode(await ours(`copied/${page}`)));
  return inOurWords(await imageFile(services, PAGES[page], waiting));
}

/** A model has the same first idea for everybody. So chance gives each new film a direction. */
const DIRECTIONS = {
  "Made of": [
    "living skin and flesh, very near, as a nature film sees it",
    "clay that somebody formed by hand, with finger marks",
    "glass and jelly that light shines through",
    "paper in many deep layers, cut and folded, with real shadows",
    "ink and water colours on wet paper, with edges that bleed",
    "wood, brass, and thread, like an old machine that works",
    "wool and velvet, stitched",
    "a night world in which only living things shine",
    "carved stone and enamel, worn by time",
    "bold shapes with grain and a thick brush",
  ],
  "Colours and light": [
    "low warm sun from the side, long shadows",
    "nearly one colour, and one small bright stranger",
    "pale, airy, and full of light",
    "deep dark, with one lamp that moves",
    "cold world, warm hero",
    "warm world, cold hero",
    "two strong colours that fight, and nothing else",
    "mist, in which things come and go",
  ],
  "Way of telling": [
    "one journey without a stop, from far outside to deep inside",
    "one small thing is followed through the whole film",
    "a race against something",
    "what everybody believes is shown first, and then breaks",
    "a comparison with something from the viewer's own day",
    "backwards: the end comes first, and then how it got there",
    "something goes wrong, then worse, until one thing helps",
    "a riddle, whose answer was in the first picture",
  ],
};
export const direction = () =>
  Object.entries(DIRECTIONS)
    .map(([name, all]) => `- ${name}: ${all[Math.floor(Math.random() * all.length)]}`)
    .join("\n");

/** The skills name eases as another package does. These are the same ones in anime.js. */
export const inOurWords = (text: string) =>
  text
    .split("\n")
    .filter((line) => !NOT_HERE.test(line))
    .join("\n")
    .replace(/\bpower(\d)\.(in|out|inOut)\b/g, (_, power, way) => `${way}(${Number(power) + 1})`)
    .replace(/\b(expo|sine|circ|back|elastic)\.(inOut|in|out)\b/g, (_, name, way) => {
      return `${way}${name[0].toUpperCase()}${name.slice(1)}`;
    });
