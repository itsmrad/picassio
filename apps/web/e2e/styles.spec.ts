import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { FAST, makeReference } from "../../server/test/style/references.ts";

test.beforeEach(async ({ page, baseURL }) => {
  await page.request.post("/api/auth/sign-up/email", {
    headers: { origin: baseURL! },
    data: {
      name: "Ana",
      email: `ana-${crypto.randomUUID()}@example.com`,
      password: "correct horse battery",
    },
  });
  await page.goto("/styles");
});

test("a style is learned from an uploaded video, then changed and locked", async ({ page }) => {
  test.setTimeout(60_000);
  const dir = await mkdtemp(join(tmpdir(), "picassio-e2e-video-"));
  const video = await makeReference(dir, "Fast talk", { ...FAST, shots: FAST.shots.slice(0, 5) });
  await page.getByRole("button", { name: "Copy a style" }).click();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Upload videos" }).click();
  await (await chooser).setFiles(video);
  await expect(page.getByRole("progressbar")).toBeVisible();

  await expect(page.getByRole("img", { name: /^Shots of Fast talk/ })).toBeVisible({
    timeout: 45_000,
  });
  await rm(dir, { recursive: true });
  await expect(page.getByRole("img", { name: "Captions in this style" })).toBeVisible();
  const shot = page.getByRole("listitem").filter({ hasText: "Typical shot length" });
  await expect(shot.getByText("Likely")).toBeVisible();
  await shot
    .getByRole("button", { name: /see 0:0/ })
    .first()
    .click();
  await expect(page.getByText(/in Fast talk/)).toBeVisible();
  await page.keyboard.press("Escape");

  const length = shot.getByRole("spinbutton");
  await length.fill("2.5");
  await length.press("Enter");
  await expect(shot.getByText("Yours")).toBeVisible();
  await page.reload();
  await expect(length).toHaveValue("2.5");
  await shot.getByRole("button", { name: /^Unlock/ }).click();
  await expect(shot.getByText("Likely")).toBeVisible();
  await expect(length).not.toHaveValue("2.5");
});

test("a ready-made style can be started from, renamed, and deleted", async ({ page }) => {
  await page.getByRole("button", { name: /Calm explainer/ }).click();
  const name = page.getByRole("textbox", { name: "Name of this style" });
  await expect(name).toHaveValue("Calm explainer");
  await name.fill("House style");
  await name.press("Enter");
  await page.getByRole("button", { name: "All styles" }).click();
  await page.getByRole("link", { name: /House style/ }).click();
  await page.getByRole("button", { name: "Delete" }).click();
  await page.getByRole("button", { name: "Delete style" }).click();
  await expect(page.getByText("No styles yet")).toBeVisible();
});

test("a link that is not one video is refused, and says what to paste", async ({ page }) => {
  await page.getByRole("button", { name: "Copy a style" }).click();
  await page.getByRole("textbox", { name: "Link to a video" }).fill("https://example.com/video");
  await page.getByRole("button", { name: "Add link" }).click();
  await expect(
    page.getByText("Paste the link of one YouTube or Instagram video.", { exact: true }),
  ).toBeVisible();
});
