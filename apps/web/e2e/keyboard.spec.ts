import type { ProjectDoc } from "@picassio/core";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { PASSWORD } from "./helpers.ts";
import { makeImage, makeVideo } from "./media.ts";
import { test as inProject, media, upload } from "./setup.ts";

const mod = process.platform === "darwin" ? "Meta" : "Control";

/** Presses Tab until the control has the focus. Every stop on the way must show where it is. */
async function tabTo(page: Page, control: Locator, key = "Tab") {
  for (let i = 0; i < 60; i++) {
    if (await control.evaluate((e) => e === document.activeElement).catch(() => false)) return;
    await page.keyboard.press(key);
    const hidden = await page.evaluate(() => {
      const at = document.activeElement!;
      const shown = (e: Element | null): boolean => {
        const style = e && getComputedStyle(e);
        return (
          !!style && style.outlineStyle !== "none" && Number.parseFloat(style.outlineWidth) > 0
        );
      };
      return at === document.body || shown(at) || shown(at.parentElement) ? null : at.outerHTML;
    });
    expect(hidden, "a stop without a visible focus").toBeNull();
  }
  throw new Error(`Tab does not reach ${control}`);
}

/** Goes to an item of the open menu by typing its first word, so the order of the menu is free to change. */
async function typeTo(page: Page, name: string | RegExp, word: string, role = "menuitem") {
  await expect(page.locator(`[role=${role}]:focus`)).toBeVisible();
  // The menu moves the focus a moment after each letter. Typed all at once, a late move can take
  // the focus back out of a menu that has opened since.
  await page.keyboard.type(word, { delay: 50 });
  await expect(page.getByRole(role as "menuitem", { name })).toBeFocused();
}

const expectFocusIn = (page: Page, region: string) =>
  expect
    .poll(() =>
      page.evaluate(() =>
        document.activeElement?.closest("[data-region]")?.getAttribute("aria-label"),
      ),
    )
    .toBe(region);

