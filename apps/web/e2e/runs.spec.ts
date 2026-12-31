import { expect, type Page, test } from "@playwright/test";

/** The studio is real. Only its model follows a script: see `script-studio.ts`. */
let projectId: string;
async function signUp(page: Page, baseURL: string) {
  const headers = { origin: baseURL };
  await page.request.post("/api/auth/sign-up/email", {
    headers,
    data: {
      name: "Ana",
      email: `ana-${crypto.randomUUID()}@example.com`,
      password: "correct horse battery",
    },
  });
  return headers;
}
test.beforeEach(async ({ page, baseURL }) => {
  const headers = await signUp(page, baseURL!);
  const made = await page.request.post("/api/projects", { headers, data: { name: "Rivers" } });
  projectId = (await made.json()).id;
  await page.goto(`/project/${projectId}`);
  await page.getByRole("button", { name: "Make a whole video from a brief" }).click();
});
// The page may still be asking when a test ends.
test.afterEach(({ page }) => page.unrouteAll({ behavior: "ignoreErrors" }));

const scene = (page: Page, n: number) => page.getByRole("listitem", { name: `Scene ${n}` });
const limit = (page: Page) => page.getByLabel("Spending limit in dollars");
/** On at first, and it needs a key for a voice. A new brief keeps the choice. */
const narrator = (page: Page) => page.getByRole("switch", { name: "A narrator speaks" });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

/** What the pictures on the main track say, in order. */
const titles = async (page: Page): Promise<string[]> => {
  const { doc } = await (await page.request.get(`/api/projects/${projectId}`)).json();
  return doc.tracks
    .filter((t: { role: string }) => t.role === "main")
    .flatMap((t: { clips: { graphic: { content: { title: string } } }[] }) => t.clips)
    .map((c: { graphic: { content: { title: string } } }) => c.graphic.content.title);
};
async function fillBrief(page: Page, text: string) {
  await page.getByLabel("What is the video about?").fill(text);
  await page.getByRole("combobox", { name: "Length" }).click();
  await page.getByRole("option", { name: "30 seconds" }).click();
  await narrator(page).uncheck();
  await expect(page.getByText(/^Usually \$/)).toBeVisible();
}
/** Tries to reload, and answers "stay" when the browser asks. */
async function stay(page: Page) {
  const asked = page.waitForEvent("dialog");
  // Not `page.reload()`, which would wait for a page that never comes.
  await page.evaluate(() => void setTimeout(() => location.reload()));
  await (await asked).dismiss();
}
const asksBeforeLeaving = (page: Page) =>
  page.evaluate(() => !window.dispatchEvent(new Event("beforeunload", { cancelable: true })));
const writeScript = async (page: Page) => {
  await button(page, "Write the script").click();
  await expect(page.getByLabel("Title")).toHaveValue("Why rivers bend", { timeout: 15_000 });
};

