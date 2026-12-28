import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { LimitsLine, whenItResets } from "../src/ui/limits.tsx";

const now = Date.now();

test("says what is left, not what is used", () => {
  const windows = [
    { id: "hours" as const, used: 0.384, resetsAt: now + 3_600_000 },
    { id: "week" as const, used: 0.9, resetsAt: now + 3 * 86_400_000 },
  ];
  const html = renderToStaticMarkup(createElement(LimitsLine, { limits: { at: now, windows } }));
  expect(html).toContain("5 hours: 62% left");
  expect(html).toMatch(/text-warn[^>]*>Week: 10% left/);
  expect(renderToStaticMarkup(createElement(LimitsLine, { limits: null }))).toContain(
    "after the next answer",
  );
});

test("names the day only when it is not soon", () => {
  const sunday = new Date(2026, 11, 27, 12).getTime();
  expect(whenItResets(sunday + 3_600_000, sunday)).not.toMatch(/[A-Z][a-z]{2}/);
  expect(whenItResets(sunday + 3 * 86_400_000, sunday)).toMatch(/Wed/);
});
