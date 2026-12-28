import { newProject, PASSWORD } from "./helpers.ts";
import { expect, media, test, upload } from "./setup.ts";

test("the next person in the same tab can neither paste nor open what the last one had", async ({
  page,
  project,
}) => {
  await upload(page, media("secret.png", "testsrc2=s=640x360:d=1:r=1"));
  await page.getByRole("button", { name: /^Add .*secret\.png to the timeline$/ }).dblclick();
  const clips = async () => (await project.doc()).tracks.flatMap((track) => track.clips);
  await expect.poll(async () => (await clips()).length).toBe(1);
  const [clip] = await clips();
  await page.locator(`[data-clip="${clip!.id}"]`).click();
  await page.keyboard.press("ControlOrMeta+c");
  await page.keyboard.press("End");
  await page.keyboard.press("ControlOrMeta+v");
  await expect.poll(async () => (await clips()).length).toBe(2);
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();

  const { assetId } = clip as { assetId: string };
  const open = () =>
    page.evaluate(async (url) => {
      const answer = await fetch(url);
      await answer.arrayBuffer();
      return answer.status;
    }, `/api/assets/${assetId}/files/original`);
  expect(await open()).toBe(200);
  // From the browser's own copy, if the server allows it.
  expect(await open()).toBe(200);

  // Nothing here loads the page again: the app must do that itself.
  await page.getByRole("button", { name: "All projects" }).click();
  await page.getByRole("button", { name: "Account" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await page.getByRole("button", { name: "Create an account" }).click();
  await page.getByLabel("Email").fill(`bob-${crypto.randomUUID()}@example.com`);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Make your first video")).toBeVisible();

  expect(await open()).toBe(404);
  await newProject(page);
  await page.keyboard.press("ControlOrMeta+v");
  await expect(page.locator("[data-clip]")).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+k");
  await expect(page.getByRole("combobox", { name: "Find an action" })).toBeFocused();
  await page.keyboard.insertText("Paste");
  await expect(page.getByRole("option", { name: /Paste.*Copy a clip first\./ })).toBeVisible();
});
