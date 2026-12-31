import type { ProjectDoc } from "@picassio/core";
import { expect, type Locator, type Page, test } from "./base.ts";
import { addTitle, newProject, renameTo, savedTitles, signUp, titles } from "./helpers.ts";
import { makeImage } from "./media.ts";

const widthOf = (page: Page, panel: string) =>
  page.getByRole("region", { name: panel, exact: true }).evaluate((e) => e.clientWidth);

test("a hidden panel stays hidden after a reload, and comes back at its own size", async ({
  page,
}) => {
  await signUp(page);
  await newProject(page);
  const before = await widthOf(page, "Chat");
  const divider = (await page.getByRole("separator", { name: "Resize chat" }).boundingBox())!;
  await page.mouse.move(divider.x, 300);
  await page.mouse.down();
  await page.mouse.move(divider.x + 60, 300, { steps: 4 });
  await page.mouse.up();
  expect(await widthOf(page, "Chat")).toBe(before + 60);
  await page.keyboard.press("ControlOrMeta+j");
  await expect.poll(() => widthOf(page, "Chat")).toBe(0);
  await page.reload();
  await expect.poll(() => widthOf(page, "Chat")).toBe(0);
  await page.keyboard.press("ControlOrMeta+j");
  await expect.poll(() => widthOf(page, "Chat")).toBe(before + 60);
});

test("a small laptop shows every track and the total length", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await signUp(page);
  await newProject(page);
  const music = page.getByRole("row", { name: "Music" });
  await expect(music).toBeVisible();
  const { y, height } = (await music.boundingBox())!;
  expect(y + height).toBeLessThanOrEqual(768);
  await expect(page.getByTestId("time").locator("xpath=following-sibling::span")).toBeVisible();
});

test("shortcuts are listed, and stay quiet while typing", async ({ page }) => {
  await signUp(page);
  await newProject(page);
  await page.getByLabel("Project name").fill("What");
  await page.getByLabel("Project name").press("?");
  await expect(page.getByRole("dialog")).toBeHidden();
  // The next key must not land in the name, however soon it comes.
  const left = await page.getByLabel("Project name").evaluate((input) => {
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    return document.activeElement !== input;
  });
  expect(left).toBe(true);
  await expect(page.getByLabel("Project name")).toHaveValue("Untitled project");
  await page.keyboard.press("?");
  await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toContainText("Undo");
});

test("undo and redo are off when there is nothing, and say so", async ({ page }) => {
  await signUp(page);
  await newProject(page);
  const undo = page.getByRole("button", { name: "Undo" });
  const redo = page.getByRole("button", { name: "Redo" });
  await expect(undo).toBeDisabled();
  await expect(redo).toBeDisabled();
  await undo.hover();
  await expect(page.getByRole("tooltip")).toHaveText("Nothing to undo");
  await addTitle(page, "Hello");
  await expect(undo).toBeEnabled();
  await undo.click();
  await expect.poll(() => titles(page)).toEqual([]);
  await expect(undo).toBeDisabled();
  await redo.click();
  await expect.poll(() => titles(page)).toEqual(["Hello"]);
  await expect(redo).toBeDisabled();
  // Redo does not wait for a slow history.
  await page.route("**/history*", () => {});
  await undo.click();
  await expect(redo).toBeEnabled();
});

test("a change in one window reaches the other", async ({ page }) => {
  await signUp(page);
  await newProject(page);
  const other = await page.context().newPage();
  await other.goto(page.url());
  await expect(other.getByLabel("Project name")).toHaveValue("Untitled project");
  await renameTo(page, "Coffee");
  await expect(other.getByLabel("Project name")).toHaveValue("Coffee");
});

test("the sample opens, and history and versions bring earlier states back", async ({ page }) => {
  await signUp(page);
  await page.getByRole("button", { name: "Open the sample" }).click();
  await expect(page.getByLabel("Project name")).toHaveValue("Your first video");
  const clips = async () => (await savedTitles(page)).length;
  expect(await clips()).toBe(4);

  await page.getByRole("button", { name: "History" }).click();
  await expect(page.getByText("Add the sample")).toBeVisible();
  await page.getByRole("tab", { name: "Versions" }).click();
  await page.getByLabel("Version name").fill("As it was");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("button", { name: "Restore As it was" })).toBeVisible();
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(clips).toBe(0);
  await page.getByRole("button", { name: "History" }).click();
  await page.getByRole("button", { name: "Restore As it was" }).click();
  await expect(page.getByText("Undo brings back what you had.").first()).toBeVisible();
  await expect.poll(clips).toBe(4);
  const restore = page.getByRole("button", { name: "Restore As it was" });
  await restore.press("Enter");
  await expect(page.getByRole("status").filter({ hasText: "Nothing changed." })).toBeVisible();
  // The button keeps the keyboard, and no message takes the Escape that closes the panel.
  await expect(restore).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "History" })).toBeHidden();
});

