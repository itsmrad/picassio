import { timeToNarration } from "@picassio/graphics";
import { expect, test } from "vitest";
import {
  chartProblems,
  cueOnFigure,
  hiddenFigures,
  inventedFigures,
  misspelledNames,
  otherFigure,
  shows,
  thinProblems,
} from "../src/studio/facts.ts";
import { figuresIn } from "../src/studio/numbers.ts";
import { inSaidSize, labelWithoutValue, tidy } from "../src/studio/tidy.ts";

/** One big figure, as the "number" template takes it. */
const big = (value: number, suffix = "", prefix = "", label = "In all") => ({
  template: "number",
  content: { value, suffix, prefix, label },
});
const text = (title: string) => ({ template: "title", content: { title } });
const bars = (values: number[], suffix = "", title = "Growth") => ({
  template: "bars",
  content: { title, suffix, bars: values.map((value, i) => ({ label: `Bar ${"ab"[i]}`, value })) },
});
const share = (parts: Record<string, number>, suffix = "%") => ({
  template: "share",
  content: {
    ...{ title: "Where it goes", suffix },
    parts: Object.entries(parts).map(([label, value]) => ({ label, value })),
  },
});

type Row = [said: string, shown: { template: string; content: object }, language?: string];

const right: Row[] = [
  ["It grows 7% a year.", big(7, "%")],
  ["It grows seven percent a year.", big(7, "%")],
  ["It rose from 7 to 9 percent.", big(7, "%")],
  ["It rose from 7 to 9 percent.", big(9, "%")],
  ["Three point five percent stays.", big(3.5, "%")],
  ["1.5 million people live here.", big(1.5, " million")],
  ["1.5 million people live here.", big(1.5, "", "", "Million people")],
  ["1.5 million people live here.", big(1_500_000)],
  ["1.5 million people live here.", bars([1.5, 0], "", "People, in millions")],
  ["There are 8.2 billion of us.", big(8_200_000_000)],
  ["There are 8.2 billion of us.", big(8.2, "B")],
  ["A thousand people came.", big(1000)],
  ["Two hundred fifty people came.", big(250)],
  ["Two hundred and fifty thousand came.", big(250, "k")],
  ["Between two hundred and three hundred came.", big(300)],
  ["One million, two hundred thousand came.", big(1_200_000)],
  ["Half a million people came.", big(500, "K")],
  ["Two and a half million came.", big(2.5, " million")],
  ["Es sind 17.300 Euro.", big(17_300, " €"), "de"],
  ["Now it is 17.300 Euro.", big(17_300, "", "€")],
  ["Es sind 3,5 % im Jahr.", big(3.5, "%"), "de"],
  ["It pays 3,5 % a year.", big(3.5, "%")],
  ["Now it is 17 300 dollars.", big(17_300, "", "$")],
  ["Now it is ₹1,00,000.", big(100_000, "", "₹")],
  ["It costs one lakh rupees.", big(100_000, "", "₹")],
  ["It costs 1.234,56 Euro.", text("1234.56 €"), "de"],
  ["In nineteen ninety-five it began.", big(1995)],
  ["It fell in the nineteen nineties.", text("The 1990s")],
  ["The twentieth century was loud.", text("The 20th century")],
  ["Forty years later it was $262,000.", big(262_000, "", "$")],
  ["You paid in 12,000. Now it is $17,300.", big(12_000, "", "$")],
  ["Light needs 11 kilometers per second.", big(11, " km/s")],
  ["40% of it was hers.", text("40% hers, 60% his")],
  ["40% of it was hers.", share({ Hers: 40, His: 60 })],
  ["Half of it was hers.", big(50, "%")],
  ["One in four trees fell.", big(25, "%")],
  ["Two thirds of it is water.", big(67, "%")],
  ["Four steps lead there.", text("Step 3 of 4")],
  ["Needs take 50 percent, wants 30, savings 20.", share({ Needs: 50, Wants: 30, Savings: 20 })],
  ["Half is sand, 25% is clay and 25% is silt.", share({ Sand: 50, Clay: 25, Silt: 25 })],
  ["Whole milk is 50%, 30% oat and 20% soy.", share({ "Whole milk": 50, Oat: 30, Soy: 20 })],
  [
    "Of $1,000, rent takes $500, food $300 and fun $200.",
    share({ Rent: 500, Food: 300, Fun: 200 }, ""),
  ],
];

