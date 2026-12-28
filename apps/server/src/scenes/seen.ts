import { createHash } from "node:crypto";
import { plain } from "@picassio/core";
import {
  type FilmInput,
  type FilmPlan,
  FPS,
  type PlannedDeed,
  type PlannedShot,
} from "@picassio/scenes";
import { z } from "zod";

/** What the assistant says that it sees in the frames of a shot. */
export const Answer = z.strictObject({
  shot: z.string().max(31),
  sees: z.string().max(300).describe("What happens in its frames, in your own words"),
  tells: z
    .enum(["yes", "partly", "no"])
    .describe("Would somebody without sound know the sentence?"),
  fix: z.string().max(300).optional().describe("Unless yes: what has to change"),
});
export type Answer = z.infer<typeof Answer>;

/** What is known of a shot that was looked at. */
export interface SeenShot {
  /** What it was drawn from. When that changes, nobody has seen the shot. */
  look: string;
  /** Why it is too dark to see. */
  dark?: string;
  sees?: string;
  tells?: Answer["tells"];
  fix?: string;
  /** How many times it was looked at and did not tell its sentence. */
  bad?: number;
  /** How many times in a row it was written and could not be filmed as it is. */
  wrong?: number;
}
export type SeenShots = Record<string, SeenShot>;

/** Under this name, which no shot can have: the assistant heard once that the film is told too slowly. */
export const PACE_TOLD = "*";
/** And under this one: the last film had a fault that the assistant was asked to repair. */
export const FILM_REPAIRED = "+";
/** A shot that still fails after this many repairs is filmed, and the user is told. */
export const REPAIRS = 2;

/** Words that are spoken during a shot, with the sentence that they belong to. */
export interface Heard {
  who: string;
  before: string;
  here: string;
  after: string;
}

/** What somebody hears during each shot. A sentence can go on over several of them. */
export function heardIn({ shots, sound }: FilmPlan): Heard[][] {
  const lines = sound.lines.map((line) => ({ who: line.who, words: timed(line) }));
  return shots.map(({ from, frames }) => {
    const [start, end] = [from / FPS, (from + frames) / FPS];
    return lines.flatMap(({ who, words }): Heard[] => {
      const isHere = ({ from: a, to: b }: Word) => (a + b) / 2 >= start && (a + b) / 2 < end;
      const first = words.findIndex(isHere);
      if (first < 0) return [];
      const last = words.findLastIndex(isHere);
      let [a, b] = [first, last];
      while (a > 0 && !endsSentence(words[a - 1]!.text)) a--;
      while (b < words.length - 1 && !endsSentence(words[b]!.text)) b++;
      const text = (i: number, j: number) =>
        words
          .slice(i, j)
          .map((word) => word.text)
          .join(" ");
      const here = text(first, last + 1);
      return [{ who, before: text(a, first), here, after: text(last + 1, b + 1) }];
    });
  });
}

