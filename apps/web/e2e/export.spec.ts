import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { newId } from "@picassio/core";
import { FFMPEG } from "./ffmpeg.ts";
import { expect, media, test, upload } from "./setup.ts";

test("a video is exported, survives a reload, and can be downloaded and shared", async ({
  page,
  project,
  browserName,
}) => {
  test.setTimeout(120_000);
  // The others have no such permissions, and ask the person at every read.
  const canReadClipboard = browserName === "chromium";
  if (canReadClipboard) {
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  }
  const dialog = page.getByRole("dialog", { name: "Export" });
  const open = () => page.getByRole("button", { name: "Export", exact: true }).click();
  const start = dialog.getByRole("button", { name: "Export", exact: true });

  await open();
  await expect(dialog).toContainText("The timeline is empty. Upload media, then add it");
  const chooser = page.waitForEvent("filechooser");
  await dialog.getByRole("button", { name: "Upload media" }).click();
  await chooser;
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("tab", { name: "Library" })).toHaveAttribute("aria-selected", "true");

  await upload(page, media("pour.mp4", "testsrc2=s=640x360:r=30:d=6", "sine=440:d=6"));
  await page.getByRole("button", { name: /^Add .*pour\.mp4 to the timeline$/ }).dblclick();
  await expect
    .poll(async () => (await project.doc()).tracks.flatMap((t) => t.clips).length)
    .toBe(1);

  await open();
  const place = dialog.getByRole("combobox", { name: "For", exact: true });
  await expect(place).toHaveText("Social media");
  await place.click();
  await page.getByRole("option", { name: "Email or chat" }).click();
  await expect(dialog.getByRole("combobox", { name: "Size" })).toHaveText("1280 x 720");
  await dialog.getByText("Standard").click();
  await expect(place).toHaveText("Your own settings");
  await dialog.getByText("Only a part").click();
  await dialog.getByRole("spinbutton", { name: "From" }).fill("1");
  await dialog.getByRole("spinbutton", { name: "To" }).fill("3");
  await page.keyboard.press("Enter");
  await expect(dialog).toContainText("1280 x 720, 0:02, about");
  // A problem of an earlier try is gone once a new one starts.
  const exports = "**/api/projects/*/exports";
  await page.route(exports, (route) =>
    route.request().method() === "POST"
      ? route.fulfill({ status: 409, json: { error: { code: "busy", message: "Not now." } } })
      : route.fallback(),
  );
  await start.press("Enter");
  await expect(dialog.getByRole("alert")).toHaveText("Not now.");
  await page.unroute(exports);
  // Safari on a Mac gives a clicked button no focus.
  await start.press("Enter");
  const item = dialog.getByRole("listitem").filter({ hasText: "MP4 video, 720p, 0:01 to 0:03" });
  await expect(item).toBeVisible();
  await expect(dialog.getByRole("status").filter({ hasText: "Export started" })).toBeAttached();
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await expect(start).toBeFocused();

  // On a phone everything stays in one row, also during an export.
  await page.setViewportSize({ width: 360, height: 844 });
  await page.reload();
  await expect(page.getByRole("button", { name: /^Export/ })).toHaveCount(1);
  const name = page.getByLabel("Project name");
  await name.fill("The road that carried paper west");
  expect((await page.locator("header").first().boundingBox())!.height).toBe(44);
  await name.press("Escape");
  await page.setViewportSize({ width: 1280, height: 720 });
  await open();
  const [file] = await Promise.all([
    page.waitForEvent("download", { timeout: 90_000 }),
    item.getByRole("button", { name: "Download" }).click({ timeout: 90_000 }),
  ]);
  expect(file.suggestedFilename()).toBe("Test.mp4");
  const path = await file.path();
  // Two seconds at 30 frames each.
  const frames = execFileSync(FFMPEG, ["-v", "error", "-i", path, "-f", "framecrc", "-an", "-"]);
  expect(frames.toString().match(/^0,/gm)).toHaveLength(60);

  // The link works for a stranger, until the person stops sharing.
  await item.getByRole("button", { name: "Create a public link" }).press("Enter");
  // In the dialog, not a message that would take the Escape that closes it.
  await expect(item.getByRole("status")).toHaveText("Link copied. Anyone who has it can watch.");
  await expect(item.getByLabel("Public link")).toBeFocused();
  const url = await item.getByLabel("Public link").inputValue();
  if (canReadClipboard) expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(url);
  // The message does not take the Escape for itself.
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await open();
  const stranger = await page.context().newPage();
  const played = stranger.waitForResponse((response) => response.url().endsWith("/video"));
  await stranger.goto(url);
  await expect(stranger.getByLabel("Test", { exact: true })).toHaveAttribute("controls", "");
  expect((await played).ok()).toBe(true);

  // Whoever watches can comment on a moment, once they may. The export began at one second.
  const send = stranger.getByRole("button", { name: "Send" });
  await expect(send).toHaveCount(0);
  const allow = item.getByRole("switch", { name: "Viewers can comment" });
  // With a SHARE_URL, the page that takes comments has another address.
  await page.route("**/api/shares", async (route) => {
    const response = await route.fetch();
    const link = await response.json();
    await route.fulfill({ response, json: { ...link, url: `${link.url}?new` } });
  });
  await allow.click();
  await expect(allow).toBeChecked();
  await expect(page.getByText("the old link only plays the video.").first()).toBeVisible();
  if (canReadClipboard) {
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`${url}?new`);
  }
  await page.unroute("**/api/shares");
  await stranger.reload();
  await stranger.locator("video").evaluate((video: HTMLVideoElement) => {
    video.currentTime = 1;
  });
  await expect(stranger.getByRole("heading", { name: "Comment at 0:01" })).toBeVisible();
  await stranger.getByLabel("Your name").fill("Cleo");
  await stranger.getByLabel("Comment", { exact: true }).fill("Louder here");
  await send.press("Enter");
  await expect(stranger.getByRole("status")).toContainText("Sent.");
  await expect(send).toBeFocused();
  // A stranger who reports it hides it, and the person who shared it can see that.
  await stranger.getByRole("link", { name: "Report this video" }).click();
  await stranger.getByLabel("What is wrong with it?").fill("This is my voice");
  await stranger.getByRole("button", { name: "Report" }).click();
  await expect(stranger.getByRole("heading", { name: "Thank you" })).toBeVisible();
  await stranger.close();
  await dialog.getByRole("button", { name: "Close" }).click();
  await page.getByRole("button", { name: "Comment at 0:02.00: Louder here" }).click();
  await expect(page.getByRole("dialog", { name: "Comments at 0:02.00" })).toContainText(
    "Cleo through the public link",
  );
  await page.keyboard.press("Escape");
  await page.reload();
  await open();
  await expect(item.getByText("Somebody reported this video.")).toBeVisible();
  await item.getByRole("button", { name: "Stop sharing" }).press("Enter");
  await expect(item.getByRole("button", { name: "Create a public link" })).toBeFocused();
  await expect(item.getByRole("status")).toContainText("Sharing stopped.");
  // What came through the link is gone with it.
  await expect(page.locator('[aria-label^="Comment at"]')).toHaveCount(0);
  expect((await fetch(url)).status).toBe(404);

  // Deleted in the library, also while the list is open.
  const { request } = page.context();
  const [made] = await (await request.get(`/api/projects/${project.id}/exports`)).json();
  const headers = { origin: new URL(page.url()).origin };
  expect((await request.delete(`/api/assets/${made.assetId}`, { headers })).ok()).toBe(true);
  await expect(item.getByText("Deleted", { exact: true })).toBeVisible();
  await expect(item.getByRole("button")).toHaveCount(0);

  // Nothing to export that is not saved yet.
  await dialog.getByRole("button", { name: "Close" }).click();
  await page.context().setOffline(true);
  await page.getByRole("button", { name: "Lock Main" }).click();
  await open();
  await expect(dialog.getByRole("button", { name: "No connection" })).toBeDisabled();
});

