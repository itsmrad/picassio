import { describe, expect, it, test } from "vitest";
import {
  asSaid,
  asWritten,
  inWords,
  placeInWords,
  spokenLanguage,
  yearInWords,
} from "../src/index.ts";

/** Each row is "written = spoken". */
const says = (language: string | undefined, rows: string) =>
  test.each(
    rows
      .trim()
      .split("\n")
      .map((row) => row.trim().split(" = ") as [string, string]),
  )("%s", (written, spoken) => expect(asSaid(written, language).text).toBe(spoken));

describe("in English", () => {
  says(
    "en",
    `
    Only ₹1,499 now. = Only one thousand four hundred ninety-nine rupees now.
    499 rupees = four hundred ninety-nine rupees
    ₹1 = one rupee
    ₹99.50 = ninety-nine rupees fifty paise
    ₹99.00 = ninety-nine rupees
    ₹2.5 lakh = two point five lakh rupees
    ₹5L = five lakh rupees
    ₹10 Cr = ten crore rupees
    ₹1,50,000 = one lakh fifty thousand rupees
    150,000 people = one hundred fifty thousand people
    Rs. 499/- only = four hundred ninety-nine rupees only
    Rs 500-1,000 = five hundred to one thousand rupees
    ₹500 – ₹1,000 = five hundred to one thousand rupees
    ₹99/month = ninety-nine rupees per month
    $3.99 = three dollars ninety-nine cents
    €7.50 or £2.01 = seven euros fifty cents or two pounds one penny
    $1.5M = one point five million dollars
    2x faster = two times faster
    1.5x = one point five times
    10% off = ten percent off
    10-15% = ten to fifteen percent
    -5°C outside = minus five degrees Celsius outside
    28 Dec = twenty-eighth December
    the 1st of May = the first of May
    Dec 28, 2026 = December twenty-eighth, twenty twenty-six
    28-30 Dec = twenty-eighth to thirtieth December
    28/12/2026 = twenty-eighth December twenty twenty-six
    2026-12-28 = twenty-eighth December twenty twenty-six
    We meet on 28 Dec. Come! = We meet on twenty-eighth December. Come!
    Dr. Rao = Doctor Rao
    Mr. Das vs. Mrs. Roy etc. = Mister Das versus Missus Roy et cetera.
    No. 5 = number five
    5 lakh = five lakh
    3rd = third
    21st = twenty-first
    100th = one hundredth
    24/7 = twenty-four seven
    AI = A I
    ChatGPT = Chat G P T
    the PDFs = the P D Fs
    Visit www.example.in today. = Visit example dot in today.
    mail a.b@example.com = mail a dot b at example dot com
    #travel by @rahul = hashtag travel by at rahul
    great 🔥 now = great now
    🔥 wow = wow
    👨‍👩‍👧 family! = family!
    1️⃣ first = one first
    10:30 am = ten thirty A M
    at 5 p.m. We go = at five P M. We go
    18:30 = six thirty P M
    10:00 = ten o'clock
    9:16 video = nine by sixteen video
    1080p in 4K = ten eighty p in four K
    5G = five G
    10K+ users = ten thousand plus users
    60 km/h = sixty kilometres per hour
    1 km = one kilometre
    8,849 m tall = eight thousand eight hundred forty-nine metres tall
    11.2 km/s = eleven point two kilometres per second
    5'10" tall = five feet ten inches tall
    6 ft 2 in tall = six feet two inches tall
    10^6 cells = ten to the power of six cells
    300 BCE to 500 AD = three hundred B C E to five hundred A D
    Mt. Everest = Mount Everest
    call 1-800-555-0199 = call one, eight zero zero, five five five, zero one nine nine
    1/2 kg = half kilogram
    2½ hours = two and a half hours
    4.5/5 = four point five out of five
    +91 98765 43210 = plus nine one, nine eight seven six five, four three two one zero
    COVID-19 = COVID-nineteen
    R&D = R and D
    2024-25 = twenty twenty-four twenty-five
    in 1857 and 2005 = in eighteen fifty-seven and two thousand five
    the 90s = the nineties
    007 = zero zero seven
    `,
  );

  it("adds up", () => expect(asSaid("2 + 2 = 4", "en").text).toBe("two plus two equals four"));
});