const wrong: Row[] = [
  ["It grows 7% a year.", big(9, "%")],
  ["It grows 7% a year.", big(7)],
  ["It grows 7% a year.", big(7, "", "$")],
  ["It grows 7% a year.", big(93, "%")],
  ["It grows 7% a year.", text("It grows 9%")],
  ["Seven rivers meet.", big(7, "%")],
  ["Seven rivers meet.", big(5)],
  ["Seven rivers meet.", big(7, " million")],
  ["1.5 million people live here.", big(1.5, " billion")],
  ["1.5 million people live here.", big(1.5)],
  ["1.5 million people live here.", big(15, " million")],
  ["1.5 million people live here.", big(1.5, "", "", "Billion people")],
  ["1.5 million people live here.", text("1.5 billion people")],
  ["1.5 million people live here.", bars([1.5, 0], " billion")],
  ["There are 8.2 billion of us.", big(8_300_000_000)],
  ["A thousand people came.", big(10_000)],
  ["Two hundred fifty people came.", big(200)],
  ["Two hundred fifty people came.", big(50)],
  ["Between two hundred and three hundred came.", big(203)],
  ["Half a million people came.", big(1, " million")],
  ["Now it is 17.3 percent.", text("17,300 people")],
  ["Now it is 17,300 dollars.", text("17.3 dollars")],
  ["Es sind 17.300 Euro.", big(173_000, " €"), "de"],
  ["Now it is 17 300 dollars.", big(300, "", "$")],
  ["Now it is ₹1,00,000.", big(1_000_000, "", "₹")],
  ["Now it is $17,300.", big(17_300, "", "€")],
  ["It took 40 years.", big(40, " days")],
  ["It is 300 kilometers away.", text("300 miles away")],
  ["In nineteen ninety-five it began.", big(1985)],
  ["The first was in 1903.", text("In 1911")],
  ["The first was in 1903.", text("73 years later")],
  ["27 people came.", text("73 stayed at home")],
  ["40% of it was hers.", share({ Hers: 40, His: 50 })],
  ["One in four trees fell.", big(40, "%")],
  ["40% of it was hers.", text("60% was not")],
  ["Inflation hit nine point one percent.", text("90.9%")],
  ["Inflation hit nine point one percent.", big(90.9, "%")],
  ["It lost 7%, and 40 trees fell.", big(40, "%")],
  ["Needs take 50 percent, wants 30.", share({ Needs: 50, Wants: 35 })],
  [
    "You paid $12,000. It made $5,300. That is $17,300.",
    share({ Paid: 12_000, Growth: 5300, "After ten years": 17_300 }, ""),
  ],
  ["Rent takes $500, food $300, fun $200.", bars([500, 350])],
  ["After 10 years it is $17,300.", bars([17_300, 9000])],
  ["It costs 12 dollars.", big(12, " million", "$")],
  ["It costs 12 dollars.", big(11, "", "$")],
];

const problemsOf = ([said, { template, content }, language]: Row) => [
  ...inventedFigures(template, content, said, language),
  ...chartProblems(template, content, said, language),
];
const name = ([said, { content }]: Row) => `${said} ${JSON.stringify(content)}`;

test("a figure that was said may be shown, however it is written", () => {
  const refused = right.filter((row) => problemsOf(row).length);
  expect(refused.map((row) => [name(row), problemsOf(row)])).toEqual([]);
});

test("a figure that nobody said is refused, with another size or unit as well", () => {
  const accepted = wrong.filter((row) => !problemsOf(row).length);
  expect(accepted.map(name)).toEqual([]);
});

test("reads figures and words", () => {
  const read = (said: string) => figuresIn(said).map((f) => [f.values[0], ...f.units]);
  expect(read("$1,000 at 7%. On 12.05.2024")).toEqual([[1000, "$"], [7, "%"], [12], [5], [2024]]);
  expect(read("twenty-five people on a 40-year-old ship")).toEqual([[25], [40, "year"]]);
  expect(read("A hundred and one days, and nobody came")).toEqual([[101, "day"]]);
});

