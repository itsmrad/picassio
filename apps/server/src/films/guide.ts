import { readFile } from "node:fs/promises";
import type { Services } from "../services.ts";
import { imageFile } from "./locked.ts";

/** Pages of ours, and pages of the skills that come with HyperFrames, in the version that films. */
const SKILLS = "node_modules/hyperframes/dist/skills/hyperframes/references";
const PAGES = {
  octopus: "world/figures/octopus.js",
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
const OURS = ["3d", "figures"] as const;
export const GUIDES = [
  ...OURS,
  ...COPIED,
  ...(Object.keys(PAGES) as (keyof typeof PAGES)[]),
] as const;

const isOneOf = <T extends string>(pages: readonly T[], page: string): page is T =>
  (pages as readonly string[]).includes(page);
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
): Promise<string> {
  const ours = (name: string) =>
    readFile(new URL(`../../films/guide/${name}.md`, import.meta.url), "utf8");
  if (!page || isOneOf(OURS, page)) return ours(page ?? "film");
  if (isOneOf(COPIED, page)) return inOurWords(withoutCode(await ours(`copied/${page}`)));
  const text = await imageFile(services, PAGES[page]);
  return page === "octopus" ? text : inOurWords(text);
}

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
