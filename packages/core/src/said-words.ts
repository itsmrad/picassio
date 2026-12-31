import type { SaidIn } from "./number-words.ts";

/** What signs, short forms, and letters are called. Each row is English, Hindi, and Hinglish. */
export type Row = readonly [en: string, hi: string, latin: string];
export const inRow = (row: Row, language: SaidIn) =>
  row[{ en: 0, hi: 1, "hi-Latn": 2 }[language] as 0 | 1 | 2];

export const JOIN = {
  to: ["to", "से", "se"],
  by: ["by", "बाय", "by"],
  point: ["point", "दशमलव", "point"],
  minus: ["minus", "माइनस", "minus"],
  plus: ["plus", "प्लस", "plus"],
  equals: ["equals", "बराबर", "barabar"],
  about: ["about", "लगभग", "lagbhag"],
  number: ["number", "नंबर", "number"],
  and: ["and", "और", "aur"],
  per: ["per", "प्रति", "per"],
  percent: ["percent", "प्रतिशत", "percent"],
  times: ["times", "गुना", "guna"],
  power: ["to the power of", "की घात", "ki ghaat"],
  feet: ["feet", "फ़ुट", "feet"],
  foot: ["foot", "फ़ुट", "feet"],
  inches: ["inches", "इंच", "inch"],
  inch: ["inch", "इंच", "inch"],
  hashtag: ["hashtag", "हैशटैग", "hashtag"],
  at: ["at", "ऐट", "at"],
  dot: ["dot", "डॉट", "dot"],
  slash: ["slash", "स्लैश", "slash"],
  dash: ["dash", "डैश", "dash"],
  underscore: ["underscore", "अंडरस्कोर", "underscore"],
  always: ["twenty-four seven", "चौबीसों घंटे", "chaubeeson ghante"],
  pixelRows: ["p", "पी", "p"],
  karat: ["karat", "कैरेट", "karat"],
} as const satisfies Record<string, Row>;

type Money = { signs: RegExp; one: Row; many: Row; cent: Row; cents: Row };
export const MONEY: Money[] = [
  {
    signs: /₹|(?:Rs|INR|rs)(?![\p{L}\p{M}])\.?|रु(?![\p{L}\p{M}])[.॰]?/uy,
    one: ["rupee", "रुपया", "rupaya"],
    many: ["rupees", "रुपये", "rupaye"],
    cent: ["paisa", "पैसा", "paisa"],
    cents: ["paise", "पैसे", "paise"],
  },
  {
    signs: /(?:US ?)?\$|USD(?!\p{L})/uy,
    one: ["dollar", "डॉलर", "dollar"],
    many: ["dollars", "डॉलर", "dollar"],
    cent: ["cent", "सेंट", "cent"],
    cents: ["cents", "सेंट", "cents"],
  },
  {
    signs: /€|EUR(?!\p{L})/uy,
    one: ["euro", "यूरो", "euro"],
    many: ["euros", "यूरो", "euro"],
    cent: ["cent", "सेंट", "cent"],
    cents: ["cents", "सेंट", "cents"],
  },
  {
    signs: /£|GBP(?!\p{L})/uy,
    one: ["pound", "पाउंड", "pound"],
    many: ["pounds", "पाउंड", "pound"],
    cent: ["penny", "पेनी", "penny"],
    cents: ["pence", "पेंस", "pence"],
  },
];

/** After a number. A short form is one of these only where no letter follows it. */
export const SCALES: [RegExp, Row][] = [
  [/k|K/y, ["thousand", "हज़ार", "hazaar"]],
  [/lakhs?|lacs?|लाख/iy, ["lakh", "लाख", "lakh"]],
  [/crores?|cr|करो[\u095cड]\u093c?/iy, ["crore", "करोड़", "crore"]],
  [/million|mn|M(?!\p{L})/uy, ["million", "मिलियन", "million"]],
  [/billion|bn|B(?!\p{L})/uy, ["billion", "बिलियन", "billion"]],
  [/trillion/y, ["trillion", "ट्रिलियन", "trillion"]],
  [/thousand|hazaa?r|ह[\u095bज]\u093c?ार/y, ["thousand", "हज़ार", "hazaar"]],
];
/** Only next to a sign for money: "5L" can also be five litres, and "5m" five metres. */
export const MONEY_SCALES: [RegExp, Row][] = [
  [/L/y, ["lakh", "लाख", "lakh"]],
  [/(?<=\d)m/y, ["million", "मिलियन", "million"]],
];
/** "₹5 lakh crore" */
export const OF_CRORES = /^(?:lakhs?|lacs?|लाख|thousand|hazaa?r|ह[\u095bज]\u093c?ार)$/i;
export const CRORES: [RegExp, Row] = [
  /\s(?:crores?|cr|करो[\u095cड]\u093c?)/iy,
  ["crore", "करोड़", "crore"],
];

