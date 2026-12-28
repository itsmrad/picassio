import { AxeBuilder } from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

/** Names, roles, contrast, room to press, and nothing wider than the screen. */
export async function check(page: Page) {
  // The samples are pictures in a style's own colours, and the outline of the letters is not counted.
  const samples = '[role="img"][aria-label="Captions in this style"]';
  // An open menu floats over the page, outside its landmarks.
  const menu = (await page.getByRole("menu").count()) > 0;
  const { violations } = await new AxeBuilder({ page })
    .exclude(samples)
    .options({ rules: { "target-size": { enabled: true }, region: { enabled: !menu } } })
    .analyze();
  const problems = violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.html}`));
  // A press anywhere along a slider counts, not only on its thumb.
  const isThumb = (problem: string) => /^target-size: .*role="slider"/.test(problem);
  expect(
    problems.filter((p) => !isThumb(p)),
    page.url(),
  ).toEqual([]);
  const extra = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(extra, `${page.url()} scrolls sideways`).toBe(0);
}
