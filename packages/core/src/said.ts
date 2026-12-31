import { digitsInWords, inWords, placeInWords, type SaidIn, yearInWords } from "./number-words.ts";
import * as w from "./said-words.ts";
import type { TranscriptWord } from "./speech.ts";

/**
 * A text as a voice should say it, while captions keep it as it is written: "₹1,499" is one written
 * word and five spoken ones. `asSaid` gives the text for the voice, and `asWritten` turns the times
 * of the spoken words back into times of the written ones.
 */

export interface Said {
  /** What to send to the voice. */
  text: string;
  /** Which spoken words belong to which written ones. "₹5 lakh" are two and become three. */
  parts: { written: string[]; spoken: string[] }[];
}

/** A place in the text that is said in another way. */
interface Change {
  from: number;
  to: number;
  said: string;
}
type Read = { to: number; said: string };

const AMOUNT = /\d{1,3}(?:,\d{2,3})*,\d{3}(?:\.\d+)?(?![\d,]*\d)|\d+(?:\.\d+)?/y;
const NO_LETTER = /(?![\p{L}\p{M}\d])/uy;
const BRACKETED = /\[[^\]]*\]/g;
const DEVANAGARI = /[\p{Script=Devanagari}]/u;
const wordsIn = (text: string) => text.split(/\s+/).filter(Boolean);

/**
 * How a text is spoken. Hindi in Latin letters is told from English by its small words. Undefined for
 * other languages, whose texts are left to the voice.
 */
export function spokenLanguage(text: string, language?: string): SaidIn | undefined {
  const code = language?.toLowerCase().split("-")[0];
  if (code && code !== "en" && code !== "hi") return undefined;
  const words = text.toLowerCase().match(/[\p{L}\p{M}]+/gu) ?? [];
  const hindi = words.filter((word) => DEVANAGARI.test(word)).length;
  if (hindi && (code === "hi" || hindi * 2 >= words.length - hindi)) return "hi";
  if (code === "hi" && !words.length) return "hi";
  const hinglish = words.filter((word) => w.HINGLISH_WORDS.has(word)).length;
  const english = words.filter((word) => w.ENGLISH_WORDS.has(word)).length;
  if (hinglish > english) return "hi-Latn";
  if (code === "hi") return english > hinglish ? "en" : "hi-Latn";
  if (code === "en" || english) return "en";
  // Only a price, a date, or a few capitals: there is nothing that another language would say.
  const isBare = !/\p{L}/u.test(text.replace(/[A-Z]{2,}|Rs/g, "").replace(BRACKETED, ""));
  return isBare ? "en" : undefined;
}

/** The text as it is spoken. What it does not know stays as it is. */
export function asSaid(written: string, language?: string): Said {
  const spoken = spokenLanguage(written, language);
  const changes = spoken ? changesIn(written, spoken) : emojiIn(written);
  return joinParts(written, changes);
}

const EMOJI =
  /(?:(?:(?![©®™])\p{Extended_Pictographic}|\p{Regional_Indicator}|\p{Emoji_Modifier}|[\u{e0020}-\u{e007f}])(?:\ufe0e|\ufe0f|\u200d|\u20e3)*)+|(?<=\d)\ufe0f?\u20e3/gu;
const emojiIn = (text: string): Change[] =>
  [...text.matchAll(EMOJI)].map(({ 0: emoji, index }) => ({
    ...{ from: index, to: index + emoji.length, said: "" },
  }));

/** Puts the text together again, word by word. A change can reach over several written words. */
function joinParts(written: string, changes: Change[]): Said {
  const parts: Said["parts"] = [];
  let text = "";
  let end = 0;
  let next = 0;
  const words = [...written.matchAll(/\[[^\]]*\]|(?:(?!\[[^\]]*\])\S)+/g)].map((match) => ({
    text: match[0],
    from: match.index,
    to: match.index + match[0].length,
  }));
  for (let i = 0; i < words.length; ) {
    const from = words[i]!.from;
    let to = words[i]!.to;
    const own: string[] = [];
    const inside: Change[] = [];
    // Words and changes that reach into each other become one part.
    for (let grew = true; grew; ) {
      grew = false;
      for (; i < words.length && words[i]!.from < to; i++) {
        own.push(words[i]!.text);
        to = Math.max(to, words[i]!.to);
        grew = true;
      }
      for (; next < changes.length && changes[next]!.from < to; next++) {
        inside.push(changes[next]!);
        to = Math.max(to, changes[next]!.to);
        grew = true;
      }
    }
    let said = "";
    let at = from;
    for (const change of inside) {
      said += written.slice(at, change.from) + change.said;
      at = change.to;
    }
    said += written.slice(at, to);
    if (inside.length)
      said = said
        .replace(/\s+/g, " ")
        .replace(/([\p{Ps}\p{Pi}]) /gu, "$1")
        .trim();
    if (said) text += (text || !end ? written.slice(end, from) : "") + said;
    // The space before a word that is not said goes with it.
    end = to;
    // A direction such as [whispers] is for the voice, and no word of the text.
    if (!/^\[[^\]]*\]$/.test(own[0]!)) parts.push({ written: own, spoken: wordsIn(said) });
  }
  return { text: text + (text ? written.slice(end) : ""), parts };
}

