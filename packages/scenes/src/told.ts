import type { FilmPlan, PlannedShot } from "./plan.ts";
import { FPS } from "./plan.ts";
import { PROPS } from "./ready.ts";
import { plainWord } from "./words.ts";

/** What the words promise and the pictures have to keep. */

/** Ready places have doors, trees, and tables of their own, which no scene can name. */
const ALSO = ["cake", "chest", "crate", "pumpkin", "ball", "gravestone", "robot", "present"];
/** Things for which a viewer looks when they are named. */
const NAMED = new Map(
  [...Object.keys(PROPS).filter((name) => PROPS[name]!.held), ...ALSO].flatMap((name) =>
    [name, `${name}s`].map((word) => [word, name === "present" ? "gift" : name] as const),
  ),
);

/** Sounds of something that hits something. */
const KNOCKS =
  /^(knock|step|rattle|tap|slam|clatter|splash|munch|thud-soft|hit-deep|crack|shatter)$/;
/** To look or to feel makes no sound. */
export const ONLY_FACE = [
  ...["blink", "stare", "look", "turn", "feel", "nod", "shake-head", "shiver"],
];

const isThere = ({ place, cast, people, does }: PlannedShot, name: string) => {
  const is = (one?: unknown) => typeof one === "string" && one.split("/").at(-1)!.includes(name);
  return (
    place.props.some((prop) => prop.prop === name || is(prop.id)) ||
    Object.keys(cast).some((id) => is(id) || is(people[id]?.holds)) ||
    does.some((deed) => is(deed.thing) || is(deed.to))
  );
};

export function checkTold({ shots, sound }: Pick<FilmPlan, "shots" | "sound">): string[] {
  const found = new Set<string>();
  const shotAt = (time: number) => shots.findLast((one) => one.from / FPS <= time + 0.5 / FPS);
  for (const { text, from, to } of sound.lines.flatMap((line) => line.words)) {
    const shot = shotAt((from + to) / 2);
    const name = NAMED.get(plainWord(text));
    if (shot && name && !isThere(shot, name))
      found.add(
        `shot ${shot.id}: "${text}" is said, and there is no ${name} in the picture. Show it there, in a hand or before them.`,
      );
  }
  for (const { sound: name, word, from } of sound.noises) {
    const shot = shotAt(from);
    if (!shot || !word || !KNOCKS.test(name)) continue;
    const at = from - shot.from / FPS;
    const isMade = shot.does.some(
      (d) => !ONLY_FACE.includes(d.do) && at > d.at - 0.3 && at < d.at + d.for + 0.6,
    );
    if (!isMade)
      found.add(
        `shot ${shot.id}: ${word} is heard, and what makes it is not in this shot. Show the deed, the thing, and the word in one picture.`,
      );
  }
  const last = shots.at(-1);
  if (last && shots.length > 3 && last.does.every((d) => ONLY_FACE.includes(d.do)))
    found.add(
      `shot ${last.id}: it is the last picture, and somebody only waits in it. Let them do what shows how it ended: who won, or what is different now.`,
    );
  return [...found];
}