test("a name is misspelled only when the script writes a name like it", () => {
  const known =
    "Three rivers met. Prize money was paid. Marie Curie won the Nobel Prize with Pierre Beckerel.";
  const names = (title: string) => misspelledNames({ title }, known);
  expect(names("Marie Curei")).toEqual([{ wrong: "Curei", right: "Curie", sure: true }]);
  expect(names("Nobel Price")).toEqual([{ wrong: "Price", right: "Prize", sure: true }]);
  expect(names("Bekkerel")).toEqual([{ wrong: "Bekkerel", right: "Beckerel", sure: true }]);
  expect(misspelledNames({ title: "The Horse" }, "They sat in the House all day.")).toEqual([
    { wrong: "Horse", right: "House", sure: false },
  ]);
  // It may be about money.
  expect(names("Fair Price")).toEqual([{ wrong: "Price", right: "Prize", sure: false }]);
  expect(misspelledNames({ title: "Fair Price" }, "Prize money was paid.")).toEqual([]);
  expect(names("There they met")).toEqual([]);
  expect(names("The Curies")).toEqual([]);
});

test("finds what must be on screen", () => {
  expect(shows({ title: "Marie *Curie*", value: 1903 }, "Curie, 1903")).toBe(true);
  expect(shows({ value: 11, suffix: " km/s" }, "11 kilometers per second")).toBe(true);
  expect(shows({ cue: "Marie Curie" }, "Marie Curie")).toBe(false);
  expect(shows({ label: "Paid in", value: 12000 }, "$12,000 paid in")).toBe(true);
  expect(shows({ label: "Year 40", value: 26200 }, "Year 40: $262,000")).toBe(false);
  expect(shows({ value: 1.5, suffix: " million" }, "1.5 million people")).toBe(true);
});

test("a chart may start from nothing, and has notes on its first line only", () => {
  const said = "After 10 years it is $17,300, and you paid in $12,000.";
  const trend = (extra: object) =>
    chartProblems(
      "trend",
      {
        points: [
          { x: "10", y: 17300 },
          { x: "20", ...extra },
        ],
      },
      said,
    );
  expect(trend({ y: 12000 })).toEqual([]);
  expect(trend({ y: 9000 })[0]).toContain("9000");
  expect(trend({ y: 0 })).toEqual([]);
  expect(trend({ y: 12000, y2: 17300, note: "Here" })[0]).toContain("first line only");
});

test("words on screen are said once, and a bar has a name", () => {
  const twice = { rows: [{ left: "The smaller part" }, { left: "The smaller part" }] };
  expect(thinProblems(twice)[0]).toContain("twice");
  const both = { rows: [{ left: "$100 a month", right: "$100 a month" }] };
  expect(thinProblems(both)).toEqual([]);
  const labels = [{ label: "$17,300" }, { label: "1990" }, { label: "Growth on $262,000" }];
  expect(thinProblems({ bars: labels })).toEqual([expect.stringContaining('"$17,300"')]);
});

test("a figure on screen is the figure that is said in its scene", () => {
  const scene = {
    narration: "At sixty he has about $122,000. About $86,000 of it is growth.",
    mustShow: ["$36,000 paid in"],
  };
  const number = (value: number, more = {}) =>
    otherFigure("number", { value, prefix: "$", label: "Growth", ...more }, scene);
  expect(number(86000)).toEqual([]);
  expect(number(36000)).toEqual([]);
  expect(number(17300)[0]).toContain("$17300 while the narrator says 122,000 and 86,000");
});

test("a figure that may be right is let through", () => {
  const cases: [string, object][] = [
    ["Between 1969 and 1972, twelve men walked on the Moon.", { value: 12, label: "men" }],
    ["It cost $1.5 million.", { value: 1.5, prefix: "$", label: "Cost, in millions" }],
    ["After 30 years, most of it is growth.", { value: 70, suffix: "%", label: "growth" }],
    ["He pays in every month.", { value: 17300, prefix: "$", label: "in all" }],
  ];
  for (const [narration, content] of cases) {
    const given = content as Record<string, unknown>;
    expect(otherFigure("number", given, { narration, mustShow: [] }), narration).toEqual([]);
  }
  const hindi = { narration: "उसने $500 दिए।", mustShow: [] };
  expect(otherFigure("number", { value: 17300, prefix: "$", label: "x" }, hindi, "hi")).toEqual([]);
});

