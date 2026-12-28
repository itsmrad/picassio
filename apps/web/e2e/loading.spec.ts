import { expect, test } from "@playwright/test";
import { newProject, signUp } from "./helpers.ts";

test("a project loads side by side, and its panels open without a connection", async ({
  page,
  browserName,
}) => {
  await signUp(page);
  await newProject(page);
  const asked: string[] = [];
  page.on("request", (request) => asked.push(new URL(request.url()).pathname));
  // Held back until the editor is asked for. An editor that waits for the session would never open.
  const editor = page.waitForRequest("**/assets/editor-*.js");
  await page.route("**/get-session", async (route) => {
    await editor;
    await route.continue();
  });
  await page.reload();
  await expect(page.getByLabel("Project name")).toBeVisible();
  // The page and the app ask for the session in the same way, so the browser asks once.
  // WebKit does not reuse the page's request here and asks a second time, which only costs a request.
  expect(asked.filter((path) => path.endsWith("/get-session")).length).toBeLessThanOrEqual(
    browserName === "webkit" ? 2 : 1,
  );

  await page.waitForLoadState("load");
  await expect.poll(() => asked.some((path) => path.startsWith("/assets/graphics-"))).toBe(true);
  await page.waitForTimeout(500);
  await page.context().setOffline(true);
  for (const name of ["Graphics", "Captions", "Generate", "Inspect"]) {
    await page.getByRole("tab", { name }).click();
    await expect(page.getByRole("tabpanel", { name })).not.toBeEmpty();
    await expect(page.getByText("This part did not load")).toBeHidden();
  }
});
