import { AxeBuilder } from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { newProject, signUp } from "./helpers.ts";

/** Names, roles, contrast, and nothing wider than the screen. */
async function check(page: Page) {
  // The samples are pictures in a style's own colours, and the outline of the letters is not counted.
  const samples = '[role="img"][aria-label="Captions in this style"]';
  const { violations } = await new AxeBuilder({ page }).exclude(samples).analyze();
  expect(
    violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`),
    page.url(),
  ).toEqual([]);
  const extra = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(extra, `${page.url()} scrolls sideways`).toBe(0);
}

for (const theme of ["dark", "light"]) {
  for (const width of [390, 1280]) {
    test(`pages are readable in ${theme} at ${width} pixels`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      // So that no colour is measured halfway through a change.
      await page.emulateMedia({ reducedMotion: "reduce" });
      // Text cannot be read half way through a change of colour, and a check can land there.
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.addInitScript((name) => localStorage.setItem("picassio.theme", name), theme);
      await page.goto("/");
      await expect(page.getByLabel("Email")).toBeVisible();
      await check(page);
      await signUp(page);
      await check(page);
      await newProject(page);
      await check(page);
      for (const path of [
        "/",
        "/bin",
        "/styles",
        "/settings",
        "/settings/appearance",
        "/settings/api-keys",
        "/settings/webhooks",
        "/settings/connect",
      ]) {
        await page.goto(path);
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        await expect(page.getByRole("status")).toBeHidden();
        await check(page);
      }
    });
  }
}
