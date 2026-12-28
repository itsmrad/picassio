import type { Page } from "@playwright/test";
import { expect, test } from "./setup.ts";

const PICTURE = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);
async function openStock(page: Page) {
  const seen: string[] = [];
  await page.route(/openverse\.org|pexels\.com/, (route) => {
    seen.push(route.request().url());
    return route.fulfill({ contentType: "image/png", body: PICTURE });
  });
  await page.getByRole("tab", { name: "Library" }).click();
  await page.getByRole("radio", { name: "Stock" }).click();
  return seen;
}
const search = async (page: Page, words: string) => {
  const field = page.getByRole("searchbox", { name: "Search stock media" });
  await field.fill(words);
  await field.press("Enter");
};

test("a stock picture is found with its author, copied, and put on the timeline", async ({
  page,
  project,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const seen = await openStock(page);
  await search(page, "no such thing");
  await expect(page.getByText("Nothing found")).toBeVisible();
  await search(page, "hill");
  const panel = page.getByRole("tabpanel", { name: "Library" });
  const hill = panel.getByRole("listitem").filter({ hasText: /^Hill-1A/ });
  await expect(hill.getByRole("link", { name: /^Asha, Openverse/ })).toHaveAttribute(
    "href",
    "https://upload.wikimedia.org/about/Hill-1",
  );
  await expect(hill).toContainText("CC BY 4.0 (opens a new tab), name the author");
  // The page is allowed to load it.
  await expect.poll(() => seen).toContain("https://api.openverse.org/thumb/1");

  await expect(panel.getByRole("listitem")).toHaveCount(20);
  await panel.getByRole("button", { name: "Show more" }).click();
  await expect(panel.getByRole("listitem")).toHaveCount(21);
  await expect(panel.getByRole("button", { name: "Show more" })).toBeHidden();

  await hill.getByRole("button", { name: "Add Hill-1 to your media" }).press("Enter");
  const add = hill.getByRole("button", { name: "Add Hill-1 to the timeline" });
  await expect(add).toBeFocused({ timeout: 20_000 });
  expect((await project.doc()).tracks.flatMap((t) => t.clips)).toEqual([]);
  await add.press("Enter");
  await expect.poll(async () => (await project.doc()).tracks[0]!.clips.length).toBe(1);

  await page.getByRole("tab", { name: "Library" }).click();
  await page.getByRole("radio", { name: "Your media" }).click();
  await page.getByRole("button", { name: "More for Hill-1" }).click();
  await page.getByRole("menuitem", { name: "Copy credit" }).click();
  await expect(page.getByText("Credit copied.").first()).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    '"Hill-1" by Asha, CC BY 4.0, https://upload.wikimedia.org/about/Hill-1',
  );
});

test("clips need a free key, and say where to add it", async ({ page, project: _ }) => {
  await openStock(page);
  await page.getByRole("combobox", { name: "Kind of stock media" }).click();
  await page.getByRole("option", { name: "Video" }).click();
  await search(page, "hill");
  const alert = page.getByRole("alert").filter({ hasText: "Pexels" });
  await expect(alert.getByRole("link", { name: /^Settings/ })).toHaveAttribute(
    "href",
    "/settings/your-keys#pexels",
  );

  const { request } = page.context();
  const saved = await request.put("/api/providers/pexels/key", {
    headers: { origin: new URL(page.url()).origin },
    data: { key: "made-up-for-this-test" },
  });
  expect(saved.ok(), await saved.text()).toBe(true);
  await search(page, "hill");
  await expect(page.getByRole("link", { name: /^Joey, Pexels/ })).toBeVisible();
  const [asked] = await Promise.all([
    page.waitForRequest("https://videos.pexels.com/7.mp4"),
    page.getByRole("button", { name: "Watch Clip by Joey" }).click(),
  ]);
  expect(asked.resourceType()).toBe("media");
});

test("a stock sound is found and copied", async ({ page, project: _ }) => {
  await openStock(page);
  await page.getByRole("combobox", { name: "Kind of stock media" }).click();
  await page.getByRole("option", { name: "Sound" }).click();
  await expect(page.getByRole("combobox", { name: "Where to search" })).toBeHidden();
  await search(page, "rain");
  await expect(page.getByRole("button", { name: "Listen to Rain" })).toBeVisible();
  await page.getByRole("button", { name: "Add Rain to your media" }).click();
  await expect(page.getByRole("button", { name: "Add Rain to the timeline" })).toBeVisible({
    timeout: 20_000,
  });
});
