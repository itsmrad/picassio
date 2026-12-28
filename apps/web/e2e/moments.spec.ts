import { basename } from "node:path";
import type { Page } from "@playwright/test";
import { expect, media, test, upload } from "./setup.ts";

/** Six lines of ten words, one word a second. */
const words = ["Hello", "Nobody", "Always", "So", "Here", "Two"].flatMap((first, line) =>
  Array.from({ length: 10 }, (_, i) => ({
    text: i ? `word${line * 10 + i}${i === 9 ? "." : ""}` : first,
    startMs: (line * 10 + i) * 1000 + 200,
    endMs: (line * 10 + i) * 1000 + 700,
  })),
);

test("the best moments of a long video are priced, found, played, and made into projects", async ({
  page,
  project,
}) => {
  test.slow(); // It really looks for people in the picture.
  const video = media("talk.mp4", "testsrc2=s=320x180:r=10:d=62", "sine=220:d=62");
  const short = media("short.mp4", "testsrc2=s=320x180:r=10:d=3", "sine=220:d=3");
  await upload(page, video, short);
  const more = (file: string) => page.getByRole("button", { name: `More for ${basename(file)}` });
  await more(short).click();
  await expect(page.getByRole("menuitem", { name: "Find the best moments" })).toBeHidden();
  await page.keyboard.press("Escape");
  await more(video).click();
  await page.getByRole("menuitem", { name: "Find the best moments" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("this video needs a transcript")).toBeVisible();
  await expect(dialog.getByRole("combobox", { name: "Spoken language" })).toBeVisible();

  const { request } = page.context();
  const [{ id }] = (await (await request.get(`/api/assets?projectId=${project.id}`)).json()).filter(
    (asset: { name: string }) => asset.name === basename(video),
  );
  await request.post(`/test/transcript/${id}`, { data: { language: "en", words } });
  await page.reload();

  // The same from a clip on the timeline.
  await page.getByRole("button", { name: `Add ${basename(video)} to the timeline` }).dblclick();
  await page.getByRole("tab", { name: "Inspect" }).click();
  const edit = page.getByRole("region", { name: "Find the best moments" });
  await edit.getByRole("button", { name: "Open" }).press("Enter");
  let asked = 0;
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().endsWith("/smart/highlights")) asked++;
  });
  const find = dialog.getByRole("button", { name: "Find moments under $0.01" });
  await expect(find).toBeEnabled();
  expect(asked).toBe(0);
  // The buttons stay at the bottom, below the last line and not over it.
  const { y: top } = (await find.boundingBox())!;
  const line = (await dialog.getByText(/^Takes /).boundingBox())!;
  expect(line.y + line.height).toBeLessThanOrEqual(top - 16);
  // A screen reader only says what changes in an element that was there before.
  const status = dialog.getByRole("status");
  await status.evaluate((element) => element.setAttribute("data-first", ""));
  await find.click();
  await expect(dialog.getByRole("heading", { name: "2 moments found" })).toBeVisible({
    timeout: 20_000,
  });
  await expect(status).toHaveText("2 moments found");
  await expect(status).toHaveAttribute("data-first");

  const moments = dialog.getByRole("list", { name: "Moments" }).getByRole("listitem");
  await expect(moments.first()).toContainText("The one rule nobody tells you");
  await expect(moments.first()).toContainText("It opens on a surprising claim.");
  await expect(moments.first()).toContainText("0:20 long, from 0:10");
  // Without the line in the middle that is left out.
  await expect(moments.nth(1)).toContainText(/0:(19|20) long, from 0:31/);
  const player = dialog.locator("video");
  const now = () => player.evaluate((v: HTMLVideoElement) => v.currentTime);
  await dialog.getByRole("button", { name: "Play Two pans are enough" }).click();
  await expect.poll(now).toBeGreaterThan(31);
  expect(await now()).toBeLessThan(36);
  await dialog.getByRole("button", { name: "Play The one rule nobody tells you" }).click();
  await expect.poll(now).toBeLessThan(15);
  await player.evaluate((v: HTMLVideoElement) => {
    v.playbackRate = 4; // Faster, and a busy machine stops it seconds too late.
  });
  await expect
    .poll(() => player.evaluate((v: HTMLVideoElement) => v.paused), { timeout: 15_000 })
    .toBe(true);
  expect(await now()).toBeLessThan(31.5);

  const make = dialog.getByRole("button", { name: "Make a project" });
  await expect(make).toBeDisabled();
  await dialog.getByRole("checkbox", { name: /Two pans are enough/ }).click();
  await make.click();
  await expect(make).toBeDisabled();
  // It goes on, and stays in view, when the dialog is closed. What was found is not paid for again.
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(edit.getByRole("button", { name: "Open" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(status).toHaveText("The project is ready.", { timeout: 60_000 });
  await moments
    .nth(1)
    .getByRole("link", { name: "Open the project Two pans are enough, Vertical 9:16" })
    .click({ timeout: 60_000 });
  expect(asked).toBe(1);
  await expect(page).not.toHaveURL(new RegExp(project.id));
  await expect(page.getByText("Two pans are enough").first()).toBeVisible();
  await expect(dialog).toBeHidden();
  const made = await (await request.get(`/api/projects/${page.url().split("/").pop()}`)).json();
  expect(made.doc.canvas).toMatchObject({ width: 1080, height: 1920 });
  const parts: { assetId: string; inMs: number; durationMs: number }[] = made.doc.tracks[0].clips;
  expect(parts[0]).toMatchObject({ assetId: id });
  const plays = (ms: number) =>
    parts.some(({ inMs, durationMs }) => inMs <= ms && ms < inMs + durationMs);
  expect([35_000, 45_000, 55_000].map(plays)).toEqual([true, false, true]);
});

/** In the library, also files of other projects and of none. */
async function showEverything(page: Page) {
  await page.getByRole("tab", { name: "Library" }).click();
  const from = page.getByRole("combobox", { name: "Show media from" });
  if (!(await from.textContent())?.includes("Everything")) {
    await from.click();
    await page.getByRole("option", { name: "Everything" }).click();
  }
}

async function openFromLibrary(page: Page) {
  await showEverything(page);
  await page.getByRole("button", { name: "More for Talk.mp4" }).click();
  await page.getByRole("menuitem", { name: "Find the best moments" }).click();
}

test("moments of a file without a project are not paid for again after a reload", async ({
  page,
  project: _,
}) => {
  await page.request.post("/test/video", { data: { transcript: { language: "en", words } } });
  const dialog = page.getByRole("dialog");
  const found = dialog.getByRole("heading", { name: "2 moments found" });
  await openFromLibrary(page);
  await dialog.getByRole("button", { name: /^Find moments/ }).click();
  await expect(found).toBeVisible({ timeout: 20_000 });
  await page.reload();
  await openFromLibrary(page);
  await expect(found).toBeVisible();
});

/** Counts what would be paid for. The test says when the listening ends. */
async function standInListener(page: Page, assetId: string) {
  let paid = 0;
  await page.route(/\/transcript\/estimate$/, (route) =>
    route.fulfill({ json: { provider: "elevenlabs", model: "m", usd: 0.07, seconds: 10 } }),
  );
  await page.route(/\/api\/generate\/ast_\w+\/transcript$/, async (route) => {
    paid++;
    await route.fulfill({ response: await page.request.post(`/test/listen/${assetId}`) });
  });
  return {
    paid: () => paid,
    end: () =>
      page.request.post(`/test/transcript/${assetId}`, { data: { language: "en", words } }),
  };
}

/** Pays for the transcript in the dialog, and closes it before the words are there. */
async function transcribeAndClose(page: Page) {
  const dialog = page.getByRole("dialog");
  const transcribe = dialog.getByRole("button", { name: /^Transcribe/ });
  await dialog.getByRole("combobox", { name: "Spoken language" }).click();
  await page.getByRole("option", { name: "English" }).click();
  await expect(transcribe).toHaveText("Transcribe$0.07");
  await transcribe.click();
  await expect(dialog.getByRole("progressbar", { name: "Listening to Talk.mp4" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
}

test("a transcript that arrives while the dialog is closed is not paid for again", async ({
  page,
  project: _,
}) => {
  const made = await page.request.post("/test/video", { data: { elsewhere: true } });
  const listener = await standInListener(page, (await made.json()).id);
  const dialog = page.getByRole("dialog");
  const transcribe = dialog.getByRole("button", { name: /^Transcribe/ });
  await openFromLibrary(page);
  await transcribeAndClose(page);
  await openFromLibrary(page);
  await expect(dialog.getByRole("progressbar", { name: "Listening to Talk.mp4" })).toBeVisible();
  await expect(transcribe).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await listener.end();
  await openFromLibrary(page);
  await expect(dialog.getByRole("button", { name: /^Find moments/ })).toBeVisible();
  await expect(transcribe).toBeHidden();
  expect(listener.paid()).toBe(1);
});

test("a transcript started in the dialog is not offered again under Captions", async ({
  page,
  project: _,
}) => {
  const made = await page.request.post("/test/video", { data: { elsewhere: true } });
  const listener = await standInListener(page, (await made.json()).id);
  await showEverything(page);
  await page.getByRole("button", { name: "Add Talk.mp4 to the timeline" }).dblclick();
  await page.getByRole("tab", { name: "Inspect" }).click();
  const edit = page.getByRole("region", { name: "Find the best moments" });
  await edit.getByRole("button", { name: "Open" }).click();
  await transcribeAndClose(page);
  await listener.end();
  await page.getByRole("tab", { name: "Captions" }).click();
  await expect(page.getByRole("button", { name: "Add captions" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Transcribe/ })).toBeHidden();
  expect(listener.paid()).toBe(1);
});