test("a brief becomes a script, the script is changed, and its scenes land on the timeline", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await expect(button(page, "Write the script")).toBeDisabled();
  await fillBrief(page, "Why rivers bend");
  await writeScript(page);

  await page.getByRole("button", { name: "Move scene 2 up" }).click();
  // Now the first, so it cannot go up. The keyboard stays in its row.
  await expect(page.getByRole("button", { name: "Move scene 1 down" })).toBeFocused();
  await scene(page, 1).getByLabel("Headline").fill("The soft bank");
  const threeSaved = () =>
    page.waitForResponse(
      async (r) => r.url().endsWith("/plan") && r.ok() && (await r.json()).plan.scenes.length === 3,
    );
  const removed = threeSaved();
  await page.getByRole("button", { name: "Remove scene 3" }).click();
  await expect(page.getByText("3 scenes")).toBeVisible();
  // Or its late answer would pass for the one of the second removal.
  await removed;
  // Not the one of the editor.
  await page.getByText("Undo", { exact: true }).click();
  await expect(scene(page, 3).getByLabel("Headline")).toHaveValue("Point number 3");
  const saved = threeSaved();
  await page.getByRole("button", { name: "Remove scene 3" }).click();
  await saved;
  await expect(scene(page, 3).getByRole("button", { name: "Remove scene 3" })).toBeFocused();

  await page.reload();
  await page.getByRole("button", { name: /Your script is ready/ }).click();
  await expect(scene(page, 1).getByLabel("Headline")).toHaveValue("The soft bank");
  await expect(page.getByText("3 scenes")).toBeVisible();
  await button(page, "Make the video").click();
  await expect(page.getByText("Your video is ready")).toBeVisible({ timeout: 40_000 });
  expect(await titles(page)).toEqual(["Bend in s02", "Bend in s01", "Bend in s04"]);
  await expect(scene(page, 1).getByText("Done")).toBeVisible();

  await page.getByRole("button", { name: "Make scene 2 again" }).click();
  await page.getByLabel("What should change?").fill("Show a map");
  const message = "You are making three videos already.";
  const full = { status: 429, json: { error: { code: "too_many_runs", message } } };
  await page.route("**/scenes", (route) => route.fulfill(full), { times: 1 });
  await button(page, "Make this scene again").click();
  await expect(page.getByText(message)).toBeVisible();
  await page.getByRole("button", { name: "Make scene 2 again" }).click();
  await expect(page.getByLabel("What should change?")).toHaveValue("Show a map");
  await button(page, "Make this scene again").click();
  await expect
    .poll(() => titles(page), { timeout: 20_000 })
    .toEqual(["Bend in s02", "A map of s01", "Bend in s04"]);
  await expect(page.getByText("Your video is ready")).toBeVisible();

  await page.getByRole("button", { name: "Make scene 2 again" }).click();
  await page.getByLabel("What should change?").fill("Refuse this");
  await button(page, "Make this scene again").click();
  await button(page, "Back to chat").click();
  await page.getByRole("button", { name: /^Redo .* did not work/ }).click({ timeout: 20_000 });
  await expect(page.getByRole("alert").filter({ hasText: "did not work" })).toBeVisible();
  const now = page.getByRole("region", { name: "Video in progress" });
  await expect(now.getByRole("status")).toHaveText("Your video is ready");
});

test("a new person starts from words, and hears about a missing voice key before paying", async ({
  page,
  baseURL,
}) => {
  await signUp(page, baseURL!);
  await page.goto("/");
  await button(page, "Start from words").click();
  const about = page.getByLabel("What is the video about?");
  await about.fill("Why rivers bend");
  await expect(page.getByText(/The narrator needs a key for ElevenLabs/)).toBeVisible();
  await expect(page.getByRole("link", { name: /^Settings/ })).toHaveAttribute(
    "href",
    "/settings/your-keys#elevenlabs",
  );
  await expect(button(page, "Write the script")).toBeDisabled();
  await page.getByRole("switch", { name: "A narrator speaks" }).click();
  await writeScript(page);

  // A chat that was hidden in another project opens for the brief.
  await page.keyboard.press("ControlOrMeta+j");
  await expect(page.getByLabel("Title")).not.toBeInViewport();
  await page.goto("/");
  await button(page, "New project").click();
  await page.getByRole("menuitem", { name: "From words" }).click();
  await expect(about).toBeInViewport();

  // Once the person goes back to the chat, a reload stays there.
  await button(page, "Back to chat").click();
  await page.reload();
  await expect(button(page, "Make a whole video")).toBeVisible();
  await expect(about).toHaveCount(0);

  // On a phone, where one tab shows at a time, it is the one that opens.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await button(page, "New project").click();
  await page.getByRole("menuitem", { name: "From words" }).click();
  await expect(about).toBeInViewport();
});

test("a kept choice of a model that is no longer offered counts as the strongest one", async ({
  page,
}) => {
  const kept = { text: "Why rivers bend", narrator: false, mode: "single" };
  const open = async (model: string) => {
    const brief = JSON.stringify({ ...kept, model });
    await page.evaluate(
      ([key, value]) => sessionStorage.setItem(key!, value!),
      [`picassio.brief.${projectId}`, brief],
    );
    await page.reload();
    await button(page, "Make a whole video").click();
  };
  await open("local/claude-code");
  const model = page.getByRole("combobox", { name: "Model" });
  await expect(model).toHaveText("The strongest one");
  await expect(page.getByText(/^Usually \$/)).toBeVisible();
  await expect(page.getByText("No price yet")).toHaveCount(0);

  const { models } = await (await page.request.get("/api/chats/models")).json();
  const { id, label } = models.findLast((m: { alsoOutsideChat: boolean }) => m.alsoOutsideChat);
  await open(id);
  await expect(model).toHaveText(label);
});

