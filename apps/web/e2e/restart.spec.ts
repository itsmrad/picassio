import { expect, test } from "./base.ts";
import { newProject, signUp } from "./helpers.ts";
import { ownServer } from "./own-server.ts";

test("an open project catches up after the server restarts", async ({ browser }) => {
  test.setTimeout(60_000);
  const { url, start, stop } = await ownServer("node_modules/.e2e-restart");
  try {
    const page = await browser.newPage({ baseURL: url });
    await signUp(page);
    await newProject(page);
    const name = page.getByLabel("Project name");
    await stop();

    await name.fill("Lost");
    await name.press("Enter");
    await expect(page.getByText("Can't reach the server").first()).toBeVisible();
    await expect(name).toHaveValue("Untitled project");

    await start();
    // Saved before the page has connected again, so the page must ask for what it missed.
    const id = page.url().split("/").pop();
    const renamed = await page.request.patch(`/api/projects/${id}`, { data: { name: "Found" } });
    expect(renamed.status(), await renamed.text()).toBe(200);
    await expect(name).toHaveValue("Found", { timeout: 15_000 });
    await page.close();
  } finally {
    await stop();
  }
});
