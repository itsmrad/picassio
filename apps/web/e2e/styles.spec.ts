import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FAST, makeReference } from "../../server/test/style/references.ts";
import { expect, test } from "./base.ts";

test.beforeEach(async ({ page, baseURL }) => {
  await page.request.post("/api/auth/sign-up/email", {
    headers: { origin: baseURL! },
    data: {
      name: "Ana",
      email: `ana-${crypto.randomUUID()}@example.com`,
      password: "correct horse battery",
    },
  });
  await page.goto("/styles");
});

// The page may still be asking when a test ends.
test.afterEach(({ page }) => page.unrouteAll({ behavior: "ignoreErrors" }));

test("a style is learned from an uploaded video, then changed and locked", async ({ page }) => {
  test.setTimeout(60_000);
  const dir = await mkdtemp(join(tmpdir(), "picassio-e2e-video-"));
  const video = await makeReference(dir, "Fast talk", { ...FAST, shots: FAST.shots.slice(0, 5) });
  await page.getByRole("button", { name: "Copy a style" }).click();
  // Said before anything is sent or paid.
  await expect(page.getByText(/small pictures .* AI model.* up to \$0\.10 a video/)).toBeVisible();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Upload videos" }).click();
  await (await chooser).setFiles(video);
  await expect(page.getByRole("progressbar")).toBeVisible();

  await expect(page.getByRole("img", { name: /^Shots of Fast talk/ })).toBeVisible({
    timeout: 45_000,
  });
  await rm(dir, { recursive: true });
  await expect(page.getByText(/ shots, (under )?\$0/)).toBeVisible();
  await expect(page.getByRole("img", { name: "Captions in this style" })).toBeVisible();
  const shot = page.getByRole("listitem").filter({ hasText: "Typical shot length" });
  await expect(shot.getByText("Likely")).toBeVisible();
  await shot
    .getByRole("button", { name: /see 0:0/ })
    .first()
    .click();
  await expect(page.getByText(/in Fast talk/)).toBeVisible();
  await page.keyboard.press("Escape");

  const length = shot.getByRole("spinbutton");
  await length.fill("2.5");
  await length.press("Enter");
  await expect(shot.getByText("Yours")).toBeVisible();
  await page.reload();
  await expect(length).toHaveValue("2.5");
  await shot.getByRole("button", { name: /^Unlock/ }).click();
  await expect(shot.getByText("Likely")).toBeVisible();
  await expect(length).not.toHaveValue("2.5");
});

test("a ready-made style can be started from, renamed, and deleted", async ({ page }) => {
  await page.getByRole("button", { name: /Calm talking head/ }).click();
  const name = page.getByRole("textbox", { name: "Name of this style" });
  await expect(name).toHaveValue("Calm talking head");
  await name.fill("House style");
  await name.press("Enter");
  await page.getByRole("button", { name: "All styles" }).click();
  await page.getByRole("link", { name: /House style/ }).click();
  await page.getByRole("button", { name: "Delete" }).click();
  await page.getByRole("button", { name: "Delete style" }).click();
  await expect(page.getByText("No styles yet")).toBeVisible();
});

