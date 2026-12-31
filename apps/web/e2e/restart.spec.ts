import { fileURLToPath } from "node:url";
import { expect, test } from "./base.ts";
import { newProject, signUp } from "./helpers.ts";
import { ownServer } from "./own-server.ts";

/** Stands in for Claude Code. Does the steps that a message lists after "PLAN". */
const program = fileURLToPath(
  new URL("../../server/test/fixtures/fake-program.mjs", import.meta.url),
);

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

test("what a person agreed to goes on after the server stops, without a word from them", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const env = { FAL_KEY: "stand-in", LOCAL_AGENTS: "true", CLAUDE_PATH: program };
  const { url, start, stop } = await ownServer("node_modules/.e2e-goes-on", env);
  try {
    const page = await browser.newPage({ baseURL: url });
    await signUp(page);
    await newProject(page);
    await page.getByRole("button", { name: /^Model:/ }).click();
    await page.getByRole("menuitemradio", { name: /^Claude Code: Opus/ }).click();
    const message = page.getByRole("textbox", { name: "Message" });
    const ask = async (plan: object[]) => {
      await message.fill(`PLAN${JSON.stringify(plan)}`);
      await message.press("Enter");
    };
    const lines = [{ label: "Story", text: "A toy car looks for its wheel." }];
    const make = [{ kind: "video", count: 4, seconds: 5 }];
    await ask([{ tool: "show_plan", input: { lines, make } }]);
    await page.getByRole("button", { name: /^Yes, make it/ }).click();
    await expect(page.locator("article[data-status=done]")).toHaveCount(2);

    const input = { kind: "video", name: "Shot", seconds: 5, prompt: "a slow car" };
    await ask([{ tool: "generate_media", input }]);
    await expect(page.getByText("1 clip is being made. I go on by myself")).toBeVisible();
    // As when the power goes, and not a stop that puts things in order first.
    await stop("SIGKILL");
    await start();
    const goesOn = page.getByText("The files are ready, so I go on.");
    await expect(goesOn).toBeVisible({ timeout: 60_000 });
    await expect(page.locator("article[data-status=done]")).toHaveCount(4);

    // In the middle of an answer.
    await ask([
      { tool: "generate_media", input: { ...input, name: "Second" } },
      { tool: "progress", input: { files: ["Second"] } },
      { tool: "study_file", input: { file: "Second" } },
      { say: "Made." },
    ]);
    await expect(page.getByText("Checking what is being made")).toBeVisible();
    await stop();
    await start();
    await expect(page.getByText("Made.", { exact: true })).toBeVisible({ timeout: 60_000 });
    // What was made for the plan is shown where it was looked at.
    await expect(page.getByRole("img", { name: "Second" })).toBeVisible();
    // Ordered once, although the answer began again.
    await expect(page.getByRole("button", { name: "Add Second to the timeline" })).toHaveCount(1);
    await page.close();
  } finally {
    await stop();
  }
});
