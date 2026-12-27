import { AxeBuilder } from "@axe-core/playwright";
import type { OpInput } from "@picassio/core";
import type { Page } from "@playwright/test";
import { expect, media, test, upload } from "./setup.ts";

const field = (page: Page) => page.getByRole("combobox", { name: "Find an action" });
const picked = (page: Page) => page.getByRole("option", { selected: true });

async function find(page: Page, typed: string) {
  await page.keyboard.press("ControlOrMeta+k");
  await expect(field(page)).toBeFocused();
  await page.keyboard.insertText(typed);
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
  for (const [typed, heading] of [
    ["settings", "Settings"],
    ["bin", "Bin"],
    ["all projects", "Projects"],
  ] as const) {
    await find(page, typed);
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: heading, level: 1 })).toBeVisible();
  }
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

test("opens in under 50 ms with 1,000 clips and 500 media", async ({ page, project }) => {
  const clips = Array.from({ length: 1000 }, (_, i) => title(`c${i}`, i * 1000));
  for (let i = 0; i < clips.length; i += 200) {
    await commit(page, project.id, clips.slice(i, i + 200));
  }
  const files = Array.from({ length: 500 }, (_, i) => ({
    id: `a${i}`,
    projectId: project.id,
    kind: "image",
    name: `Holiday ${i}.png`,
    status: "ready",
    tags: [],
    files: [],
  }));
  await page.route("**/api/assets?*", (route) => route.fulfill({ json: files }));
  await page.reload();
  await ready(page);
  await page.getByRole("tab", { name: "Library" }).click();
  await expect(
    page.getByRole("button", { name: "Add Holiday 499.png to the timeline" }),
  ).toBeAttached();
  await page.getByRole("grid", { name: "Tracks" }).focus();
  await page.keyboard.press("ControlOrMeta+a");

  const times: number[] = [];
  for (let i = 0; i < 7; i++) {
    times.push(
      await page.evaluate(async () => {
        const mac = /Mac/.test(navigator.platform);
        const key = { key: "k", code: "KeyK", ctrlKey: !mac, metaKey: mac, bubbles: true };
        const start = performance.now();
        document.body.dispatchEvent(new KeyboardEvent("keydown", { ...key, cancelable: true }));
        while (!document.querySelector("[role=option]")) await new Promise((go) => setTimeout(go));
        // Reading a size makes the browser finish the styles and the layout.
        document.querySelector("[role=listbox]")!.getBoundingClientRect();
        return performance.now() - start;
      }),
    );
    await page.keyboard.press("Escape");
    await expect(field(page)).toBeHidden();
  }
  const middle = times.toSorted((a, b) => a - b)[3]!;
  console.log(`The menu opened in ${times.map((t) => t.toFixed(1)).join(", ")} ms`);
  expect(middle).toBeLessThan(50);
  await find(page, "holiday 499");
  await expect(picked(page)).toContainText("Holiday 499.png");
});
