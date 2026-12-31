import { basename } from "node:path";
import { AxeBuilder } from "@axe-core/playwright";
import type { OpInput } from "@picassio/core";
import type { Page } from "@playwright/test";
import { expect, media, test, upload } from "./setup.ts";

const field = (page: Page) => page.getByRole("combobox", { name: "Find an action" });
const picked = (page: Page) => page.getByRole("option", { selected: true });

async function find(page: Page, typed: string) {
  await page.keyboard.press("ControlOrMeta+k");
  await expect(field(page)).toBeFocused();
  // Firefox cannot be sent an empty text.
  if (typed) await page.keyboard.insertText(typed);
}
const ready = (page: Page) => page.getByRole("grid", { name: "Tracks" }).waitFor();

async function commit(page: Page, id: string, ops: OpInput[]) {
  const response = await page.request.post(`/api/projects/${id}/commits`, {
    headers: { origin: new URL(page.url()).origin },
    data: { ops, label: "Prepare" },
  });
  expect(response.ok(), await response.text()).toBe(true);
}
const title = (id: string, startMs: number): OpInput => ({
  type: "clip.add",
  trackId: "trk_overlay",
  clip: { type: "text", id, text: id, startMs, durationMs: 1000 },
});

test("runs actions with the keyboard alone, and says why some cannot run", async ({
  page,
  project,
}) => {
  await ready(page);
  await find(page, "splti");
  await expect(picked(page)).toContainText("Move the playhead over a clip to split it.");
  await expect(picked(page)).toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("Enter");
  await expect(field(page), "an action that cannot run leaves the menu open").toBeFocused();

  await field(page).fill("mrker");
  await expect(picked(page)).toContainText("Add marker");
  await page.keyboard.press("Enter");
  await expect(field(page)).toBeHidden();
  await expect.poll(async () => (await project.doc()).markers).toHaveLength(1);

  // It opens from a text field, gives the focus back, and lets an action move the focus.
  const name = page.getByLabel("Project name");
  await name.focus();
  await find(page, "");
  await page.keyboard.press("ControlOrMeta+k");
  await expect(name).toBeFocused();
  await name.press("Escape");
  await find(page, "rename the");
  await page.keyboard.press("Enter");
  await expect(name).toBeFocused();

  // An action may open a dialog of its own.
  await name.press("Escape");
  await find(page, "show shortcuts");
  await page.keyboard.press("Enter");
  const sheet = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(sheet.getByText("Split at playhead")).toBeVisible();
  await expect(sheet.getByText("Find an action")).toBeVisible();
});

test("arrow keys pick a row, and the menu keeps its size", async ({ page, project }) => {
  await commit(page, project.id, [title("a", 0)]);
  await page.reload();
  await ready(page);
  await page.getByRole("button", { name: "View options" }).click();
  await page.getByRole("menuitem", { name: "Find an action" }).click();
  await expect(field(page)).toBeFocused();
  const dialog = page.getByRole("dialog", { name: "Find an action" });
  const before = await dialog.boundingBox();
  const first = await picked(page).textContent();
  await page.keyboard.press("ArrowUp");
  await expect(picked(page)).toBeInViewport();
  await expect(picked(page)).not.toHaveText(first!);
  await page.keyboard.press("ArrowDown");
  await expect(picked(page)).toHaveText(first!);
  const pointsAt = await field(page).getAttribute("aria-activedescendant");
  await expect(picked(page)).toHaveAttribute("id", pointsAt!);

  await page.keyboard.insertText("zzzzzz");
  await expect(page.getByText("Nothing has this name.")).toBeVisible();
  expect(await dialog.boundingBox()).toEqual(before);
});

test("opens panels, markers, and media with a Hindi name", async ({ page, project }) => {
  await commit(page, project.id, [
    title("a", 0),
    { type: "markers.set", markers: [{ id: "m1", atMs: 700, name: "शुरुआत" }] },
  ]);
  await page.reload();
  await ready(page);
  await upload(page, media("दिवाली.wav", "sine=440:d=2"));
  const card = page.getByRole("button", { name: /^Add .*दिवाली\.wav to the timeline$/ });
  await expect(card).toBeVisible({ timeout: 20_000 });

  await find(page, "शुरूआत");
  await expect(picked(page)).toContainText("Go to a marker");
  await page.keyboard.press("Enter");
  await find(page, "दीवाली");
  await expect(picked(page)).toContainText("Add to the timeline");
  await page.keyboard.press("Enter");
  // The sound starts where the marker put the playhead.
  const sounds = async () =>
    (await project.doc()).tracks.filter((t) => t.kind === "audio").flatMap((t) => t.clips);
  await expect.poll(async () => (await sounds()).map((c) => c.startMs)).toEqual([700]);

  const library = page.getByRole("tab", { name: "Library" });
  await find(page, "side panel");
  await page.keyboard.press("Enter");
  await expect(library).not.toBeInViewport();
  await find(page, "panel library");
  await page.keyboard.press("Enter");
  await expect(library).toBeInViewport();
  await expect(page.getByRole("region", { name: "Side panel" })).toBeFocused();
});

