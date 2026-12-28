import { expect, type Page, test } from "./base.ts";
import { check } from "./readable.ts";

/** Whole videos, styles, and transcripts for people who use the keyboard or a screen reader. */
let headers: { origin: string };
test.beforeEach(async ({ page, baseURL }) => {
  headers = { origin: baseURL! };
  const email = `ana-${crypto.randomUUID()}@example.com`;
  const data = { name: "Ana", email, password: "correct horse battery" };
  await page.request.post("/api/auth/sign-up/email", { headers, data });
  // So that nothing is measured while it fades in.
  await page.emulateMedia({ reducedMotion: "reduce" });
});
// The page may still be asking when a test ends.
test.afterEach(({ page }) => page.unrouteAll({ behavior: "ignoreErrors" }));

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const region = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const told = (page: Page) => page.locator("[data-told]");

/** Opens an empty project at the form for a whole video. */
async function openBrief(page: Page) {
  const made = await page.request.post("/api/projects", { headers, data: { name: "Rivers" } });
  await page.goto(`/project/${(await made.json()).id}`);
  await expect(button(page, "Make a whole video")).toBeVisible();
  // Space plays the video until Tab shows that the person uses the keyboard.
  await page.keyboard.press("Tab");
  await button(page, "Make a whole video").press("Enter");
  await expect(page.getByLabel("What is the video about?")).toBeVisible();
}
async function writeScript(page: Page, about: string) {
  await page.getByLabel("What is the video about?").fill(about);
  await page.getByRole("switch", { name: "A narrator speaks" }).press("Space");
  await expect(page.getByText(/^Usually \$/)).toBeVisible();
  await button(page, "Write the script").press("Enter");
  await expect(page.getByLabel("Title")).toHaveValue("Why rivers bend", { timeout: 15_000 });
}
/** Two talking clips, with their words written down. */
const talk = async (page: Page): Promise<string> =>
  (await (await page.request.post("/test/project", { headers })).json()).id;

test("the keyboard and the news follow a video from the brief to the end", async ({ page }) => {
  test.setTimeout(60_000);
  await openBrief(page);
  await expect(region(page, "A whole video")).toBeFocused();
  await writeScript(page, "Rivers, drawn slowly");
  await expect(told(page)).toHaveText("Your script is ready");
  await expect(region(page, "Script")).toBeFocused();
  await button(page, "Make the video").press("Enter");
  await expect(told(page)).toHaveText("Making your video");
  await expect(region(page, "Video in progress")).toBeFocused();
  // In the chat only one silent line shows it.
  await button(page, "Back to chat").press("Enter");
  await expect(told(page)).toHaveText("Your video is ready", { timeout: 30_000 });
  // The end takes the focus from nobody.
  await expect(page.getByRole("textbox", { name: "Message" })).toBeFocused();
});

test("a dialog says that the project was edited in a style", async ({ page }) => {
  await talk(page);
  await page.goto("/styles");
  await page.getByRole("button", { name: /Fast talking head/ }).press("Enter");
  await button(page, "Use on a project").press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(button(page, "Edit the project")).toBeEnabled();
  await button(page, "Edit the project").press("Enter");
  await expect(dialog.locator("[aria-live=polite]")).toHaveText("The project was edited", {
    timeout: 20_000,
  });
  await expect(dialog).toBeFocused();
});