describe("in Hindi", () => {
  says(
    "hi",
    `
    सिर्फ़ ₹1,499 में = सिर्फ़ एक हज़ार चार सौ निन्यानवे रुपये में
    ₹१,४९९ = एक हज़ार चार सौ निन्यानवे रुपये
    499 रुपये = चार सौ निन्यानवे रुपये
    ₹5 लाख में = पाँच लाख रुपये में
    2x तेज़ = दो गुना तेज़
    10% छूट = दस प्रतिशत छूट
    100% सही = सौ प्रतिशत सही
    28 Dec को = अट्ठाईस दिसंबर को
    28 दिसंबर 2026 = अट्ठाईस दिसंबर दो हज़ार छब्बीस
    1999 में = उन्नीस सौ निन्यानवे में
    Dr. राव = डॉक्टर राव
    डॉ. राव = डॉक्टर राव
    1.5 करोड़ लोग = डेढ़ करोड़ लोग
    2.5 लाख = ढाई लाख
    3.5 लाख = साढ़े तीन लाख
    4.5 रेटिंग = चार दशमलव पाँच रेटिंग
    3rd भाग = तीसरा भाग
    5वीं बार = पाँचवीं बार
    24/7 खुला = चौबीसों घंटे खुला
    AI से = ए आई से
    10:30 बजे = साढ़े दस बजे
    10:15 AM पर = सुबह सवा दस बजे पर
    सुबह 10 AM = सुबह दस बजे
    10:45 बजे = पौने ग्यारह बजे
    5G फ़ोन = फ़ाइव जी फ़ोन
    ये 🔥 है = ये है
    example.com पर = example डॉट कॉम पर
    ₹99.50 का = निन्यानवे रुपये पचास पैसे का
    10+ साल = दस से ज़्यादा साल
    9/10 लोग = दस में से नौ लोग
    8 m ऊँचा = आठ मीटर ऊँचा
    50 किमी = पचास किलोमीटर
    `,
  );
});

describe("in Hindi with Latin letters", () => {
  says(
    undefined,
    `
    Yeh sirf ₹1,499 ka hai = Yeh sirf ek hazaar chaar sau ninyaanve rupaye ka hai
    499 rupees mein = chaar sau ninyaanve rupees mein
    2x tez hai = do guna tez hai
    10% ka discount hai = das percent ka discount hai
    28 Dec ko milega = atthaais December ko milega
    10 mar gaye hai = das mar gaye hai
    1.5 lakh ka hai = dedh lakh ka hai
    3rd part hai = third part hai
    24/7 khula hai = chaubeeson ghante khula hai
    AI se banao aur dekho = A I se banao aur dekho
    example.com par yeh hai = example dot com par yeh hai
    `,
  );
});

it.each([
  "Plain words, with a pause... and an end!",
  "7up and H2O and v2.5.1 and B12",
  "Fifty/fifty, and/or (nothing) — here.",
  "SALE NOW, WHO CAN HELP US TODAY",
  "03/04/2026",
  "[whispers] Come  closer.\n\nNow ₹ and %",
  "https://unknown.example/a?b=5&c=7",
  "",
])("leaves alone what it does not know: %s", (text) => {
  expect(asSaid(text, "en").text).toBe(text);
});

it("leaves other languages to the voice, but never sends an emoji", () => {
  expect(asSaid("Nur 5 Tage, 28 Dez", "de").text).toBe("Nur 5 Tage, 28 Dez");
  expect(asSaid("Nur noch 5 Tage 🎉", undefined).text).toBe("Nur noch 5 Tage");
  expect(asSaid("வெறும் ₹499", "ta").text).toBe("வெறும் ₹499");
});

it("changes nothing when it reads its own answer", () => {
  for (const [text, language] of [
    ["Dr. Rao paid ₹1,499 on 28 Dec, 2x more", "en"],
    ["सिर्फ़ ₹1,499 में, 24/7", "hi"],
    ["Yeh sirf ₹1,499 ka hai, 10% kam hai", "hi"],
  ] as const) {
    const { text: once } = asSaid(text, language);
    expect(asSaid(once, language).text).toBe(once);
  }
});

it("tells Hindi in Latin letters from English", () => {
  expect(spokenLanguage("Get the best price for your car", "hi")).toBe("en");
  expect(spokenLanguage("Aaj hum ek naya video banate hain")).toBe("hi-Latn");
  expect(spokenLanguage("Yeh offer sirf aaj ke liye hai", "en")).toBe("hi-Latn");
  expect(spokenLanguage("How to say नमस्ते in a meeting with your new boss")).toBe("en");
  expect(spokenLanguage("यह AI tool देखो")).toBe("hi");
});

it("has a different word for every Hindi number up to 99", () => {
  for (const language of ["hi", "hi-Latn"] as const) {
    const words = Array.from({ length: 100 }, (_, n) => inWords(n, language));
    expect(words.every(Boolean)).toBe(true);
    expect(new Set(words).size).toBe(100);
  }
});

