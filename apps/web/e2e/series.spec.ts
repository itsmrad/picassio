import { expect, test } from "./base.ts";
import { addTitle, newProject, renameTo, savedTitles, signUp, titles } from "./helpers.ts";

test("a series: three episodes, another order, one opened and edited, and back", async ({
  page,
}) => {
  await signUp(page);
  await newProject(page);
  await renameTo(page, "Harbour");
  await page.getByRole("button", { name: "All projects" }).click();
  await page.getByRole("button", { name: "Options for Harbour" }).click();
  await page.getByRole("menuitem", { name: "Series" }).click();

  await page.getByRole("button", { name: "New series" }).click();
  await page.getByRole("dialog").getByLabel("Name").fill("Tides");
  await page.keyboard.press("Enter");
  const series = page.getByRole("region", { name: "Tides" });
  await expect(series.getByText("No episodes yet. Add the first one.")).toBeVisible();
  for (const name of ["Low", "High", "Storm"]) {
    await series.getByRole("button", { name: "Add episode" }).click();
    await page.getByLabel("Episode name").fill(name);
    await page.keyboard.press("Enter");
    await expect(series.getByRole("link", { name })).toBeVisible();
  }
  const rows = series.getByRole("listitem");
  const order = (...names: string[]) =>
    expect(rows).toHaveText(names.map((name, i) => new RegExp(`^Episode ${i + 1}.*${name}`)));
  await order("Low", "High", "Storm");

  // By keyboard, where the handle keeps the focus, and by hand.
  const handle = page.getByRole("button", { name: "Move Storm" });
  await handle.focus();
  await page.keyboard.press("ArrowUp");
  await expect(page.getByText("Storm is now episode 2.")).toBeAttached();
  await order("Low", "Storm", "High");
  await expect(handle).toBeFocused();
  const from = (await page.getByRole("button", { name: "Move Low" }).boundingBox())!;
  const to = (await rows.last().boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x, to.y + to.height - 4, { steps: 8 });
  await page.mouse.up();
  await order("Storm", "High", "Low");
  await page.reload();
  await order("Storm", "High", "Low");

  // To a season of its own and back, still by keyboard.
  await series.getByRole("button", { name: "Options for Tides" }).click();
  await page.getByRole("menuitem", { name: "Add season" }).click();
  await page.getByLabel("Episode name").fill("Calm, and what they say about it at the old quay");
  await page.keyboard.press("Enter");
  const calm = page.getByRole("button", { name: "Move Calm" });
  const second = page.getByRole("list", { name: "Tides, season 2" });
  await expect(second.getByRole("listitem")).toHaveCount(1);
  await calm.focus();
  await page.keyboard.press("ArrowUp");
  await expect(second).toBeHidden();
  await order("Storm", "High", "Low", "Calm");
  await expect(calm).toBeFocused();

  // A long name leaves room for what is beside it.
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 390, height: 844 });
  const options = page.getByRole("button", { name: "Options for Calm" });
  await options.scrollIntoViewIfNeeded();
  expect((await options.boundingBox())!.x).toBeLessThan(390 - 28);
  await page.setViewportSize(size);

  await series.getByRole("link", { name: "High" }).click();
  await expect(page.getByLabel("Episode name")).toHaveValue("High");
  await addTitle(page, "Spring tide");
  await expect.poll(() => savedTitles(page)).toEqual(["Spring tide"]);
  // An address by hand ends where the episode is listed.
  const episode = new URL(page.url()).pathname;
  await page.goto(`${episode}/series`);
  await expect(rows).toHaveCount(4);
  expect(new URL(page.url()).hash).toBe(`#${episode.split("/").at(-1)}`);
  await series.getByRole("link", { name: "High" }).click();
  await expect(page.getByLabel("Episode name")).toHaveValue("High");
  expect(await titles(page)).toEqual(["Spring tide"]);
  await page.getByRole("button", { name: "Back to the series" }).click();
  await expect(page.getByRole("heading", { name: "Series" })).toBeVisible();
  await expect(rows.nth(1)).toHaveText(/High.*0:01/);

  // An episode is not one more project.
  await page.goto("/");
  await expect(page.getByRole("link", { name: "Harbour" })).toBeVisible();
  await expect(page.getByRole("link", { name: "High" })).toHaveCount(0);
});