test("only looking at a style saves nothing", async ({ page }) => {
  const saved: string[] = [];
  page.on("request", (r) => r.method() === "POST" && saved.push(new URL(r.url()).pathname));
  for (const style of [/Paper explainer/, "Copy a style"]) {
    await page.getByRole("button", { name: style }).click();
    await expect(page.getByRole("textbox", { name: "Name of this style" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Delete" })).toHaveCount(0);
    await page.reload();
    await page.getByRole("button", { name: "All styles" }).click();
    await expect(page.getByText("No styles yet")).toBeVisible();
  }
  expect(saved.filter((path) => path.startsWith("/api/styles"))).toEqual([]);

  // The first change saves it, once, and Back does not lead to the unsaved one.
  await page.getByRole("button", { name: /Calm talking head/ }).click();
  const length = page
    .getByRole("listitem")
    .filter({ hasText: "Typical shot length" })
    .getByRole("spinbutton");
  await length.fill("4");
  await length.press("Enter");
  await expect(page).toHaveURL(/\/styles\/sty_/);
  await expect(length).toHaveValue("4");
  await page.goBack();
  await expect(page.getByRole("link", { name: /Calm talking head/ })).toHaveCount(1);
  expect(saved.filter((path) => path === "/api/styles")).toHaveLength(1);
});

test("a link that is not one video is refused, and says what to paste", async ({ page }) => {
  await page.getByRole("button", { name: "Copy a style" }).click();
  await page.getByRole("textbox", { name: "Link to a video" }).fill("https://example.com/video");
  await page.getByRole("button", { name: "Add link" }).click();
  await expect(
    page.getByText("Paste the link of one YouTube or Instagram video.", { exact: true }),
  ).toBeVisible();
  // No empty style is left behind.
  await page.getByRole("button", { name: "All styles" }).click();
  await expect(page.getByText("No styles yet")).toBeVisible();
});

test("values stay readable beside a wide picture, and a removed one can come back", async ({
  page,
  baseURL,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const headers = { origin: baseURL! };
  const made = await page.request.post("/api/styles", { headers, data: { name: "By hand" } });
  const { id } = await made.json();
  const chosen = {
    ...{ "format.aspect": "16:9", "captions.on": true, "captions.y": 0.88, "captions.size": 0.05 },
    ...{ "captions.color": "#ffffff", "captions.box": "#000000", "captions.wordsPerCue": 7 },
  };
  await page.request.patch(`/api/styles/${id}`, { headers, data: { chosen } });
  await page.goto(`/styles/${id}`);
  const rows = page.getByRole("region", { name: "Captions" }).getByRole("listitem");
  await expect(rows.first()).toBeVisible();
  const overlaps = await rows.evaluateAll((all) =>
    all.flatMap((row) => {
      const cells = [...row.children].map((c) => {
        const range = document.createRange();
        range.selectNodeContents(c);
        return range.getBoundingClientRect();
      });
      return cells.some(
        (cell, i) => cell.width && cells[i + 1]?.width && cell.right > cells[i + 1]!.left,
      )
        ? [row.textContent]
        : [];
    }),
  );
  expect(overlaps).toEqual([]);

  // The whole sample fits on a phone, in the same shape.
  await page.setViewportSize({ width: 390, height: 844 });
  const sample = page.getByRole("img", { name: "Captions in this style" });
  await expect
    .poll(async () => {
      const { x, width } = (await sample.boundingBox())!;
      return x + width;
    })
    .toBeLessThanOrEqual(390);
  const { width, height } = (await sample.boundingBox())!;
  expect(width / height).toBeCloseTo(16 / 9, 1);
  await page.setViewportSize({ width: 1440, height: 900 });

  const words = rows.filter({ hasText: "Words at a time" });
  const before = await words.getByRole("spinbutton").inputValue();
  await words.getByRole("button", { name: "Remove from this style: Words at a time" }).click();
  await expect(words).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(words.getByRole("spinbutton")).toHaveValue(before);
});

test("a value of a ready-made style goes back to where it began", async ({ page }) => {
  await page.getByRole("button", { name: /Calm talking head/ }).click();
  const shot = page.getByRole("listitem").filter({ hasText: "Typical shot length" });
  const length = shot.getByRole("spinbutton");
  await expect(length).toHaveValue("9");
  await length.fill("4");
  await length.press("Enter");
  await expect(shot.getByText("Yours")).toBeVisible();
  await shot.getByRole("button", { name: "Unlock, and go back: Typical shot length" }).click();
  await expect(length).toHaveValue("9");
});

test("a style edits a project, says what became of each part, and one undo takes it back", async ({
  page,
  baseURL,
}) => {
  const headers = { origin: baseURL! };
  const { id } = await (await page.request.post("/test/project", { headers })).json();
  const captions = async (): Promise<number> => {
    const { doc } = await (await page.request.get(`/api/projects/${id}`)).json();
    return doc.tracks.find((t: { role: string }) => t.role === "captions").clips.length;
  };
  expect(await captions()).toBe(0);
  await page.getByRole("button", { name: /Fast talking head/ }).click();
  await page.getByRole("button", { name: "Use on a project" }).click();
  const dialog = page.getByRole("dialog");
  // The only project is chosen already.
  await expect(dialog.getByRole("combobox", { name: "Project" })).toHaveText("Kitchen tour");
  await dialog.getByRole("checkbox", { name: "Titles" }).click();
  // Each answer from before the end arrives after the news of the end.
  await page.route("**/api/jobs/*", async (route) => {
    const response = await route.fetch();
    const ended = async () =>
      !["queued", "running"].includes(
        (await (await page.request.get(route.request().url())).json()).status,
      );
    if (["queued", "running"].includes((await response.json()).status)) {
      await expect.poll(ended, { timeout: 20_000 }).toBe(true);
      await page.waitForTimeout(500);
    }
    await route.fulfill({ response }).catch(() => {});
  });
  await dialog.getByRole("button", { name: "Edit the project" }).click();
  await expect(dialog.getByRole("heading", { name: "The project was edited" })).toBeVisible({
    timeout: 20_000,
  });
  const parts = dialog.getByRole("list", { name: "What became of each part" });
  await expect(parts.getByRole("listitem").filter({ hasText: "Captions" })).toContainText(
    "Closer to the style",
  );
  await expect(parts.getByText("Titles")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Open the project" }).click();
  await expect(page.getByLabel("Project name")).toHaveValue("Kitchen tour");
  expect(await captions()).toBeGreaterThan(0);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(captions).toBe(0);
});

test("after its window is closed, a message on any page says a style was applied", async ({
  page,
  baseURL,
}) => {
  const headers = { origin: baseURL! };
  const { id } = await (await page.request.post("/test/project", { headers })).json();
  const captions = async () => {
    const { doc } = await (await page.request.get(`/api/projects/${id}`)).json();
    const track = doc.tracks.find((t: { role: string }) => t.role === "captions");
    return track.clips.length > 0 && !track.hidden;
  };
  const apply = async (style: RegExp) => {
    await page.goto("/styles");
    await page.getByRole("button", { name: style }).click();
    await page.getByRole("button", { name: "Use on a project" }).click();
    const dialog = page.getByRole("dialog");
    // It ends only after the window is closed.
    let closed = () => {};
    const held = new Promise<void>((done) => {
      closed = done;
    });
    await page.route("**/api/jobs/*", async (route) => {
      await held;
      await route.continue();
    });
    await dialog.getByRole("button", { name: "Edit the project" }).click();
    await expect(dialog.getByText("You can close this.")).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "All styles" }).click();
    closed();
  };
  const message = page.getByRole("listitem").filter({ hasText: "now has the style" });

  await apply(/Fast talking head/);
  await expect(message).toContainText('"Kitchen tour" now has the style', { timeout: 20_000 });
  await message.getByRole("button", { name: "Open" }).click();
  await expect(page.getByLabel("Project name")).toHaveValue("Kitchen tour");
  expect(await captions()).toBe(true);

  await apply(/Quiet documentary/);
  await expect(message).toContainText("Your captions are hidden", { timeout: 20_000 });
  expect(await captions()).toBe(false);
  await message.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText('The style is undone in "Kitchen tour".').first()).toBeVisible();
  expect(await captions()).toBe(true);
});

test("a part the style says nothing about starts off, and a failed edit can be tried again", async ({
  page,
  baseURL,
}) => {
  const headers = { origin: baseURL! };
  await page.request.post("/test/project", { headers });
  const made = await page.request.post("/api/styles", { headers, data: { name: "By hand" } });
  const { id } = await made.json();
  await page.goto(`/styles/${id}`);
  await expect(page.getByRole("button", { name: "Upload videos" })).toBeVisible();
  // There is nothing in it to use yet.
  await expect(page.getByRole("button", { name: "Use on a project" })).toHaveCount(0);
  const chosen = { "story.energy": 3 };
  await page.request.patch(`/api/styles/${id}`, { headers, data: { chosen } });
  await page.reload();
  await page.getByRole("button", { name: "Use on a project" }).click();
  const dialog = page.getByRole("dialog");
  const pauses = dialog.getByRole("checkbox", { name: /Pauses/ });
  await expect(pauses).not.toBeChecked();
  await expect(dialog.getByText("does not say anything about it yet").first()).toBeVisible();
  const edit = dialog.getByRole("button", { name: "Edit the project" });
  await expect(edit).toBeDisabled();
  await pauses.click();
  await page.route("**/api/jobs/*", async (route) => {
    const response = await route.fetch();
    const broken = { status: "failed", error: "The project kept changing.", result: null };
    await route.fulfill({ response, json: { ...(await response.json()), ...broken } });
  });
  // Without the news, only the stubbed answer counts.
  await page.route("**/api/events*", (route) => route.abort());
  await edit.click();
  await expect(dialog.getByText("The project kept changing.")).toBeVisible();
  await dialog.getByRole("button", { name: "Try again" }).click();
  await expect(edit).toBeEnabled();
});

test("when it cannot see how an edit is going, it looks again and does not start another", async ({
  page,
  baseURL,
}) => {
  await page.request.post("/test/project", { headers: { origin: baseURL! } });
  await page.getByRole("button", { name: /Fast talking head/ }).click();
  await page.getByRole("button", { name: "Use on a project" }).click();
  const dialog = page.getByRole("dialog");
  let lost = true;
  await page.route("**/api/jobs/*", async (route) => {
    if (lost) return route.fulfill({ status: 502, json: {} });
    const response = await route.fetch();
    const running = { status: "running", message: null, result: null };
    await route.fulfill({ response, json: { ...(await response.json()), ...running } });
  });
  // Without the news, only the stubbed answers count.
  await page.route("**/api/events*", (route) => route.abort());
  let started = 0;
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().endsWith("/apply")) started++;
  });
  await dialog.getByRole("button", { name: "Edit the project" }).click();
  const status = dialog.getByRole("status");
  await expect(status).toContainText("Can't see how it is going");
  await expect(dialog.getByRole("button", { name: "Try again" })).toHaveCount(0);
  lost = false;
  await expect(status).toHaveText("Watching your footage", { timeout: 10_000 });
  expect(started).toBe(1);
});