it("counts far", () => {
  expect(inWords(12_34_56_789, "en")).toBe(
    "twelve crore thirty-four lakh fifty-six thousand seven hundred eighty-nine",
  );
  expect(inWords(123_456_789, "en", false)).toBe(
    "one hundred twenty-three million four hundred fifty-six thousand seven hundred eighty-nine",
  );
  expect(inWords(1_00_00_00_000, "hi")).toBe("सौ करोड़");
  expect([20, 40, 12, 112].map((n) => placeInWords(n))).toEqual([
    "twentieth",
    "fortieth",
    "twelfth",
    "one hundred twelfth",
  ]);
  expect([1900, 1905, 2000, 2026].map((n) => yearInWords(n, "en"))).toEqual([
    "nineteen hundred",
    "nineteen oh five",
    "two thousand",
    "twenty twenty-six",
  ]);
});

describe("the times of the written words", () => {
  /** A voice that takes 100 ms for each word, with nothing in between. */
  const heard = (text: string) =>
    text
      .split(/\s+/)
      .filter(Boolean)
      .map((word, i) => ({ text: word, startMs: i * 100, endMs: i * 100 + 100 }));
  const times = (text: string, language = "en") => {
    const said = asSaid(text, language);
    return asWritten(said, heard(said.text)).map((w) => [w.text, w.startMs, w.endMs]);
  };

  it("gives a written word the time of all that is said for it", () => {
    expect(times("Only ₹1,499 now.")).toEqual([
      ["Only", 0, 100],
      ["₹1,499", 100, 700],
      ["now.", 700, 800],
    ]);
    expect(times("सिर्फ़ ₹1,499 में", "hi")).toEqual([
      ["सिर्फ़", 0, 100],
      ["₹1,499", 100, 700],
      ["में", 700, 800],
    ]);
  });

  it("shares the time when several written words are said as one thing", () => {
    // Five lakh rupees.
    expect(times("get ₹5 lakh now")).toEqual([
      ["get", 0, 100],
      ["₹5", 100, 200],
      ["lakh", 200, 400],
      ["now", 400, 500],
    ]);
  });

  it("shows an emoji beside the word before it, and one at the start before the first word", () => {
    expect(times("wow 🔥 now")).toEqual([
      ["wow", 0, 100],
      ["🔥", 100, 100],
      ["now", 100, 200],
    ]);
    const said = asSaid("🔥 wow 🎉 now", "en");
    const words = [
      { text: "wow", startMs: 500, endMs: 700 },
      { text: "now", startMs: 2000, endMs: 2200 },
    ];
    expect(asWritten(said, words).map((w) => [w.text, w.startMs, w.endMs])).toEqual([
      ["🔥", 100, 500],
      ["wow", 500, 700],
      ["🎉", 700, 1100],
      ["now", 2000, 2200],
    ]);
  });

  it("shows an emoji at the end while the last word is still heard", () => {
    expect(times("wow now 🔥")).toEqual([
      ["wow", 0, 100],
      ["now", 100, 175],
      ["🔥", 175, 200],
    ]);
    expect(asWritten(asSaid("🔥", "en"), heard("fire")).map((w) => w.endMs)).toEqual([100]);
  });

  it("leaves out directions, as the voices do", () => {
    const said = asSaid("[whispers] Pay ₹5 [laughs] now", "en");
    expect(said.text).toBe("[whispers] Pay five rupees [laughs] now");
    expect(asWritten(said, heard("Pay five rupees now")).map((w) => w.text)).toEqual([
      "Pay",
      "₹5",
      "now",
    ]);
  });

  it("stays in order and inside the sound, however the voice divides its words", () => {
    const said = asSaid("Dr. Rao: 28 Dec 2026, ₹2.5 lakh 🎉 and 24/7 AI!", "en");
    const whole = [{ text: said.text.replace(/\s/g, ""), startMs: 0, endMs: 6000 }];
    for (const voice of [heard(said.text), whole, heard(`${said.text} yes`)]) {
      const words = asWritten(said, voice);
      expect(words.map((w) => w.text).join(" ")).toBe(
        "Dr. Rao: 28 Dec 2026, ₹2.5 lakh 🎉 and 24/7 AI!",
      );
      let last = 0;
      for (const { startMs, endMs } of words) {
        expect(startMs).toBeGreaterThanOrEqual(last);
        expect(endMs).toBeGreaterThanOrEqual(startMs);
        last = endMs;
      }
      expect(last).toBeLessThanOrEqual(voice.at(-1)!.endMs);
    }
  });

  it("answers nothing when nothing was heard", () => {
    expect(asWritten(asSaid("₹5", "en"), [])).toEqual([]);
  });
});