test("holding the keys opens or closes it once", async ({ page, project }) => {
  expect(project.id).toBeTruthy();
  await ready(page);
  await page.keyboard.down("ControlOrMeta");
  for (const shown of [true, false]) {
    for (let i = 0; i < 4; i++) {
      await page.keyboard.down("k");
      await expect(field(page)).toBeVisible({ visible: shown });
    }
    await page.keyboard.up("k");
  }
  await page.keyboard.up("ControlOrMeta");
});

test("leaves full screen, and gives the focus back to a popover's button", async ({
  page,
  project,
}) => {
  expect(project.id).toBeTruthy();
  await ready(page);
  // The preview comes after the timeline, and its keys with it.
  await page.getByRole("button", { name: "Full screen" }).waitFor();
  const full = () => page.evaluate(() => !!document.fullscreenElement);
  await page.keyboard.press("f");
  await expect.poll(full).toBe(true);
  await find(page, "zoom");
  await expect.poll(full).toBe(false);
  await expect(field(page)).toBeFocused();
  await page.keyboard.press("Escape");

  const history = page.getByRole("button", { name: "History" });
  await history.click();
  await page.getByRole("tab", { name: "Changes" }).focus();
  await find(page, "");
  await page.keyboard.press("Escape");
  await expect(field(page)).toBeHidden();
  await expect(history).toBeFocused();
});

test("keeps the focus when it opens just as a popover closes", async ({ page, project }) => {
  expect(project.id).toBeTruthy();
  await ready(page);
  await page.getByRole("button", { name: "History" }).click();
  await page.getByRole("tab", { name: "Versions" }).focus();
  // At once, as on a busy computer: the popover is gone, but gives the focus back only after this.
  await page.evaluate(async () => {
    const press = (key: string, more = {}) =>
      (document.activeElement ?? document.body).dispatchEvent(
        new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...more }),
      );
    press("Escape");
    await Promise.resolve();
    press("k", /Mac/.test(navigator.platform) ? { metaKey: true } : { ctrlKey: true });
  });
  await expect(field(page)).toBeVisible();
  await page.waitForTimeout(300);
  await expect(field(page)).toBeFocused();
});

test("uploads media whichever panel shows", async ({ page, project }) => {
  expect(project.id).toBeTruthy();
  await ready(page);
  await page.getByRole("tab", { name: "Inspect" }).click();
  await find(page, "upload media");
  const chooser = page.waitForEvent("filechooser");
  await page.keyboard.press("Enter");
  expect((await chooser).isMultiple()).toBe(true);
  await expect(page.getByRole("tab", { name: "Library" })).toHaveAttribute("aria-selected", "true");
});

test("finds the preview, the sounds, the export, and the panels", async ({ context, project }) => {
  await project.edit(title("a", 0));
  // WebKit takes a file that a page had before from memory, past any route. A new page has none.
  const page = await context.newPage();
  // The preview loads late, and what it adds appears in the open menu.
  let answer = () => {};
  const held = new Promise<void>((go) => {
    answer = go;
  });
  await page.route(/assets\/preview-/, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto(`/project/${project.id}`);
  await ready(page);
  await find(page, "loop on off");
  await expect(picked(page)).toBeHidden();
  answer();
  await expect(picked(page)).toContainText("Loop on or off");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Loop" })).toHaveAttribute("aria-pressed", "true");
  await find(page, "playback speed 2");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Speed: 2×" })).toBeVisible();
  await find(page, "easy stroll");
  await expect(picked(page)).toContainText("Music: Easy stroll");
  await page.keyboard.press("Enter");
  const names = async () =>
    (await project.doc()).tracks.flatMap((t) => t.clips).map((c) => "name" in c && c.name);
  await expect.poll(names).toContain("Easy stroll");
  await find(page, "generate");
  await page.keyboard.press("Enter");
  const tab = page.getByRole("tab", { name: "Generate" });
  await expect(tab).toHaveAttribute("aria-selected", "true");
  await find(page, "add text");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("textbox", { name: "Text", exact: true })).toBeFocused();
  await find(page, "show versions");
  await page.keyboard.press("Enter");
  const versions = page.getByRole("tab", { name: "Versions" });
  await expect(versions).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Escape");
  await find(page, "export");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "Export" })).toBeVisible();
});

