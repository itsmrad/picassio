import { expect, test } from "./setup.ts";

test("things are made for a price shown before, survive a reload, and go on the timeline", async ({
  page,
  project,
}) => {
  await page.getByRole("tab", { name: "Generate" }).click();
  const prompt = page.getByLabel("Prompt");
  const generate = page.getByRole("button", { name: /^Generate/ });
  const made = (text: string) => page.getByRole("listitem").filter({ hasText: text });
  // The price is there before the words are.
  await expect(generate).toHaveText(/under \$0\.01/);
  await expect(generate).toBeDisabled();

  // A picture, straight to the timeline.
  await prompt.fill("A blue cup");
  await page.getByLabel("Put it at the playhead when ready").click();
  await expect(generate).toHaveText(/under \$0\.01/);
  await page.getByRole("radio", { name: "4" }).click();
  await expect(generate).toHaveText(/\$0\.02/);
  await page.getByRole("radio", { name: "1", exact: true }).click();
  await generate.click();
  await expect(page.getByText("Added to the timeline at 0:00.").first()).toBeVisible();
  const clips = async () => (await project.doc()).tracks.flatMap((t) => t.clips);
  await expect.poll(async () => (await clips()).map((c) => c.type)).toEqual(["image"]);

  // The picture becomes the start of a video, with that video's own price.
  await page.getByLabel("Put it at the playhead when ready").click();
  await page.getByRole("button", { name: "More for A blue cup" }).click();
  await page.getByRole("menuitem", { name: "Make a video from it" }).click();
  await expect(page.getByRole("button", { name: "Remove A blue cup" })).toBeVisible();
  await prompt.fill("The cup turns");
  await expect(generate).toHaveText(/\$0\.40/);
  await generate.click();
  await expect(made("The cup turns").getByText("Add to timeline")).toBeVisible({ timeout: 20_000 });

  // Work goes on through a reload, and can be stopped.
  await prompt.fill("A slow turn");
  await generate.click();
  await expect(made("A slow turn").getByText("Waiting, 3 ahead")).toBeVisible();
  await page.reload();
  await expect(made("A slow turn").getByText("Waiting, 3 ahead")).toBeVisible();
  await made("A slow turn").getByRole("button", { name: "Cancel" }).click();
  await expect(made("A slow turn").getByText("Cancelled.")).toBeVisible();

  // A refusal says why, also when it comes before the answer to the button.
  await page.route("**/api/generate", async (route) => {
    const response = await route.fetch();
    await new Promise((later) => setTimeout(later, 1500));
    await route.fulfill({ response });
  });
  await prompt.fill("Something forbidden");
  await generate.click();
  const refused = made("Something forbidden");
  await expect(refused.getByText("fal refused this content. Change the prompt.")).toBeVisible();
  await expect(generate).toBeEnabled();
  await expect(refused.getByRole("button", { name: "Try again" })).toBeVisible();
  // The settings come back for another try.
  await refused.getByRole("button", { name: "Try again" }).click();
  await expect(refused.getByText("Add to timeline")).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "More for The cup turns" }).click();
  await page.getByRole("menuitem", { name: "Use these settings" }).click();
  await expect(prompt).toHaveValue("The cup turns");
  await expect(page.getByRole("button", { name: "Remove A blue cup" })).toBeVisible();
  expect(await clips()).toHaveLength(1);
});
