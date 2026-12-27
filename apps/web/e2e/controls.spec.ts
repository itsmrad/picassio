import { expect, type Page, test } from "@playwright/test";
import { createServer, type ViteDevServer } from "vite";

let vite: ViteDevServer;
test.beforeAll(async () => {
  vite = await createServer({
    cacheDir: "node_modules/.e2e-vite",
    logLevel: "error",
    optimizeDeps: { entries: ["e2e/controls.html"] },
    server: { port: 0, hmr: false },
  });
  await vite.listen();
});
test.afterAll(() => vite.close());
test.beforeEach(async ({ page }) => {
  await page.goto(`${vite.resolvedUrls!.local[0]}e2e/controls.html`);
});

const calls = (page: Page) => page.getByLabel("Calls");

test("a slider ends its drag when it stops where it began, or is interrupted", async ({ page }) => {
  const slider = page.getByRole("slider", { name: "Volume" });
  const box = (await slider.boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 60, y, { steps: 3 });
  await page.mouse.move(x, y, { steps: 3 });
  await page.mouse.up();
  await expect(calls(page)).toHaveText(/volume drag null$/);
  await page.getByRole("button", { name: "Volume to 10" }).click();
  await expect(slider).toHaveAttribute("aria-valuenow", "10");

  await page.getByRole("button", { name: "Clear" }).click();
  await slider.dispatchEvent("pointerdown", { pointerId: 1, button: 0, clientX: x, clientY: y });
  await slider.dispatchEvent("pointercancel", { pointerId: 1 });
  await expect(calls(page)).toHaveText(/volume drag null$/);
  await expect(slider).toHaveAttribute("aria-valuenow", "10");
});

test("a slider saves once per key press and still follows its value", async ({ page }) => {
  const slider = page.getByRole("slider", { name: "Volume" });
  await slider.focus();
  await page.keyboard.press("ArrowRight");
  await expect(calls(page)).toHaveText("volume 51");
  await page.getByRole("button", { name: "Volume to 10" }).click();
  await expect(slider).toHaveAttribute("aria-valuenow", "10");
});

test("a number field: Escape cancels, and a limit is not a change", async ({ page }) => {
  const size = page.getByRole("spinbutton", { name: "Size" });
  await size.click();
  await size.fill("20");
  await size.press("Escape");
  await expect(size).toHaveValue("50");
  await expect(calls(page)).toHaveText("");
  await size.click();
  await size.press("Shift+ArrowUp");
  await expect(calls(page)).toHaveText("size 60");
  await size.press("ArrowUp");
  await expect(calls(page)).toHaveText("size 60");
});

test("a mixed number field changes only when someone types a number", async ({ page }) => {
  const scale = page.getByRole("spinbutton", { name: "Scale" });
  const box = (await scale.boundingBox())!;
  await page.mouse.move(box.x + 20, box.y + 5);
  await page.mouse.down();
  await page.mouse.move(box.x + 60, box.y + 5, { steps: 4 });
  await page.mouse.up();
  await expect(scale).toBeFocused();
  await scale.press("ArrowUp");
  await expect(calls(page)).toHaveText("");
  await scale.fill("80");
  await scale.press("Enter");
  await expect(calls(page)).toHaveText("scale 80");
});

test("a color field stops choosing when the color is back where it began", async ({ page }) => {
  const choose = (color: string) =>
    page.getByLabel("Color, choose").evaluate((input: HTMLInputElement, value) => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      set.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }, color);
  await choose("#112233");
  await choose("#00aaff");
  await expect(calls(page)).toHaveText("color drag #112233, color drag null");
  await page.getByRole("button", { name: "Color to red" }).click();
  await expect(page.getByLabel("Color", { exact: true })).toHaveValue("FF0000");
});

test("closing a dialog gives the focus back to what opened it", async ({ page }) => {
  const button = page.getByRole("button", { name: "Open dialog" });
  await button.click();
  await expect(page.getByLabel("Inside")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(button).toBeFocused();

  const menu = page.getByRole("button", { name: "Menu" });
  await menu.click();
  await page.getByRole("menuitem", { name: "Open from menu" }).click();
  await expect(page.getByLabel("Inside")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(menu).toBeFocused();
});

test("in a popover, Delete is left alone and undo still works", async ({ page }) => {
  await page.getByRole("button", { name: "Open popover" }).click();
  await page.getByRole("button", { name: "Plain button" }).focus();
  await page.keyboard.press("Delete");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(calls(page)).toHaveText("undo");
});

test("fields can be seen in a popover, and a wrong field shows the focus", async ({ page }) => {
  const look = (label: string, name: "backgroundColor" | "outlineWidth" | "outlineColor") =>
    page.getByLabel(label).evaluate((e, key) => getComputedStyle(e)[key], name);
  const button = page.getByRole("button", { name: "Open popover" });
  await button.click();
  expect(await look("In popover", "backgroundColor")).not.toBe(
    await look("A popover", "backgroundColor"),
  );
  await page.keyboard.press("Escape");
  // Closing gives the focus back, which would take it from the field below.
  await expect(button).toBeFocused();
  const before = await look("Wrong", "outlineColor");
  await page.getByLabel("Wrong").focus();
  expect(await look("Wrong", "outlineWidth")).toBe("2px");
  expect(await look("Wrong", "outlineColor")).not.toBe(before);
});
