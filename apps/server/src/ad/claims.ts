/**
 * What only the seller can know. In an ad it must come from them, never from us.
 * shortcut: English words only, until ads in other languages are asked for.
 */
const CLAIMS =
  /\b(organic|natural|vegan|eco|sustainable|recycled|non-?toxic|chemical-?free|pure|soy|beeswax|paraffin|essential oils?|scented|fragran\w*|long(?:er)?-?lasting|award\w*|best-?\s?sell\w*|no\.? ?1|number one|#1|top-?rated|trusted|loved by|customers?|reviews?|rated|stars?|\d+ ?% ?off|discount|sale|deal|free (?:delivery|shipping|gift|trial|returns?)|delivery|shipping|ships?|limited|only \w+ left|today only|last chance|while stocks? lasts?|guarantee\w*|certified|premium quality|finest|cheapest|lowest price|small batch\w*|locally|family-?run|since)\b/gi;

const plain = (text: string) =>
  text
    .toLowerCase()
    .normalize("NFKC")
    .replace(/(?<=\d)[,\s](?=\d{2,3}\b)/g, "")
    .replace(/[-*]/g, "");

const NUMBER = /\d+(?:\.\d+)?/g;

/** What every machine writes. A buyer scrolls on. */
const WORN =
  /\b(introducing|elevate|unleash|unlock|discover|indulge|game-?changer|next level|look no further|say goodbye|transform your|the perfect|like never before|treat yourself|set the mood|made with love|crafted with care)\b/gi;

export const worn = (words: string[]) => [
  ...new Set([...words.join("\n").matchAll(WORN)].map(([w]) => w.toLowerCase())),
];

/** Figures and claims in the words of an ad that the seller never gave. */
export function madeUp(words: string[], asked: string): string[] {
  const known = plain(asked);
  const figures = new Set(known.match(NUMBER) ?? []);
  const all = words.join("\n");
  const wrong = [
    ...[...plain(all).matchAll(NUMBER)].map(([n]) => n).filter((n) => !figures.has(n)),
    // A word counts as given in any of its forms.
    ...[...all.matchAll(CLAIMS)]
      .map(([w]) => w)
      .filter((w) => !known.includes(plain(w).slice(0, 7))),
  ];
  return [...new Set(wrong.map((w) => w.toLowerCase()))];
}
