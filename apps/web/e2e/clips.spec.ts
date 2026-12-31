import { basename } from "node:path";
import type { Page } from "@playwright/test";
import { check } from "./readable.ts";
import { expect, media, test } from "./setup.ts";

/** A key of their own for the service that writes down what is said. */
async function addKey(page: Page) {
  await page.request.put("/api/providers/elevenlabs/key", {
    headers: { origin: new URL(page.url()).origin },
    data: { key: "sk_scripted_but_long_enough" },
  });
}
const talk = () => media("talk.mp4", "testsrc2=s=320x180:r=10:d=62", "sine=220:d=62");

test("a long video becomes a page of finished clips with one press", async ({
  page,
  project: _,
}) => {
  test.slow(); // It really looks for people in the picture.
  await addKey(page);
  await page.goto("/");
  await page.getByRole("link", { name: /^Make clips from a long video/ }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Make clips from a long video");
  await check(page);
  await page.getByLabel(/^Choose a video/).setInputFiles(talk());
  await expect(page).toHaveURL(/\/clips\?video=ast_/);

  // Everything has an answer already, and the price comes before the press.
  const make = page.getByRole("button", { name: /^Make clips/ });
  await expect(make).toHaveText("Make clips$0.01", { timeout: 30_000 });
  await check(page);
  await page.reload();
  await expect(page.getByText(basename(talk()))).toBeVisible();
  await page.getByLabel("What should the clips be about?").fill("trouble with pans");
  await make.click();

  await expect(page).toHaveURL(/\/clips\/tsk_/);
  const status = page.getByRole("main").getByRole("status").first();
  await expect(status).toContainText("Writing down what is said", { timeout: 20_000 });
  await page.reload();
  await expect(status).toHaveText("3 clips, best first.", { timeout: 90_000 });

  const clips = page.getByRole("list", { name: "Clips" }).getByRole("listitem");
  await expect(clips).toHaveCount(3);
  await expect(clips.first()).toContainText("The one rule nobody tells you");
  await expect(clips.first()).toContainText(" long, from 0:06");
  await expect(clips.first()).toContainText("Score 91 of 100");
  await expect(clips.first()).toContainText("Opening96");
  // Each shows its own picture, and no video is open.
  await expect(clips.locator("img[src^=blob]")).toHaveCount(2, { timeout: 20_000 });
  await expect(clips.locator("canvas")).toHaveCount(0);
  await check(page);

  await clips
    .first()
    .getByRole("button", { name: /^Play / })
    .click();
  await expect(clips.first().getByRole("button", { name: /^Pause / })).toBeVisible();
  await expect
    .poll(async () => Number(await clips.first().locator("canvas").getAttribute("data-frame")))
    .toBeGreaterThan(5);
  await clips
    .nth(1)
    .getByRole("button", { name: /^Play / })
    .click();
  await expect(clips.nth(1).getByRole("button", { name: /^Pause / })).toBeVisible();
  await expect(page.locator("canvas")).toHaveCount(1);
  await clips
    .nth(1)
    .getByRole("button", { name: /^Pause / })
    .click();

  // One that did not work leaves the others alone, and can be made again.
  await expect(clips.nth(2)).toContainText("could not be read");
  const again = page.waitForRequest(/\/smart\/highlights\/projects$/);
  await clips
    .nth(2)
    .getByRole("button", { name: /^Try again: / })
    .click();
  // What was left out stays out.
  expect((await again).postDataJSON().clips[0].without).toHaveLength(1);
  await expect(clips.nth(2).getByRole("link", { name: /^Edit / })).toBeVisible({
    timeout: 60_000,
  });

  await clips
    .first()
    .getByRole("button", { name: /^Text to post/ })
    .click();
  await expect(
    page.getByRole("dialog").getByRole("button", { name: "Write the text" }),
  ).toBeEnabled();
  await page.keyboard.press("Escape");

  await clips.first().getByRole("checkbox").click();
  await clips.nth(1).getByRole("checkbox").click();
  await page.getByRole("button", { name: "Export 2", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Export 2 clips" });
  const asked: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().endsWith("/exports")) asked.push(r.url());
  });
  await dialog.getByRole("button", { name: "Export", exact: true }).click();
  await expect(dialog).toBeHidden();
  expect(new Set(asked).size).toBe(2);
  await expect(clips.first()).toContainText(/Exporting|Download|failed/);

  await clips
    .first()
    .getByRole("link", { name: /^Edit / })
    .click();
  await expect(page.getByLabel("Project name")).toHaveValue("The one rule nobody tells you");
  await page.goBack();
  await expect(clips).toHaveCount(3);
  await page.getByRole("link", { name: "All clips" }).click();
  await page.getByRole("link", { name: /3 clips, / }).click();
  await expect(clips).toHaveCount(3);
});

test("a link that does not work says so, and clips that were not found can be asked for again", async ({
  page,
  project: _,
}) => {
  await addKey(page);
  await page.goto("/clips");
  const link = page.getByLabel("Or paste a link");
  await link.fill("https://example.com/talk");
  await page.getByRole("button", { name: "Get video" }).click();
  await expect(page.getByRole("alert")).toContainText(
    "We can get videos only from YouTube and Instagram.",
  );
  await link.fill("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  await page.getByRole("button", { name: "Get video" }).click();
  await expect(page.getByText("Talk from a link")).toBeVisible({ timeout: 20_000 });
  await page.getByLabel("What should the clips be about?").fill("nothing");
  await page.getByRole("button", { name: /^Make clips/ }).click();
  await expect(page.getByRole("alert")).toContainText("We found no part about that", {
    timeout: 20_000,
  });
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  await page.getByRole("link", { name: "Change the choices" }).click();
  await expect(page).toHaveURL(/\/clips\?video=ast_/);
  await page.goto("/clips/tsk_nothere");
  await expect(page.getByText("These clips are not here")).toBeVisible();
});
