import { type Figure, figuresIn, overlap, sameUnit } from "../studio/numbers.ts";
import { countWords, spokenWords, WORDS_PER_MINUTE } from "../studio/plan.ts";
import { GUIDES, type Guide, type Kind } from "./index.ts";
import { CLAIMS, EMPTY_OPENING, LEANING, POINTING, WORN } from "./worn.ts";

export interface Words {
  /** What is said, in order. */
  said: string[];
  /** What stands on the picture, in order, without captions. */
  shown: string[];
  /** How long the video has to be. */
  seconds?: number;
}

export interface Known {
  /** Everything that the user wrote, and what their files and pictures say. */
  given: string;
  /** What is said in the recording, if there is one. */
  transcript?: string;
}

/** Counting this far is not a claim, unless it counts something such as money or hours. */
const HARMLESS = 12;
/** "Half a bowl" is no figure. */
const PART = /^(half|quarter|thirds?|quarters?|fifths?)$/i;
/** The part of the wanted words that may be missing or too much. */
const LEEWAY = 0.1;
/** So many sentences of so few words one after the other sound like a drum. */
const CHOPPY = { sentences: 4, words: 4 };

/** So many words may be cut out of any sentence, however short it is. */
const CUT_OUT = 6;

/** What is wrong with the words of a video, as far as it can be counted. Each line says what to change. */
export function checkWords(kind: Kind, { said, shown, seconds }: Words, known: Known): string[] {
  const { limits }: Guide = GUIDES[kind];
  const sentences = said.flatMap(sentencesOf);
  const all = [...sentences, ...shown.map((text) => text.trim()).filter(Boolean)];
  const found: string[] = [];
  const say = (wrong: unknown, what: string) => wrong && found.push(what);

  const first = sentences[0] ?? all[0];
  if (!first) return ["There are no words yet. Give them in said and shown."];
  const isGiven = (part: string) => plain(known.given).includes(plain(part));
  const empty = first.match(EMPTY_OPENING)?.[0];
  say(
    empty && (limits.spoken || !isGiven(first)),
    `It opens with "${empty}", before anything has happened. Begin with the sentence that comes after that.`,
  );
  say(
    countWords(first) > (sentences.length ? limits.opening : limits.shown),
    `The first sentence has ${countWords(first)} words. Say it in ${sentences.length ? limits.opening : limits.shown} or fewer: "${first}"`,
  );

  if (limits.spoken) found.push(...againstRecording(sentences, known.transcript));
  else {
    const worn = WORN.map((phrase) => all.join(" ").match(phrase)?.[0].trim());
    for (const phrase of new Set(worn))
      say(
        phrase && !isGiven(phrase),
        `"${phrase}" has been in a hundred videos. Say it another way.`,
      );
    for (const text of all) {
      say(/\s[—–-]\s|—/u.test(text), `Make two sentences of this, or use a comma: "${text}"`);
    }
    for (const text of sentences.slice(1)) {
      const words = countWords(text);
      say(words > limits.sentence, `This has ${words} words. Make two sentences of it: "${text}"`);
    }
    const drum = runOf(sentences, (text) => countWords(text) <= CHOPPY.words, CHOPPY.sentences);
    say(drum, `Very short sentences follow one another from "${drum}" on. Join two of them.`);
  }

  if (limits.pace) found.push(...length(said, seconds, limits.pace));
  for (const text of shown) {
    const words = countWords(text);
    say(
      words > limits.shown,
      `This text on the picture has ${words} words. Nobody reads more than ${limits.shown} there: "${text}"`,
    );
    say(
      words > 3 && sentences.some((one) => plain(one) === plain(text)),
      `The voice says "${text}" too. Show the one word or number of it, or something the voice does not say.`,
    );
  }
  const strange = numbersNobodyGave(all, known);
  say(
    strange.length && limits.numbers === "given",
    `The user gave no ${strange.join(", no ")}. Leave it out, or ask them.`,
  );
  say(
    strange.length && limits.numbers === "told",
    `The user did not write ${strange.join(", ")}. If this is their own story, leave it out or say in your answer that you made it up.`,
  );
  if (limits.claims) {
    const claims = all.flatMap((text) => CLAIMS.map((claim) => text.match(claim)?.[0] ?? ""));
    const own = [...new Set(claims.filter((claim) => claim && !isGiven(claim)))];
    say(
      own.length,
      `The user did not say ${own.map((claim) => `"${claim}"`).join(", ")}. Somebody will ask for proof. Leave it out, or say what the user or the picture does say.`,
    );
  }
  return found;
}

/** What the writer has to be sure of, because the user did not say it and code cannot know it. */
export const numbersToCheck = ({ said, shown }: Words, known: Known) =>
  numbersNobodyGave([...said, ...shown], known);

export const secondsOf = (said: string[]) =>
  Math.round((spokenWords(said.join(" ")) * 60) / WORDS_PER_MINUTE);

function length(said: string[], seconds: number | undefined, [slow, fast]: [number, number]) {
  const words = spokenWords(said.join(" "));
  if (!seconds || !words) return [];
  const least = Math.round((seconds * slow) / 60);
  const most = Math.round((seconds * fast) / 60);
  if (words >= least * (1 - LEEWAY) && words <= most * (1 + LEEWAY)) return [];
  const change =
    words > most
      ? "Take out the weakest sentences."
      : `Make the video about ${secondsOf(said)}s long. Only if the user named the length, add a step that is needed.`;
  return [`It has ${words} spoken words, and ${seconds}s need ${least} to ${most}. ${change}`];
}