test("a failed video is tried again in its place, also when the style is full", async ({
  page,
  baseURL,
}) => {
  const made = await page.request.post("/api/styles", {
    headers: { origin: baseURL! },
    data: { name: "Mine", preset: "calm-talking-head" },
  });
  const { id } = await made.json();
  const url = `/api/styles/${id}`;
  const examples = Array.from({ length: 10 }, (_, i) => ({
    ...{
      id: `exm_${i}`,
      styleId: "sty_1",
      name: `Video ${i}`,
      sourceUrl: null,
      assetId: `ast_${i}`,
    },
    ...{ keep: false, status: "failed", error: "We could not read this video.", jobId: null },
    ...{ createdAt: new Date().toISOString(), durationMs: null, costUsd: 0.02, notes: [] },
    canRetry: true,
  }));
  const note = "The pictures could not be described.";
  Object.assign(examples[5]!, { status: "ready", error: null, jobId: "job_5", notes: [note] });
  await page.route("**/api/jobs/job_5", (route) =>
    route.fulfill({
      json: { status: "failed", progress: 0, message: null, error: "The AI model did not answer." },
    }),
  );
  await page.route(`**${url}`, async (route) => {
    const real = await (await route.fetch()).json();
    await route.fulfill({ json: { ...real, examples } });
  });
  const asked: string[] = [];
  await page.route(`**${url}/examples/**`, (route) => {
    if (route.request().method() === "GET") {
      return route.fulfill({ json: { ...examples[5], analysis: null } });
    }
    asked.push(`${route.request().method()} ${new URL(route.request().url()).pathname}`);
    return route.fulfill({ status: 202, json: examples[3] });
  });
  await page.goto(`/styles/${id}`);
  const row = page.getByRole("listitem").filter({ hasText: "Video 3" });
  await expect(row).toContainText("It has cost $0.020.");
  await row.getByRole("button", { name: "Try again" }).click();
  await expect.poll(() => asked).toEqual([`POST ${url}/examples/exm_3/retry`]);
  const undescribed = page.getByRole("listitem").filter({ hasText: note });
  await expect(undescribed).toContainText(
    "The AI model did not answer. It has cost $0.020 of at most $0.10.",
  );
  await undescribed.getByRole("button", { name: "Try again" }).click();
  await expect.poll(() => asked.at(-1)).toBe(`POST ${url}/examples/exm_5/retry`);
  await row.getByRole("button", { name: "Remove Video 3" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  expect(asked).toHaveLength(2);
});

test("a ready-made style is saved before it is shared with a link", async ({ page }) => {
  await page.getByRole("button", { name: /Vertical short/ }).click();
  await page.getByRole("button", { name: "Share", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Share this style" });
  await expect(page).toHaveURL(/\/styles\/sty_/);
  await dialog.getByRole("button", { name: /^Create a public link/ }).click();
  await expect(dialog.getByRole("textbox", { name: /^Public link to/ })).toHaveValue(
    /\/shared-style\/.+/,
  );
});

test("a style is shared with a link, copied by somebody else, and the link ends", async ({
  page,
  browser,
  baseURL,
}) => {
  const made = await page.request.post("/api/styles", {
    headers: { origin: baseURL! },
    data: { name: "Vertical short", preset: "vertical-short" },
  });
  await page.goto(`/styles/${(await made.json()).id}`);
  await page.getByRole("button", { name: "Share", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Share this style" });
  await dialog.getByRole("button", { name: /^Create a public link/ }).click();
  const url = await dialog.getByRole("textbox", { name: /^Public link to/ }).inputValue();

  const visitor = await browser.newContext({ baseURL: baseURL! });
  const theirs = await visitor.newPage();
  await theirs.goto(url);
  await expect(theirs.getByRole("heading", { name: "Vertical short" })).toBeFocused();
  await expect(theirs.getByRole("img", { name: "Captions in this style" })).toBeVisible();
  await expect(theirs.getByRole("img", { name: "Thirty seconds in this style" })).toBeVisible();
  const row = (label: string) => theirs.getByRole("listitem").filter({ hasText: label });
  await expect(row("Typical shot length")).toContainText("1.9 s");
  await expect(row("Highlight colour")).toContainText("#7c4dff");
  // Nothing on it can be changed, and nobody's account is shown.
  await expect(theirs.getByRole("spinbutton")).toHaveCount(0);
  await expect(theirs.getByText(/Account|Ana|ana-/)).toHaveCount(0);

  await theirs.getByRole("button", { name: "Sign in to copy it" }).click();
  await theirs.getByRole("button", { name: "Create an account" }).click();
  await theirs
    .getByRole("textbox", { name: "Email" })
    .fill(`bo-${crypto.randomUUID()}@example.com`);
  await theirs.getByLabel("Password").fill("correct horse battery");
  await theirs.getByRole("button", { name: "Create account" }).click();
  const copy = theirs.getByRole("button", { name: "Copy to my styles" });
  await copy.click();
  await expect(theirs).toHaveURL(/\/styles\/sty_/);
  await expect(theirs.getByRole("textbox", { name: "Name of this style" })).toHaveValue(
    "Vertical short",
  );
  const mine = theirs.url();

  // Sharing ends while the page is still open somewhere.
  await theirs.goto(url);
  await expect(copy).toBeVisible();
  await dialog.getByRole("button", { name: /^Stop sharing/ }).click();
  await expect(dialog.getByRole("button", { name: /^Create a public link/ })).toBeVisible();
  await copy.click();
  await expect(theirs.getByRole("alert")).toContainText("This style is not available");
  await expect(theirs.getByRole("heading", { name: "Shared style" })).toBeFocused();
  await theirs.goto(mine);
  await expect(theirs.getByRole("textbox", { name: "Name of this style" })).toBeVisible();
  await visitor.close();
});
