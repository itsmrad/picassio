import type { Page } from "@playwright/test";
import { expect, test } from "./base.ts";
import { signUp, tabTo } from "./helpers.ts";
import { makeImage, makeVideo } from "./media.ts";
import { check } from "./readable.ts";

const LINK = "https://youtube.com/shorts/abcdefghijk";
/** A style with a video that has been read. Answers the address of its page. */
async function read(page: Page) {
  const made = await page.request.post("/api/styles", { data: { name: "Like a video I found" } });
  const { id } = await made.json();
  expect((await page.request.post(`/test/read/${id}`, { data: {} })).ok()).toBe(true);
  return `/recreate/${id}`;
}

/** The made-up service for pictures and clips is used once there is a key for it. */
const addKey = async (page: Page) => {
  const data = { key: "only-for-this-test" };
  const headers = { origin: new URL(page.url()).origin };
  expect((await page.request.put("/api/providers/fal/key", { headers, data })).ok()).toBe(true);
};

const heading = (page: Page) => page.getByRole("heading", { name: "Characters", exact: true });

test("a video becomes a project of one's own, first a part and then the rest", async ({ page }) => {
  test.setTimeout(150_000);
  await signUp(page);
  await addKey(page);
  await page.getByRole("link", { name: "Make a video like this one" }).click();
  await page.getByLabel("Video file").setInputFiles(await makeVideo("liked.mp4", 8));
  await page.getByRole("button", { name: /^Look at this video/ }).click();
  await expect(page.getByRole("progressbar", { name: "Looking at the video" })).toBeVisible();
  await expect(heading(page)).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Two blocky toy-like");
  await expect(page.getByText("It might be a story or a joke.")).toBeVisible();
  const picture = page.getByRole("listitem", { name: "Shot 1", exact: true }).locator("img");
  await picture.scrollIntoViewIfNeeded();
  const width = () => picture.evaluate((img: HTMLImageElement) => img.naturalWidth);
  await expect.poll(width).toBeGreaterThan(0);
  // The whole of a wide picture shows, not a tall part of it.
  const box = (await picture.boundingBox())!;
  expect(box.width / box.height).toBeCloseTo(16 / 9, 1);
  await check(page);

  await page.getByRole("link", { name: "Make it" }).click();
  await expect(page.getByRole("alert")).toContainText("First say what your video is about");
  await page.getByRole("button", { name: "Go to Yours" }).click();
  await page.getByLabel("What is your video about?").fill("Two bakers argue");
  await page.getByLabel("Who plays Boaster").fill("A tall baker");
  await page.getByRole("button", { name: "Next: see the price" }).click();
  const whole = page.getByRole("heading", { name: /^The whole video: \$[\d.]+ to \$[\d.]+$/ });
  const still = await whole.innerText();
  const motion = page.getByRole("switch", { name: "Make the shots move" });
  await expect(motion).not.toBeChecked();
  const parts = page.getByLabel("Estimated cost by part");
  await expect(parts.getByText("clips").locator("..")).toHaveText("clips$0");
  const estimate = page.waitForResponse("**/make/estimate");
  await motion.click();
  const costs = await (await estimate).json();
  expect(costs.parts.clips).toBeGreaterThan(0);
  await expect(parts.getByText("clips").locator("..")).toHaveText(
    `clips$${costs.parts.clips.toFixed(2)}`,
  );
  await expect(page.getByText(`Ready in about ${costs.minutes} min.`)).toBeVisible();
  await expect(whole).toBeVisible();
  await expect(whole).not.toHaveText(still);
  await check(page);

  const asked: { body: unknown; key?: string }[] = [];
  await page.route(/\/examples\/\w+\/make$/, async (route) => {
    const { postDataJSON, headers } = route.request();
    asked.push({
      body: postDataJSON.call(route.request()),
      key: headers.call(route.request())["idempotency-key"],
    });
    const response = await route.fetch();
    // The first answer gets lost, after the server has begun.
    await (asked.length === 1 ? route.abort() : route.fulfill({ response }));
  });
  const start = page.getByRole("button", {
    name: /^Write the script, usually \$[\d.]+, at most \$[\d.]+$/,
  });
  await start.click();
  await expect(page.getByRole("alert")).toBeVisible();
  // Also after a look at another step and a reload.
  await page.getByRole("link", { name: "Yours" }).click();
  await page.getByRole("link", { name: "Make it" }).click();
  await page.reload();
  // It is as it was asked for, or the same button would pay for a second video.
  await expect(page.getByRole("switch", { name: /move/ })).toBeChecked();
  // Another tab gets the answer first and clears the saved request.
  const other = await page.context().newPage();
  await other.goto(page.url());
  await other.getByRole("button", { name: /^Write the script, usually/ }).click();
  await expect(other).toHaveURL(/\/project\/\w+/);
  const project = other.url();
  await other.close();
  await start.click();
  await expect(page).toHaveURL(project);
  expect(asked[1]).toEqual(asked[0]);
  expect(asked[0]!.body).toMatchObject({
    ...{ first: "pictures", clips: true, justMakeIt: false },
    mine: { about: "Two bakers argue", cast: { boaster: { words: "A tall baker" } } },
  });
  // Three presses, one project and one payment.
  const projects = await (await page.request.get("/api/projects")).json();
  expect(projects).toHaveLength(1);

  // The script comes first, and no picture is made before the person says so.
  const script = page.getByRole("region", { name: "Script", exact: true });
  await expect(script.getByText("You see the pictures first, for")).toBeVisible({
    timeout: 60_000,
  });
  await expect(script.getByLabel("Words of scene 1")).toHaveAttribute(
    "placeholder",
    "Nobody speaks here",
  );
  await check(page);
  const changed = page.waitForResponse((r) => r.url().endsWith("/plan") && r.ok());
  await script.getByLabel("Headline of scene 1").fill("The last loaf");
  await script.getByLabel("Headline of scene 1").blur();
  await changed;
  await script.getByRole("button", { name: /^Make the pictures, up to \$[\d.]+$/ }).click();

  const work = page.getByRole("region", { name: "Video in progress" });
  await expect(work.getByRole("heading", { name: "Two bakers" })).toBeVisible();
  await expect(work.getByText("The last loaf")).toBeVisible();
  await expect(work.getByRole("status")).toContainText("The first part is ready", {
    timeout: 60_000,
  });
  const rest = work.getByRole("button", { name: /^Make the rest, up to \$[\d.]+$/ });
  // The pictures to look at are there before anything is on the timeline.
  const first = work.getByRole("listitem", { name: "Scene 1", exact: true }).locator("img");
  await expect
    .poll(() => first.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
  await check(page);
  // One picture is not right, so it alone is made again, and then it stops here again.
  const before = await first.getAttribute("src");
  await work.getByRole("button", { name: "Make picture 1 again" }).click();
  await page.getByLabel("What should change?").fill("A smaller loaf");
  // Not while it fades in, when nothing has its full contrast.
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
  await check(page);
  const redone = page.waitForRequest(/\/redo$/);
  await page.getByRole("button", { name: /^Make this picture again, up to \$[\d.]+$/ }).click();
  expect((await redone).postDataJSON()).toMatchObject({
    ...{ tasks: ["frame:s01"], note: "A smaller loaf" },
  });
  await expect(first).not.toHaveAttribute("src", before!, { timeout: 60_000 });
  await expect(work.getByRole("status")).toContainText("The first part is ready", {
    timeout: 60_000,
  });
  // The price does not load at first, and a limit is typed. Then the price is there, and counts.
  const estimates = "**/api/runs/estimate";
  await page.route(estimates, (route) => route.fulfill({ status: 503, json: {} }));
  await page.reload();
  const typed = work.getByLabel("Spending limit in dollars");
  await typed.fill("50", { timeout: 30_000 });
  await typed.blur();
  await page.unroute(estimates);
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  await expect(rest).toBeVisible();
  const resumed = page.waitForRequest(/\/resume$/);
  const shown = Number((await rest.innerText()).split("$")[1]);
  await rest.click();
  const { budgetUsd } = (await resumed).postDataJSON();
  expect(budgetUsd).toBeLessThan(shown + 1);
  // Its limit now holds the rest, so it does not stop at the price of the pictures.
  await expect(work.getByRole("status")).toContainText("Your video is ready", { timeout: 60_000 });

  await page.goto("/recreate");
  await page.getByRole("link", { name: /^Two blocky toy-like/ }).click();
  await page.getByRole("link", { name: "Make it" }).click();
  await page.getByRole("button", { name: "Open the project you made from this" }).click();
  await expect(page).toHaveURL(new RegExp(`/project/${projects[0].id}`));
});

test("whatever was chosen, asking again after a lost answer asks for the same video", async ({
  page,
}) => {
  await signUp(page);
  await addKey(page);
  const at = await read(page);
  await page.goto(at);
  // The page has a corrected recipe in another order than the server sends it after a reload.
  const saved = page.waitForResponse("**/examples/*/recipe");
  const look = page.getByLabel("What Boaster looks like");
  await look.fill("Tall, in a yellow raincoat");
  await look.blur();
  await saved;
  await page.getByRole("link", { name: "Yours" }).click();
  await page.getByLabel("What is your video about?").fill("Two bakers argue");
  await page.getByRole("button", { name: "Next: see the price" }).click();
  const asked: { body: { first: string }; key?: string }[] = [];
  await page.route(/\/examples\/\w+\/make$/, async (route) => {
    const request = route.request();
    asked.push({ body: request.postDataJSON(), key: request.headers()["idempotency-key"] });
    await route.abort();
  });
  await page.getByRole("switch", { name: "Just make it" }).click();
  for (const [way, name] of [
    ["One shot first", /^Make one shot, up to/],
    ["The whole video", /^Make the whole video, up to/],
  ] as const) {
    await page.getByRole("radio", { name: way }).check();
    await page.getByRole("button", { name }).click();
    await expect(page.getByRole("alert")).toBeVisible();
    await page.reload();
    await page.getByRole("button", { name }).click();
    await expect(page.getByRole("alert")).toBeVisible();
    const [one, two] = asked.splice(0);
    expect(two).toEqual(one);
    expect(one!.body).toMatchObject({ justMakeIt: true });
  }
});

test("another choice in another tab does not make the first one ask for a second video", async ({
  page,
}) => {
  await signUp(page);
  await addKey(page);
  await page.goto(`${await read(page)}/yours`);
  await page.getByLabel("What is your video about?").fill("Two bakers argue");
  await page.getByRole("button", { name: "Next: see the price" }).click();
  await page.getByRole("switch", { name: "Just make it" }).click();
  const asked: { body: { first: string }; key?: string }[] = [];
  // Every answer gets lost.
  await page.context().route(/\/examples\/\w+\/make$/, async (route) => {
    const request = route.request();
    asked.push({ body: request.postDataJSON(), key: request.headers()["idempotency-key"] });
    await route.abort();
  });
  const press = async (tab: Page, name: RegExp) => {
    const before = asked.length;
    await tab.getByRole("button", { name }).click();
    await expect.poll(() => asked.length).toBe(before + 1);
    await expect(tab.getByRole("alert")).toBeVisible();
  };
  await press(page, /^Make the pictures, up to/);
  const other = await page.context().newPage();
  await other.goto(page.url());
  await other.getByRole("radio", { name: "The whole video" }).check();
  await press(other, /^Make the whole video, up to/);
  await press(page, /^Make the pictures, up to/);
  const [mine, theirs, again] = asked;
  expect(again).toEqual(mine);
  expect(theirs!.key).not.toBe(mine!.key);
});

test("an address of no video says so", async ({ page }) => {
  await signUp(page);
  await page.goto("/recreate/none");
  await expect(page.getByText("This video is not here")).toBeVisible();
});

test("a refused link leaves nothing behind", async ({ page }) => {
  await signUp(page);
  await page.goto("/recreate");
  // Said before anything is paid for, and gone once there is a key.
  const missing = page.getByText("No service that makes pictures is connected.");
  await expect(missing.getByRole("link", { name: /^Settings/ })).toBeVisible();
  await check(page);
  await addKey(page);
  await page.reload();
  await expect(page.getByRole("button", { name: /^Look at it, / })).toBeVisible();
  await expect(missing).toBeHidden();
  await page.getByLabel("Link to a video").fill("https://example.com/video");
  await page.getByRole("button", { name: /^Look at it, usually \$0\.\d\d to \$0\.\d\d$/ }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  expect(await (await page.request.get("/api/styles")).json()).toEqual([]);
});

test("a file says its price before it is sent", async ({ page }) => {
  await signUp(page);
  await page.goto("/recreate");
  let sent = false;
  page.on("request", (request) => {
    sent ||= request.method() !== "GET" && request.url().includes("/api/assets");
  });
  await page.getByLabel("Video file").setInputFiles(await makeVideo("liked.mp4", 8));
  await expect(
    page.getByRole("button", { name: /^Look at this video, (about|usually) \$0\.\d\d/ }),
  ).toBeFocused();
  await expect(page.getByText("Never more than $0.80.")).toBeVisible();
  await check(page);
  expect(sent).toBe(false);
});

test("a guess says why, and correcting it ends the doubt, also after a reload", async ({
  page,
}) => {
  await signUp(page);
  await page.goto(await read(page));
  const doubt = page.getByText("The music is very quiet, so its tempo may be wrong.");
  const music = page.getByLabel("How the music sounds");
  await expect(doubt).toBeVisible();
  const saved = page.waitForResponse("**/examples/*/recipe");
  await music.fill("Fast drums");
  await music.blur();
  await expect(doubt).toBeHidden();
  const correction = await saved;
  expect(correction.ok()).toBe(true);
  expect(Object.keys(correction.request().postDataJSON())).toEqual(["music"]);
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
  await addKey(page);
  const { keyboard } = page;
  // Reading the video is tested above. Here it has been read at once.
  await page.route(/\/api\/styles\/\w+\/examples$/, async (route) => {
    expect(route.request().postDataJSON()).toEqual({ url: LINK, recipe: true });
    const style = route.request().url().split("/").at(-2);
    await page.request.post(`/test/read/${style}`, { data: {} });
    await route.fulfill({ status: 202, json: {} });
  });
  await tabTo(page, page.getByRole("link", { name: "Make a video like this one" }));
  await keyboard.press("Enter");
  await expect(page.getByLabel("Link to a video")).toBeVisible();
  await tabTo(page, page.getByLabel("Link to a video"));
  await keyboard.type(LINK);
  await expect(page.getByRole("button", { name: "Look at it" })).toBeEnabled();
  await keyboard.press("Enter");
  await expect(heading(page)).toBeVisible();
  await tabTo(page, page.getByRole("button", { name: "Next: make it yours" }));
  await keyboard.press("Enter");
  // The focus went to the top of the step, so its first field comes next.
  await expect(page.getByRole("radio", { name: "My own story" })).toBeVisible();
  await tabTo(page, page.getByLabel("What is your video about?"));
  await keyboard.type("Two bakers argue");
  await tabTo(page, page.getByRole("button", { name: "Next: see the price" }));
  await keyboard.press("Enter");
  await tabTo(page, page.getByRole("radio", { name: "The pictures first" }));
  await keyboard.press("ArrowDown");
  await expect(page.getByRole("radio", { name: "One shot first" })).toBeChecked();
  const start = page.getByRole("button", { name: /^Write the script, usually/ });
  await expect(start).toBeEnabled();
  await tabTo(page, start);
  await keyboard.press("Enter");
  await expect(page).toHaveURL(/\/project\/\w+/);
  const script = page.getByRole("region", { name: "Script", exact: true });
  const make = script.getByRole("button", { name: /^Make one shot, up to/ });
  await expect(make).toBeEnabled({ timeout: 30_000 });
  await tabTo(page, make);
  await keyboard.press("Enter");
  await expect(page.getByRole("region", { name: "Video in progress" })).toBeVisible();
});

test("a video that could not be read says why and can be tried again", async ({ page }) => {
  await signUp(page);
  test.slow();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/recreate");
  await page.getByLabel("Link to a video").fill("https://youtube.com/shorts/retry123456");
  await page.getByRole("button", { name: /^Look at it/ }).click();
  await expect(page.getByRole("alert")).toContainText("private", { timeout: 20_000 });
  await check(page);
  const again = page.waitForResponse(/\/retry$/);
  await page.getByRole("button", { name: "Try again" }).click();
  expect((await again).status()).toBe(202);
  await expect(heading(page)).toBeVisible({ timeout: 40_000 });
  await check(page);
});

test("loading the shots again does not pay for a new reading", async ({ page }) => {
  await signUp(page);
  const at = await read(page);
  const path = /\/styles\/\w+\/examples\/\w+$/;
  await page.route(path, (route) => route.abort());
  await page.goto(at);
  await expect(page.getByRole("alert")).toContainText("The shots did not load");
  await page.unroute(path);
  const request = page.waitForRequest(path);
  await page.getByRole("button", { name: "Try again" }).click();
  expect((await request).method()).toBe("GET");
  await expect(heading(page)).toBeVisible();
});