const LEAST_MS = 400;

/**
 * The written words with the times at which they are heard. `heard` are the words of `said.text`, in
 * any division. Several written words that are said as one thing share its time by their length.
 */
export function asWritten(said: Said, heard: TranscriptWord[]): TranscriptWord[] {
  const spoken = said.parts.flatMap((part) => part.spoken).join("");
  const letters = heard.map((word) => word.text.replace(/\s/g, "")).join("");
  // A voice that writes down what it says may write something a little longer or shorter.
  const scale = spoken.startsWith(letters) ? 1 : letters.length / Math.max(1, spoken.length);
  const bounds: { from: number; to: number; word: TranscriptWord }[] = [];
  let read = 0;
  for (const word of heard) {
    const from = read;
    read += word.text.replace(/\s/g, "").length;
    if (read > from) bounds.push({ from, to: read, word });
  }
  if (!bounds.length) return [];
  let next = 0;
  /** When the letter at this place starts, or when the one before it ends. */
  const timeAt = (place: number, isEnd: boolean) => {
    while (next > 0 && bounds[next]!.from >= place) next--;
    const isBefore = () => (isEnd ? bounds[next]!.to < place : bounds[next]!.to <= place);
    while (next + 1 < bounds.length && isBefore()) next++;
    const { from, to, word } = bounds[next]!;
    const share = Math.min(1, Math.max(0, (place - from) / (to - from)));
    return word.startMs + (word.endMs - word.startMs) * share;
  };

  let at = 0;
  const { language } = heard[0]!;
  const times = said.parts.flatMap(({ written, spoken }) => {
    const from = at * scale;
    at += spoken.join("").length;
    const isSilent = !spoken.length;
    const startMs = isSilent ? 0 : timeAt(from, false);
    const endMs = isSilent ? 0 : Math.max(startMs, timeAt(at * scale, true));
    const all = written.join("").length;
    let before = 0;
    return written.map((text) => {
      const share = (count: number) => Math.round(startMs + ((endMs - startMs) * count) / all);
      const start = share(before);
      before += text.length;
      return { text, startMs: start, endMs: share(before), isSilent };
    });
  });
  // An emoji is shown in the quiet after the word before it, or just before the first word.
  const firstSaid = times.findIndex((word) => !word.isSilent);
  const lastSaid = times.findLastIndex((word) => !word.isSilent);
  for (const [i, word] of times.entries()) {
    if (!word.isSilent) continue;
    const after = times.slice(i + 1).find((other) => !other.isSilent)?.startMs ?? 0;
    word.startMs = i < firstSaid ? Math.max(0, after - LEAST_MS) : (times[i - 1]?.endMs ?? 0);
    word.endMs = i < firstSaid ? after : Math.min(after, word.startMs + LEAST_MS);
  }
  // At the end there may be no sound left, so there it takes a little of the last word.
  const rest = times.slice(lastSaid + 1);
  const until = heard.at(-1)!.endMs;
  const before = times[lastSaid];
  const from = before ? Math.round(before.endMs - (before.endMs - before.startMs) / 4) : 0;
  if (rest.length && before) before.endMs = from;
  for (const [i, word] of rest.entries()) {
    word.startMs = Math.round(from + ((until - from) * i) / rest.length);
    word.endMs = Math.round(from + ((until - from) * (i + 1)) / rest.length);
  }
  return times.map(({ isSilent: _, ...word }) => ({ ...word, ...(language && { language }) }));
}

// Finding what is said in another way ------------------------------------------------------------