test("a big figure lands as it is said, whatever its cue", () => {
  const narration = "Because 7% of $262,000 is more than $18,000 a year.";
  const words = narration
    .split(" ")
    .map((text, i) => ({ text, startMs: i * 500, endMs: i * 500 + 400 }));
  const content = { value: 18000, prefix: "$", label: "in one year", cue: "7% of $262,000" };
  const beatOf = (given: Record<string, unknown>) =>
    timeToNarration({ template: "number", theme: "bench", content: given }, words, 9000).spec.beats;
  const cued = cueOnFigure(content, narration, "en");
  expect(beatOf(cued)![0]! - beatOf(content)![0]!).toBe(6 * 500);
  expect(cueOnFigure({ ...content, value: 5 }, narration, "en")).toHaveProperty(
    "cue",
    "7% of $262,000",
  );
  // The same number counts two things here, so the words of the model decide.
  const twice = "After 30 years, it is 30 percent.";
  const share = { value: 30, suffix: "%", label: "of it", cue: "30 percent" };
  expect(cueOnFigure(share, twice, "en")).toBe(share);
  expect(cueOnFigure(share, "It took 30 years.", "en")).toBe(share);
});

test("a chart opens with its first item, and then each figure lands as it is said", () => {
  const content = {
    prefix: "$",
    bars: [
      { label: "Paid in", value: 36000, cue: "you've paid in" },
      { label: "After 30 years", value: 122000, cue: "After 30 years" },
      { label: "Not said", value: 5, cue: "Keep going" },
    ],
  };
  const narration =
    "Keep going. After 30 years, you've paid in $36,000. The total is about $122,000.";
  const cued = cueOnFigure(content, narration, "en").bars as { cue: string }[];
  expect(cued.map((bar) => bar.cue)).toEqual(["you've paid in", "122,000", "Keep going"]);
});

test("one figure that is said out of order does not move the others", () => {
  const narration = "It began at $10. Later came $20, and then $30 at last.";
  const words = narration.split(" ").map((text, i) => ({
    ...{ text, startMs: i * 500, endMs: i * 500 + 400 },
  }));
  const content = {
    prefix: "$",
    bars: [
      { label: "Start", value: 10, cue: "It began" },
      { label: "End", value: 30, cue: "Later came" },
      { label: "Middle", value: 20, cue: "and then" },
    ],
  };
  const spec = { template: "bars", theme: "newsprint", content };
  const missed = (changed: object) =>
    timeToNarration({ ...spec, content: { ...changed } }, words, 7000).missedCues.length;
  const cued = cueOnFigure(content, narration, "en", (changed) => !missed(changed));
  const cues = (cued.bars as { cue: string }[]).map((bar) => bar.cue);
  // "30" would leave no place for the bar after it.
  expect(cues).toEqual(["It began", "Later came", "20"]);
});

test("a figure stands on screen in the size in which it is said", () => {
  const cases: [string, Record<string, unknown>, object][] = [
    [
      "She saved $24,000.",
      { value: 24, prefix: "$", label: "Savings, in thousands", decimals: 0 },
      { value: 24000, prefix: "$", label: "Savings" },
    ],
    [
      "It cost $1.5 million.",
      { value: 1.5, prefix: "$", label: "Cost (in millions of dollars)" },
      { value: 1.5, prefix: "$", label: "Cost (in dollars)", suffix: " million" },
    ],
    [
      "From 1.2 billion it grew to 8.2 billion people.",
      { title: "People", bars: [{ value: 1.2 }, { value: 8.2 }] },
      { title: "People", bars: [{ value: 1.2 }, { value: 8.2 }], suffix: " billion" },
    ],
    [
      "First 800,000 came, then 1.2 million.",
      { title: "Guests, in thousands", bars: [{ value: 800 }, { value: 1200 }] },
      { title: "Guests", bars: [{ value: 800000 }, { value: 1200000 }] },
    ],
  ];
  for (const [said, shown, right] of cases) expect(inSaidSize(shown, said, "en")).toEqual(right);
  // Nothing changes when the size is there, when the figure itself was said, or when nobody said it.
  const kept: [string, object][] = [
    ["1.5 million people live here.", { value: 1.5, label: "Million people" }],
    ["1.5 million people live here.", { value: 1.5, suffix: "M", label: "People" }],
    ["It took 3 years and $3 million.", { value: 3, suffix: " years", label: "To build" }],
    ["It cost ₹50 crore.", { value: 50, prefix: "₹", suffix: " Cr", label: "Cost" }],
    ["It cost $50 million.", { value: 50, prefix: "$", suffix: " mn", label: "Cost, in millions" }],
    [
      "From 1.2 billion it grew to 8.2 billion people.",
      { title: "Population (billions)", bars: [{ value: 1.2 }, { value: 8.2 }] },
    ],
    ["It cost $50 million.", { value: 50, prefix: "$", label: "Cost ($ millions)" }],
    ["24 lamps in millions of homes.", { value: 24, label: "Lamps in millions of homes" }],
  ];
  for (const [said, shown] of kept)
    expect(inSaidSize({ ...shown }, said, "en"), said).toEqual(shown);
});

