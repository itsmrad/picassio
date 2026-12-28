import { AxeBuilder } from "@axe-core/playwright";
import { expect, type Page, test } from "./base.ts";
import { newProject, signUp } from "./helpers.ts";
import { test as editorTest } from "./project.ts";

/** Names, roles, contrast, room to press, and nothing wider than the screen. */
async function check(page: Page) {
  // The samples are pictures in a style's own colours, and the outline of the letters is not counted.
  const samples = '[role="img"][aria-label="Captions in this style"]';
  // An open menu floats over the page, outside its landmarks.
  const menu = (await page.getByRole("menu").count()) > 0;
  const { violations } = await new AxeBuilder({ page })
    .exclude(samples)
    .options({ rules: { "target-size": { enabled: true }, region: { enabled: !menu } } })
    .analyze();
  const problems = violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.html}`));
  // A press anywhere along a slider counts, not only on its thumb.
  const isThumb = (problem: string) => /^target-size: .*role="slider"/.test(problem);
  expect(
    problems.filter((p) => !isThumb(p)),
    page.url(),
  ).toEqual([]);
  const extra = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(extra, `${page.url()} scrolls sideways`).toBe(0);
}

for (const theme of ["dark", "light"]) {
  for (const width of [390, 1280]) {
    test(`pages are readable in ${theme} at ${width} pixels`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      // Text cannot be read half way through a change of colour, and a check can land there.
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.addInitScript((name) => localStorage.setItem("picassio.theme", name), theme);
      await page.goto("/");
      await expect(page.getByLabel("Email")).toBeVisible();
      await check(page);
      for (const path of ["/forgot-password", "/new-password?token=any", "/confirm-email"]) {
        await page.goto(path);
        await expect(page.locator("input")).toBeVisible();
        await check(page);
      }
      await page.goto("/");
      await signUp(page);
      await check(page);
      await newProject(page);
      await check(page);
      const settings = [
        "",
        "/appearance",
        "/your-keys#custom",
        "/spending",
        "/api-keys",
        "/webhooks",
        "/connect",
      ];
      for (const path of ["/", "/bin", "/styles", ...settings.map((s) => `/settings${s}`)]) {
        await page.goto(path);
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        // Such as "Loading keys". An empty place for later messages takes no room.
        const loading = page.getByRole("status").filter({ hasText: /^Loading/, visible: true });
        await expect(loading).toHaveCount(0);
        await check(page);
      }
    });
  }
}

for (const theme of ["dark", "light"]) {
  editorTest(`history and export are readable in ${theme}`, async ({ project }) => {
    editorTest.setTimeout(90_000);
    const { page, open } = project;
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript((name) => localStorage.setItem("picassio.theme", name), theme);
    await open([
      {
        type: "clip.add",
        trackId: "trk_overlay",
        clip: { id: "title", type: "text", text: "Title", startMs: 0, durationMs: 1000 },
      },
    ]);
    await page.getByRole("button", { name: "History" }).click();
    const history = page.getByRole("dialog", { name: "History" });
    await expect(history.getByRole("listitem").first()).toBeVisible();
    await check(page);
    await history.getByRole("tab", { name: "Versions" }).click();
    await history.getByLabel("Version name").fill("First");
    await page.keyboard.press("Enter");
    await expect(history.getByRole("button", { name: "Restore First" })).toBeVisible();
    await check(page);
    await page.keyboard.press("Escape");

    await page.getByRole("button", { name: "Export", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Export" });
    await dialog.getByRole("radio", { name: "Only a part" }).click();
    await check(page);
    await dialog.getByRole("button", { name: "Export", exact: true }).click();
    await expect(dialog.getByRole("button", { name: /^Download MP4/ })).toBeVisible({
      timeout: 60_000,
    });
    await check(page);
  });

  test(`settings with something in them are readable in ${theme}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript((name) => localStorage.setItem("picassio.theme", name), theme);
    await signUp(page);
    const button = (name: string) => page.getByRole("button", { name });
    await page.goto("/settings/api-keys");
    await button("Create a key").click();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("alert")).toBeVisible();
    await check(page);
    await page.getByLabel("Name").fill("Script");
    await page.keyboard.press("Enter");
    await expect(button("Done")).toBeVisible();
    await check(page);
    await button("Done").click();
    await expect(button("Revoke Script")).toBeVisible();
    await check(page);

    await page.goto("/settings/connect");
    await button("Connect Codex").click();
    await expect(button("Done")).toBeVisible();
    await check(page);

    await page.goto("/settings/webhooks");
    await button("Add a webhook").click();
    await page.getByLabel("Address").fill("http://localhost:9/news");
    await page.keyboard.press("Enter");
    await button("Done").click();
    await button("Send a test").click();
    await expect(page.getByRole("list", { name: "Last messages" })).toBeVisible();
    await check(page);
  });

  editorTest(`a full editor is readable in ${theme}`, async ({ project }) => {
    const { page, assets, open } = project;
    const video = { type: "video", assetId: assets.counter.id, durationMs: 4000 } as const;
    const fade = { type: "crossfade", durationMs: 500 } as const;
    await page.setViewportSize({ width: 1440, height: 900 });
    // So that nothing is measured while it fades in.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript((name) => localStorage.setItem("picassio.theme", name), theme);
    await open([
      {
        type: "track.add",
        track: { id: "music", kind: "audio", role: "music", name: "Song", muted: true },
      },
      { type: "clip.add", trackId: "trk_main", clip: { id: "a", startMs: 0, ...video } },
      {
        type: "clip.add",
        trackId: "trk_main",
        clip: { id: "b", startMs: 4000, ...video, muted: true, speed: 2, transitionIn: fade },
      },
      {
        type: "clip.add",
        trackId: "trk_overlay",
        clip: { id: "title", type: "text", text: "Title", startMs: 1000, durationMs: 3000 },
      },
      {
        type: "clip.add",
        trackId: "music",
        clip: {
          id: "song",
          type: "audio",
          assetId: assets.tone.id,
          startMs: 0,
          durationMs: 8000,
        },
      },
      { type: "markers.set", markers: [{ id: "one", atMs: 0, name: "Opening" }] },
    ]);
    await page.getByRole("combobox", { name: "Show media from" }).click();
    await page.getByRole("option", { name: "Everything" }).click();
    const card = page.getByRole("button", { name: "Add tone.m4a to the timeline" });
    await card.scrollIntoViewIfNeeded();
    await expect(card).toBeVisible();
    await check(page);

    const clip = project.clip("b");
    await clip.focus();
    await page.keyboard.press("Space");
    await expect(clip).toHaveAttribute("aria-selected", "true");
    await check(page);
    await page.keyboard.press("Shift+F10");
    await expect(page.getByRole("menuitem", { name: "Duplicate" })).toBeVisible();
    await check(page);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Song", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Song settings" })).toBeVisible();
    await check(page);
    await page.keyboard.press("Escape");
    await page.keyboard.press("?");
    await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible();
    await check(page);
  });
}