/** What is counted in thousands and millions. "3M" and "24K" can also be a name and a kind of gold. */
export const COUNTED =
  "people|users|views|followers|subscribers|likes|downloads|customers|orders|fans|copies|streams|members|log|लोग";
export const GOLD = /gold|karat|carat|jewel|hallmark|सोन[ाेी]|(?<!\p{L})son[ae](?!\p{L})/iu;

export const UNITS: [RegExp, one: Row, many?: Row][] = [
  [
    /km\/hr?|kmph|kmh/iy,
    ["kilometre per hour", "किलोमीटर प्रति घंटा", "kilometre per hour"],
    ["kilometres per hour", "किलोमीटर प्रति घंटा", "kilometre per hour"],
  ],
  [
    /mph/y,
    ["mile per hour", "मील प्रति घंटा", "mile per hour"],
    ["miles per hour", "मील प्रति घंटा", "mile per hour"],
  ],
  [
    /km\/s(?:ec)?/y,
    ["kilometre per second", "किलोमीटर प्रति सेकंड", "kilometre per second"],
    ["kilometres per second", "किलोमीटर प्रति सेकंड", "kilometre per second"],
  ],
  [
    /m\/s(?:ec)?/y,
    ["metre per second", "मीटर प्रति सेकंड", "metre per second"],
    ["metres per second", "मीटर प्रति सेकंड", "metre per second"],
  ],
  // "10m" can also be ten million.
  [/(?<=\s)m/y, ["metre", "मीटर", "metre"], ["metres", "मीटर", "metre"]],
  [
    /kms?|KMs?|Km|कि\.?मी\.?/y,
    ["kilometre", "किलोमीटर", "kilometre"],
    ["kilometres", "किलोमीटर", "kilometre"],
  ],
  [/cms?/y, ["centimetre", "सेंटीमीटर", "centimetre"], ["centimetres", "सेंटीमीटर", "centimetre"]],
  [/mm/y, ["millimetre", "मिलीमीटर", "millimetre"], ["millimetres", "मिलीमीटर", "millimetre"]],
  [/mAh/y, ["milliamp hour", "एम ए एच", "M A H"], ["milliamp hours", "एम ए एच", "M A H"]],
  [
    /sq\.? ?ft|sqft/iy,
    ["square foot", "वर्ग फ़ुट", "square feet"],
    ["square feet", "वर्ग फ़ुट", "square feet"],
  ],
  [/ft/y, ["foot", "फ़ुट", "feet"], ["feet", "फ़ुट", "feet"]],
  [/kgs?|KGs?|Kg|कि\.?ग्रा\.?/y, ["kilogram", "किलो", "kilo"], ["kilograms", "किलो", "kilo"]],
  [/mg/y, ["milligram", "मिलीग्राम", "milligram"], ["milligrams", "मिलीग्राम", "milligram"]],
  [/gms?|g/y, ["gram", "ग्राम", "gram"], ["grams", "ग्राम", "gram"]],
  [/ml|mL/y, ["millilitre", "मिलीलीटर", "ml"], ["millilitres", "मिलीलीटर", "ml"]],
  [/ltrs?|[lL]/y, ["litre", "लीटर", "litre"], ["litres", "लीटर", "litre"]],
  [/KB/y, ["kilobyte", "के बी", "K B"], ["kilobytes", "के बी", "K B"]],
  [/MB/y, ["megabyte", "एम बी", "M B"], ["megabytes", "एम बी", "M B"]],
  [/GB/y, ["gigabyte", "जी बी", "G B"], ["gigabytes", "जी बी", "G B"]],
  [/TB/y, ["terabyte", "टी बी", "T B"], ["terabytes", "टी बी", "T B"]],
  [
    /Mbps/y,
    ["megabit per second", "एम बी पी एस", "M B P S"],
    ["megabits per second", "एम बी पी एस", "M B P S"],
  ],
  [/MP/y, ["megapixel", "मेगापिक्सल", "megapixel"], ["megapixels", "मेगापिक्सल", "megapixel"]],
  [/px/y, ["pixel", "पिक्सल", "pixel"], ["pixels", "पिक्सल", "pixel"]],
  [/fps/y, ["frame per second", "एफ़ पी एस", "F P S"], ["frames per second", "एफ़ पी एस", "F P S"]],
  [
    /kWh/y,
    ["kilowatt hour", "किलोवॉट आवर", "kilowatt hour"],
    ["kilowatt hours", "किलोवॉट आवर", "kilowatt hour"],
  ],
  [/kW/y, ["kilowatt", "किलोवॉट", "kilowatt"], ["kilowatts", "किलोवॉट", "kilowatt"]],
  [/W/y, ["watt", "वॉट", "watt"], ["watts", "वॉट", "watt"]],
  [/Hz/y, ["hertz", "हर्ट्ज़", "hertz"]],
  [/k?cal/y, ["calorie", "कैलोरी", "calorie"], ["calories", "कैलोरी", "calorie"]],
  [
    /°\s?C|℃/y,
    ["degree Celsius", "डिग्री सेल्सियस", "degree Celsius"],
    ["degrees Celsius", "डिग्री सेल्सियस", "degree Celsius"],
  ],
  [
    /°\s?F|℉/y,
    ["degree Fahrenheit", "डिग्री फ़ारेनहाइट", "degree Fahrenheit"],
    ["degrees Fahrenheit", "डिग्री फ़ारेनहाइट", "degree Fahrenheit"],
  ],
  [/°/y, ["degree", "डिग्री", "degree"], ["degrees", "डिग्री", "degree"]],
  [/hrs?/y, ["hour", "घंटा", "ghanta"], ["hours", "घंटे", "ghante"]],
  [/mins?/y, ["minute", "मिनट", "minute"], ["minutes", "मिनट", "minute"]],
  [/secs?/y, ["second", "सेकंड", "second"], ["seconds", "सेकंड", "second"]],
  [/yrs?/y, ["year", "साल", "saal"], ["years", "साल", "saal"]],
  [/BHK/y, ["B H K", "बी एच के", "B H K"]],
  [/★/y, ["star", "स्टार", "star"], ["stars", "स्टार", "star"]],
];