test("a version name typed while another one is being saved stays", async ({ page }) => {
  await signUp(page);
  await newProject(page);
  await page.getByRole("button", { name: "History" }).click();
  await page.getByRole("tab", { name: "Versions" }).click();
  let answer = () => {};
  const held = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await page.route("**/versions", async (route) => {
    if (route.request().method() === "POST") await held;
    await route.continue();
  });
  const name = page.getByLabel("Version name");
  const save = page.getByRole("button", { name: "Save", exact: true });
  await name.fill("First");
  await save.click();
  await name.fill("Second");
  answer();
  await expect(page.getByRole("button", { name: "Restore First" })).toBeVisible();
  await expect(name).toHaveValue("Second");
  await save.click();
  await expect(page.getByRole("button", { name: "Restore Second" })).toBeVisible();
  await expect(name).toHaveValue("");
});

/** Names and sizes of the visible controls that a finger would miss. Fails when it finds no control. */
async function tooSmall(area: Locator) {
  const controls = area
    .locator("button, input:not([type=file], [aria-hidden=true]), textarea")
    .filter({ visible: true });
  await expect(controls.first()).toBeVisible();
  return controls.evaluateAll((all) =>
    all.flatMap((control) => {
      // A small mark can have a larger, invisible part around it that takes the press.
      const around = getComputedStyle(control, "::after");
      // A number takes a press anywhere on its field, also on its unit, and a checkbox on its row.
      const isNumber = control.getAttribute("role") === "spinbutton";
      const whole = isNumber ? control.parentElement! : (control.closest("label") ?? control);
      const box = whole.getBoundingClientRect();
      const width = Math.max(box.width, Number.parseFloat(around.width) || 0);
      const height = Math.max(box.height, Number.parseFloat(around.height) || 0);
      // Less than a pixel can be lost to rounding.
      if (Math.min(width, height) > 43) return [];
      const name = control.getAttribute("aria-label") ?? control.textContent;
      return [`${name}: ${Math.round(width)} by ${Math.round(height)}`];
    }),
  );
}

test("on a phone every panel is one tap away, and buttons fit a finger", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signUp(page);
  await newProject(page);
  const open = (name: string) => page.getByRole("tab", { name, exact: true }).click();
  const check = async (name: string) => {
    // A panel that is still on its way has nothing to measure.
    await expect(page.getByRole("tabpanel")).not.toHaveText("Loading");
    expect(await tooSmall(page.getByRole("main")), name).toEqual([]);
    await expect(page.getByRole("region", { name: "Preview" })).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  };

  await open("Library");
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Upload", exact: true }).click();
  await (await chooser).setFiles(await makeImage("still.png"));
  // A finger cannot point at the picture to bring its button out.
  const add = page.getByLabel("Add to timeline", { exact: true });
  await expect(add.locator("..")).toHaveCSS("opacity", "1");
  await check("Library");
  await add.click();
  const project = `/api/projects/${page.url().split("/").pop()}`;
  const clips = async () => {
    const { doc } = (await (await page.request.get(project)).json()) as { doc: ProjectDoc };
    return doc.tracks.flatMap((track) => track.clips).length;
  };
  await expect.poll(clips).toBe(1);
  await open("Chat");
  await check("Chat");
  await open("Captions");
  await check("Captions");
  await open("Inspect");
  await check("Inspect, nothing selected");
  await open("Graphics");
  await check("Graphics");
  await page.getByRole("button", { name: "Add Title" }).click();
  await expect(page.getByRole("tab", { name: "Inspect" })).toHaveAttribute("aria-selected", "true");
  await check("Inspect, a graphic");
  await open("Chat");
  await check("Chat, a graphic goes with the message");
  await open("Generate");
  await check("Generate");
  await page.getByRole("button", { name: "Export" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeInViewport({ ratio: 1 });
  expect(await tooSmall(dialog), "Export").toEqual([]);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "History" }).click();
  await expect(dialog).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByText("Add Title")).toBeVisible();
  expect(await tooSmall(dialog), "History").toEqual([]);
  await dialog.getByRole("tab", { name: "Versions" }).click();
  expect(await tooSmall(dialog), "Versions").toEqual([]);
  await page.keyboard.press("Escape");
  // Everything in the bar is on one line.
  expect((await page.getByRole("banner").boundingBox())!.height).toBe(44);

  // A wider window has the timeline too.
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.getByRole("grid", { name: "Tracks" })).toBeVisible();
});

