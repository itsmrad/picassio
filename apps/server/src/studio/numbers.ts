/** Reads the figures in a text, whether written "17,300", "17.300", or "seventeen thousand three hundred". */

export interface Figure {
  /** As it stands in the text. */
  text: string;
  /** Every reasonable reading: "17.300" is 17300 to some and 17.3 to others. */
  values: number[];
  /** Without its scale word: 1.5 of "1.5 million". */
  bare: number[];
  /** What it counts, such as "%" or "km". Empty when the text does not say. */
  units: string[];
}

const SMALL =
  "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(
    " ",
  );
const TENS = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
const ORDINALS: Record<string, string> = {
  ...{ first: "one", third: "three", fifth: "five", eighth: "eight", ninth: "nine" },
  twelfth: "twelve",
};
export const SCALES: Record<string, number> = {
  ...{ thousand: 1e3, k: 1e3, lakh: 1e5, lakhs: 1e5, million: 1e6, millions: 1e6, crore: 1e7 },
  ...{
    crores: 1e7,
    billion: 1e9,
    billions: 1e9,
    bn: 1e9,
    trillion: 1e12,
    trillions: 1e12,
    tn: 1e12,
  },
};
const FRACTIONS: Record<string, number> = {
  half: 1 / 2,
  third: 1 / 3,
  quarter: 1 / 4,
  fifth: 1 / 5,
};
const UNITS: [string, string][] = [
  ["%", "% percent pct percentage"],
  ["$", "$ dollar dollars usd buck bucks"],
  ["€", "€ euro euros eur"],
  ["£", "£ gbp"],
  ["₹", "₹ rupee rupees inr rs"],
  ["¥", "¥ yen yuan"],
  ["km", "km kilometer kilometers kilometre kilometres kmh kph"],
  ["mile", "mile miles mph"],
  ["m", "meter meters metre metres"],
  ["cm", "cm centimeter centimeters centimetre centimetres"],
  ["mm", "mm millimeter millimeters millimetre millimetres"],
  ["foot", "ft foot feet"],
  ["kg", "kg kilogram kilograms kilo kilos"],
  ["g", "gram grams"],
  ["ton", "ton tons tonne tonnes"],
  ["year", "year years yr yrs"],
  ["month", "month months"],
  ["week", "week weeks"],
  ["day", "day days"],
  ["hour", "hour hours hr hrs"],
  ["minute", "minute minutes min mins"],
  ["second", "second seconds sec secs"],
  ["degree", "° degree degrees"],
];
const UNIT_OF = new Map(UNITS.flatMap(([unit, names]) => names.split(" ").map((n) => [n, unit])));
export const MONEY = ["$", "€", "£", "₹", "¥"];

/** Two figures that differ only by how a computer keeps them: 8.2 * 1e9 is not quite 8200000000. */
const same = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(a), Math.abs(b));
export const overlap = (a: number[], b: number[]) => a.some((x) => b.some((y) => same(x, y)));

