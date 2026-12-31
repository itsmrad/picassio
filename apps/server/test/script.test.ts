import { expect, test } from "vitest";
import { checkWords, type Known, numbersToCheck, secondsOf } from "../src/script/check.ts";
import { GUIDES, guideText, KIND_NAMES, type Kind } from "../src/script/index.ts";

const check = (
  kind: Kind,
  said: string[],
  { shown = [], seconds, ...known }: { shown?: string[]; seconds?: number } & Partial<Known> = {},
) => checkWords(kind, { said, shown, seconds }, { given: "", ...known }).join("\n");

test("each kind says how it opens and ends with a last test", () => {
  for (const kind of KIND_NAMES) {
    expect(guideText(kind)).toContain("belongs to a picture in which something already happens");
    expect(GUIDES[kind].text.split("LAST TEST: ")).toHaveLength(2);
  }
});

test("videos of one kind do not all begin alike", () => {
  const { openings } = GUIDES.explainer;
  expect(guideText("explainer", () => 0)).toContain(openings![0]);
  expect(guideText("explainer", () => 0.999)).toContain(openings!.at(-1));
  expect(guideText("explainer", () => 0)).not.toContain(openings![1]);
  expect(guideText("talk")).not.toContain("This time");
});

test("an opening before anything has happened is refused", () => {
  for (const first of [
    "Have you ever wondered why bread rises?",
    "Hey guys, this is bread.",
    "Here are five facts about bread.",
    "In this video we bake.",
    "Today we're baking bread.",
    "नमस्ते दोस्तों, आज रोटी.",
  ])
    expect(check("explainer", [first])).toContain("before anything has happened");
  for (const first of ["Today my bread bit me.", "Highways are made of bread.", "Imagined bread."])
    expect(check("explainer", [first])).toBe("");
});

test("worn phrases are found, also over two sentences, but not when the user wrote them", () => {
  const said = ["Bread is hot.", "No yeast. No oven.", "Only a pan makes this a game-changer."];
  expect(check("facts", said)).toContain('"game-changer"');
  expect(check("facts", said)).toContain('"No yeast. No oven."');
  const given = "say: Only a pan makes this a game-changer. No yeast. No oven.";
  expect(check("facts", said, { given })).toBe("");
  expect(check("facts", ["It's not just bread, it's a brick."])).toContain("a hundred videos");
});

test("an ad has only the figures and promises of the user", () => {
  const given = "20 second ad for my handmade candles, 499 rupees";
  const clean = ["I pour these by hand.", "Four hundred ninety-nine rupees."];
  expect(check("ad", clean, { given, shown: ["₹499"] })).toBe("");
  const bad = check("ad", [...clean, "Each burns for 40 hours.", "Our premium wax."], { given });
  expect(bad).toContain("The user gave no 40 hour");
  expect(bad).toContain('"premium"');
  expect(check("ad", ["Get 5 rupees back."], { given })).toContain("The user gave no 5");
});

test("a number of the user may be written in another way", () => {
  const called = { given: "ad, call 9876543210" };
  expect(check("ad", ["Call 98765 43210."], called)).toBe("");
  expect(check("ad", ["Call +91 98765-43210."], called)).toBe("");
  expect(check("ad", ["Call 98765 43211."], called)).toContain("The user gave no 98765");
  expect(check("ad", ["Call 9876543210."], { given: "ad, +91 98765 43210" })).toBe("");
  expect(check("ad", ["सिर्फ़ ₹299।"], { given: "मेरे साबुन का विज्ञापन, ₹२९९" })).toBe("");
  expect(check("ad", ["सिर्फ़ ₹२९९।"], { given: "साबुन, 299 रुपये" })).toBe("");
  expect(check("ad", ["सिर्फ़ ₹३९९।"], { given: "साबुन, ₹२९९" })).toContain("The user gave no 399");
});

test("the order of an ad is drawn each time, with the price before what to do next", () => {
  const orders = new Set<string>();
  // Every lot that can be drawn.
  for (let lot = 0; lot < 24; lot++) {
    const drawn = [0, (lot % 4) / 4, (Math.floor(lot / 4) % 3) / 3, Math.floor(lot / 12) / 2, 0];
    const order = guideText("ad", () => drawn.shift()!).match(/after the first line: (.*?)\./)![1]!;
    expect(order.split(", then ").sort()).toEqual(
      ["the one detail", "the price", "the promise", "what to do next"].sort(),
    );
    expect(order.indexOf("the price")).toBeLessThan(order.indexOf("what to do next"));
    orders.add(order);
  }
  expect(orders.size).toBe(12);
  expect(guideText("explainer")).not.toContain("THE ORDER THIS TIME");
  // An ad that opens with the price does not come to it again.
  const { openings, points } = GUIDES.ad;
  const at = (openings!.indexOf(points!.price) + 0.5) / openings!.length;
  const drawn = [at, 0, 0, 0, 0];
  expect(guideText("ad", () => drawn.shift()!)).toContain(
    "after the first line: what to do next, then the promise, then the one detail.",
  );
});