test("a video is made with the keyboard alone, from signing up to undo", async ({ page }) => {
  test.setTimeout(90_000);
  const { keyboard } = page;
  const button = (name: string | RegExp) => page.getByRole("button", { name });
  const live = page.locator("[data-told]");
  await page.setViewportSize({ width: 1440, height: 900 });

  // Sign up. A mistake puts the focus on the field to change.
  await page.goto("/");
  await expect(page.getByLabel("Email")).toBeFocused();
  await tabTo(page, button("Create an account"));
  await keyboard.press("Enter");
  await tabTo(page, page.getByLabel("Email"), "Shift+Tab");
  await keyboard.type(`e2e-${crypto.randomUUID()}@example.com`);
  await keyboard.press("Tab");
  await keyboard.type("short");
  await tabTo(page, button("Create account"));
  await keyboard.press("Enter");
  await expect(page.getByLabel("Password")).toBeFocused();
  await expect(page.getByRole("alert")).toHaveText("Use at least 10 characters.");
  await keyboard.press(`${mod}+a`);
  await keyboard.type(PASSWORD);
  await keyboard.press("Enter");

  // Each new page starts at its heading.
  const heading = page.getByRole("heading", { name: "Projects" });
  await expect(heading).toBeFocused();
  await expect(heading).toHaveCSS("outline-style", "none");
  await tabTo(page, button("New project"));
  await keyboard.press("Enter");
  await typeTo(page, "Vertical, 9:16", "Vertical");
  await keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Untitled project" })).toBeFocused();
  const url = `/api/projects/${page.url().split("/").pop()}`;
  const clips = async () => {
    const { doc } = (await (await page.request.get(url)).json()) as { doc: ProjectDoc };
    return doc.tracks[0]!.clips.map((c) => `${c.startMs}-${c.startMs + c.durationMs}`);
  };

  // Rename, and choose a theme in a menu inside a menu.
  await tabTo(page, page.getByLabel("Project name"));
  await keyboard.type("Keys only");
  await keyboard.press("Tab");
  await expect(page).toHaveTitle("Keys only - Picassio");
  await expect(button("View options")).toBeFocused();
  await keyboard.press("Enter");
  await typeTo(page, "Theme", "Theme");
  await keyboard.press("ArrowRight");
  await typeTo(page, "Light", "Light", "menuitemcheckbox");
  await keyboard.press("Enter");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(button("View options")).toBeFocused();

  // Upload.
  const files = [await makeVideo("counter.mp4", 20), await makeImage("still.png")];
  await tabTo(page, button("Upload files"));
  const choosing = page.waitForEvent("filechooser");
  await keyboard.press("Enter");
  await (await choosing).setFiles(files);
  await expect(live).toHaveText(/ is ready\.$/, { timeout: 30_000 });
  await expect(button("Add counter.mp4 to the timeline")).toBeVisible({ timeout: 30_000 });
  await expectFocusIn(page, "Side panel");

  // Find it, and place it: Enter and Space both press a button.
  await tabTo(page, page.getByRole("searchbox", { name: "Search media" }), "Shift+Tab");
  await keyboard.type("counter");
  await expect(button("Add still.png to the timeline")).toBeHidden();
  await tabTo(page, button("Add counter.mp4 to the timeline"));
  await keyboard.press("Space");
  await expect.poll(clips).toEqual(["0-20000"]);
  await expect(live).toHaveText("Add counter.mp4");

  // Into the timeline by its panel, then split at five seconds.
  await keyboard.press("F6");
  await expectFocusIn(page, "Timeline");
  const cells = page.getByRole("gridcell");
  await tabTo(page, cells.first());
  await tabTo(page, page.getByRole("slider", { name: "Playhead" }), "Shift+Tab");
  for (let i = 0; i < 15; i++) await keyboard.press("Shift+ArrowRight");
  await expect(page.getByRole("slider", { name: "Playhead" })).toHaveAttribute(
    "aria-valuetext",
    "5 seconds",
  );
  await keyboard.press("s");
  await expect.poll(clips).toEqual(["0-5000", "5000-20000"]);
  await expect(live).toHaveText("Split");

  // Trim ten frames off the end of the first clip. What follows closes the gap.
  await tabTo(page, cells.first());
  await expect(cells.first()).toHaveAccessibleName(/^counter\. Video, Main\. Starts at 0 seconds/);
  await keyboard.press("t");
  await expect(page.getByText(/^Trimming the end/)).toBeAttached();
  await keyboard.press("Shift+ArrowLeft");
  await keyboard.press("Enter");
  await expect.poll(clips).toEqual(["0-4667", "4667-19667"]);

  // The menu of a clip, which holds what has no key of its own.
  await keyboard.press("ArrowRight");
  await expect(cells.nth(1)).toBeFocused();
  await keyboard.press("Shift+F10");
  await expect(page.getByRole("menu")).toBeVisible();
  await keyboard.press("Escape");
  await expect(cells.nth(1)).toBeFocused();
  await keyboard.press("Shift+F10");
  await expect(page.getByRole("menu")).toBeVisible();
  await keyboard.type("Delete");
  await expect(page.getByRole("menuitem", { name: /^Delete( Delete)?$/ })).toBeFocused();
  await keyboard.press("Enter");
  await expect.poll(clips).toEqual(["0-4667"]);
  await expect(cells.first()).toBeFocused();

  // Undo and redo, by key and by button.
  await keyboard.press(`${mod}+z`);
  await expect.poll(clips).toEqual(["0-4667", "4667-19667"]);
  await expect(live).toHaveText("Undone.");
  await tabTo(page, button("Redo"), "Shift+Tab");
  await keyboard.press("Enter");
  await expect.poll(clips).toEqual(["0-4667"]);
  await expect(live).toHaveText("Done again.");

  // Nothing is chosen, so Delete says what to do, and the button keeps the focus.
  await tabTo(page, button("Delete").first());
  await keyboard.press("Enter");
  await expect(page.getByText("Select a clip first.").first()).toBeAttached();
  await expect(button("Delete").first()).toBeFocused();

  // A dialog keeps the focus inside, and gives it back.
  await keyboard.press("?");
  const dialog = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(dialog.getByText("Open the menu of the clip you are on")).toBeVisible();
  // Firefox also stops at the part that scrolls, so the number of stops differs.
  for (let i = 0; i < 4; i++) {
    await keyboard.press("Tab");
    await expect(dialog.locator(":focus")).toBeVisible();
  }
  await tabTo(page, dialog.getByRole("button", { name: "Close" }));
  await keyboard.press("Enter");
  await expect(button("Delete").first()).toBeFocused();

  // Deleting a file takes away the button that opened the dialog.
  await tabTo(page, button("More for counter.mp4"), "Shift+Tab");
  await keyboard.press("Enter");
  await typeTo(page, "Delete", "Delete");
  await keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "Delete counter.mp4?" })).toBeVisible();
  await tabTo(page, page.getByRole("dialog").getByRole("button", { name: "Delete" }));
  await keyboard.press("Enter");
  await expect(page.getByText("No media matches")).toBeVisible();
  await expectFocusIn(page, "Side panel");

  // Back to the list.
  await tabTo(page, button("All projects"), "Shift+Tab");
  await keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Projects" })).toBeFocused();
  await tabTo(page, page.getByRole("link", { name: "Keys only" }));
});

inProject(
  "a click that no pointer made adds a file, and a double-click adds it once",
  async ({ page, project }) => {
    const count = async () => (await project.doc()).tracks.flatMap((t) => t.clips).length;
    await upload(page, media("beach.mp4", "testsrc2=s=320x180:r=30:d=2"));
    const card = page.getByRole("button", { name: /^Add .*beach\.mp4 to the timeline$/ });
    await card.evaluate((e: HTMLElement) => e.click());
    await expect.poll(count).toBe(1);
    await card.click();
    await card.dblclick();
    await expect.poll(count).toBe(2);
    // Each clip is one step, so a second undo that empties the timeline proves there were two.
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect.poll(count).toBe(1);
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect.poll(count).toBe(0);
  },
);

inProject("the focus stays in the side panel after adding a graphic", async ({ page, project }) => {
  await page.getByRole("tab", { name: "Graphics" }).click();
  await page.getByRole("button", { name: "Add Title", exact: true }).press("Enter");
  await expect(page.getByRole("tab", { name: "Inspect" })).toHaveAttribute("aria-selected", "true");
  await expectFocusIn(page, "Side panel");
  await expect
    .poll(async () => (await project.doc()).tracks.flatMap((t) => t.clips).length)
    .toBe(1);
});
