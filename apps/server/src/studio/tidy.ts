import { drawnFigures, plain } from "./facts.ts";
import { figuresIn, overlap, SCALES } from "./numbers.ts";

type Content = Record<string, unknown>;
interface Item {
  label?: unknown;
  value?: unknown;
}

const ABOUT = "(?:(?:about|around|nearly|almost|roughly|approximately)\\s*)?";
/** "Paid in: about $", with what stands before the figure. */
const NAMED = new RegExp(`^(.*[^\\s:,(])\\s*[:,(]\\s*${ABOUT}\\p{Sc}?\\s*$`, "iu");
const FIRST = new RegExp(`^${ABOUT}\\p{Sc}\\s*$`, "iu");

/**
 * "Paid in: $12,000" is "Paid in" beside a value of 12000: the figure is drawn from the value. Only a
 * figure that stands apart from the words goes. "Under 2%" and "Cats: 15 hours" say more than the value.
 */
export function labelWithoutValue(label: string, value: number, language: string): string {
  const own = figuresIn(label, language).find(
    (f) => overlap(f.values, [value]) && (f.units.length > 0 || value >= 1000),
  );
  // "40 years: about" is what is left when a model took the figure out itself.
  const at = own ? label.indexOf(own.text) : label.length;
  if (at < 0) return label;
  const before = label.slice(0, at);
  const after = label.slice(at + (own?.text.length ?? 0));
  if (/^\s*[\p{Sc}%]?\s*\)?$/u.test(after)) return before.match(NAMED)?.[1] ?? label;
  const rest = FIRST.test(before) && after.match(/^\s+of\s+(.+)$/)?.[1];
  return rest ? rest[0]!.toUpperCase() + rest.slice(1) : label;
}

/** Hours with minutes, and minutes with seconds, after the first of the two figures. */
const TIMES = [
  {
    all: /^\s*(?:hours?|hrs?|h)\b[\s,]*(?:and\s+)?(\d{1,2})\s*(?:minutes?|mins?)\b[\s:,]*(.+)$/i,
    units: ["h", "min"],
  },
  {
    all: /^\s*(?:minutes?|mins?)\b[\s,]*(?:and\s+)?(\d{1,2})\s*(?:seconds?|secs?|s)\b[\s:,]*(.+)$/i,
    units: ["min", "s"],
  },
];

/** "12 hours 25" above "minutes to the next tide" is one time: "12 h 25 min" above "to the next tide". */
function wholeTime(content: Content): Content {
  const { value, from, suffix = "", label } = content;
  // It counts up, and "3 h 25 min" is a time that nobody said.
  if (from !== undefined) return content;
  if (typeof value !== "number" || typeof suffix !== "string" || typeof label !== "string")
    return content;
  for (const { all, units } of TIMES) {
    const [, second, rest] = `${suffix} ${label}`.match(all) ?? [];
    if (rest) return { ...content, suffix: ` ${units[0]} ${second} ${units[1]}`, label: rest };
  }
  return content;
}

/** Puts right what models often get wrong and code can mend, so that nobody is asked again. */
export function tidy(content: Content, cast: string[], language: string): Content {
  const entries = Object.entries(content).map(([field, items]) => {
    if (!Array.isArray(items)) return [field, items];
    return [
      field,
      items.map((item: Item) => {
        if (typeof item?.label !== "string" || typeof item.value !== "number") return item;
        return {
          ...item,
          label: labelWithoutValue(item.label, item.value, language),
        };
      }),
    ];
  });
  return inCastOrder(wholeTime(Object.fromEntries(entries)), cast);
}

const SCALE = String.raw`(thousand|million|billion|trillion|lakh|crore)s?\b`;
const WRITTEN = new RegExp(String.raw`\b${SCALE}`, "i");
/** "Cost, in millions", "Cost (in millions)", and "Savings in thousands of dollars". */
const NOTED = new RegExp(String.raw`\bin ${SCALE}`, "i");
const NOTED_OF = new RegExp(String.raw`\b(in) ${SCALE} of\b`, "i");
const NOTED_APART = new RegExp(String.raw`\s*\(in ${SCALE}\)|,?\s*\bin ${SCALE}`, "i");
const LARGE = ["million", "billion", "trillion", "lakh", "crore"];

/**
 * A figure stands on screen in the size in which it is said. "$24" under "Savings, in thousands" becomes
 * "$24,000", and "$1.5" becomes "$1.5 million". Nothing changes unless every figure is then one that was said.
 */
export function inSaidSize(content: Content, said: string, language: string): Content {
  // A unit is there already, and " Cr" or " mn" can be a size.
  if (/\p{L}/u.test(String(content.suffix ?? ""))) return content;
  const shown = drawnFigures(content).filter((f) => f.values[0] !== 0);
  // One that has its size beside it is right already: "1.5 million".
  if (!shown.length || shown.some((f) => f.values[0] !== f.bare[0])) return content;
  const values = shown.map((f) => f.bare[0]!);
  const spoken = figuresIn(said, language);
  const isSaid = (n: number) => spoken.some((f) => overlap(f.values, [n]));
  const saidWith = (word: string) =>
    values.every((n) =>
      spoken.some((f) => overlap(f.bare, [n]) && overlap(f.values, [n * SCALES[word]!])),
    );
  const noted = Object.values(content)
    .map((text) => typeof text === "string" && text.match(NOTED)?.[1]?.toLowerCase())
    .find(Boolean);
  // "Population (billions)" says its size, and a size beside the figure would say it twice.
  if (!noted && WRITTEN.test(JSON.stringify(content))) return content;
  const word = noted || (!values.some(isSaid) && LARGE.find(saidWith));
  if (!word) return content;

  const texts = Object.entries(content).map(([field, text]) => [
    field,
    typeof text === "string" ? text.replace(NOTED_OF, "$1").replace(NOTED_APART, "") : text,
  ]);
  if (texts.some(([, text]) => text === "")) return content;
  const plainly = Object.fromEntries(texts);
  // A chart has no room for " trillion", and writes it short by itself.
  const fits = LARGE.includes(word) && word.length <= 7 && !content.suffix;
  if (fits && saidWith(word)) return { ...plainly, suffix: ` ${word}` };
  const size = SCALES[word]!;
  if (!values.every((n) => isSaid(n * size))) return content;
  const inFull = (name: string, value: unknown) =>
    typeof value === "number" && /^(value|from|full|y2?)$/.test(name) ? value * size : value;
  return JSON.parse(JSON.stringify({ ...plainly, decimals: undefined }, inFull));
}

interface Talk {
  people: { name?: string; look?: string }[];
  lines: { by?: number }[];
}

/** Two people stand on the same sides in every scene, whoever speaks first. */
function inCastOrder(content: Content, cast: string[]): Content {
  const { people, lines } = content as Partial<Talk>;
  if (!Array.isArray(people) || people.length !== 2 || !Array.isArray(lines)) return content;
  const [first, second] = people.map(({ name = "", look = "" }) =>
    cast.findIndex((one) => {
      const words = plain(`${name} ${look}`).split(" ");
      return words.includes(plain(one).split(" ")[0]!);
    }),
  );
  if (first! < 0 || second! < 0 || first! <= second!) return content;
  return {
    ...content,
    people: people.toReversed(),
    lines: lines.map((line) => ({ ...line, by: line.by ? 0 : 1 })),
  };
}
