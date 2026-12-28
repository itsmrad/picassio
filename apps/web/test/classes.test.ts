import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { __unstable__loadDesignSystem as loadStyles } from "tailwindcss";
import { expect, test } from "vitest";

const SRC = join(import.meta.dirname, "../src");
/** Classes for colours, text sizes, and corners. The theme has its own, and removes the standard ones. */
const THEMED =
  /^(\S+:)?-?(bg|text|border|outline|ring|fill|stroke|from|via|to|shadow|rounded|divide|decoration|accent|caret)-\S+$/;

const { resolve } = createRequire(import.meta.url);
const styles = await loadStyles(readFileSync(join(SRC, "styles.css"), "utf8"), {
  base: SRC,
  loadStylesheet: async (id, base) => {
    // Other packages bring fonts, not classes.
    const path = id === "tailwindcss" ? resolve("tailwindcss/index.css") : null;
    return { path: path ?? id, base, content: path ? readFileSync(path, "utf8") : "" };
  },
});

test("every class for a colour, a text size, or a corner makes a style", () => {
  const places = new Map<string, string>();
  for (const file of readdirSync(SRC, { recursive: true, encoding: "utf8" })) {
    if (!/\.tsx?$/.test(file)) continue;
    for (const word of readFileSync(join(SRC, file), "utf8").split(/[\s"'`{}]+/)) {
      // "from-link" is an address of the server, not the start of a colour change.
      if (THEMED.test(word) && word !== "from-link") places.set(word, file);
    }
  }
  const words = [...places.keys()];
  const made = styles.candidatesToCss(words);
  const dead = words.filter((_, i) => !made[i]).map((word) => `${word} in ${places.get(word)}`);
  expect(dead, "Not in the theme of styles.css").toEqual([]);
});
