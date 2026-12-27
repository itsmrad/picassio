import { expect, type Page, test } from "@playwright/test";

let projectId: string;
test.beforeEach(async ({ page, baseURL }) => {
  const headers = { origin: baseURL! };
  await page.request.post("/api/auth/sign-up/email", {
    headers,
    data: {
      name: "Ana",
      email: `ana-${crypto.randomUUID()}@example.com`,
      password: "correct horse battery",
    },
  });
  projectId = (await (await page.request.post("/test/project", { headers })).json()).id;
  await page.goto(`/project/${projectId}`);
});

const message = (page: Page) => page.getByRole("textbox", { name: "Message" });
const say = async (page: Page, text: string) => {
  await message(page).fill(text);
  await message(page).press("Enter");
};
const turn = (page: Page, status: string) => page.locator(`article[data-status=${status}]`);
/** How long the saved video is, in seconds. */
const seconds = async (page: Page) => {
  const { doc } = await (await page.request.get(`/api/projects/${projectId}`)).json();
  const clips = doc.tracks.flatMap((t: { clips: object[] }) => t.clips);
  return (
    Math.max(
      ...clips.map((c: { startMs: number; durationMs: number }) => c.startMs + c.durationMs),
    ) / 1000
  );
};

test("a request edits the project, and one click undoes the whole turn", async ({ page }) => {
  await say(page, "Please polish the opening");
  const done = turn(page, "done");
  await expect(done.getByText("The opening is tighter")).toBeVisible();
  await expect(done.getByRole("heading", { name: "3 changes" })).toBeVisible();
  expect(await seconds(page)).toBe(23.5);

  await done.getByRole("button", { name: "Undo this turn" }).click();
  await expect(done.getByRole("heading", { name: "3 changes, undone" })).toBeVisible();
  expect(await seconds(page)).toBe(24);
});

test("a reload in the middle of an answer picks it up where it is", async ({ page }) => {
  await say(page, "Explain it slowly");
  await expect(turn(page, "running").getByText("One moment.")).toBeVisible();
  await page.reload();
  const running = turn(page, "running");
  await expect(running.getByText("One moment.")).toBeVisible();
  const length = async () => (await running.innerText()).length;
  const before = await length();
  await expect.poll(length).toBeGreaterThan(before + 20);
  await expect(running.getByText("Explain it slowly")).toHaveCount(1);
});

test("stop ends the answer, and what waited is sent when asked", async ({ page }) => {
  await say(page, "Explain it slowly");
  await expect(turn(page, "running")).toBeVisible();
  await say(page, "Remove the first two seconds");
  await expect(page.getByRole("region", { name: "Next" })).toContainText("first two seconds");
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(turn(page, "stopped").getByText("Stopped.")).toBeVisible();
  expect(await seconds(page)).toBe(24);

  await page.getByRole("button", { name: "Send now" }).click();
  await expect(turn(page, "done").getByText("The video now starts at")).toBeVisible();
  expect(await seconds(page)).toBe(22);
});

test("a suggestion changes nothing until it is applied", async ({ page }) => {
  await page.getByRole("button", { name: /^How to work/ }).click();
  await page.getByRole("menuitemradio", { name: /Suggest/ }).click();
  await page.getByRole("button", { name: /^Attach/ }).click();
  await page.getByRole("button", { name: "Intro.mp4" }).click();
  await say(page, "Remove the first two seconds");
  await expect(page.getByRole("heading", { name: "1 change suggested" })).toBeVisible();
  await expect(page.getByRole("article").getByText("Intro.mp4")).toBeVisible();
  expect(await seconds(page)).toBe(24);
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByRole("button", { name: "Undo this turn" })).toBeVisible();
  expect(await seconds(page)).toBe(22);
});

test("a message sent again undoes what it did first", async ({ page }) => {
  await say(page, "Remove the first two seconds");
  await expect(page.getByRole("button", { name: "Undo this turn" })).toBeVisible();
  await page.getByRole("button", { name: "Edit and send again" }).click();
  await page.getByRole("textbox", { name: "Edit your message" }).fill("Please polish the opening");
  await page.getByRole("button", { name: "Send again" }).click();
  await expect(page.getByText("The opening is tighter")).toBeVisible();
  expect(await seconds(page)).toBe(23.5);
});

test("a refused key says so, with the way to Settings next to it", async ({ page }) => {
  await say(page, "Use the broken key");
  const failed = turn(page, "failed");
  await expect(failed.getByText("refused the key")).toBeVisible();
  await expect(failed.getByRole("button", { name: "Open Settings" })).toBeVisible();
  await expect(failed.getByRole("button", { name: "Try again" })).toBeVisible();
});
