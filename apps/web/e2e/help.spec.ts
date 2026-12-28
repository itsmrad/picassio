import { expect, test } from "./setup.ts";

test("finds and reads a guide from the editor and the start page, also on a phone", async ({
  page,
  project,
}) => {
  expect(project.id).toBeTruthy();
  await page.getByRole("grid", { name: "Tracks" }).waitFor();
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("combobox", { name: "Find an action" }).fill("help");
  await page.keyboard.press("Enter");
  const help = page.getByRole("dialog", { name: "Help" });
  const search = help.getByRole("searchbox", { name: "Search the guides" });
  await expect(search).toBeFocused();
  await search.fill("zzzzzz");
  await expect(help.getByText("No guide has these words.")).toBeVisible();
  await search.fill("first video");
  await help.getByRole("button", { name: /^Your first video/ }).click();
  await expect(help.getByRole("heading", { level: 1 })).toContainText("first video");
  const image = help.getByRole("img").first();
  await expect
    .poll(() => image.evaluate((i: HTMLImageElement) => i.naturalWidth))
    .toBeGreaterThan(0);

  // A link to another guide stays inside the app.
  await help.getByRole("link", { name: "captions and text" }).click();
  await expect(help.getByRole("heading", { level: 1 })).toContainText(/captions/i);
  await help.getByRole("button", { name: "All guides" }).click();
  await expect(search).toHaveValue("first video");

  // Tables keep their height, and closing Help does not lose the guide.
  await search.fill("editing on the timeline");
  await help.getByRole("button", { name: /^Editing on the timeline/ }).click();
  const table = help.getByRole("table").first();
  expect(await table.evaluate((t) => t.clientHeight)).toBeGreaterThan(50);
  await page.keyboard.press("Escape");
  await expect(help).toBeHidden();
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("combobox", { name: "Find an action" }).fill("help");
  await page.keyboard.press("Enter");
  await expect(help.getByRole("heading", { level: 1 })).toContainText("Editing on the timeline");
  await help.getByRole("button", { name: "All guides" }).click();
  await page.keyboard.press("Escape");
  await expect(help).toBeHidden();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("button", { name: "Account" }).click();
  await page.getByRole("menuitem", { name: "Help" }).click();
  for (const name of [/first video/i, /back/i]) {
    await help.getByRole("button", { name }).first().click();
    const shown = help.getByRole("article");
    const wider = await shown.evaluate((a) => a.scrollWidth - a.clientWidth);
    expect(wider, "nothing sticks out at the side").toBeLessThanOrEqual(0);
    await help.getByRole("button", { name: "All guides" }).click();
  }
});

test("keeps the editor when the guides do not load", async ({ page, project }) => {
  expect(project.id).toBeTruthy();
  const tracks = page.getByRole("grid", { name: "Tracks" });
  await tracks.waitFor();
  await page.route("**/assets/help*.js", (route) => route.abort());
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("combobox", { name: "Find an action" }).fill("help");
  await page.keyboard.press("Enter");
  const help = page.getByRole("dialog", { name: "Help" });
  await expect(help.getByText("This part did not load")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(tracks).toBeVisible();
});