/** "₹99/month" */
export const EACH: [RegExp, Row][] = [
  [/months?|mo|महीन[ाे]/y, ["month", "महीना", "month"]],
  [/years?|yr|साल/y, ["year", "साल", "year"]],
  [/weeks?/y, ["week", "हफ़्ता", "week"]],
  [/days?|दिन/y, ["day", "दिन", "day"]],
  [/hours?|hr/y, ["hour", "घंटा", "hour"]],
  [/min(?:ute)?/y, ["minute", "मिनट", "minute"]],
  [/night/y, ["night", "रात", "night"]],
  [/person|head/y, ["person", "व्यक्ति", "person"]],
  [/kg/y, ["kilogram", "किलो", "kilo"]],
  [/km/y, ["kilometre", "किलोमीटर", "kilometre"]],
  [/piece|pc/y, ["piece", "पीस", "piece"]],
  [/plate/y, ["plate", "प्लेट", "plate"]],
  [/unit/y, ["unit", "यूनिट", "unit"]],
];

/** 5G is "five G" in Hindi too. */
export const LOANED: Record<string, string> = {
  ...{ 1: "वन", 2: "टू", 3: "थ्री", 4: "फ़ोर", 5: "फ़ाइव", 6: "सिक्स", 8: "एट" },
};

const latinMonths =
  "January February March April May June July August September October November December".split(
    " ",
  );