test("an empty account at the model's company pauses the work, and asks for no higher limit", async ({
  page,
}) => {
  await fillBrief(page, `Rivers from an empty account ${crypto.randomUUID().slice(0, 8)}`);
  await button(page, "Write the script").click();
  const now = page.getByRole("region", { name: "Video in progress" });
  await expect(now.getByRole("status")).toHaveText("Your balance at a provider is empty", {
    timeout: 15_000,
  });
  await expect(now.getByRole("alert")).toBeVisible();
  await expect(button(page, "Continue")).toBeVisible();
  await expect(limit(page)).toHaveCount(0);
  await button(page, "Continue").click();
  await expect(page.getByLabel("Title")).toHaveValue("Why rivers bend", { timeout: 15_000 });
});

test("a script that is much too short is not made without a person, and says why", async ({
  page,
  baseURL,
}) => {
  await fillBrief(page, "Why rivers bend");
  await page.getByRole("combobox", { name: "Length" }).click();
  await page.getByRole("option", { name: "3 minutes" }).click();
  await page.getByRole("switch", { name: "Show me the script first" }).click();
  await button(page, "Make the video").click();
  const doubt = page.getByText(/^The script has \d+ words, and a video of this length/);
  await expect(doubt).toBeVisible({ timeout: 15_000 });
  await page.getByLabel("Title").fill("Rivers move");
  await page.getByLabel("Title").press("Tab");
  await expect(doubt).toHaveCount(0);

  // Written again by another program, while it is open here.
  const [{ id }] = await (await page.request.get(`/api/runs?projectId=${projectId}`)).json();
  const headers = { origin: baseURL! };
  await page.request.post(`/api/runs/${id}/redo`, { headers, data: { tasks: ["plan"] } });
  await expect(page.getByLabel("Title")).toHaveValue("Why rivers bend", { timeout: 15_000 });
  await expect(doubt).toBeVisible();
});

test("stop keeps what is finished, and continue goes on from there", async ({ page }) => {
  await fillBrief(page, "Rivers, drawn slowly");
  await writeScript(page);
  await button(page, "Make the video").click();
  const now = page.getByRole("region", { name: "Video in progress" });
  await expect(now.getByRole("status")).toHaveText(/^Making your video/);
  await expect(scene(page, 1)).toHaveAttribute("data-state", "working");
  await button(page, "Stop").click();
  await expect(now.getByRole("status")).toHaveText("Stopped");
  await button(page, "Continue").click();
  await expect(now.getByRole("status")).toHaveText("Your video is ready", { timeout: 20_000 });
  expect(await titles(page)).toHaveLength(4);
});

test("a scene that failed says why, and can be tried again", async ({ page }) => {
  await fillBrief(page, `Rivers with broken pictures ${crypto.randomUUID().slice(0, 8)}`);
  await writeScript(page);
  await button(page, "Make the video").click();
  await button(page, "Back to chat").click();
  await page
    .getByRole("button", { name: /Your video could not be finished/ })
    .click({ timeout: 15_000 });
  await expect(scene(page, 2)).toHaveAttribute("data-state", "failed");
  const now = page.getByRole("region", { name: "Video in progress" });
  await expect(now.getByRole("status")).toHaveText("Something did not work");
  await scene(page, 2).getByRole("button", { name: "Try again" }).click();
  await button(page, "Back to chat").click();
  const ready = page.getByRole("button", { name: /Your video is ready/ });
  await ready.click({ timeout: 20_000 });
  await expect(now.getByRole("status")).toHaveText("Your video is ready");
  await button(page, "Back to chat").click();
  await expect(page.getByRole("button", { name: "Make a whole video", exact: true })).toBeVisible();
  await expect(ready).toHaveCount(0);
  expect(await titles(page)).toHaveLength(4);
});

