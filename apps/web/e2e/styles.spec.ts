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
  // Said before anything is sent or paid.
  await expect(page.getByText(/small pictures .* AI model.* up to \$0\.10 a video/)).toBeVisible();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Upload videos" }).click();
  await (await chooser).setFiles(video);
  await expect(page.getByRole("progressbar")).toBeVisible();

  await expect(page.getByRole("img", { name: /^Shots of Fast talk/ })).toBeVisible({
    timeout: 45_000,
  });
  await rm(dir, { recursive: true });
  await expect(page.getByText(/ shots, (under )?\$0/)).toBeVisible();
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

test("values stay readable beside a wide picture, and a removed one can come back", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("button", { name: /Calm explainer/ }).click();
  const rows = page.getByRole("region", { name: "Captions" }).getByRole("listitem");
  await expect(rows.first()).toBeVisible();
  const overlaps = await rows.evaluateAll((all) =>
    all.flatMap((row) => {
      const cells = [...row.children].map((c) => {
        const range = document.createRange();
        range.selectNodeContents(c);
        return range.getBoundingClientRect();
      });
      return cells.some(
        (cell, i) => cell.width && cells[i + 1]?.width && cell.right > cells[i + 1]!.left,
      )
        ? [row.textContent]
        : [];
    }),
  );
  expect(overlaps).toEqual([]);

  // The whole sample fits on a phone, in the same shape.
  await page.setViewportSize({ width: 390, height: 844 });
  const sample = page.getByRole("img", { name: "Captions in this style" });
  await expect
    .poll(async () => {
      const { x, width } = (await sample.boundingBox())!;
      return x + width;
    })
    .toBeLessThanOrEqual(390);
  const { width, height } = (await sample.boundingBox())!;
  expect(width / height).toBeCloseTo(16 / 9, 1);
  await page.setViewportSize({ width: 1440, height: 900 });

  const words = rows.filter({ hasText: "Words at a time" });
  const before = await words.getByRole("spinbutton").inputValue();
  await words.getByRole("button", { name: "Remove from this style: Words at a time" }).click();
  await expect(words).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(words.getByRole("spinbutton")).toHaveValue(before);
});

test("a failed video is tried again in its place, also when the style is full", async ({
  page,
}) => {
  await page.getByRole("button", { name: /Calm explainer/ }).click();
  await expect(page.getByRole("textbox", { name: "Name of this style" })).toBeVisible();
  const url = `/api/styles/${page.url().split("/").at(-1)}`;
  const examples = Array.from({ length: 10 }, (_, i) => ({
    ...{
      id: `exm_${i}`,
      styleId: "sty_1",
      name: `Video ${i}`,
      sourceUrl: null,
      assetId: `ast_${i}`,
    },
    ...{ keep: false, status: "failed", error: "We could not read this video.", jobId: null },
    ...{ createdAt: new Date().toISOString(), durationMs: null, costUsd: 0.02, notes: [] },
    canRetry: true,
  }));
  const note = "The pictures could not be described.";
  Object.assign(examples[5]!, { status: "ready", error: null, jobId: "job_5", notes: [note] });
  await page.route("**/api/jobs/job_5", (route) =>
    route.fulfill({
      json: { status: "failed", progress: 0, message: null, error: "The AI model did not answer." },
    }),
  );
  await page.route(`**${url}`, async (route) => {
    const real = await (await route.fetch()).json();
    await route.fulfill({ json: { ...real, examples } });
  });
  const asked: string[] = [];
  await page.route(`**${url}/examples/**`, (route) => {
    if (route.request().method() === "GET") {
      return route.fulfill({ json: { ...examples[5], analysis: null } });
    }
    asked.push(`${route.request().method()} ${new URL(route.request().url()).pathname}`);
    return route.fulfill({ status: 202, json: examples[3] });
  });
  await page.reload();
  const row = page.getByRole("listitem").filter({ hasText: "Video 3" });
  await expect(row).toContainText("It has cost $0.020.");
  await row.getByRole("button", { name: "Try again" }).click();
  await expect.poll(() => asked).toEqual([`POST ${url}/examples/exm_3/retry`]);
  const undescribed = page.getByRole("listitem").filter({ hasText: note });
  await expect(undescribed).toContainText(
    "The AI model did not answer. It has cost $0.020 of at most $0.10.",
  );
  await undescribed.getByRole("button", { name: "Try again" }).click();
  await expect.poll(() => asked.at(-1)).toBe(`POST ${url}/examples/exm_5/retry`);
  await row.getByRole("button", { name: "Remove Video 3" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Keep it" }).click();
  expect(asked).toHaveLength(2);
});