const hindiMonths = "जनवरी फ़रवरी मार्च अप्रैल मई जून जुलाई अगस्त सितंबर अक्टूबर नवंबर दिसंबर".split(" ");
export const monthName = (month: number, language: SaidIn) =>
  (language === "hi" ? hindiMonths : latinMonths)[month - 1]!;
/** Only with a capital: "may" and, in Hinglish, "mar" are ordinary words. */
export const MONTH =
  "Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?";
export const monthOf = (name: string) =>
  latinMonths.findIndex((month) => month.startsWith(name.slice(0, 3))) + 1;

/** `name` is a word that a capital letter or a Hindi one starts. */
const NAME = "(?=\\s+[\\p{Lu}\\p{Script=Devanagari}])";
const short = (pattern: string) => new RegExp(`(?<![\\p{L}\\p{M}\\d.])(?:${pattern})`, "gu");
export const SHORT_FORMS: [RegExp, Row][] = [
  [short(`(?:Dr|डॉ)(?:[.॰]|${NAME})`), ["Doctor", "डॉक्टर", "Doctor"]],
  [short(`Mr(?:\\.|${NAME})`), ["Mister", "मिस्टर", "Mister"]],
  [short(`Mrs(?:\\.|${NAME})`), ["Missus", "मिसेज़", "Missus"]],
  [short(`Ms\\.`), ["Miz", "मिस", "Miss"]],
  [short(`(?:Prof|प्रो)[.॰]`), ["Professor", "प्रोफ़ेसर", "Professor"]],
  [short(`Smt\\.?${NAME}`), ["Shrimati", "श्रीमती", "Shrimati"]],
  [short(`Mt\\.?${NAME}`), ["Mount", "माउंट", "Mount"]],
  [short(`Sr\\. ?No\\.`), ["serial number", "क्रम संख्या", "serial number"]],
  [short(`St\\.${NAME}`), ["Saint", "सेंट", "Saint"]],
  [short(`Jr\\.`), ["Junior", "जूनियर", "Junior"]],
  [short(`Sr\\.`), ["Senior", "सीनियर", "Senior"]],
  [short(`Pvt\\.?(?=\\s+Ltd)`), ["Private", "प्राइवेट", "Private"]],
  [short(`Ltd\\.?(?![\\p{L}\\p{M}])`), ["Limited", "लिमिटेड", "Limited"]],
  [short(`Inc\\.`), ["Incorporated", "इनकॉर्पोरेटेड", "Incorporated"]],
  [short(`(?:vs|VS|Vs)(?:\\.|(?![\\p{L}\\p{M}\\d]))`), ["versus", "वर्सेस", "versus"]],
  [short(`etc\\.?(?![\\p{L}\\p{M}])`), ["et cetera", "वगैरह", "vagairah"]],
  [short(`e\\.g\\.`), ["for example", "जैसे", "jaise"]],
  [short(`i\\.e\\.`), ["that is", "यानी", "yaani"]],
  [short(`approx\\.?(?![\\p{L}\\p{M}])`), ["approximately", "लगभग", "lagbhag"]],
  [short(`[Nn]o\\.(?=\\s?\\d)`), ["number", "नंबर", "number"]],
];

/** Capitals said letter by letter although they have a vowel. Without a vowel, all are. */
export const SPELLED = new Set(
  (
    "AI API UPI USA UK US UN EU EMI CEO CTO CFO COO URL MLA IPL IT SEO ATM OTP IIT IIM UPSC CBSE ICSE NDA " +
    "UPA NRI DIY FAQ UHD VIP EV AC RBI SBI ICICI IPO ETF UI UX USB OLED LED MBA BBA CA IAS IPS IPC BA MA AR " +
    "IQ EQ AQI UAE NGO ID IDE IVF ICU OPD USP ROI AOV KPI OS AWS IOT ITR EPF UAN OBC MRI ECG BCE"
  ).split(" "),
);
/** These are also words, so where everything is in capitals nobody knows which is meant. */
export const ALSO_WORDS = new Set(["IT", "US", "MA", "ID", "CA", "BA", "AC", "AR"]);
export const NOT_SPELLED = new Set(
  "HMM HMMM SHH PSST BRR GRR TSK MR DR MRS ST RS LTD PVT".split(" "),
);