test("goes to a smart edit, and downloads the project", async ({ page, project }) => {
  await ready(page);
  await find(page, "filler words");
  await expect(picked(page)).toContainText("Select a clip where someone talks.");
  await page.keyboard.press("Escape");

  const talk = media("talk.wav", "sine=220:d=2");
  await upload(page, talk);
  await page.getByRole("button", { name: `More for ${basename(talk)}` }).click();
  await page.getByRole("menuitem", { name: "Add as voice" }).click();
  await page.locator("[data-clip]").first().click();
  await find(page, "reframe");
  await expect(picked(page)).toContainText("Select a video or picture on the main track.");
  await field(page).fill("filler words");
  await page.keyboard.press("Enter");
  // It has no transcript yet.
  await expect(page.getByRole("button", { name: "Go to Captions" })).toBeFocused();

  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  for (const [typed, file] of [
    ["project file", "Test.json"],
    ["with media", "Test.zip"],
    ["opentimelineio", "Test.otio"],
  ] as const) {
    await find(page, typed);
    const download = page.waitForEvent("download");
    await page.keyboard.press("Enter");
    expect((await download).suggestedFilename()).toBe(file);
  }
  expect(project.id).toBeTruthy();
});

test("says that projects are still loading", async ({ page, project }) => {
  expect(project.id).toBeTruthy();
  await ready(page);
  let answer = () => {};
  const held = new Promise<void>((go) => {
    answer = go;
  });
  await page.route("**/api/projects", async (route) => {
    await held;
    await route.fulfill({ json: [{ id: "prj_other", name: "Holiday film" }] });
  });
  await find(page, "holiday");
  await expect(page.getByText("Still loading.")).toBeVisible();
  answer();
  await expect(picked(page)).toContainText("Holiday film");
  await field(page).fill("zzzzzz");
  await expect(page.getByText("Nothing has this name.")).toBeVisible();
});

test("opens a project from the start page and from another project", async ({ page, project }) => {
  const { origin } = new URL(page.url());
  const response = await page.request.post("/api/projects", {
    headers: { origin },
    data: { name: "Holiday film" },
  });
  const { id } = await response.json();
  await ready(page);
  await find(page, "holiday");
  await expect(picked(page)).toContainText("Holiday film");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(`/project/${id}`);
  await ready(page);
  await find(page, "all projects");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Projects" })).toBeVisible();
  await find(page, "test");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(`/project/${project.id}`);
});

test("finds the actions of the pages outside the editor", async ({ page, project }) => {
  expect(project.id).toBeTruthy();
  await ready(page);
  // The page of Settings loads late, and must not take the focus from the menu.
  let answer = () => {};
  const held = new Promise<void>((go) => {
    answer = go;
  });
  await page.route(/assets\/settings-/, async (route) => {
    await held;
    await route.continue();
  });
  await find(page, "spending");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL("/settings/spending");
  await find(page, "");
  answer();
  await expect(page.locator("h1", { hasText: "Settings" })).toBeVisible();
  await expect(field(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("link", { name: "Spending" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  for (const [typed, heading] of [
    ["settings", "Settings"],
    ["bin", "Bin"],
    ["styles", "Styles"],
    ["all projects", "Projects"],
  ] as const) {
    await find(page, typed);
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: heading, level: 1 })).toBeVisible();
  }
  for (const [typed, address] of [
    ["your keys", "your-keys"],
    ["spending", "spending"],
    ["webhooks", "webhooks"],
    ["codex", "connect"],
    ["password", "account"],
  ] as const) {
    await find(page, typed);
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(`/settings/${address}`);
  }
  await find(page, "all projects");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Projects", level: 1 })).toBeVisible();
  await find(page, "from my files");
  const chooser = page.waitForEvent("filechooser");
  await page.keyboard.press("Enter");
  await chooser;
  await find(page, "new project wide");
  await expect(picked(page)).toContainText("New project: Wide, 16:9");
  await page.keyboard.press("Enter");
  await ready(page);
  await expect(page).not.toHaveURL(`/project/${project.id}`);
});

for (const theme of ["dark", "light"]) {
  test(`is readable in ${theme}`, async ({ page, project }) => {
    expect(project.id).toBeTruthy();
    await page.addInitScript((name) => localStorage.setItem("picassio.theme", name), theme);
    await page.reload();
    await ready(page);
    await page.keyboard.press("ControlOrMeta+k");
    for (const typed of ["", "de", "zzzzzz"]) {
      await field(page).fill(typed);
      await page.waitForTimeout(200);
      const { violations } = await new AxeBuilder({ page }).include("[data-modal]").analyze();
      expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html)}`)).toEqual([]);
    }
  });
}
