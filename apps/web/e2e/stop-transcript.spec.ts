import { basename } from "node:path";
import { expect, media, test, upload } from "./setup.ts";

test("a free transcript that takes long can be stopped", async ({ page, project }) => {
  // The model is a large download, so its work is made up here.
  let job: Record<string, unknown> | undefined;
  await page.route(/\/api\/projects\/\w+\/jobs\?type=asset\.transcribe/, (route) =>
    route.fulfill({ json: job ? [job] : [] }),
  );
  await page.route("**/api/jobs/tsk_talk/cancel", (route) => {
    job = { ...job, status: "cancelled" };
    return route.fulfill({ json: job });
  });
  const talk = media("talk.wav", "sine=220:d=7");
  await upload(page, talk);
  await page.getByRole("button", { name: `More for ${basename(talk)}` }).click();
  await page.getByRole("menuitem", { name: "Add as voice" }).click();
  await expect.poll(async () => Object.keys((await project.doc()).assets).length).toBe(1);
  const [assetId] = Object.keys((await project.doc()).assets);
  job = {
    ...{ id: "tsk_talk", type: "asset.transcribe.local", projectId: project.id, assetId },
    ...{ status: "running", progress: 0.4, message: "Listening in English" },
    ...{ result: null, error: null, createdAt: new Date().toISOString(), finishedAt: null },
  };
  await page.reload();
  await page.getByRole("tab", { name: "Captions" }).click();

  await expect(page.getByText("Listening in English")).toBeVisible();
  await page.getByRole("button", { name: /^Stop listening to/ }).click();
  await expect(page.getByText("Listening in English")).toBeHidden();
  // It can be started again.
  await expect(page.getByRole("combobox", { name: "Spoken language" })).toBeVisible();
});