const HINDI_LETTERS: Record<string, string> = Object.fromEntries(
  "ए बी सी डी ई एफ़ जी एच आई जे के एल एम एन ओ पी क्यू आर एस टी यू वी डब्ल्यू एक्स वाई ज़ेड"
    .split(" ")
    .map((name, i) => [String.fromCharCode(65 + i), name]),
);
export const spellOut = (letters: string, language: SaidIn) =>
  Array.from(letters.toUpperCase(), (c) => (language === "hi" ? HINDI_LETTERS[c] : c) ?? c).join(
    " ",
  );

/** Ends of web addresses. Those of two letters are spelled, except these. */
export const ENDINGS =
  "com|org|net|edu|gov|info|shop|store|app|dev|xyz|online|site|tech|live|news|blog|art|video|studio|co|in|ai|io|me|tv|uk|us|eu|de";
export const ENDING_NAMES: Record<string, string> = {
  ...{ com: "कॉम", org: "ऑर्ग", net: "नेट", edu: "ई डी यू", gov: "गव", info: "इन्फ़ो", co: "को" },
  ...{ in: "इन", shop: "शॉप", store: "स्टोर", app: "ऐप", me: "मी", online: "ऑनलाइन", live: "लाइव" },
  ...{ news: "न्यूज़", tech: "टेक", site: "साइट", video: "वीडियो", studio: "स्टूडियो", blog: "ब्लॉग" },
};
export const READ_ENDINGS = new Set(["co", "in", "me"]);

/** Words that show the language of a text in Latin letters. */
export const ENGLISH_WORDS = new Set(
  (
    "the and to for you your with this that it is now only get just from at are we our what how new by be " +
    "can more off they she have has were when why who there here their about up if save today free buy " +
    "sale price people years minutes hours days steps ways best make every over under first than most " +
    "of my his them these those not would could should into some many after before been does did"
  ).split(" "),
);
export const HINGLISH_WORDS = new Set(
  (
    "hai hain ka ki ke ko se mein mai aur kya nahi nahin yeh ye woh wo bhi toh aap tum hum mera meri apna " +
    "apni apne kaise kyun kyon sirf bas abhi yahan wahan kar karo karein karna raha rahe rahi tha thi " +
    "gaya gayi hoga liye wala wali wale aaj kal ek aapka aapke aapki ab jab tak saath kitna kitne koi kuch " +
    "bahut accha acha dekho dekhiye chahiye milega sabse hazaar rupaye rupaiye din saal ghante " +
    "khula tez banao baje subah shaam naya nayi gaye aaye"
  ).split(" "),
);

/** Numbers that are read digit by digit, because of the word before them. */
const DIGITS = "\\d+(?:[\\s-]\\d{3,})*(?![\\d\\p{L}%:/]|[.,-]\\d)";
const LINK = "(?:\\s?[:#-]|\\s(?:is|no\\.?|number|on|at|us|now|hai|है|नंबर|करें))*\\s?";
const END =
  "(?:[.,!?;:)।]|\\s*$|\\s(?:now|today|for|or|to|and|if|at|in|is|from|right|when|par|pe|aur|abhi|karo|पर|पे|और|अभी)(?![\\p{L}\\p{M}]|\\s\\d))";
export const CODES = [
  new RegExp(
    `(?<=(?<![\\p{L}\\p{M}])(?:OTP|PNR|PIN|(?:pin|zip|postal) ?code|Aadhaar|ओटीपी|पिन|आधार)${LINK})(?=(?:\\d[\\s-]?){3})${DIGITS}`,
    "giu",
  ),
  // "Call 911", but not "Call 100 people".
  new RegExp(
    `(?<=(?<![\\p{L}\\p{M}])(?:call|dial|code|helpline|कॉल|कोड)${LINK}(?:\\d{3,}\\sor\\s)?)(?=(?:\\d[\\s-]?){3})${DIGITS}(?=${END}|\\sor\\s\\d{3,}${END})`,
    "giu",
  ),
];
