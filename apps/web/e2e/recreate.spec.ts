import type { Page } from "@playwright/test";
import { BLOCKY_JOKE } from "../../server/src/style/recipe-examples.ts";
import type { Recreation } from "../src/recreate/recipe.ts";
import { expect, test } from "./base.ts";
import { signUp } from "./helpers.ts";
import { check } from "./readable.ts";

const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

/** Stands in for the server's part, which is not built yet. Keeps changes, as the server will. */
async function standIn(page: Page, first: Partial<Recreation> = {}) {
  const item: Recreation = {
    id: "one",
    name: "Short from YouTube",
    status: "ready",
    progress: 1,
    message: null,
    error: null,
    recipe: BLOCKY_JOKE,
    mine: { about: "", sameStory: false, cast: {} },
    costs: { pictures: 0.24, shot: 0.65, all: [2.1, 3.4], minutes: 9 },
    projectId: null,
    updatedAt: new Date().toISOString(),
    ...first,
  };
  const asked: { method: string; path: string; body: unknown }[] = [];
  await page.route(/\/api\/recreations/, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace("/api/recreations", "");
    if (path.includes("/shots/")) return route.fulfill({ body: PIXEL, contentType: "image/png" });
    const body = request.postDataJSON();
    if (request.method() !== "GET") asked.push({ method: request.method(), path, body });
    if (request.method() === "PATCH") Object.assign(item, body);
    if (path === "/one/retry") Object.assign(item, { status: "ready", recipe: BLOCKY_JOKE });
    if (path === "/one/make") {
      const project = await page.request.post("/api/projects", { data: { name: "Mine" } });
      return route.fulfill({ json: { projectId: (await project.json()).id } });
    }
    if (path === "") {
      return route.fulfill({ json: request.method() === "POST" ? { id: "one" } : [item] });
    }
    return route.fulfill({ json: item });
  });
  return { item, asked };
}

test("a link becomes a project of one's own, and the price comes first", async ({ page }) => {
  await signUp(page);
  const { asked, item } = await standIn(page);
  await page.getByRole("link", { name: "Make a video like this one" }).click();
  await check(page);
  await page.getByLabel("Link to a video").fill("https://youtube.com/shorts/abcdefghijk");
  await page.getByRole("button", { name: "Look at it" }).click();
  await expect(page.getByRole("heading", { name: "Characters" })).toBeVisible();
  await check(page);

  await page.getByRole("button", { name: "Next: make it yours" }).click();
  await page.getByLabel("What is your video about?").fill("Two bakers argue");
  await page.getByLabel("Who plays Boaster").fill("A tall baker");
  await check(page);
  await page.getByRole("button", { name: "Next: see the price" }).click();
  await expect(page.getByRole("heading", { name: "$2.10 to $3.40" })).toBeVisible();
  await check(page);
  expect(item.mine).toMatchObject({
    about: "Two bakers argue",
    cast: { boaster: { words: "A tall baker" } },
  });

  await page.getByRole("radio", { name: "One shot first" }).check();
  expect(asked.some(({ path }) => path.endsWith("/make"))).toBe(false);
  await page.getByRole("button", { name: "Make one shot, up to $0.65" }).click();
  await expect(page).toHaveURL(/\/project\/\w+#video$/);
  expect(asked.at(-1)).toEqual({
    method: "POST",
    path: "/one/make",
    body: { first: "shot", budgetUsd: 0.65 },
  });
  await expect(page.getByRole("heading", { name: "A whole video" })).toBeVisible();
});

test("a guess says why, and correcting it ends the doubt, also after a reload", async ({
  page,
}) => {
  await signUp(page);
  const { item } = await standIn(page);
  await page.goto("/recreate/one");
  const doubt = page.getByText("The music is very quiet, so its tempo may be wrong.");
  await expect(doubt).toBeVisible();
  await page.getByLabel("How the music sounds").fill("Fast drums");
  await page.getByLabel("How the music sounds").blur();
  await expect(doubt).toBeHidden();
  await expect.poll(() => item.recipe!.music.mood).toBe("Fast drums");
  // Only what was changed is different.
  expect(item.recipe!.shots).toEqual(BLOCKY_JOKE.shots);
  await page.reload();
  await expect(page.getByLabel("How the music sounds")).toHaveValue("Fast drums");
  await expect(doubt).toBeHidden();
});

test("a video that could not be read says why and can be tried again", async ({ page }) => {
  await signUp(page);
  await standIn(page, { status: "failed", recipe: null, error: "This video is private." });
  await page.goto("/recreate/one");
  await expect(page.getByRole("alert")).toContainText("This video is private.");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { name: "Characters" })).toBeVisible();
});