function againstRecording(sentences: string[], transcript = ""): string[] {
  const found: string[] = [];
  const recorded = plain(transcript).split(" ");
  for (const text of sentences) {
    if (transcript && !wasSaid(plain(text).split(" "), recorded))
      found.push(`Nobody says this in the recording: "${text}". Give the words as they were said.`);
  }
  const leaning = sentences[0]?.match(LEANING)?.[0];
  if (leaning)
    found.push(`It begins with "${leaning}". Cut that word off, or begin with another sentence.`);
  const pointing = sentences[0]?.match(POINTING)?.[0];
  if (pointing)
    found.push(
      `It begins with "${pointing}", and a stranger does not know who or what that is. Begin with a sentence that names it, unless the next words do.`,
    );
  const twice = sentences.find(
    (text, i) =>
      countWords(text) > 3 && sentences.findIndex((other) => plain(other) === plain(text)) !== i,
  );
  if (twice) found.push(`This is there twice: "${twice}". Keep the better one.`);
  return found;
}

/** Whether the words come in this order, close together. Some may be cut out between them, such as "um". */
function wasSaid(words: string[], recorded: string[]): boolean {
  const reach = words.length * 2 + CUT_OUT;
  return recorded.some((start, from) => {
    if (start !== words[0]) return false;
    let next = 0;
    for (let at = from; at < from + reach && next < words.length; at++)
      if (recorded[at] === words[next]) next++;
    return next === words.length;
  });
}

/** Hindi digits as others. */
const withDigits = (text: string) =>
  text.replace(/[०-९]/g, (digit) => String(digit.charCodeAt(0) - 0x966));
/** Seven digits or more on one line, however they are divided. Another number can stand beside the telephone number. */
const LONG_NUMBER = /\+?\d(?:(?:[ \t\u00a0]?[-–()][ \t\u00a0]?|[. \t\u00a0])?\d){6,}/g;
/** A telephone number with its area has so many digits. */
const WHOLE_NUMBER = 10;
const digitsOf = (number: string) => number.replace(/\D/g, "");
/** With or without +91, 0, or 1 before it. */
const withoutCountry = (digits: string) => digits.replace(/^(?:91|0|1)(?=\d{10}$)/, "");

/** All of a long number, and each row of its groups that is long enough to be a telephone number. */
function phonesIn(run: string) {
  const groups = [...run.matchAll(/\d+/g)];
  return groups.flatMap((first, from) =>
    groups
      .slice(from)
      .map((last, i) => {
        const [start, end] = [first.index, last.index + last[0].length];
        const isAll = from === 0 && i === groups.length - 1;
        return { start, end, isAll, digits: digitsOf(run.slice(start, end)) };
      })
      .filter(({ isAll, digits }) => isAll || digits.length >= WHOLE_NUMBER),
  );
}

/** The text without the telephone numbers that the user gave. */
function withoutPhones(text: string, given: string): string {
  const known = (given.match(LONG_NUMBER) ?? []).flatMap(phonesIn).map(({ digits }) => digits);
  return text.replace(LONG_NUMBER, (run) => {
    const phone = phonesIn(run).find(({ digits, isAll }) =>
      known.some(
        (one) => withoutCountry(one) === withoutCountry(digits) || (isAll && one.endsWith(digits)),
      ),
    );
    if (!phone) return run;
    const before = run.slice(0, phone.start).replace(/(?:\+\d{1,3}|(?<!\d)(?:91|0|1))?\D*$/, "");
    return `${before} ${run.slice(phone.end)}`;
  });
}

/** Figures that stand nowhere in what the user gave. */
function numbersNobodyGave(texts: string[], { given, transcript = "" }: Known): string[] {
  const all = withDigits(`${given}\n${transcript}`);
  const known = figuresIn(all);
  const everywhere = known.flatMap((figure) => figure.units);
  const isHarmless = ({ text, values, units }: Figure) =>
    PART.test(text) ||
    values.some((n) => n <= 1 || (Number.isInteger(n) && n <= HARMLESS && !units.length));
  const wasGiven = (one: Figure) =>
    known.some(
      (figure) =>
        overlap(one.values, [...figure.values, ...figure.bare]) &&
        sameUnit(one.units, figure.units, everywhere),
    );
  const strange = texts
    .flatMap((text) => figuresIn(withoutPhones(withDigits(text), all)))
    .filter((figure) => !isHarmless(figure) && !wasGiven(figure));
  return [...new Set(strange.map(({ text, units }) => [text, ...units.slice(0, 1)].join(" ")))];
}

/** The first of `count` neighbours that all are as `is` says. */
function runOf(all: string[], is: (text: string) => boolean, count: number): string | undefined {
  return all.find((_, i) => i + count <= all.length && all.slice(i, i + count).every(is));
}

/** A point inside a number or before a small letter ends nothing. */
const sentencesOf = (text: string) =>
  text
    .split(/(?<=[.!?…।]["”'’)]*)\s+(?!\p{Ll})/u)
    .map((one) => one.trim())
    .filter((one) => /[\p{L}\p{N}]/u.test(one));

const plain = (text: string) =>
  (
    text
      .toLowerCase()
      .replace(/[’']/g, "")
      .match(/[\p{L}\p{M}\p{N}]+/gu) ?? []
  ).join(" ");
