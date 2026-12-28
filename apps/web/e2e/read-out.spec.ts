import { expect } from "@playwright/test";
import { signUp } from "./helpers.ts";
import { test } from "./setup.ts";

test("the answer to a test message is read out, and buttons say which webhook", async ({
  page,
}) => {
  await signUp(page);
  await page.goto("/settings/webhooks");
  await expect(page).toHaveTitle("Webhooks, Settings - Picassio");
  await page.getByRole("button", { name: "Add a webhook" }).click();
  // Nobody listens there.
  const url = "http://localhost:9/news";
  await page.getByLabel("Address").fill(url);
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByRole("button", { name: `Pause ${url}` })).toBeVisible();
  await page.getByRole("button", { name: `Send a test to ${url}` }).press("Enter");
  const told = page.getByRole("status").filter({ hasText: /^Test, / });
  await expect(told).not.toHaveText(/Sending$/);
});

test("settings that do not load say so out loud", async ({ page }) => {
  await signUp(page);
  await page.route("**/api/webhooks", (route) => route.fulfill({ status: 400, json: {} }));
  await page.goto("/settings/webhooks");
  await expect(page.getByRole("alert")).toContainText("Your webhooks did not load");
});