interface Word {
  text: string;
  from: number;
  to: number;
}
const endsSentence = (word: string) => /[.!?…।。！？]["'”’)」』]*$/.test(word);

/** The words of a line at their times in the film, shared out by their length where nobody timed them. */
export function timed(line: FilmPlan["sound"]["lines"][number] & { words?: Word[] }): Word[] {
  if (line.words) return line.words;
  const words = line.text.trim().split(/\s+/);
  const sizes = words.map((word) => word.length + 2 + (/[.,!?…:;]$/.test(word) ? 3 : 0));
  const all = sizes.reduce((a, b) => a + b, 0);
  let at = line.from;
  return words.map((text, i) => {
    const from = at;
    at += (line.seconds * sizes[i]!) / all;
    return { text, from, to: at };
  });
}

/** Whoever speaks, and in brackets what of the sentence is said in this shot. */
export const heardText = (heard: Heard[]) =>
  heard
    .map(({ who, before, here, after }) => {
      const part = before || after ? `${before} [${here}] ${after}`.trim() : here;
      return `${who}: "${part}"`;
    })
    .join(" ") || "(nobody speaks)";

/** What people do beside the thing that a shot is about. */
const ASIDE = [
  ...["look", "turn", "blink", "stare", "nod", "shiver", "feel", "glow", "flicker"],
  ...["light", "dark", "walk", "run"],
];

/**
 * Three frames that tell whether something happens: before, at the moment of contact, and after. That
 * moment is the largest thing that is done, or a hit, or else the middle.
 */
export function momentsOf({ frames, does, hits, camera }: PlannedShot): [number, number, number] {
  const main = [does.filter((d) => !ASIDE.includes(d.do)), does]
    .map((some) => some.find((d) => d.who === camera.on) ?? some[0])
    .find(Boolean);
  const at = main ? contactOf(main) : hits[0];
  const last = frames - 1;
  const contact = Math.min(last - 1, Math.max(1, Math.round((at ?? last / 2 / FPS) * FPS)));
  return [
    Math.floor(contact * 0.4),
    contact,
    Math.min(last, contact + Math.ceil((last - contact) * 0.6)),
  ];
}
/** When a deed touches what it is done to. Without word of that, its middle. */
const contactOf = (deed: PlannedDeed & { contact?: number }) =>
  deed.contact ?? deed.at + deed.for / 2;

/** What the pictures of a shot depend on, to know whether somebody saw them since the last change. */
export function lookOf(film: FilmInput, plan: FilmPlan, i: number, heard: Heard[]): string {
  const { id, before, place } = plan.shots[i]!;
  const { sounds, says, ...shot } = film.shots.find((one) => one.id === id)!;
  // Of the sounds only the large words are seen.
  const words = sounds?.filter(({ word }) => word).map(({ word, at, on }) => [word, at, on]);
  const said = says?.map(({ who, text, at, unseen }) => [who, text, at, unseen]);
  const shown = JSON.stringify([
    film.places[shot.place],
    shot,
    said,
    ...(words?.length ? words : []),
  ]);
  // Somebody else's new hat does not change this shot.
  const there = Object.entries(film.cast).filter(([who]) => shown.includes(`"${who}"`));
  // A sentence that was not written for this shot alone can change without it. Where it is cut moves a
  // little once there are voices, unless the shot begins on a word.
  const cut = "on" in shot ? "|" : " ";
  const told = said?.length
    ? []
    : heard.map((h) => [h.who, [h.before, h.here, h.after].filter(Boolean).join(cut)]);
  return (
    createHash("sha256")
      // An earlier shot can change this one: who holds what, what is open, and where things stand.
      .update(JSON.stringify([shown, there, told, plan.shape, before, place.props]))
      .digest("hex")
      .slice(0, 24)
  );
}

/** A shot that was just looked at. What was said about the same picture stays true. */
export const looked = (
  old: SeenShot | undefined,
  look: string,
  dark: string | undefined,
): SeenShot => ({
  ...(old?.look === look ? old : { bad: old?.bad ?? 0, wrong: old?.wrong }),
  look,
  dark,
});

export interface ShotToSee {
  id: string;
  /** What it is drawn from now. */
  look: string;
  heard: Heard[];
}

/** Keeps what was answered about shots as they are now. `problems` say which answers do not count. */
export function answered(seen: SeenShots, shots: ShotToSee[], answers: Answer[]) {
  const all = { ...seen };
  const problems: string[] = [];
  // Also what was said in another call.
  const same = new Map(
    shots.flatMap(({ id, look }) => {
      const { look: then, sees } = seen[id] ?? {};
      return sees && then === look ? [[named(sees, shots), id] as const] : [];
    }),
  );
  for (const { shot: id, sees, tells, fix } of answers) {
    const shot = shots.find((one) => one.id === id);
    const old = all[id];
    const wrong = () => {
      if (!shot) return "there is no such shot.";
      if (old?.look !== shot.look) return "it changed since you saw it. Look at it again.";
      if (sees.trim().length < 8 || repeats(sees, shot.heard))
        return "say what is in its frames, not what is said.";
      if (named(sees, shots).split(" ").length < 2)
        return "name who and what is in its frames, and what they do.";
      const other = same.get(named(sees, shots));
      if (other && other !== id) return `you said the same of ${other}. Say what is in this one.`;
      if (tells !== "yes" && !fix) return "say in fix what has to change.";
      if (old.tells === "no" && tells !== "no")
        return "you saw that it does not tell its sentence, and it has not changed since.";
      return "";
    };
    const problem = wrong();
    if (problem) {
      problems.push(`shot ${id}: ${problem}`);
      continue;
    }
    same.set(named(sees, shots), id);
    const isNew = tells === "no" && old!.tells !== "no";
    all[id] = { ...old!, sees, tells, fix, bad: (old!.bad ?? 0) + (isNew ? 1 : 0) };
  }
  return { seen: all, problems };
}

const SAYS_NOTHING = new Set(
  `a an the this that these it its is are was were be been has have shot picture frame frames image
  scene shows show shown showing sees see seen visible clear clearly very quite really indeed well good
  nice fine great perfect perfectly right correct correctly exactly sentence line story moment action
  words said says spoken what which everything all as asked planned wanted expected intended tells tell
  told told and in of on with for to from by at viewer understands understand works work looks look
  matches match fits fit three before after here there content readable understandable okay ok yes`.split(
    /\s+/,
  ),
);
/** What an answer names, without the words that fit every picture and the names of the shots. */
const named = (sees: string, shots: ShotToSee[]) =>
  words(sees)
    .filter((word) => !SAYS_NOTHING.has(word) && !shots.some(({ id }) => plain(id) === word))
    .join(" ");

const words = (text: string) => text.split(/\s+/).map(plain).filter(Boolean);
/** Whether an answer only says the spoken words again. */
function repeats(sees: string, heard: Heard[]) {
  const said = new Set(heard.flatMap((h) => words(`${h.before} ${h.here} ${h.after}`)));
  return words(sees).every((word) => said.has(word));
}

/** Which shots to look at next: first those that nobody saw, then those without an answer. */
export function toLookAt(seen: SeenShots, shots: ShotToSee[], asked?: string[]): number[] {
  const { unseen, unanswered } = standing(seen, shots);
  const ids = shots.map(({ id }) => id);
  const open = [...unseen, ...unanswered];
  const wanted = asked ?? (open.length ? open : ids);
  return [...new Set([...open, ...ids])]
    .filter((id) => wanted.includes(id))
    .map((id) => ids.indexOf(id));
}

/** What still has to be done about the shots of a film, by their ids. */
export function standing(seen: SeenShots, shots: ShotToSee[]) {
  const is = (test: (one: SeenShot) => boolean) =>
    shots.filter(({ id, look }) => seen[id]?.look === look && test(seen[id]!)).map(({ id }) => id);
  return {
    unseen: shots.filter(({ id, look }) => seen[id]?.look !== look).map(({ id }) => id),
    dark: is((one) => !!one.dark),
    unanswered: is((one) => !one.tells),
    /** They do not tell their sentence, and can still be repaired. */
    toRepair: is((one) => one.tells === "no" && one.bad! <= REPAIRS),
    /** The user hears of these. */
    weak: is((one) => one.tells === "no" && one.bad! > REPAIRS),
    partly: is((one) => one.tells === "partly"),
  };
}
