import type { Page } from "@playwright/test";
import { expect, test } from "./setup.ts";

const PICTURE = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);
async function openStock(page: Page) {
  const seen: string[] = [];
  await page.route(/upload\.wikimedia\.org|pexels\.com/, (route) => {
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
  browserName,
}) => {
  // The others have no such permissions, and ask the person at every read.
  const canReadClipboard = browserName === "chromium";
  if (canReadClipboard) await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const seen = await openStock(page);
  await search(page, "no such thing");
  await expect(page.getByText("Nothing found")).toBeVisible();
  await search(page, "hill");
  const panel = page.getByRole("tabpanel", { name: "Library" });
  const hill = panel.getByRole("listitem").filter({ hasText: /^Hill-1A/ });
  await expect(hill.getByRole("link", { name: /^Asha, Wikimedia Commons/ })).toHaveAttribute(
    "href",
    "https://upload.wikimedia.org/about/Hill-1",
  );
  await expect(hill).toContainText("CC BY 4.0 (opens a new tab), name the author");
  // The page is allowed to load it.
  await expect.poll(() => seen).toContain("https://upload.wikimedia.org/thumb/1");

  await expect(panel.getByRole("listitem")).toHaveCount(20);
  // The first try to get more fails, and can be repeated.
  await page.route(/\/api\/stock\?.*page=2/, (route) => route.abort(), { times: 1 });
  await panel.getByRole("button", { name: "Show more" }).press("Enter");
  await panel.getByRole("button", { name: "Try again" }).press("Enter");
  await expect(panel.getByRole("listitem")).toHaveCount(21);
  await expect(panel.getByRole("listitem").last().getByRole("link").first()).toBeFocused();
  await expect(panel.getByRole("button", { name: "Show more" })).toBeHidden();

  await hill.getByRole("button", { name: "Add to media: Hill-1" }).press("Enter");
  const add = hill.getByRole("button", { name: "Add to timeline: Hill-1" });
  await expect(add).toBeFocused({ timeout: 20_000 });
  expect((await project.doc()).tracks.flatMap((t) => t.clips)).toEqual([]);
  await add.press("Enter");
  await expect.poll(async () => (await project.doc()).tracks[0]!.clips.length).toBe(1);

  await page.getByRole("tab", { name: "Library" }).click();
  await page.getByRole("radio", { name: "Your media" }).click();
  await page.getByRole("button", { name: "More for Hill-1" }).click();
  await page.getByRole("menuitem", { name: "Copy credit" }).click();
  await expect(page.getByText("Credit copied.").first()).toBeVisible();
  if (!canReadClipboard) return;
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    '"Hill-1" by Asha, https://upload.wikimedia.org/about/Hill-1, CC BY 4.0, https://creativecommons.org/licenses/by/4.0/',
  );
});

test("more results leave the focus with a person who went on", async ({ page, project: _ }) => {
  await openStock(page);
  await search(page, "hill");
  const results = page.getByRole("tabpanel", { name: "Library" }).getByRole("listitem");
  await expect(results).toHaveCount(20);
  let answer = () => {};
  const held = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await page.route(/\/api\/stock\?.*page=2/, async (route) => {
    await held;
    await route.continue();
  });
  await page.getByRole("button", { name: "Show more" }).click();
  const field = page.getByRole("searchbox", { name: "Search stock media" });
  await field.fill("coin");
  answer();
  await expect(results).toHaveCount(21);
  await expect(field).toBeFocused();
});

test("two pictures of one page are two pictures", async ({ page, project }) => {
  await openStock(page);
  await search(page, "coin");
  await page.getByRole("button", { name: "Add to media: Front" }).click();
  await expect(page.getByRole("button", { name: "Add to timeline: Front" })).toBeVisible({
    timeout: 20_000,
  });
  await page.getByRole("button", { name: "Add to media: Back" }).click();
  await page.getByRole("button", { name: "Add to timeline: Back" }).click({ timeout: 20_000 });
  const names = async () => Object.values((await project.doc()).assets).map((a) => a.name);
  await expect.poll(names).toEqual(["Back"]);
});

test("a search uses a key added later, and does not follow into another project", async ({
  page,
  project: _,
}) => {
  await openStock(page);
  await search(page, "hill");
  await expect(page.getByRole("link", { name: /^Asha, Wikimedia Commons/ }).first()).toBeVisible();
  const { request } = page.context();
  const headers = { origin: new URL(page.url()).origin };
  const saved = await request.put("/api/providers/pexels/key", {
    headers,
    data: { key: "made-up-for-this-test" },
  });
  expect(saved.ok(), await saved.text()).toBe(true);
  await page.evaluate(() =>
    document.dispatchEvent(new Event("visibilitychange", { bubbles: true })),
  );
  await expect(page.getByRole("link", { name: /^Joey, Pexels/ })).toBeVisible();

  await request.post("/api/projects", { headers, data: { name: "Another" } });
  await page.getByRole("button", { name: "All projects" }).click();
  await page
    .getByRole("link", { name: /Another/ })
    .first()
    .click();
  await page.getByRole("tab", { name: "Library" }).click();
  await page.getByRole("radio", { name: "Stock" }).click();
  await expect(page.getByRole("searchbox", { name: "Search stock media" })).toHaveValue("");
  await expect(page.getByText("Free to use in any video")).toBeVisible();
});

test("a source that needs a free key says where to add it", async ({ page, project: _ }) => {
  await openStock(page);
  await page.getByRole("combobox", { name: "Kind of stock media" }).click();
  await page.getByRole("option", { name: "Video" }).click();
  await search(page, "hill");
  await page.getByRole("combobox", { name: "Where to search" }).click();
  await page.getByRole("option", { name: "Pixabay" }).click();
  await expect(page.getByRole("link", { name: /^Settings/ })).toHaveAttribute(
    "href",
    "/settings/your-keys#pixabay",
  );
  await page.getByRole("combobox", { name: "Where to search" }).click();
  await page.getByRole("option", { name: "Pexels" }).click();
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
  // Safari's engine does not say what a video is asked for.
  expect(asked.resourceType()).toMatch(/^(media|other)$/);
});

test("a stock sound is found and copied", async ({ page, project: _ }) => {
  await openStock(page);
  await page.getByRole("combobox", { name: "Kind of stock media" }).click();
  await page.getByRole("option", { name: "Sound" }).click();
  await expect(page.getByRole("combobox", { name: "Where to search" })).toBeHidden();
  await search(page, "rain");
  await expect(page.getByRole("button", { name: "Listen to Rain" })).toBeVisible();
  await page.getByRole("button", { name: "Add to media: Rain" }).click();
  await expect(page.getByRole("button", { name: "Add to timeline: Rain" })).toBeVisible({
    timeout: 20_000,
  });
});
