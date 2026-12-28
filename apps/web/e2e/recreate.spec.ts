import { signUp } from "./helpers.ts";
import { check } from "./readable.ts";
import { expect, media, test } from "./setup.ts";

test.beforeEach(async ({ page }) => {
  test.slow();
  await signUp(page);
  await page.getByRole("link", { name: /^Make a video like this one/ }).click();
  const limits = await (await page.request.get("/api/styles/recipe")).json();
  await expect(page.getByText(/Looking at a video costs/)).toContainText(
    `$${limits.mostUsd.toFixed(2)}. Up to ${limits.longestMs.recipe / 60_000} minutes`,
  );
});

test("an upload becomes a project after corrections and a choice of price", async ({page, baseURL}) => {
  const key = await page.request.put("/api/providers/fal/key", {
    headers: { origin: baseURL! }, data: { key: "scripted-for-pictures-only" },
  });
  expect(key.ok()).toBe(true);
  await check(page);
  await capture(page);
  await page.getByLabel("Video file").setInputFiles(media("joke.mp4","testsrc2=s=320x180:r=10:d=8"));
  await expect(page.getByRole("progressbar")).toBeVisible();
  const doubt = page.getByText(/It might be a story or a joke/);
  await expect(doubt).toBeVisible({timeout: 40_000});
  const shot = page.getByLabel("Shot 1", {exact:true}).locator("img");
  await shot.scrollIntoViewIfNeeded();
  await expect.poll(() => shot.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  await check(page);
  await capture(page);
  const kind = page.getByRole("textbox", {name:"What kind of video it is"});
  const answer = page.waitForResponse(r => r.request().method() === "PATCH" && r.url().endsWith("/recipe"));
  await kind.fill("Two friends tell a joke.");
  await kind.blur();
  const saved = await answer;
  expect(saved.ok()).toBe(true);
  expect(saved.request().postDataJSON()).toEqual({kind:"Two friends tell a joke."});
  await page.reload();
  await expect(kind).toHaveValue("Two friends tell a joke.");
  await expect(doubt).toBeHidden();
  await page.getByRole("button",{name:"Next: make it yours"}).click();
  await page.getByLabel("What is your video about?").fill("Two bakers argue");
  await page.getByLabel("Who plays Boaster").fill("A tall baker");
  await check(page);
  await capture(page);
  const starts: unknown[] = [];
  page.on("request", r => { if (r.url().endsWith("/make") && r.method()==="POST") starts.push(r.postDataJSON()); });
  await page.getByRole("button",{name:"Next: see the price"}).click();
  const heading = page.getByRole("heading",{ name:/The whole video: \$.* to \$/ });
  await expect(heading).toBeVisible();
  const still = await heading.innerText();
  const move = page.getByRole("switch",{name:"Make the shots move"});
  await expect(move).not.toBeChecked();
  const estimate = page.waitForResponse("**/make/estimate");
  await move.click();
  const costs = await (await estimate).json();
  expect(costs.parts.clips).toBeGreaterThan(0);
  await expect(heading).toBeVisible();
  await expect(heading).not.toHaveText(still);
  await expect(page.getByText(/min for the whole video/)).toContainText(`${costs.minutes} min`);
  await page.getByRole("radio",{name:/One shot first/}).check();
  const make = page.getByRole("button",{ name:/Make one shot, up to/ });
  await expect(make).toBeEnabled();
  await check(page);
  await capture(page);
  expect(starts).toEqual([]);
  const made = page.waitForResponse("**/make");
  await make.click();
  const {projectId,runId} = await (await made).json();
  expect(starts).toEqual([{mine:{about:"Two bakers argue",sameStory:false,cast:{boaster:{words:"A tall baker",pictures:[]}}},clips:true,first:"shot",budgetUsd:costs.shot}]);
  await expect(page).toHaveURL(`/project/${projectId}#video`);
  await expect(page.getByRole("heading",{name:"A whole video"})).toBeVisible();
  await expect(page.getByRole("heading",{name:"Two bakers"})).toBeVisible({timeout:15000});
  expect(await (await page.request.get(`/api/runs/${runId}`)).json()).toMatchObject({projectId});
  await page.goto("/recreate");
  await page.getByRole("link",{name:/joke.mp4/}).click();
  await page.getByRole("link",{name:/Make it/}).click();
  await page.getByRole("button",{name:/Open the project/}).click();
  await expect(page).toHaveURL(`/project/${projectId}#video`);
});

test("a refused link leaves no style, and a failed download can be tried again", async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  const link = page.getByLabel("Link to a video");
  const add = page.getByRole("button",{name:"Look at it"});
  await link.fill("https://example.com/video");
  await add.click();
  await expect(page.getByRole("alert")).toContainText("Paste the link");
  expect(await (await page.request.get("/api/styles")).json()).toEqual([]);
  await link.fill("https://youtube.com/shorts/retry123456");
  await add.click();
  await expect(page.getByRole("alert")).toContainText("private",{timeout:15000});
  await page.getByRole("button",{name:"Try again"}).click();
  await expect(page.getByRole("heading",{name:"Characters"})).toBeVisible({timeout:60000});
  await check(page);
  await capture(page);
});

async function capture(page: import("@playwright/test").Page){
 const original = page.viewportSize()!;
 const name = page.url().split("/").at(-1)!.slice(0,8);
 for(const width of [1280,390]){
  await page.setViewportSize({width,height:840});
  await page.screenshot({path: `test-results/${name}-${width}.png`});
 }
 await page.setViewportSize(original);
}