test("the price of a transcript is read out, and that it is there", async ({ page }) => {
  let state: "missing" | "listening" | "there" = "missing";
  const words = [{ text: "Hello", startMs: 0, endMs: 500 }];
  await page.route(/\/api\/assets\/ast_\w+$/, async (route) => {
    const response = await route.fetch();
    const transcript = state === "there" ? { language: "en", words } : null;
    await route.fulfill({ json: { ...(await response.json()), transcript } });
  });
  const job = (assetId: string) => ({
    ...{ id: `job_${assetId}`, assetId, type: "asset.transcribe", progress: 0.5, error: null },
    ...{ message: null, result: null, createdAt: new Date().toISOString(), finishedAt: null },
    status: state === "there" ? "succeeded" : "running",
  });
  const assets: string[] = [];
  await page.route(/\/transcript\/estimate$/, (route) =>
    route.fulfill({ json: { usd: 0, seconds: 20, provider: null } }),
  );
  await page.route(/\/transcript$/, (route) => {
    const assetId = route.request().url().split("/").at(-2)!;
    assets.push(assetId);
    state = "listening";
    return route.fulfill({ status: 202, json: job(assetId) });
  });
  await page.route(/\/jobs\?type=asset\.transcribe/, (route) =>
    route.fulfill({ json: assets.map(job) }),
  );
  await page.goto(`/project/${await talk(page)}`);
  await page.getByRole("tab", { name: "Captions" }).click();
  const files = region(page, "Files to write down");
  await files.getByRole("combobox", { name: "Spoken language" }).press("Enter");
  // A key pressed before the list has the focus is lost, and the list stays open over the button.
  await expect(page.getByRole("option", { name: "Detect the language" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(files.getByRole("status")).toHaveText("Free. Takes about 40 seconds.");
  await button(page, "Transcribe").press("Enter");
  await expect(files.getByRole("progressbar").first()).toBeVisible();
  await expect.poll(() => assets.length).toBe(2);
  state = "there";
  await expect(told(page)).toHaveText(/^Written down: .*\.mp4\.$/, { timeout: 10_000 });
});

for (const theme of ["dark", "light"]) {
  test.describe(theme, () => {
    test.beforeEach(({ page }) =>
      page.addInitScript((name) => localStorage.setItem("picassio.theme", name), theme),
    );

    test(`making a video is readable in ${theme}`, async ({ page }) => {
      test.setTimeout(60_000);
      await openBrief(page);
      await check(page);
      await writeScript(page, "Rivers, drawn slowly");
      await check(page);
      await button(page, "Make the video").press("Enter");
      const now = region(page, "Video in progress").getByRole("status");
      const scene = page.getByRole("listitem", { name: "Scene 1" });
      await expect(scene).toHaveAttribute("data-state", "working");
      await check(page);
      await button(page, "Stop").press("Enter");
      await expect(now).toHaveText("Stopped");
      await check(page);
      await button(page, "Continue").press("Enter");
      await expect(now).toHaveText("Your video is ready", { timeout: 20_000 });
      await check(page);
      const again = page.getByRole("button", { name: "Make scene 2 again" });
      await again.focus();
      await expect(page.getByRole("tooltip")).toBeAttached();
      await again.press("Enter");
      await expect(page.getByLabel("What should change?")).toBeFocused();
      await expect(page.getByRole("tooltip")).toHaveCount(0);
      await check(page);
    });

    test(`transcripts, reframing, and using a style are readable in ${theme}`, async ({ page }) => {
      test.setTimeout(60_000);
      await page.goto(`/project/${await talk(page)}`);
      await page.getByRole("tab", { name: "Captions" }).click();
      await button(page, "Add captions").press("Enter");
      await page.getByRole("listbox", { name: "Transcript" }).press("ArrowRight");
      await expect(button(page, "Cut")).toBeVisible();
      await check(page);
      await button(page, "Cut pauses").press("Enter");
      await expect(page.getByRole("list", { name: "Parts to cut" })).toBeVisible();
      await check(page);
      await page.getByRole("tab", { name: "Inspect" }).click();
      await page.locator('[data-clip="clip_talk00"]').click();
      await expect(region(page, "Reframe")).toBeVisible();
      await check(page);

      await page.goto("/styles");
      await page.getByRole("button", { name: /Fast talking head/ }).press("Enter");
      await expect(page.getByRole("textbox", { name: "Name of this style" })).toBeVisible();
      await check(page);
      await button(page, "Use on a project").press("Enter");
      await expect(page.getByRole("combobox", { name: "Project" })).toHaveText("Kitchen tour");
      await check(page);
      await button(page, "Edit the project").press("Enter");
      await expect(page.getByRole("heading", { name: "The project was edited" })).toBeVisible({
        timeout: 20_000,
      });
      await check(page);
    });
  });
}