test("the spending limit is raised when work stopped at it", async ({ page }) => {
  await fillBrief(page, "Why rivers bend");
  await writeScript(page);
  await page.route(/\/api\/runs\/[^/]+$/, async (route) => {
    const response = await route.fetch();
    const run = await response.json();
    const stopped = { status: "paused", pausedBy: "run_limit", message: "It reached your limit." };
    await route.fulfill({ response, json: { ...run, ...stopped, budgetUsd: 2 } });
  });
  let sent: unknown;
  await page.route("**/resume", (route) => {
    sent = route.request().postDataJSON();
    const message = "You are making three videos already.";
    return route.fulfill({ status: 429, json: { error: { code: "too_many_runs", message } } });
  });
  await page.reload();
  await page.getByRole("button", { name: /Stopped at your spending limit/ }).click();
  await expect(limit(page)).toHaveValue("3");
  await button(page, "Continue").click();
  await expect(page.getByText("You are making three videos already.")).toBeVisible();
  expect(sent).toEqual({ budgetUsd: 3 });
});

test("a limit that is too low, or too many videos at once, is said before anything is lost", async ({
  page,
}) => {
  let known = { lowUsd: 0, highUsd: 0, leastUsd: 0 };
  await page.route("**/api/runs/estimate", async (route) => {
    const response = await route.fetch();
    const json = { ...(await response.json()), ...known, priceUnknown: true };
    await route.fulfill({ response, json });
  });
  const message = "You are making three videos already. Wait until one is finished, or stop one.";
  await page.route("**/api/runs", (route) =>
    route.request().method() === "POST"
      ? route.fulfill({ status: 429, json: { error: { code: "too_many_runs", message } } })
      : route.continue(),
  );
  await page.getByLabel("What is the video about?").fill("Why rivers bend");
  await narrator(page).uncheck();
  await expect(page.getByText(/^Ready in about \d+ min/)).toBeVisible();
  await expect(page.getByText("The price of a chosen model is not known")).toBeVisible();
  known = { lowUsd: 0.1, highUsd: 0.5, leastUsd: 0.42 };
  await fillBrief(page, "Why rivers bend");
  await limit(page).fill("0.4");
  await limit(page).press("Enter");
  await expect(page.getByText("can cost up to $0.42. Set a limit of at least that.")).toBeVisible();
  await expect(button(page, "Write the script")).toBeDisabled();
  await limit(page).fill("0.42");
  await limit(page).press("Enter");
  await button(page, "Write the script").click();
  await expect(page.getByText(message)).toBeVisible();
  await expect(page.getByLabel("What is the video about?")).toHaveValue("Why rivers bend");
});

