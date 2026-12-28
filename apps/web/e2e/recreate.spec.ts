import type { Page } from "@playwright/test";
import { expect, test } from "./base.ts";
import { signUp, tabTo } from "./helpers.ts";
import { makeImage, makeVideo } from "./media.ts";
import { check } from "./readable.ts";

const LINK = "https://youtube.com/shorts/abcdefghijk";
const PRICES = {
  pictures: { lowUsd: 0.2, highUsd: 0.24, minutes: 2 },
  shot: { lowUsd: 0.5, highUsd: 0.65, minutes: 3 },
  all: { lowUsd: 2.1, highUsd: 3.4, minutes: 9 },
};

/** A style with a video that has been read, or could not be. Answers the address of its page. */
async function read(page: Page, how: { error?: string } = {}) {
  const made = await page.request.post("/api/styles", { data: { name: "Like a video I found" } });
  const { id } = await made.json();
  expect((await page.request.post(`/test/read/${id}`, { data: how })).ok()).toBe(true);
  return `/recreate/${id}`;
}

/**
 * Fetching a video and making a new one cost money, so their answers are made up. Everything else
 * is the real server.
 */
async function standIn(page: Page) {
  const asked: { body: Record<string, unknown>; key?: string }[] = [];
  await page.route(/\/api\/styles\/\w+\/examples$/, async (route) => {
    asked.push({ body: route.request().postDataJSON() });
    const style = route.request().url().split("/").at(-2);
    await page.request.post(`/test/read/${style}`, { data: {} });
    await route.fulfill({ status: 202, json: {} });
  });
  await page.route(/\/make\/estimate$/, (route) => {
    const { first } = route.request().postDataJSON() as { first: keyof typeof PRICES };
    return route.fulfill({ json: PRICES[first] });
  });
  await page.route(/\/make$/, async (route) => {
    const request = route.request();
    asked.push({ body: request.postDataJSON(), key: request.headers()["idempotency-key"] });
    // The first answer gets lost.
    if (asked.filter(({ key }) => key).length === 1) return route.abort();
    const project = await page.request.post("/api/projects", { data: { name: "Mine" } });
    await route.fulfill({ json: { projectId: (await project.json()).id, runId: "run_one" } });
  });
  return asked;
}

test("a link becomes a project of one's own, and the price comes first", async ({ page }) => {
  await signUp(page);
  const asked = await standIn(page);
  await page.getByRole("link", { name: "Make a video like this one" }).click();
  await page.getByLabel("Link to a video").fill(LINK);
  await expect(
    page.getByRole("button", { name: /^Look at it, usually \$0\.\d\d to \$0\.\d\d$/ }),
  ).toBeVisible();
  await check(page);
  await page.getByRole("button", { name: "Look at it" }).click();
  await expect(page.getByRole("heading", { name: "Characters", exact: true })).toBeVisible();
  expect(asked).toEqual([{ body: { url: LINK, recipe: true } }]);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Two blocky toy-like");
  await expect
    .poll(() =>
      page
        .getByRole("listitem", { name: "Shot 1", exact: true })
        .locator("img")
        .evaluate((img: HTMLImageElement) => img.naturalWidth),
    )
    .toBeGreaterThan(0);
  await check(page);

  await page.getByRole("button", { name: "Next: make it yours" }).click();
  await page.getByLabel("What is your video about?").fill("Two bakers argue");
  await page.getByLabel("Who plays Boaster").fill("A tall baker");
  await check(page);
  await page.getByRole("button", { name: "Next: see the price" }).click();
  await expect(page.getByRole("heading", { name: "$2.10 to $3.40" })).toBeVisible();
  await check(page);

  await page.getByRole("radio", { name: "One shot first" }).check();
  const start = page.getByRole("button", { name: "Make one shot, up to $0.65" });
  await start.click();
  await expect(page.getByRole("alert")).toBeVisible();
  await start.click();
  await expect(page).toHaveURL(/\/project\/\w+/);
  await expect(page.getByRole("heading", { name: "A whole video" })).toBeVisible();
  const [lost, made] = asked.slice(1);
  expect(lost!.body).toMatchObject({
    ...{ first: "shot", budgetUsd: 0.65 },
    mine: { about: "Two bakers argue", cast: { boaster: { words: "A tall baker" } } },
  });
  // The same key, so that the server makes and charges for only one.
  expect(made).toEqual(lost);

  await page.goto("/recreate");
  await expect(page.getByRole("link", { name: /^Two blocky toy-like/ })).toBeVisible();
});