test("on a phone the offline warning can be read, and buttons fit a finger", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signUp(page);
  await newProject(page);
  await page.route("**/api/**", (route) => route.abort());
  await addTitle(page, "Kept");
  const text = page.getByText("Not saved. No connection, keep this tab open.");
  await expect(text).toBeVisible();
  // Its line, because text itself has no width to measure.
  expect(await text.locator("..").evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  expect(await tooSmall(page.getByRole("banner"))).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test("on the smallest phones the bar is one line, and the time can be read", async ({ page }) => {
  await signUp(page);
  await newProject(page);
  // An empty project has nothing to play, so a phone shows no bar for it.
  await page.keyboard.press("t");
  await expect(page.locator("[data-clip]")).toHaveCount(1);
  for (const width of [360, 320]) {
    await page.setViewportSize({ width, height: 640 });
    // Only the phone's layout has this tab. The bar of the wide one goes away with it.
    await expect(page.getByRole("tab", { name: "Chat", exact: true })).toBeVisible();
    await expect(page.getByRole("banner")).toHaveJSProperty("offsetHeight", 44);
    const time = page.getByTestId("time").locator("..");
    expect(await time.evaluate((e) => e.scrollWidth <= e.clientWidth), `${width}`).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await expect(page.getByRole("button", { name: "Full screen" })).toBeInViewport({ ratio: 1 });
  }
});

test.describe("with a finger", () => {
  test.use({ hasTouch: true });

  for (const [name, width, height] of [
    ["a phone held sideways", 844, 390],
    ["a tablet", 1180, 820],
  ] as const) {
    test(`on ${name} buttons fit a finger`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await signUp(page);
      await newProject(page);
      await page.getByRole("tab", { name: "Library", exact: true }).click();
      const chooser = page.waitForEvent("filechooser");
      await page.getByRole("button", { name: "Upload", exact: true }).click();
      await (await chooser).setFiles(await makeImage("still.png"));
      const add = page.getByLabel("Add to timeline", { exact: true });
      await expect(add.locator("..")).toHaveCSS("opacity", "1");
      await add.click();
      await expect(page.locator("[data-clip]")).toHaveCount(1);
      const region = (name: string) => page.getByRole("region", { name, exact: true });
      const areas = {
        bar: page.getByRole("banner"),
        library: region("Side panel"),
        playback: page.getByRole("toolbar", { name: "Playback" }),
        timeline: page.getByRole("toolbar", { name: "Timeline" }),
      };
      for (const [area, locator] of Object.entries(areas)) {
        expect(await tooSmall(locator), area).toEqual([]);
        const cut = await locator.evaluate((e) => [
          e.scrollWidth - e.clientWidth,
          e.scrollHeight - e.clientHeight,
        ]);
        if (area !== "library") expect(cut, `${area} is cut off`).toEqual([0, 0]);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);

      // A row is lower than a fingertip, so its buttons are full size in the track's settings.
      const row = page.getByRole("rowheader").filter({ hasText: "Main" });
      const { height: rowHeight } = (await row.boundingBox())!;
      const inRow = row.getByRole("button", { name: "Lock Main" });
      expect((await inRow.boundingBox())!.height).toBe(rowHeight);
      await row.getByRole("button", { name: "Main", exact: true }).tap();
      const settings = page.getByRole("dialog", { name: "Main settings" });
      expect(await tooSmall(settings), "track settings").toEqual([]);
      for (const name of ["Mute Main", "Hide Main", "Lock Main"])
        await settings.getByRole("button", { name }).tap();
      for (const name of ["Unmute Main", "Show Main", "Unlock Main"])
        await expect(row.getByRole("button", { name })).toBeVisible();
    });
  }
});

test("a light page is light from the first paint", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("picassio.theme", "light"));
  // Without the app's own code, only the page itself can set the theme.
  await page.route("**/assets/*.js", (route) => route.abort());
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
});

test("settings open from the editor and from the start page", async ({ page }) => {
  await signUp(page);
  await newProject(page);
  await page.getByRole("button", { name: "View options" }).click();
  await page.getByRole("menuitem", { name: "Settings" }).click();
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  await page.getByRole("link", { name: "Picassio" }).click();
  await page.getByRole("button", { name: "Account" }).click();
  await page.getByRole("menuitem", { name: "Settings" }).click();
  await expect(page.getByRole("link", { name: "Account" })).toHaveAttribute("aria-current", "page");
});

test("an undo that is refused says how to skip it, and the next one does", async ({ page }) => {
  await signUp(page);
  await newProject(page);
  await addTitle(page, "One");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  // Only an agent's turn can get in the way like this, so the first answer is made up.
  const message = 'Later edits are in the way of undoing "Add title".';
  await page.route("**/undo", (route) =>
    route.fulfill({ status: 409, json: { error: { code: "undo_blocked", message } } }),
  );
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.getByText(`${message} Undo again to skip it.`).first()).toBeVisible();
  await page.unroute("**/undo");
  const again = page.waitForRequest("**/undo");
  await page.keyboard.press("ControlOrMeta+z");
  expect((await again).postDataJSON()).toMatchObject({ skip: true });
  await expect.poll(() => savedTitles(page)).toEqual([]);
});

test("an edit made elsewhere shows up, also after the event stream was cut", async ({ page }) => {
  await signUp(page);
  await newProject(page);
  const other = await page.context().newPage();
  await other.goto(page.url());
  await expect(other.getByLabel("Project name")).toBeVisible();
  // The first stream answers like a proxy whose server is away, then the page connects again.
  let refused = 0;
  await page.route("**/api/events?*", (route) =>
    refused++ ? route.continue() : route.fulfill({ status: 502 }),
  );
  await page.reload();
  await expect.poll(() => refused).toBe(1);
  await addTitle(other, "Elsewhere");
  await expect.poll(() => titles(page), { timeout: 10_000 }).toEqual(["Elsewhere"]);
  await other.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => titles(page)).toEqual([]);
});
