import { expect, test } from "vitest";
import { editingStyle } from "../src/agent/tools/editing-style.ts";
import { STYLE_NAMES, STYLES, styleText } from "../src/editing-styles.ts";

test("every chat pays for one line of each style, and the page is short", async () => {
  for (const name of STYLE_NAMES) {
    expect(STYLES[name]!.length, name).toBeLessThan(270);
    expect(editingStyle.description).toContain(`${name}: ${STYLES[name]}`);
    const page = await styleText(name);
    expect(page.length, name).toBeLessThan(5000);
    expect(page, name).toMatch(/^# /);
    expect(page, name).toContain("FOR EVERY STYLE");
    expect(page, name).toContain("**The voice");
    expect(page, name).toContain("read this style again with details");
  }
});

test("the details of each style have its grade, sound, captions, and three lengths of a plan", async () => {
  for (const name of STYLE_NAMES) {
    const details = await styleText(name, true);
    for (const part of [
      "## Grade",
      "## Sound",
      "## Captions",
      "## Plans",
      "### 30 s",
      "### 60 s",
      "### 10 minutes",
    ])
      expect(details, `${name} ${part}`).toContain(part);
  }
});

test("a style names only sounds that the app has", async () => {
  const { CHOSEN_SOUNDS } = await import("@picassio/core");
  const known = CHOSEN_SOUNDS.map(({ id }) => id);
  const parts = /`((?:hit|riser|tick|pop|bell|chime|click|paper|page|whoosh|thud)[a-z-]*)`/g;
  for (const name of STYLE_NAMES)
    for (const [, sound] of (await styleText(name, true)).matchAll(parts))
      expect(known, `${name} asks for ${sound}`).toContain(sound);
});