test("an export can be stopped and started again, and captions come as a file", async ({
  page,
  project,
}) => {
  test.setTimeout(120_000);
  const captions = (await project.doc()).tracks.find((t) => t.role === "captions")!;
  await project.edit({
    type: "captions.set",
    trackId: captions.id,
    clips: [
      {
        type: "caption",
        id: newId("clip"),
        startMs: 0,
        durationMs: 61_000,
        words: [{ text: "Hello", startMs: 0, endMs: 900 }],
      },
    ],
  });
  const dialog = page.getByRole("dialog", { name: "Export" });
  await page.getByRole("button", { name: "Export", exact: true }).click();

  const [file] = await Promise.all([
    page.waitForEvent("download"),
    dialog.getByRole("button", { name: "Download SRT" }).click(),
  ]);
  expect(file.suggestedFilename()).toBe("Test.srt");
  expect(readFileSync(await file.path(), "utf8")).toContain("Hello");

  const start = dialog.getByRole("button", { name: "Export", exact: true });
  await dialog.getByRole("combobox", { name: "Format" }).click();
  await page.getByRole("option", { name: "GIF" }).click();
  await start.click();
  await expect(dialog.getByRole("alert")).toContainText("A GIF can be up to 60 seconds long.");

  await dialog.getByRole("combobox", { name: "For", exact: true }).click();
  await page.getByRole("option", { name: "Email or chat" }).click();
  await start.click();
  const item = dialog.getByRole("listitem");
  await item.getByRole("button", { name: "Cancel" }).click();
  await expect(item.getByText("Cancelled")).toBeVisible({ timeout: 20_000 });
  await item.getByRole("button", { name: "Try again" }).click();
  const [video] = await Promise.all([
    page.waitForEvent("download", { timeout: 90_000 }),
    item.getByRole("button", { name: "Download" }).click({ timeout: 90_000 }),
  ]);
  // It plays to the end.
  execFileSync(FFMPEG, ["-v", "error", "-xerror", "-i", await video.path(), "-f", "null", "-"]);

  // After playing, the playhead is past the last picture.
  await dialog.getByRole("button", { name: "Close" }).click();
  await page.keyboard.press("End");
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await dialog.getByRole("combobox", { name: "Format" }).click();
  await page.getByRole("option", { name: "PNG picture" }).click();
  await start.click();
  const picture = item.filter({ hasText: "PNG picture" });
  await expect(picture.getByRole("button", { name: "Download" })).toBeVisible({ timeout: 30_000 });
});