test("a telephone number is known beside another number", () => {
  const isFine = (given: string, line: string) => check("ad", [line], { given }) === "";
  for (const given of [
    "9876543210\n299 rupees",
    "299 rupees\n9876543210",
    "9876543210 299 rupees",
    "soap 299 98765 43210",
    "98765.43210",
    "(98765) 43210 open 9-6",
  ]) {
    expect(isFine(given, "Call 98765 43210."), given).toBe(true);
    expect(isFine(given, "Call +91 98765 43210."), given).toBe(true);
    expect(isFine(given, "Call 98765 43211."), given).toBe(false);
  }
  expect(isFine("call 555.123.4567", "Call 555 123 4567.")).toBe(true);
  expect(isFine("9876543210 299 rupees", "It is ₹299. Call 98765 43210 2 times.")).toBe(true);
  // What stands beside it is still looked at.
  expect(isFine("9876543210 299 rupees", "Call 98765 43210 399 rupees.")).toBe(false);
  expect(isFine("call 022-2345-6789", "Call 022 2345 6789.")).toBe(true);
  expect(isFine("call 022-2345-6789", "Call 044 2345 6789.")).toBe(false);
  expect(isFine("call 9876543210", "Call 98765 4321.")).toBe(false);
});

test("the guide for ads has no sentence to copy", () => {
  const { text } = GUIDES.ad;
  expect(text).toContain("the price always comes before what to do next");
  for (const ready of ["Send me a message", "Come by", "One hundred twenty euros"])
    expect(text).not.toContain(ready);
});

test("figures in facts are allowed, and named so that somebody makes sure", () => {
  const words = { said: ["Honey is 80% sugar.", "A bee has two wings on each side."], shown: [] };
  const known = { given: "facts about honey" };
  expect(checkWords("facts", words, known)).toEqual([]);
  expect(numbersToCheck(words, known)).toEqual(["80 %"]);
});

test("half a bowl is no figure", () => {
  expect(check("story", ["My cat left half his bowl."], { given: "my cat" })).toBe("");
  expect(check("story", ["She fed him for 14 months."], { given: "my cat" })).toContain("14 month");
});

test("a talk has only what was said, with the ums cut out", () => {
  const transcript =
    "So hi. I, um, sold the, you know, company. And I regret it every day. He left.";
  expect(check("talk", ["I sold the company.", "I regret it every day."], { transcript })).toBe("");
  expect(check("talk", ["I sold the shop."], { transcript })).toContain("Nobody says this");
  // The words are there, but not in this order.
  expect(check("talk", ["I regret the company."], { transcript })).toContain("Nobody says this");
  expect(check("talk", ["And I regret it every day."], { transcript })).toContain('with "And"');
  expect(check("talk", ["He left."], { transcript })).toContain("does not know who");
  const twice = ["I sold the company.", "I sold the company."];
  expect(check("talk", twice, { transcript })).toContain("there twice");
});

test("the words fit the length of the video", () => {
  const said = Array.from(
    { length: 10 },
    () => "The bread goes into the pan and comes out as toast.",
  );
  expect(secondsOf(said)).toBe(41);
  expect(check("explainer", said, { seconds: 41 })).toBe("");
  expect(check("explainer", said, { seconds: 20 })).toContain("Take out");
  expect(check("explainer", said, { seconds: 90 })).toContain("Make the video about 41s long");
});

test("texts on the picture are short, and do not repeat the voice", () => {
  const shown = ["He said it was a short walk", "Hour three"];
  expect(check("photos", [], { shown, given: "3 hours, lost" })).toBe("");
  const long = "one two three four five six seven eight nine";
  expect(check("facts", ["Bread sings."], { shown: [long] })).toContain("has 9 words");
  const said = ["A loaf sings when it cools."];
  expect(check("facts", said, { shown: ["A loaf sings when it cools"] })).toContain("says");
});

test("nothing at all is told so", () => {
  expect(check("facts", [])).toContain("no words yet");
  expect(check("facts", ["..."])).toContain("no words yet");
});