test("a file says its price before it is sent", async ({ page }) => {
  await signUp(page);
  const asked = await standIn(page);
  await page.goto("/recreate");
  let sent = false;
  page.on("request", (request) => {
    sent ||= request.method() !== "GET" && request.url().includes("/api/assets");
  });
  await page.getByLabel("Video file").setInputFiles(await makeVideo("liked.mp4", 2));
  const look = page.getByRole("button", { name: /^Look at this video, (about|usually) \$0\.\d\d/ });
  await expect(look).toBeFocused();
  await expect(page.getByText("Never more than $0.80.")).toBeVisible();
  await check(page);
  expect(sent).toBe(false);
  await look.click();
  await expect(page.getByRole("heading", { name: "Characters", exact: true })).toBeVisible();
  expect(asked).toEqual([{ body: { assetId: expect.any(String), recipe: true } }]);
});

test("a guess says why, and correcting it ends the doubt, also after a reload", async ({
  page,
}) => {
  await signUp(page);
  await page.goto(await read(page));
  const doubt = page.getByText("The music is very quiet, so its tempo may be wrong.");
  const music = page.getByLabel("How the music sounds");
  await expect(doubt).toBeVisible();
  const saved = page.waitForResponse((answer) => answer.request().method() === "PATCH");
  await music.fill("Fast drums");
  await music.blur();
  await expect(doubt).toBeHidden();
  expect((await saved).ok()).toBe(true);
  await page.reload();
  await expect(music).toHaveValue("Fast drums");
  await expect(doubt).toBeHidden();
  // Only what was changed is different.
  await expect(page.getByLabel("What happens in shot 4")).toHaveValue(/^Blinks once/);
});

test("own pictures need a yes, and what was typed is there after a reload", async ({ page }) => {
  await signUp(page);
  await page.goto(`${await read(page)}/yours`);
  const boaster = page.getByRole("listitem").filter({ hasText: "Boaster" }).last();
  await expect(boaster.getByRole("checkbox")).toBeVisible();
  await expect(boaster.getByRole("button")).toHaveCount(0);
  await boaster.getByRole("checkbox").check();
  await boaster.getByLabel("Pictures for Boaster").setInputFiles(await makeImage("mine.png"));
  await expect(boaster.getByRole("button", { name: "Remove picture 1 of Boaster" })).toBeVisible();
  await boaster.getByLabel("Who plays Boaster").fill("Me, with a paper crown");
  await boaster.getByLabel("Who plays Boaster").blur();
  await check(page);
  await page.reload();
  await expect(boaster.getByLabel("Who plays Boaster")).toHaveValue("Me, with a paper crown");
  await expect(boaster.getByRole("button", { name: "Remove picture 1 of Boaster" })).toBeVisible();
  // Taking the yes back also takes the pictures away.
  await boaster.getByRole("checkbox").uncheck();
  await boaster.getByRole("checkbox").check();
  await expect(boaster.getByRole("button", { name: /^Remove/ })).toHaveCount(0);
});

test("the whole path works with the keyboard alone", async ({ page }) => {
  await signUp(page);
  await standIn(page);
  const { keyboard } = page;
  await tabTo(page, page.getByRole("link", { name: "Make a video like this one" }));
  await keyboard.press("Enter");
  await expect(page.getByLabel("Link to a video")).toBeVisible();
  await tabTo(page, page.getByLabel("Link to a video"));
  await keyboard.type(LINK);
  await keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Characters", exact: true })).toBeVisible();
  await tabTo(page, page.getByRole("button", { name: "Next: make it yours" }));
  await keyboard.press("Enter");
  // The focus went to the top of the step, so its first field comes next.
  await expect(page.getByRole("radio", { name: "My own story" })).toBeVisible();
  await tabTo(page, page.getByLabel("What is your video about?"));
  await keyboard.type("Two bakers argue");
  await tabTo(page, page.getByRole("button", { name: "Next: see the price" }));
  await keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "$2.10 to $3.40" })).toBeVisible();
  await tabTo(page, page.getByRole("radio", { name: "The pictures first" }));
  await keyboard.press("ArrowDown");
  await expect(page.getByRole("radio", { name: "One shot first" })).toBeChecked();
  const start = page.getByRole("button", { name: "Make one shot, up to $0.65" });
  await tabTo(page, start);
  await keyboard.press("Enter");
  await expect(page.getByRole("alert")).toBeVisible();
  await tabTo(page, start);
  await keyboard.press("Enter");
  await expect(page).toHaveURL(/\/project\/\w+/);
});

test("a video that could not be read says why and can be tried again", async ({ page }) => {
  await signUp(page);
  await page.goto(await read(page, { error: "This video is private." }));
  await expect(page.getByRole("alert")).toContainText("This video is private.");
  await check(page);
  const again = page.waitForResponse(/\/retry$/);
  await page.getByRole("button", { name: "Try again" }).click();
  expect((await again).status()).toBe(202);
});