test("a label does not say its own figure again", () => {
  const cases: [string, number, string][] = [
    ["Paid in: $12,000", 12000, "Paid in"],
    ["40 years: about", 262000, "40 years"],
    ["30 years: about $122,000", 122000, "30 years"],
    ["$5,300 of growth", 5300, "Growth"],
    ["Fees (2%)", 2, "Fees"],
    // Figures that say something else stay.
    ["Under 2%", 2, "Under 2%"],
    ["Cats: 15 hours", 15, "Cats: 15 hours"],
    ["At least $5,300", 5300, "At least $5,300"],
    ["30 years: over $122,000", 122000, "30 years: over $122,000"],
    ["30% of people", 30, "30% of people"],
    ["Year 1", 1, "Year 1"],
    ["First 10 years", 17300, "First 10 years"],
    ["On $17,300", 1200, "On $17,300"],
    ["Paid in", 12000, "Paid in"],
  ];
  for (const [label, value, left] of cases)
    expect(labelWithoutValue(label, value, "en"), label).toBe(left);
  // Nothing would be left, so the label stays and is not empty.
  const { levels } = tidy({ levels: [{ label: "About $17,300", value: 17300 }] }, [], "en");
  expect(levels).toEqual([{ label: "About $17,300", value: 17300 }]);
});

test("a time stands in one piece above its label", () => {
  const time = (suffix: string, label: string) => tidy({ value: 12, suffix, label }, [], "en");
  const whole = { value: 12, suffix: " h 25 min", label: "from one high tide to the next" };
  expect(time(" hours 25", "minutes from one high tide to the next")).toEqual(whole);
  expect(time(" hours", "and 25 minutes from one high tide to the next")).toEqual(whole);
  expect(time(" min 25", "seconds to boil")).toMatchObject({ suffix: " min 25 s" });
  const counts = { value: 12, from: 3, suffix: " hours 25", label: "minutes to the next tide" };
  expect(tidy({ ...counts }, [], "en")).toEqual(counts);
  // Nothing would be left to say what it is, or it is one figure.
  expect(time(" hours 25", "minutes")).toMatchObject({ suffix: " hours 25", label: "minutes" });
  expect(time(" hours", "of 25 are spent asleep")).toMatchObject({ suffix: " hours" });
});

test("two people keep their sides, whoever speaks first", () => {
  const maya = { name: "Maya, 65", look: "maya" };
  const leo = { name: "Leo, 65", look: "leo" };
  const lines = [{ by: 0, text: "It added up." }, { by: 1, text: "Long hill." }, { text: "Yes." }];
  const right = {
    people: [maya, leo],
    lines: [
      { by: 1, text: "It added up." },
      { by: 0, text: "Long hill." },
      { by: 1, text: "Yes." },
    ],
  };
  expect(tidy({ people: [leo, maya], lines }, ["Maya Rao", "Leo"], "en")).toEqual(right);
  expect(tidy(right, ["Maya Rao", "Leo"], "en")).toEqual(right);
  const strangers = { people: [leo, maya], lines };
  expect(tidy(strangers, ["Ada"], "en")).toEqual(strangers);
});

test("a journey gives every stop a figure, or none", () => {
  const stops = [{ label: "10 years", value: 17300 }, { label: "Paid in: $48,000" }];
  expect(hiddenFigures("travel", { stops })[0]).toContain('"Paid in: $48,000" has none');
  expect(hiddenFigures("travel", { stops: [stops[0]] })).toEqual([]);
  expect(hiddenFigures("travel", { stops: [stops[1]] })).toEqual([]);
});
