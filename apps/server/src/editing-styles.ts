import { readdirSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";

/**
 * Ways of editing that the model reads only when somebody wants one: each is a folder with SKILL.md, whose
 * description it is chosen by, and details.md with every number. A new folder is a new style.
 */
const FOLDER = new URL("../editing-styles/", import.meta.url);

export const STYLES = Object.fromEntries(
  readdirSync(FOLDER).map((name) => [name, aboutOf(name)]),
) as Record<string, string>;
export const STYLE_NAMES = Object.keys(STYLES) as [string, ...string[]];

function aboutOf(name: string) {
  const about = /^description: (.+)$/m.exec(
    readFileSync(new URL(`${name}/SKILL.md`, FOLDER), "utf8"),
  );
  if (!about) throw new Error(`${name}/SKILL.md has no description`);
  return about[1]!;
}

/** True for each style, so it stands here once. */
const ALWAYS = `FOR EVERY STYLE
- A style is a way of editing: order, length of shots, movement, sound. Ground, colours, letters, and shapes are not in it. Choose them anew, from the subject and from what this person likes, so that two people with the same wish get two different films.
- Never the person behind a style: not their name, face, voice, logo, catchphrase, or clips. Tell the user in one sentence what you make, by the plain name of the style, with their own face, voice, and words.
- Somebody always speaks. The user's own clip keeps their voice. A film in which nobody is seen speaking has a voice-over in one voice, line by line, in the manner that this style names. If no voice can be made now, tell the user in one line what they need for one.
- Give the film its sound: a bed, a sound for each deed that is seen, and silence where the style wants it, everything below the voice.
- Only facts, numbers, names, and quotes that the user gave, that stand in a source you read, or that you are sure of. A style that needs a source gets a real one, or a drawing without a claim.
- What the user asked for wins over the style, and the style wins over film_guide and script where they say something else about order, pace, or look. Their rules on facts, on where things may be, on captions, and on looking before filming always hold.
- Times are for the length they stand beside. For another length keep the order and the length of a shot, and take fewer or more parts.`;

export async function styleText(name: string, details = false) {
  const text = await readFile(
    new URL(`${name}/${details ? "details" : "SKILL"}.md`, FOLDER),
    "utf8",
  );
  if (details) return text;
  return `${text.replace(/^---\n[\s\S]*?\n---\n/, "").trim()}\n\n${ALWAYS}`;
}