function changesIn(written: string, language: SaidIn): Change[] {
  // Hindi digits count like others, and take as much room.
  const text = written.replace(/[०-९]/g, (digit) => String(digit.charCodeAt(0) - 0x966));
  const changes: Change[] = [];
  const isFree = (from: number, to: number) =>
    changes.every((change) => change.to <= from || change.from >= to);
  const add = (from: number, to: number, said: string) => {
    if (to > from && isFree(from, to)) changes.push({ from, to, said });
  };
  type Say = (match: RegExpExecArray) => string | undefined;
  const each = (pattern: RegExp, say: Say) => {
    for (const match of text.matchAll(pattern)) {
      const said = isFree(match.index, match.index + match[0].length) ? say(match) : undefined;
      if (said !== undefined) add(match.index, match.index + match[0].length, said);
    }
  };
  const row = (one: w.Row) => w.inRow(one, language);
  const join = (name: keyof typeof w.JOIN) => row(w.JOIN[name]);
  const whole = (digits: string | number, indian = true) =>
    inWords(Number(digits), language, indian);

  each(BRACKETED, ([direction]) => direction);
  addresses(each, language);
  each(/(\d)\ufe0f?\u20e3/g, ([, digit]) => whole(digit!));
  changes.push(...emojiIn(text).filter(({ from, to }) => isFree(from, to)));
  each(/(?<!\d)24\s?[/x×]\s?7(?!\d)/g, () => join("always"));
  each(
    /(?<![\d:])(16:9|9:16|4:5|5:4|4:3|3:4|21:9|1:1|3:2|2:3)(?![\d:]|\s?[ap]\.?m|\s?बजे)/gi,
    ([ratio]) =>
      ratio
        .split(":")
        .map((n) => whole(n))
        .join(` ${join("by")} `),
  );
  dates(each, language, text);
  times(each, language);

  // Telephone numbers.
  each(
    /(?<![\d.,₹$€£+-]|(?:₹|Rs\.?|\$)\s)(?:\+\d{1,3}[\s-]?)?(?:[6-9]\d{4}[\s-]?\d{5}|1800[\s-]\d{3}[\s-]\d{3,4}|(?:1-)?\d{3}-\d{3}-\d{4})(?![\d,.]*\d)/g,
    ([number]) =>
      number
        .split(/[\s-]/)
        .flatMap((group) =>
          /^\d{10}$/.test(group) ? [group.slice(0, 5), group.slice(5)] : [group],
        )
        .map((group) => {
          const plus = group.startsWith("+") ? `${join("plus")} ` : "";
          return plus + digitsInWords(group.replace("+", ""), language);
        })
        .join(", "),
  );
  each(/(?<![\p{L}\p{M}\d.])\d+(?:\.\d+){2,}(?![\d\p{L}])/gu, ([version]) =>
    version
      .split(".")
      .map((n) => whole(n))
      .join(` ${join("point")} `),
  );
  each(/(?<![\d.,\p{L}])(\d+)(\s?)[x×](\s?)(\d+)(?![\d\p{L}]|[.,]\d)/gu, ([, a, , , b]) =>
    [a!, b!].map((n) => whole(n)).join(` ${join("by")} `),
  );
  each(/(?<![\d.,])(\d+)\^(\d+)(?!\d)/g, ([, base, power]) =>
    [whole(base!), join("power"), whole(power!)].join(" "),
  );
  // 5'10"
  each(
    /(?<![\d.,])(\d)(?:\s?ft\.?\s?|['’′]\s?)(\d{1,2})(?:\s?in(?![\p{L}\d])|["”″])/gu,
    ([, feet, inches]) =>
      [
        whole(feet!),
        join(feet === "1" ? "foot" : "feet"),
        whole(inches!),
        join(inches === "1" ? "inch" : "inches"),
      ].join(" "),
  );
  fractions(each, language);
  for (const { 0: fraction, index } of text.matchAll(/[½¼¾]|\d\/[234](?!\d)/g)) {
    const from = index + fraction.length;
    const unit = unitAt(from, true);
    if (unit && !isFree(index, from)) add(from, unit.to, ` ${unit.said}`);
  }
  each(/(?<=\d\s?)[+=](?=\s?\d)/g, ([sign]) => ` ${join(sign === "+" ? "plus" : "equals")} `);

  for (const [pattern, name] of w.SHORT_FORMS) {
    each(pattern, ({ 0: form, index }) => {
      const after = text.slice(index + form.length);
      // The dot can end the sentence too.
      const isEnd = /^etc|^Ltd|^Inc|^approx/.test(form) && form.endsWith(".");
      return row(name) + (isEnd && /^\s*$|^\s+\p{Lu}/u.test(after) ? "." : "");
    });
  }
  each(/(?<=\S)&(?=\S)|(?<=\s)&(?=\s)/g, () => ` ${join("and")} `);
  each(/(?<![\p{L}\d])([BCD])2([BCG])(?![\p{L}\d])/gu, ([, a, b]) =>
    [w.spellOut(a!, language), language === "hi" ? "टू" : "to", w.spellOut(b!, language)].join(" "),
  );
  each(
    /(?<![\p{L}\d])MP([34])(?![\p{L}\d])/gu,
    ([, n]) =>
      `${w.spellOut("MP", language)} ${language === "hi" ? w.LOANED[n!] : inWords(Number(n), "en")}`,
  );
  each(/(?<![\p{L}\p{M}\d])Ph\.?D\.?(?![\p{L}\d])/gu, () => w.spellOut("PHD", language));

  const start = /(?<![\p{L}\p{M}\d]|\d[.,])\d/gu;
  for (const { index } of text.matchAll(start)) {
    const before = signBefore(text, index);
    const read = isFree(before.from, index + 1) ? numberAt(index, before) : undefined;
    if (read) add(before.from, read.to, before.said + read.said);
  }

  each(/(?<=\d\s?)(?:AD|CE)(?![\p{L}\d])/gu, ([era]) => ` ${w.spellOut(era, language)}`);
  const isShouted = !/\p{Ll}/u.test(text) && /\p{Lu}{3,}\s+\p{Lu}{3,}/u.test(text);
  each(/(?<![\p{Lu}\p{M}\d]|\p{Lu}[.'’])[A-Z]{2,5}(?=s?(?![\p{L}\p{M}\d]))/gu, ([letters]) => {
    const hasVowel = /[AEIOUY]/.test(letters);
    if (hasVowel ? !w.SPELLED.has(letters) : w.NOT_SPELLED.has(letters)) return undefined;
    if (isShouted && w.ALSO_WORDS.has(letters)) return undefined;
    return ` ${w.spellOut(letters, language)}`;
  });
  return changes.sort((a, b) => a.from - b.from);

  /** What stands before a number and belongs to it: a minus, "about", or a sign for money. */
  function signBefore(all: string, at: number) {
    const lead =
      /(?:([-−+~#])\s?)?((?:₹|(?:US ?)?\$|€|£|(?<![\p{L}\p{M}])(?:Rs\.?|INR|USD|रु[.॰]?))\s?)?$/u;
    const match = lead.exec(all.slice(Math.max(0, at - 12), at))!;
    let [found, sign, money] = match as unknown as [string, string?, string?];
    const before = all[at - found.length - 1] ?? " ";
    // In "GPT-5" and "3-1" it joins, and a dash with a space after it is only a dash.
    const joins = /[\p{L}\p{M}\d).,]/u.test(before) || /^[-−+#]\s/.test(found);
    if (sign && joins) {
      found = money ?? "";
      sign = undefined;
    }
    const name = { "-": "minus", "−": "minus", "+": "plus", "~": "about", "#": "number" }[
      sign ?? ""
    ];
    return {
      from: at - found.length,
      said: name ? `${join(name as "minus")} ` : "",
      money: money ? w.MONEY.find(({ signs }) => matchAt(signs, money, 0)) : undefined,
    };
  }

  function amountAt(at: number) {
    const digits = matchAt(AMOUNT, text, at)!;
    return { digits, to: at + digits.length };
  }

  function scaleAt(at: number, isMoney: boolean): (Read & { short: string }) | undefined {
    const from = at + (/\s/.test(text[at] ?? "") ? 1 : 0);
    for (const [pattern, name] of isMoney ? [...w.SCALES, w.MONEY_SCALE] : w.SCALES) {
      const found = matchAt(pattern, text, from);
      if (!found || !endsAt(from + found.length)) continue;
      // "5 k" and "5 M" with a space are something else.
      if (from > at && found.length === 1 && !isMoney) continue;
      return { to: from + found.length, said: row(name), short: found };
    }
    return undefined;
  }

  function unitAt(at: number, isOne: boolean): Read | undefined {
    const from = at + (/\s/.test(text[at] ?? "") ? 1 : 0);
    for (const [pattern, one, many = one] of w.UNITS) {
      const found = matchAt(pattern, text, from);
      if (!found || !endsAt(from + found.length)) continue;
      return { to: from + found.length, said: row(isOne ? one : many) };
    }
    return undefined;
  }

  function endsAt(at: number) {
    return matchAt(NO_LETTER, text, at) !== undefined;
  }

  function moneyAt(at: number) {
    const from = at + (/\s/.test(text[at] ?? "") ? 1 : 0);
    for (const kind of w.MONEY) {
      const found = matchAt(kind.signs, text, from);
      // "20 $30": the sign belongs to the next number.
      if (!found || !endsAt(from + found.length)) continue;
      const keepsDot =
        found.endsWith(".") && /^\s*$|^\s+\p{Lu}/u.test(text.slice(from + found.length));
      return { kind, to: from + found.length - (keepsDot ? 1 : 0) };
    }
    return undefined;
  }

  /** "/month" */
  function eachAt(at: number): Read | undefined {
    if (text[at] !== "/") return undefined;
    for (const [pattern, name] of w.EACH) {
      const found = matchAt(pattern, text, at + 1);
      if (found && endsAt(at + 1 + found.length)) {
        return { to: at + 1 + found.length, said: `${join("per")} ${row(name)}` };
      }
    }
    return undefined;
  }

  /** `hasUnit`: Hindi says "डेढ़ लाख" for one and a half lakh, but "एक दशमलव पाँच" by itself. */
  function sayAmount(digits: string, indian: boolean, hasUnit: boolean): string {
    const [before, after] = digits.replaceAll(",", "").split(".") as [string, string?];
    if (/^0\d/.test(before)) return digitsInWords(before, language);
    if (after === "5" && hasUnit && language !== "en" && before !== "0") return withHalf(before);
    const main = whole(before, indian);
    return after ? `${main} ${join("point")} ${digitsInWords(after, language)}` : main;
  }

  function withHalf(before: string) {
    const isHindi = language === "hi";
    if (before === "1") return isHindi ? "डेढ़" : "dedh";
    if (before === "2") return isHindi ? "ढाई" : "dhaai";
    return `${isHindi ? "साढ़े" : "saadhe"} ${whole(before)}`;
  }

  /** Reads the number here with everything that belongs to it, or nothing when it is no number. */
  function numberAt(at: number, { money }: { money?: (typeof w.MONEY)[number] }): Read | undefined {
    const first = amountAt(at);
    let { to } = first;
    let last = first;
    const firstScale = scaleAt(to, !!money);
    if (firstScale) to = firstScale.to;
    let scale = firstScale;
    // "5-7", "₹500 – ₹1,000"
    const dash = /\s?[-–—]\s?(?:₹|Rs\.?\s?|\$|€|£)?(?=\d)/uy;
    const between = matchAt(dash, text, to);
    let isRange = false;
    if (between) {
      const second = amountAt(to + between.length);
      const more = /[-–]\d/y;
      const value = ({ digits }: { digits: string }) => Number(digits.replaceAll(",", ""));
      const secondScale = scaleAt(second.to, !!money);
      if ((value(first) < value(second) || secondScale) && !matchAt(more, text, second.to)) {
        isRange = true;
        last = second;
        scale = secondScale;
        to = secondScale?.to ?? second.to;
      }
    }
    const indian =
      money === w.MONEY[0] ||
      /^\d{1,2},\d{2},/.test(last.digits) ||
      /lakh|crore|lac\b|₹|\bRs\b|rupee/i.test(text);
    const one = !isRange && !scale && first.digits === "1";
    const say = (hasUnit: boolean) => {
      const end = sayAmount(last.digits, indian, hasUnit || !!scale);
      const said = scale ? `${end} ${scale.said}` : end;
      if (!isRange) return said;
      const start = sayAmount(first.digits, indian, hasUnit || !!scale || !!firstScale);
      return `${start}${firstScale ? ` ${firstScale.said}` : ""} ${join("to")} ${said}`;
    };

    const slashDash = matchAt(/\/-(?!\d)/y, text, to);
    const behind = money ? undefined : moneyAt(to);
    const kind = money ?? behind?.kind ?? (slashDash ? w.MONEY[0] : undefined);
    if (kind) {
      if (slashDash) to += 2;
      else if (behind) to = behind.to;
      const named = matchAt(/\s(?:rupees?|dollars?|रुपय[ेा]|रुपए)(?![\p{L}\p{M}])/uy, text, to);
      if (named) to += named.length;
      const [, coins] = last.digits.split(".");
      let said: string;
      if (coins?.length === 2 && !scale && !isRange) {
        const bills = first.digits.split(".")[0]!;
        const bill = sayAmount(bills, indian, false);
        said = `${bill} ${row(bills === "1" ? kind.one : kind.many)}`;
        if (Number(coins))
          said += ` ${whole(coins)} ${row(coins === "01" ? kind.cent : kind.cents)}`;
      } else said = `${say(false)} ${row(one ? kind.one : kind.many)}`;
      return withEnd(to, said);
    }

    const percent = matchAt(/\s?%/y, text, to);
    if (percent) return { to: to + percent.length, said: `${say(true)} ${join("percent")}` };
    if (!scale) {
      const times = matchAt(/[xX×](?![\p{L}\p{M}\d])/uy, text, to);
      if (times) {
        const name = one && language === "en" ? "time" : join("times");
        return { to: to + 1, said: `${say(true)} ${name}` };
      }
      const place = placeAt(to, last.digits);
      if (place && !isRange) return place;
      const letter = matchAt(/[GDKP](?![\p{L}\p{M}\d])/uy, text, to);
      if (letter && !isRange) return sayModel(first.digits, letter, to + 1);
      if (matchAt(/p(?![\p{L}\p{M}\d])/uy, text, to) && /^\d{3,4}$/.test(first.digits)) {
        const [head, tail] = [first.digits.slice(0, -2), first.digits.slice(-2)];
        const rows =
          language === "en" ? `${inWords(+head, "en")} ${inWords(+tail, "en")}` : say(false);
        return { to: to + 1, said: `${rows} ${join("pixelRows")}` };
      }
    } else if (scale.short === "K" && /^[248]$/.test(first.digits) && !isRange) {
      // Pictures in 4K.
      return sayModel(first.digits, "K", scale.to);
    }
    const unit = unitAt(to, one);
    if (unit) return withEnd(unit.to, `${say(true)} ${unit.said}`);
    // A letter that follows at once makes it a name, such as 7up.
    if (!endsAt(to)) return undefined;
    return withEnd(to, say(false));
  }

  /** "+" for more than this, and "/month". */
  function withEnd(to: number, said: string): Read {
    const per = eachAt(to);
    if (per) return { to: per.to, said: `${said} ${per.said}` };
    if (text[to] !== "+" || /[\d\p{L}]/u.test(text[to + 1] ?? "")) return { to, said };
    const more = { en: "plus", hi: "से ज़्यादा", "hi-Latn": "se zyada" }[language];
    return { to: to + 1, said: `${said} ${more}` };
  }

  function sayModel(digits: string, letter: string, to: number): Read {
    const number = language === "hi" ? w.LOANED[digits] : inWords(Number(digits), "en");
    return { to, said: `${number ?? whole(digits)} ${w.spellOut(letter, language)}` };
  }

  /** "3rd" and "5वीं" */
  function placeAt(to: number, digits: string): Read | undefined {
    if (!/^[\d,]+$/.test(digits)) return undefined;
    const n = Number(digits.replaceAll(",", ""));
    const latin = matchAt(/(?:st|nd|rd|th)(?![\p{L}\p{M}\d])/iuy, text, to);
    if (latin)
      return { to: to + 2, said: language === "hi" ? hindiPlace(n, "ा") : placeInWords(n) };
    const own = matchAt(/(?:ल|र|थ|ठ|व)[ाीे]ँ?ं?(?![\p{L}\p{M}\d])/uy, text, to);
    if (!own || language !== "hi") return undefined;
    return { to: to + own.length, said: hindiPlace(n, /[ाीे]/.exec(own)![0]) };
  }
}

/** The ending follows what is counted: तीसरा भाग, तीसरी बार, तीसरे दिन. */
function hindiPlace(n: number, ending: string): string {
  const stem = { 1: "पहल", 2: "दूसर", 3: "तीसर", 4: "चौथ", 6: "छठ" }[n];
  return stem ? stem + ending : `${inWords(n, "hi")}व${ending}${ending === "ा" ? "ँ" : "ं"}`;
}

function matchAt(pattern: RegExp, text: string, at: number): string | undefined {
  pattern.lastIndex = at;
  return pattern.exec(text)?.[0];
}

type Each = (pattern: RegExp, say: (match: RegExpExecArray) => string | undefined) => void;

/** Web addresses, mail, names with @, and hashtags. */
function addresses(each: Each, language: SaidIn) {
  const join = (name: keyof typeof w.JOIN) => w.inRow(w.JOIN[name], language);
  const signs = { ".": "dot", "/": "slash", "-": "dash", _: "underscore", "@": "at" } as const;
  const ending = (name: string) => {
    const known = w.ENDING_NAMES[name];
    if (language === "hi" && known) return known;
    const isRead = name.length > 2 || w.READ_ENDINGS.has(name);
    return isRead && language !== "hi" ? name : name.length > 2 ? name : w.spellOut(name, language);
  };
  const say = (address: string) => {
    const [, host, path] = /^([^/]*)(.*)$/.exec(address)!;
    const [first, ...rest] = host!.split(/\.(?=[a-z.]+$)/i);
    const name = [first!, ...rest.map((part) => `.${part}`)];
    const spell = (text: string) =>
      text.replace(/[./\-_@]/g, (sign) => ` ${join(signs[sign as keyof typeof signs])} `);
    const read = name.map((part, i) => {
      if (i === 0) return spell(part);
      const label = part.slice(1);
      return ` ${join("dot")} ${new RegExp(`^(?:${w.ENDINGS})$`).test(label) ? ending(label) : label}`;
    });
    return read.join("") + spell(path!);
  };
  each(/(?<![\p{L}\d])[\w.+-]*\w@\w[\w-]*(?:\.\w[\w-]*)+/gu, ([mail]) => say(mail));
  const host = `(?:[a-z\\d][a-z\\d-]*\\.)+(?:${w.ENDINGS})(?![\\w-]|\\.\\w)`;
  each(
    new RegExp(`(?<![\\w@.])(?:https?://(?:www\\.)?|www\\.)?${host}(?:/[\\w./-]*[\\w-]|/)?`, "gi"),
    ([address]) => say(address.replace(/^(?:https?:\/\/)?(?:www\.)?/i, "").replace(/\/$/, "")),
  );
  each(/https?:\/\/\S+/gi, ([address]) => address);
  each(
    /(?<![\p{L}\p{M}\d&])([#@])(?=[\p{L}_])/gu,
    ([, sign]) => ` ${join(sign === "#" ? "hashtag" : "at")} `,
  );
}

function dates(each: Each, language: SaidIn, text: string) {
  const day = (n: string | number) =>
    language === "hi" || language === "hi-Latn"
      ? inWords(Number(n), language)
      : placeInWords(Number(n));
  const isDay = (n: string | undefined) => !n || (Number(n) > 0 && Number(n) < 32);
  const to = ` ${w.inRow(w.JOIN.to, language)} `;
  const say = (from: string | undefined, until: string, month: number, year?: string) => {
    if (!isDay(from) || !isDay(until) || month < 1 || month > 12) return undefined;
    const days = from ? day(from) + to + day(until) : day(until);
    const end = year ? ` ${yearInWords(Number(year), language)}` : "";
    return `${days} ${w.monthName(month, language)}${end}`;
  };
  /** The dot of "Dec." can end the sentence too. */
  const dotAt = (match: RegExpExecArray) => {
    const isEnd = /^\s*$|^\s+\p{Lu}/u.test(text.slice(match.index + match[0].length));
    return match[0].endsWith(".") && isEnd ? "." : "";
  };
  each(
    new RegExp(
      `(?<![\\d\\p{L}/.,-]|[₹$€£]\\s?)(?:(\\d{1,2})(?:st|nd|rd|th)?\\s?[-–]\\s?)?(\\d{1,2})(?:st|nd|rd|th)?(?:\\s|-|\\sof\\s)?(${w.MONTH})(?![\\p{L}\\p{M}])\\.?(?:,?[\\s-]((?:1[5-9]|20)\\d\\d)(?![\\d%]|,\\d))?`,
      "gu",
    ),
    (match) => {
      const [, from, until, month, year] = match;
      const said = say(from, until!, w.monthOf(month!), year);
      const isOf = language === "en" && /\sof\s/.test(match[0]);
      return said && (isOf ? said.replace(/ (?=[A-Z])/, " of ") : said) + dotAt(match);
    },
  );
  each(
    new RegExp(
      `(?<![\\p{L}\\p{M}\\d])(${w.MONTH})\\.?\\s(\\d{1,2})(?:st|nd|rd|th)?(?:\\s?[-–]\\s?(\\d{1,2})(?:st|nd|rd|th)?)?(?![\\d%:\\p{L}]|[.,]\\d|\\s?[AaPp]\\.?[Mm])(?:,?\\s((?:1[5-9]|20)\\d\\d)(?![\\d%]|,\\d))?`,
      "gu",
    ),
    ([, month, first, second, year]) => {
      const [from, until] = second ? [first, second] : [undefined, first!];
      const said = say(from, until, w.monthOf(month!), year);
      if (!said || language !== "en") return said;
      const days = from ? day(from) + to + day(until) : day(until);
      const end = year ? `, ${yearInWords(Number(year), language)}` : "";
      return `${w.monthName(w.monthOf(month!), language)} ${days}${end}`;
    },
  );
  each(/(?<![\d/.-])(\d{4})-(\d\d)-(\d\d)(?![\d/-])/g, ([, year, month, date]) =>
    say(undefined, date!, Number(month), year),
  );
  each(/(?<![\d/.-])(\d{1,2})([/.-])(\d{1,2})\2((?:19|20)\d\d)(?![\d/-])/g, (match) => {
    const [all, a, , b, year] = match;
    if (Number(b) > 12) return say(undefined, b!, Number(a), year);
    // Half of the world would read 3/4 as the third of April, and the other half as the 4th of March.
    if (language === "en" && Number(a) <= 12 && a !== b) return all;
    return say(undefined, a!, Number(b), year);
  });
  // A month and a year: "Dec 2026", and one with a short name by itself: "in Dec."
  each(
    new RegExp(
      `(?<![\\p{L}\\p{M}\\d])(${w.MONTH})\\.?\\s((?:1[5-9]|20)\\d\\d)(?![\\d%\\p{L}]|[.,]\\d)`,
      "gu",
    ),
    ([, month, year]) =>
      `${w.monthName(w.monthOf(month!), language)} ${yearInWords(Number(year), language)}`,
  );
  // "2024-25"
  each(/(?<![\d₹$€£.,/-])((?:19|20)\d\d)\s?[-–/]\s?(\d\d)(?![\d/%-])/g, ([, year, next]) =>
    Number(next) === (Number(year) + 1) % 100
      ? `${yearInWords(Number(year), language)} ${inWords(Number(next), language)}`
      : undefined,
  );
  if (language !== "en") {
    // Nineteen hundreds are said so for years and for prices alike.
    each(
      /(?<![\d\p{L}₹$€£.,/#:-]|[₹$€£]\s|Rs\.?\s)1[1-9]\d\d(?![\d\p{L}\p{M}%₹+/]|[.,:-]\d)/gu,
      ([n]) => yearInWords(Number(n), language),
    );
    return;
  }
  const year = "(?:19|20)\\d\\d";
  each(
    new RegExp(
      `(?<![\\d\\p{L}₹$€£.,/#-]|[₹$€£]\\s|Rs\\.?\\s)(${year})\\s?[-–]\\s?(${year})(?![\\d\\p{L}%]|[.,]\\d)`,
      "gu",
    ),
    ([, a, b]) =>
      a! < b!
        ? `${yearInWords(Number(a), language)} to ${yearInWords(Number(b), language)}`
        : undefined,
  );
  each(/(?<![\d\p{L}])(?:(19|20)([1-9])0|['’]?([2-9])0)s(?![\p{L}\d])/gu, ([, century, a, b]) => {
    const tens = inWords(Number(a ?? b) * 10, "en").replace(/y$/, "ie");
    return `${century ? `${inWords(Number(century), "en")} ` : ""}${tens}s`;
  });
  const counts =
    "rupee|dollar|euro|pound|lakh|crore|thousand|million|billion|percent|people|users|followers|subscribers|km|kg|metre|meter|feet|ft|calories|kcal|words|steps|Rs|₹|INR";
  each(
    new RegExp(
      `(?<![\\d\\p{L}₹$€£.,/#:-]|[₹$€£]\\s|Rs\\.?\\s)${year}(?![\\d\\p{L}%₹+/]|[.,:-]\\d|\\s?(?:${counts}))`,
      "gu",
    ),
    ([n]) => yearInWords(Number(n), language),
  );
  each(
    new RegExp(
      `(?<=(?:^|\\s)(?:in|since|year|by|from|until|of)\\s)1[1-8]\\d\\d(?![\\d\\p{L}%₹+/]|[.,:-]\\d|\\s?(?:${counts}))`,
      "giu",
    ),
    ([n]) => yearInWords(Number(n), language),
  );
}

function times(each: Each, language: SaidIn) {
  const say = (match: RegExpExecArray, minute: number, half?: string, isClock?: boolean) => {
    const hour = Number(match[1]);
    // "Subah 10 AM" says it already.
    const isNamed = /(?:सुबह|दोपहर|शाम|रात|subah|dopahar|shaam|sham|raat)\s+$/i.test(
      match.input.slice(0, match.index),
    );
    if (hour > 23 || (half && (hour > 12 || hour === 0))) return undefined;
    const isLate = half ? half.toLowerCase() === "p" : hour > 12;
    const twelve = hour % 12 || 12;
    const of24 = half ? (hour % 12) + (isLate ? 12 : 0) : hour;
    if (language === "en") {
      const minutes = minute ? `${minute < 10 ? "oh " : ""}${inWords(minute, "en")}` : "";
      const end =
        half || hour > 12 || hour === 0 ? `${isLate ? "P" : "A"} M` : minutes ? "" : "o'clock";
      return [inWords(twelve, "en"), minutes, end].filter(Boolean).join(" ");
    }
    const isHindi = language === "hi";
    const number = (n: number) => inWords(n, language);
    const pick = (hindi: string, latin: string) => (isHindi ? hindi : latin);
    let clock = `${number(twelve)}${minute ? ` ${number(minute)}` : ""}`;
    if (minute === 15) clock = `${pick("सवा", "sava")} ${number(twelve)}`;
    if (minute === 30) {
      const own = { 1: pick("डेढ़", "dedh"), 2: pick("ढाई", "dhaai") }[twelve];
      clock = own ?? `${pick("साढ़े", "saadhe")} ${number(twelve)}`;
    }
    if (minute === 45) clock = `${pick("पौने", "paune")} ${number((twelve % 12) + 1)}`;
    if (minute === 45 && twelve === 12) clock = pick("पौन", "paun");
    const part =
      of24 < 4 || of24 >= 20
        ? pick("रात", "raat")
        : of24 < 12
          ? pick("सुबह", "subah")
          : of24 < 16
            ? pick("दोपहर", "dopahar")
            : pick("शाम", "shaam");
    const day = (half || hour > 12) && !isNamed ? `${part} ` : "";
    const oh = isClock || half || day || !minute ? ` ${pick("बजे", "baje")}` : "";
    return `${day}${clock}${oh}`;
  };
  const end = (match: RegExpExecArray) => {
    const after = match.input.slice(match.index + match[0].length);
    return match[0].endsWith(".") && /^\s*$|^\s+\p{Lu}/u.test(after) ? "." : "";
  };
  each(
    /(?<![\d:.,])(\d{1,2}):([0-5]\d)(?![\d:])(?:\s?([AaPp])(?:\.[Mm]\.|[Mm](?![\p{L}\d])))?(\s(?:बजे|baje)(?![\p{L}\p{M}]))?/gu,
    (match) => {
      const [, , minute, half, clock] = match;
      const said = say(match, Number(minute), half, !!clock);
      return said && said + end(match);
    },
  );
  each(
    /(?<![\d:.,\p{L}])(\d{1,2})\s?([AaPp])(?:\.[Mm]\.|[Mm](?![\p{L}\d]))(\s(?:बजे|baje)(?![\p{L}\p{M}]))?/gu,
    (match) => {
      const said = say(match, 0, match[2], !!match[3]);
      return said && said + end(match);
    },
  );
}

function fractions(each: Each, language: SaidIn) {
  const names: Record<string, w.Row> = {
    "½": ["half", "आधा", "aadha"],
    "¼": ["one quarter", "एक चौथाई", "ek chauthaai"],
    "¾": ["three quarters", "तीन चौथाई", "teen chauthaai"],
    "1/2": ["half", "आधा", "aadha"],
    "1/4": ["one quarter", "एक चौथाई", "ek chauthaai"],
    "3/4": ["three quarters", "तीन चौथाई", "teen chauthaai"],
    "1/3": ["one third", "एक तिहाई", "ek tihaai"],
    "2/3": ["two thirds", "दो तिहाई", "do tihaai"],
  };
  each(/(?<![\d.,/])(\d+)\s?½/g, ([, n]) => {
    if (language === "en") return `${inWords(Number(n), "en")} and a half`;
    const isHindi = language === "hi";
    if (n === "1") return isHindi ? "डेढ़" : "dedh";
    if (n === "2") return isHindi ? "ढाई" : "dhaai";
    return `${isHindi ? "साढ़े" : "saadhe"} ${inWords(Number(n), language)}`;
  });
  each(
    /(?<![\d/.,]|(?:part|step|episode|page|day|भाग)\s)(?:[½¼¾]|(?:1\/[234]|2\/3|3\/4)(?![\d/]|[.,]\d))/giu,
    ({ 0: fraction }) => w.inRow(names[fraction]!, language),
  );
  // "4.5/5" and "9/10" are marks.
  each(/(?<![\d/.,])(\d+(?:\.\d+)?)\/(5|10|100)(?![\d/]|[.,]\d)/g, ([all, mark, most]) => {
    if (Number(mark) > Number(most)) return all;
    const [before, after] = mark!.split(".") as [string, string?];
    const point = after
      ? ` ${w.inRow(w.JOIN.point, language)} ${digitsInWords(after, language)}`
      : "";
    const [said, of] = [inWords(Number(before), language) + point, inWords(Number(most), language)];
    if (language === "en") return `${said} out of ${of}`;
    return `${of} ${language === "hi" ? "में से" : "mein se"} ${said}`;
  });
}