test("a change that was not saved stays, and a video that did not load is not a new brief", async ({
  page,
  baseURL,
}) => {
  await fillBrief(page, "Why rivers bend");
  await writeScript(page);
  const broken = { status: 500, json: { error: { code: "internal", message: "It broke." } } };
  await page.route("**/plan", (route) => route.fulfill(broken), { times: 1 });
  await page.getByLabel("Title").fill("Rivers move");
  await page.getByLabel("Title").press("Tab");
  await expect(page.getByText("Not saved: It broke.")).toBeVisible();
  await button(page, "Back to chat").click();
  await expect(page.getByRole("textbox", { name: "Message" })).toBeFocused();
  await page.getByRole("button", { name: /Your script is ready/ }).click();
  await expect(page.getByText("Not saved: It broke.")).toBeVisible();
  await expect(page.getByLabel("Title")).toHaveValue("Rivers move");
  // The browser asks before a reload, and staying keeps the change.
  await stay(page);
  await expect(page.getByLabel("Title")).toHaveValue("Rivers move");
  await button(page, "Try again").click();
  await expect(page.getByText("Not saved")).toHaveCount(0);
  expect(await asksBeforeLeaving(page)).toBe(false);

  // Also for text in a field the person is still in.
  await scene(page, 1).getByLabel("Words").fill("Half a sen");
  await stay(page);
  await expect(scene(page, 1).getByLabel("Words")).toHaveValue("Half a sen");
  const saved = page.waitForResponse((r) => r.url().endsWith("/plan") && r.ok());
  await scene(page, 1).getByLabel("Words").press("Tab");
  await saved;
  await expect.poll(() => asksBeforeLeaving(page)).toBe(false);

  // Changed in another window too: both changes stay, and nobody approves what they have not read.
  const [{ id }] = await (await page.request.get(`/api/runs?projectId=${projectId}`)).json();
  const stored = async () => (await (await page.request.get(`/api/runs/${id}`)).json()).plan;
  const elsewhere = async (change: object) => {
    const data = { ...(await stored()), ...change };
    const headers = { origin: baseURL! };
    expect((await page.request.put(`/api/runs/${id}/plan`, { headers, data })).ok()).toBe(true);
  };
  await elsewhere({ title: "Written in another window" });
  await scene(page, 1).getByLabel("Headline").fill("Written here");
  await button(page, "Make the video").click();
  await expect(page.getByText(/Your change was added to it/).first()).toBeVisible();
  await expect(page.getByLabel("Title")).toHaveValue("Written in another window");
  await expect(scene(page, 1).getByLabel("Headline")).toHaveValue("Written here");
  await expect.poll(async () => (await stored()).scenes[0].headline).toBe("Written here");
  expect((await stored()).title).toBe("Written in another window");
  await expect(button(page, "Make the video")).toBeEnabled();

  // Nor with the second press of a double click, which began before the newer script came.
  await elsewhere({ title: "Written there again" });
  let answer = () => {};
  const held = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await page.route("**/plan", (route) => held.then(() => route.continue()), { times: 1 });
  await scene(page, 1).getByLabel("Headline").fill("Written here again");
  await button(page, "Make the video").click();
  await page.mouse.down();
  answer();
  await expect(page.getByLabel("Title")).toHaveValue("Written there again");
  await expect(button(page, "Make the video")).toBeEnabled();
  await page.mouse.up();
  await expect(page.getByText(/This is the newest one: read it/)).toBeVisible();

  // The scene is gone there, so the change to it has no place.
  await elsewhere({ scenes: (await stored()).scenes.slice(0, 3) });
  await scene(page, 4).getByLabel("Headline").fill("Too late");
  await scene(page, 4).getByLabel("Headline").press("Tab");
  await expect(page.getByText(/without your last change/).first()).toBeVisible();
  await expect(page.getByText("3 scenes")).toBeVisible();
  expect(await asksBeforeLeaving(page)).toBe(false);

  await page.route(/\/api\/runs\?/, (route) => route.fulfill(broken));
  await page.reload();
  await page.getByRole("button", { name: "Make a whole video from a brief" }).click();
  await expect(page.getByText("Your video could not be loaded")).toBeVisible();
  await page.unroute(/\/api\/runs\?/);
  await button(page, "Try again").click();
  await expect(page.getByLabel("Title")).toHaveValue("Written there again");
});

test("a new brief ends the warning about the script it replaces", async ({ page }) => {
  await fillBrief(page, "Why rivers bend");
  await writeScript(page);
  const broken = { status: 500, json: { error: { code: "internal", message: "It broke." } } };
  await page.route("**/plan", (route) => route.fulfill(broken), { times: 1 });
  await page.getByLabel("Title").fill("Rivers move");
  await page.getByLabel("Title").press("Tab");
  await expect(page.getByText("Not saved: It broke.")).toBeVisible();
  await button(page, "Write a new brief").click();
  // The old script can still be opened again, so its change still counts.
  expect(await asksBeforeLeaving(page)).toBe(true);
  await fillBrief(page, "Why rivers bend");
  await writeScript(page);
  expect(await asksBeforeLeaving(page)).toBe(false);
});

test("on a phone, a field reached by keyboard is never behind the last step", async ({ page }) => {
  await fillBrief(page, "Why rivers bend");
  await writeScript(page);
  await page.setViewportSize({ width: 375, height: 667 });
  await page.getByRole("tab", { name: "Chat", exact: true }).click();
  await page.getByRole("button", { name: /Your script is ready/ }).click();
  await page.getByLabel("Title").focus();
  const script = page.getByRole("region", { name: "Script" });
  const seen = new Set<string>();
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press("Tab");
    const now = await script.evaluate((region) => {
      const field = document.activeElement as HTMLElement;
      if (!region.contains(field) || field.closest("footer")) return null;
      const top = region.querySelector("footer")!.getBoundingClientRect().top;
      const name = field.getAttribute("aria-label") ?? field.textContent ?? "";
      return { name, hidden: field.getBoundingClientRect().bottom > top + 1 };
    });
    if (!now) break;
    seen.add(now.name);
    expect(now, now.name).toMatchObject({ hidden: false });
  }
  expect([...seen]).toContain("Words of scene 4");
});