/** Digits with the marks inside them. A space counts only between groups of three. */
const TOKEN =
  /(?<!\d)\d{1,3}(?:[ \u00a0\u202f]\d{3})+(?![\d])(?:[.,]\d+)?|\d+(?:[.,'’]\d+)*|\p{L}+|[%°\p{Sc}]|[^\s\p{L}\d]/gu;

/** The figures that "17.300" can be. More than one list means that it is several, as in a date. */
function readDigits(written: string, language: string): number[][] {
  const digits = written.replace(/[ \u00a0\u202f'’]/g, "");
  const marks: string[] = digits.match(/[.,]/g) ?? [];
  if (!marks.length) return [[Number(digits)]];
  const last = marks.at(-1)!;
  const groups = digits.split(/[.,]/);
  const whole = Number(groups.join(""));
  const decimal = Number(`${groups.slice(0, -1).join("")}.${groups.at(-1)}`);
  if (new Set(marks).size === 2)
    return marks.indexOf(last) === marks.length - 1 ? [[decimal]] : groups.map((g) => [Number(g)]);
  // 1,000,000 and, in India, 10,00,000.
  const grouped = groups.at(-1)!.length === 3 && groups[0]!.length <= 3 && groups[0] !== "0";
  if (marks.length > 1) return grouped ? [[whole]] : groups.map((g) => [Number(g)]);
  if (!grouped) return [[decimal]];
  const english = language.startsWith("en");
  if (last === ",") return [english ? [whole] : [whole, decimal]];
  // Nobody writes a zero at the end of a decimal.
  return [!english || digits.endsWith("0") ? [whole, decimal] : [decimal]];
}

function readWord(word = ""): number | null {
  const ordinal = ORDINALS[word] ?? word.replace(/ieth$/, "y").replace(/th$/, "");
  for (const name of [word, ordinal, word.replace(/ies$/, "y")]) {
    if (SMALL.includes(name)) return SMALL.indexOf(name);
    if (TENS.includes(name)) return (TENS.indexOf(name) + 2) * 10;
  }
  return null;
}

/** Reads "two hundred and fifty thousand" from `from` on. `next` is the first word after it. */
function readWords(words: string[], from: number): { values: number[]; next: number } | null {
  let at = from;
  let total = 0;
  let group: number | null = null;
  let limit = Number.POSITIVE_INFINITY;
  let before = "";
  const earlier: number[] = [];
  const isScale = (word = "") => word === "hundred" || word in SCALES;
  if (/^an?$/.test(words[at]!) && isScale(words[at + 1])) {
    group = 1;
    at++;
  }
  for (; at < words.length; at++) {
    const word = words[at]!;
    const value = readWord(word);
    const scaled = before === "hundred" || before === "scale";
    if (value !== null) {
      if (group === null) group = value;
      else if (before === "tens" && value > 0 && value < 10) group += value;
      else if (before === "hundred" && value < 100) group += value;
      else break;
      before = value >= 20 ? "tens" : "ones";
    } else if (word === "hundred" && group !== null && group > 0 && group < 100) {
      group *= 100;
      before = "hundred";
    } else if (word in SCALES && group !== null && SCALES[word]! < limit) {
      limit = SCALES[word]!;
      total += group * limit;
      group = null;
      before = "scale";
    } else if (word === "and" && /^an?$/.test(words[at + 1] ?? "") && group !== null) {
      const part = FRACTIONS[words[at + 2] ?? ""];
      if (!part) break;
      group += part;
      at += 2;
    } else if (word === "point" && group !== null) {
      let digits = "";
      for (; (readWord(words[at + 1]) ?? 10) < 10; at++) digits += readWord(words[at + 1]);
      if (!digits) break;
      group += Number(`0.${digits}`);
    } else if (word === "and" && scaled && readWord(words[at + 1]) !== null) {
      // "Between two hundred and three hundred" are two figures.
      const after = words[readWord(words[at + 2]) === null ? at + 2 : at + 3] ?? "";
      if (before === "hundred" ? after === "hundred" : SCALES[after]! >= limit) break;
    } else if (word === "," && before === "scale" && readWord(words[at + 1]) !== null) {
      earlier.push(total);
    } else break;
  }
  const value = total + (group ?? 0);
  return at > from && before ? { values: [value, ...earlier], next: at } : null;
}

const unitAt = (words: string[], at: number) =>
  UNIT_OF.get(words[at] === "per" && words[at + 1] === "cent" ? "%" : (words[at] ?? ""));

/** Every figure in a text. Words are read in English, and digits as `language` writes them. */
export function figuresIn(text: string, language = "en"): Figure[] {
  const tokens = text.replace(/(?<=[\p{L}\d])[-‐‑](?=\p{L})/gu, " ").match(TOKEN) ?? [];
  const words = tokens.map((t) => t.toLowerCase());
  const found: (Figure & { from: number; next: number; scale: number })[] = [];
  const add = (from: number, next: number, values: number[], bare: number[], scale = 1) => {
    const near = [unitAt(words, from - 1), unitAt(words, words[next] === "us" ? next + 1 : next)];
    // Only money stands in front: "$5" and "Rs 5", and not the year of "last year 5 people".
    const units = [MONEY.includes(near[0] ?? "") ? near[0] : undefined, near[1]];
    found.push({
      ...{ from, next, values, bare, scale, text: tokens.slice(from, next).join(" ") },
      units: units.filter((u) => u !== undefined),
    });
  };
  for (let at = 0; at < words.length; ) {
    const word = words[at]!;
    if (/^\d/.test(word)) {
      const lists = readDigits(word, language);
      const mark = tokens[at + 1] ?? "";
      // A small "m" can be a million or a meter.
      const letter = { M: 1e6, m: 1e6, B: 1e9, T: 1e12 }[mark];
      const scale = letter ?? SCALES[words[at + 1] ?? ""] ?? (mark === "hundred" ? 100 : 1);
      const next = at + (scale > 1 ? 2 : 1);
      for (const list of lists) {
        const values = list.map((n) => n * scale);
        add(at, next, mark === "m" ? [...values, ...list] : values, list, scale);
      }
      at = next;
      continue;
    }
    // "The third" is a place in a row, and "a third" is a part.
    const isPart = /^(half|quarter)$/.test(word) || /^(a|one)$/.test(words[at - 1] ?? "");
    const part = isPart ? FRACTIONS[word] : undefined;
    const scaleAt = [at + 2, at + 3].find((i) => (words[i] ?? "") in SCALES);
    const many = word.endsWith("s") ? FRACTIONS[word.slice(0, -1)] : undefined;
    const last = found.at(-1);
    if (part && scaleAt && /^(an?|of)$/.test(words[at + 1]!)) {
      // "Half a million", "a quarter of a million".
      add(at, scaleAt + 1, [part * SCALES[words[scaleAt]!]!], []);
      at = scaleAt + 1;
      continue;
    }
    if (part || many) {
      // "Half" and "two thirds" can be drawn as a percentage.
      const times = last?.next === at && last.values[0]! < 10 ? last.values[0]! : 1;
      const share = 100 * times * (part ?? many)!;
      add(at, at + 1, [share, Math.round(share), Math.floor(share)], []);
      found.at(-1)!.units.push("%");
    }
    const read = readWords(words, at);
    if (!read) {
      if (word === "dozen") add(at, at + 1, [12 * (last?.next === at ? last.values[0]! : 1)], []);
      at++;
      continue;
    }
    // A chart may show 50 with "million" as its unit.
    const end = SCALES[words[read.next - 1]!] ?? 1;
    add(at, read.next, read.values, end > 1 ? [read.values[0]! / end] : read.values, end);
    at = read.next;
  }
  for (const [i, figure] of found.entries()) {
    const after = found[i + 1];
    if (!after) break;
    const [one, two] = [figure.values[0]!, after.values[0]!];
    const between = words.slice(figure.next, after.from).join(" ");
    // "Nineteen ninety-five" is a year.
    if (!between && one >= 10 && one <= 20 && two >= 10 && two < 100 && !/\d/.test(figure.text))
      figure.values.push(one * 100 + two);
    // "One in four" is 25%.
    if (/^(in|out of)( every)?$/.test(between) && one < two && two <= 100) {
      const share = (100 * one) / two;
      after.values.push(share, Math.round(share));
      after.units.push("%");
    }
    // "Needs take 50 percent, wants 30, and savings 20." In "7%, and 40 trees fell" the 40 is of trees.
    const listed = /^(% |percent |per cent )?(,|and)( |$)[^.!?;]*$/.test(between);
    const bareEnd = !after.units.length && /^(,|and|[.!?;])?$/.test(words[after.next] ?? "");
    if (listed && bareEnd && two <= 100 && figure.units.includes("%")) after.units.push("%");
    // In "7 to 9 percent" and "two or three million", the first is one of them too.
    if (/^(to|and|or|-|–|,)$/.test(between)) {
      figure.units.push(...after.units);
      if (figure.scale === 1 && after.scale > 1) figure.values.push(one * after.scale);
    }
  }
  return found.map(({ text, values, bare, units }) => ({ text, values, bare, units }));
}

/** Whether what is shown with one unit can be what was said with another. */
export function sameUnit(shown: string[], said: string[], everywhere: string[]): boolean {
  if (!shown.length || shown.some((unit) => said.includes(unit))) return true;
  if (said.length) return false;
  // "You paid in 12,000" is about dollars when the rest of the script is.
  if (shown.some((unit) => MONEY.includes(unit)))
    return (
      shown.some((unit) => everywhere.includes(unit)) || !everywhere.some((u) => MONEY.includes(u))
    );
  return !shown.includes("%");
}
