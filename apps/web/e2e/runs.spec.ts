import { expect, type Page, test } from "@playwright/test";

/** The steps and some routes follow a script: see `apps/server/test/scripted-studio.ts`. */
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
  const made = await page.request.post("/api/projects", { headers, data: { name: "Tea" } });
  projectId = (await made.json()).id;
  await page.goto(`/project/${projectId}`);
  await page.getByRole("button", { name: "Make a whole video from a brief" }).click();
});

const scene = (page: Page, n: number) => page.getByRole("listitem", { name: `Scene ${n}` });
const titles = async (page: Page): Promise<string[]> => {
  const { doc } = await (await page.request.get(`/api/projects/${projectId}`)).json();
  return doc.tracks
    .flatMap((t: { clips: { text: string; startMs: number }[] }) => t.clips)
    .sort((a: { startMs: number }, b: { startMs: number }) => a.startMs - b.startMs)
    .map((c: { text: string }) => c.text);
};
const brief = (page: Page) => page.getByLabel("What is the video about?");

test("a brief becomes a script, the script is changed, and its scenes land on the timeline", async ({
  page,
}) => {
  const write = page.getByRole("button", { name: "Write the script" });
  await expect(write).toBeDisabled();
  await brief(page).fill("How tea was once used as money");
  await expect(page.getByText("Usually $0.10 to $0.25")).toBeVisible();
  await expect(page.getByLabel("Spending limit in dollars")).toHaveValue("2");
  await write.click();

  await expect(page.getByLabel("Title")).toHaveValue("When tea was money");
  await page.getByRole("button", { name: "Move scene 2 up" }).click();
  await scene(page, 1).getByLabel("Headline").fill("A sword for a brick");
  await page.getByRole("button", { name: "Remove scene 3" }).click();
  await expect(page.getByText("3 scenes")).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: /Your script is ready/ }).click();
  await expect(scene(page, 1).getByLabel("Headline")).toHaveValue("A sword for a brick");

  await page.getByRole("button", { name: "Make the video" }).click();
  await expect(page.getByText(/steps at once/)).toBeVisible();
  await expect(page.getByText("Your video is ready")).toBeVisible();
  expect(await titles(page)).toEqual([
    "A sword for a brick",
    "Tea was once money",
    "You can still drink it",
  ]);
  await expect(page.getByText("$0.11 of $2.00")).toBeVisible();

  await page.getByRole("button", { name: "Make scene 2 again" }).click();
  await page.getByLabel("What should change?").fill("Show a map");
  await page.getByRole("button", { name: "Make this scene again" }).click();
  await expect.poll(() => titles(page)).toContain("Show a map");
  await expect(page.getByText("Your video is ready")).toBeVisible();
});

test("a scene that failed can be tried again, and the others are kept", async ({ page }) => {
  await brief(page).fill("Tea, and please break one scene");
  await page.getByLabel("Show me the script first").click();
  await page.getByRole("button", { name: "Make the video" }).click();
  await expect(scene(page, 2).getByText("The model did not answer.")).toBeVisible();
  await scene(page, 2).getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("Your video is ready")).toBeVisible();
  expect(await titles(page)).toHaveLength(4);
});

test("stop keeps what is finished, and the spending limit asks before it goes on", async ({
  page,
}) => {
  await brief(page).fill("Tea on a small budget");
  await page.getByLabel("Show me the script first").click();
  const limit = page.getByLabel("Spending limit in dollars");
  await limit.fill("0.1");
  await limit.press("Enter");
  await expect(page.getByText("It may reach your limit")).toBeVisible();
  // Enter in the limit only sets it.
  const runs = await page.request.get(`/api/runs?projectId=${projectId}`);
  expect(await runs.json()).toEqual([]);
  await page.getByRole("button", { name: "Make the video" }).click();
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(page.getByRole("status").getByText("Stopped")).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByText("Stopped at your spending limit")).toBeVisible();
  await expect(limit).toHaveValue("1");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByText("Your video is ready")).toBeVisible();
});
