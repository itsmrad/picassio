/** Numbers in words: in English, in Hindi, and in Hindi written with Latin letters. */

export type SaidIn = "en" | "hi" | "hi-Latn";

const list = (words: string) => words.trim().split(/\s+/);

const ENGLISH = list(`
  zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen
  sixteen seventeen eighteen nineteen`);
const TENS = list("_ _ twenty thirty forty fifty sixty seventy eighty ninety");
const PLACES: Record<string, string> = {
  ...{ one: "first", two: "second", three: "third", five: "fifth", eight: "eighth" },
  ...{ nine: "ninth", twelve: "twelfth" },
};

/** In Hindi every number up to 99 has a word of its own. */
const HINDI = list(`
  शून्य एक दो तीन चार पाँच छह सात आठ नौ
  दस ग्यारह बारह तेरह चौदह पंद्रह सोलह सत्रह अठारह उन्नीस
  बीस इक्कीस बाईस तेईस चौबीस पच्चीस छब्बीस सत्ताईस अट्ठाईस उनतीस
  तीस इकतीस बत्तीस तैंतीस चौंतीस पैंतीस छत्तीस सैंतीस अड़तीस उनतालीस
  चालीस इकतालीस बयालीस तैंतालीस चौवालीस पैंतालीस छियालीस सैंतालीस अड़तालीस उनचास
  पचास इक्यावन बावन तिरेपन चौवन पचपन छप्पन सत्तावन अट्ठावन उनसठ
  साठ इकसठ बासठ तिरेसठ चौंसठ पैंसठ छियासठ सड़सठ अड़सठ उनहत्तर
  सत्तर इकहत्तर बहत्तर तिहत्तर चौहत्तर पचहत्तर छिहत्तर सतहत्तर अठहत्तर उन्यासी
  अस्सी इक्यासी बयासी तिरासी चौरासी पचासी छियासी सत्तासी अट्ठासी नवासी
  नब्बे इक्यानवे बानवे तिरानवे चौरानवे पचानवे छियानवे सत्तानवे अट्ठानवे निन्यानवे`);
const HINGLISH = list(`
  shunya ek do teen chaar paanch chhah saat aath nau
  das gyarah baarah terah chaudah pandrah solah satrah atharah unnees
  bees ikkees baais teis chaubees pachchees chhabbees sattaais atthaais untees
  tees ikattees battees taintees chauntees paintees chhattees saintees adtees untaalees
  chaalees iktaalees bayaalees taintaalees chauvaalees paintaalees chhiyaalees saintaalees adtaalees unchaas
  pachaas ikyaavan baavan tirepan chauvan pachpan chhappan sattaavan atthaavan unsath
  saath iksath baasath tiresath chaunsath painsath chhiyaasath sadsath adsath unhattar
  sattar ikhattar bahattar tihattar chauhattar pachhattar chhihattar satahattar athhattar unyaasi
  assi ikyaasi bayaasi tiraasi chauraasi pachaasi chhiyaasi sattaasi atthaasi navaasi
  nabbe ikyaanve baanve tiraanve chauraanve pachaanve chhiyaanve sattaanve atthaanve ninyaanve`);

const INDIAN: [size: number, en: string, hi: string, latin: string][] = [
  [1e7, "crore", "करोड़", "crore"],
  [1e5, "lakh", "लाख", "lakh"],
  [1e3, "thousand", "हज़ार", "hazaar"],
];
const WESTERN: [size: number, en: string][] = [
  [1e12, "trillion"],
  [1e9, "billion"],
  [1e6, "million"],
  [1e3, "thousand"],
];

function englishBelowHundred(n: number): string {
  if (n < 20) return ENGLISH[n]!;
  const ones = n % 10;
  return TENS[Math.floor(n / 10)]! + (ones ? `-${ENGLISH[ones]}` : "");
}

/** A whole number. `indian` counts in lakh and crore, as Hindi always does. */
export function inWords(n: number, language: SaidIn, indian = true): string {
  const own = { en: 1, hi: 2, "hi-Latn": 3 }[language] as 1 | 2 | 3;
  const below = (rest: number) =>
    language === "en" ? englishBelowHundred(rest) : (language === "hi" ? HINDI : HINGLISH)[rest]!;
  // "सौ प्रतिशत", not "एक सौ प्रतिशत".
  if (n === 100 && language !== "en") return language === "hi" ? "सौ" : "sau";
  const parts: string[] = [];
  let rest = n;
  for (const place of indian || language !== "en" ? INDIAN : WESTERN) {
    const count = Math.floor(rest / place[0]);
    if (count) parts.push(inWords(count, language, indian), place[own] as string);
    rest %= place[0];
  }
  const hundreds = Math.floor(rest / 100);
  if (hundreds)
    parts.push(below(hundreds), { en: "hundred", hi: "सौ", "hi-Latn": "sau" }[language]);
  if (rest % 100 || !parts.length) parts.push(below(rest % 100));
  return parts.join(" ");
}

export const digitsInWords = (digits: string, language: SaidIn) =>
  Array.from(digits, (digit) => inWords(Number(digit), language)).join(" ");

/** "3" becomes "third". */
export const placeInWords = (n: number, indian = true) =>
  inWords(n, "en", indian).replace(/[a-z]+$/, (last) => {
    return PLACES[last] ?? (last.endsWith("y") ? `${last.slice(0, -1)}ieth` : `${last}th`);
  });

/** 1999 is said in two halves. In Hindi only the years before 2000 are. */
export function yearInWords(year: number, language: SaidIn): string {
  const [century, rest] = [Math.floor(year / 100), year % 100];
  if (century % 10 === 0 && (rest < 10 || language !== "en")) return inWords(year, language);
  if (language !== "en") {
    const hundred = language === "hi" ? "सौ" : "sau";
    const tail = rest ? ` ${inWords(rest, language)}` : "";
    return `${inWords(century, language)} ${hundred}${tail}`;
  }
  const end = !rest ? "hundred" : rest < 10 ? `oh ${ENGLISH[rest]}` : englishBelowHundred(rest);
  return `${englishBelowHundred(century)} ${end}`;
}