test("what a person needs to publish: text with its price first, chapters, and a cover", async ({
  page,
  project,
  browserName,
}) => {
  test.setTimeout(90_000);
  // As above.
  const canReadClipboard = browserName === "chromium";
  if (canReadClipboard) {
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  }
  const expectCopied = async (text: string) => {
    if (!canReadClipboard) return;
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(text);
  };
  const { tracks } = await project.doc();
  const lines = ["This is the door.", "Here is the sink.", "And the oven."];
  const cue = (text: string, i: number) => ({
    ...{ type: "caption" as const, id: newId("clip"), startMs: i * 15_000, durationMs: 15_000 },
    words: text.split(" ").map((t, w) => ({ text: t, startMs: w * 300, endMs: w * 300 + 250 })),
  });
  await project.edit(
    {
      type: "captions.set",
      trackId: tracks.find((t) => t.role === "captions")!.id,
      clips: lines.map(cue),
    },
    {
      type: "markers.set",
      markers: [
        ...[16_000, 31_000].map((atMs, i) => ({ id: newId("mrk"), atMs, name: `Part ${i}` })),
        { id: newId("mrk"), atMs: 20_000, name: "Too close" },
      ],
    },
  );
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Export" });
  const kit = dialog.getByRole("region", { name: "To publish" });
  await kit.getByRole("button", { name: "To publish" }).click();

  // Markers and the picture need no model.
  await kit.getByRole("button", { name: "Copy chapters" }).click();
  await expectCopied("0:00 Start\n0:16 Part 0\n0:31 Part 1");
  await expect(kit.getByText(/^1 marker is left out\./)).toBeVisible();
  const title = kit.getByRole("textbox", { name: "Title on the cover" });
  await expect(title).toHaveValue("Test");
  const canvas = kit.getByRole("img", { name: "The cover at 0:00" });
  const drawn = () => canvas.evaluate((c: HTMLCanvasElement) => c.toDataURL());
  const empty = await drawn();
  await title.fill("Our kitchen");
  await expect.poll(drawn).not.toBe(empty);
  await kit.getByRole("button", { name: "Copy cover picture" }).click();
  await expect(kit.getByRole("region", { name: "Cover picture" }).getByRole("status")).toHaveText(
    "Copied",
  );
  if (canReadClipboard) {
    expect(await page.evaluate(async () => (await navigator.clipboard.read())[0]!.types)).toContain(
      "image/png",
    );
  }
  const save = kit.getByRole("button", { name: "Save picture" });
  await save.press("Enter");
  const picture = dialog.getByRole("listitem").filter({ hasText: "Cover picture" });
  await expect(picture.getByRole("button", { name: "Download" })).toBeVisible({ timeout: 30_000 });
  await expect(save).toBeFocused();

  const model = kit.getByRole("combobox", { name: "Model" });
  const own = (await model.textContent())!;
  await model.click();
  await page
    .getByRole("option")
    .filter({ hasText: "Add a key for OpenAI in Settings." })
    .first()
    .click();
  await expect(kit.getByText(/^Add a key for OpenAI in Settings/)).toBeVisible();
  await expect(kit.getByRole("button", { name: "Write the text" })).toBeDisabled();
  await model.click();
  await page.getByRole("option", { name: own }).first().click();
  await expect(kit.getByText(/^Costs about \$0\.00\d\.$/)).toBeVisible();
  await kit.getByRole("button", { name: "Write the text" }).click();
  await kit.getByRole("button", { name: "Copy title 2" }).click({ timeout: 30_000 });
  await expectCopied("What we changed");
  await expect(
    kit.getByText(/^The text is ready below\. Writing it again costs about \$0\.00\d\.$/),
  ).toBeVisible();
  await kit.getByRole("button", { name: "Copy tags" }).click();
  await expectCopied("kitchen, counter tops, home");
  await kit.getByRole("button", { name: "Copy chapters" }).click();
  await expectCopied("0:00 The door\n0:15 The sink\n0:30 The oven");
  await kit.getByText("From your markers").click();
  await expect(kit.getByRole("textbox", { name: "chapters", exact: true })).toHaveValue(/Part 0/);
});

test("a cover whose file never loads says so, and is not tried for ever", async ({
  page,
  project,
}) => {
  test.setTimeout(90_000);
  await page.route("**/api/assets/*/files/original*", (route) => route.abort());
  await upload(page, media("lost.png", "testsrc2=s=640x360:d=1:r=1"));
  await page.getByRole("button", { name: /^Add .*lost\.png to the timeline$/ }).dblclick();
  await expect
    .poll(async () => (await project.doc()).tracks.flatMap((t) => t.clips).length)
    .toBe(1);
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const kit = page
    .getByRole("dialog", { name: "Export" })
    .getByRole("region", { name: "To publish" });
  await kit.getByRole("button", { name: "To publish" }).click();
  await expect(kit.getByRole("alert")).toHaveText(/^This picture is not ready yet\./);
  await expect(kit.getByRole("alert")).toHaveText(/^This picture does not load\./, {
    timeout: 40_000,
  });
});
