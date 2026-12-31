import { type ClipOf, newId } from "@picassio/core";
import { expect, test } from "./setup.ts";

test("a graphic is added from the gallery and gets its own words", async ({ page, project }) => {
  await page.getByRole("tab", { name: "Graphics" }).click();
  await page.getByRole("combobox", { name: "Theme" }).click();
  await page.getByRole("option", { name: /^Signal/ }).click();
  await page.getByRole("button", { name: "Add List" }).click();

  const heading = page.getByRole("textbox", { name: "Heading" });
  await heading.fill("");
  await expect(page.getByRole("alert")).toHaveText("Write something here.");
  await heading.fill("Three small habits");
  await heading.blur();
  const count = await page.getByRole("button", { name: /^Remove/ }).count();
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("textbox", { name: `Text ${count + 1}` }).fill("Water before coffee");
  // Without a change of focus, as Safari sometimes does it.
  await page.getByRole("button", { name: `Move ${count + 1} up` }).dispatchEvent("click");
  await page.getByRole("button", { name: /staircase/ }).click();

  await expect
    .poll(async () => {
      const [clip] = (await project.doc()).tracks[0]!.clips as ClipOf<"graphic">[];
      const { theme, variant, content } = clip!.graphic;
      const { heading, items } = content as { heading: string; items: { text: string }[] };
      return [theme, variant, heading, items.length, items[count - 1]!.text];
    })
    .toEqual(["signal", "steps", "Three small habits", count + 1, "Water before coffee"]);

  // Room for captions follows the captions of the video, so the clip keeps no answer of its own.
  const [added] = (await project.doc()).tracks[0]!.clips as ClipOf<"graphic">[];
  expect(added!.graphic).not.toHaveProperty("captions");

  await expect(page.getByText(/can't be shown yet/)).toBeHidden();
  await heading.fill("㐀㐁");
  await expect(page.getByRole("alert")).toContainText("letter or number that our fonts can draw");
  await heading.fill("Tea 㐀㐁");
  await expect(page.getByText("Some Chinese text can't be shown yet")).toBeVisible();
});

test("a field that is not accepted holds back no other, nor someone else's change", async ({
  page,
  project,
}) => {
  await page.getByRole("tab", { name: "Graphics" }).click();
  await page.getByRole("button", { name: "Add List" }).click();
  const graphic = async () => {
    const [clip] = (await project.doc()).tracks[0]!.clips as ClipOf<"graphic">[];
    return { id: clip!.id, ...clip!.graphic } as {
      id: string;
      content: { heading: string; items: { text: string }[] };
    };
  };
  const heading = page.getByRole("textbox", { name: "Heading" });
  await heading.fill("");
  const first = page.getByRole("textbox", { name: "Text 1" });
  await first.fill("Mine");
  await first.blur();
  await expect.poll(async () => (await graphic()).content.items[0]!.text).toBe("Mine");

  const { id, ...saved } = await graphic();
  const items = saved.content.items.map((item, i) =>
    i === 1 ? { ...item, text: "Theirs" } : item,
  );
  await project.edit({
    type: "clip.update",
    clipId: id,
    patch: { graphic: { ...saved, content: { ...saved.content, items } } },
  });
  await expect(page.getByRole("textbox", { name: "Text 2" })).toHaveValue("Theirs");
  await expect(heading).toHaveValue("");
  await heading.fill("Ours");
  await heading.blur();
  await expect
    .poll(async () => {
      const { content } = await graphic();
      return [content.heading, content.items[0]!.text, content.items[1]!.text];
    })
    .toEqual(["Ours", "Mine", "Theirs"]);
});

test("a place is added to a map", async ({ page, project }) => {
  await page.getByRole("tab", { name: "Graphics" }).click();
  await page.getByRole("button", { name: "Add Map" }).click();
  const places = page.getByRole("group", { name: /^Places \d$/ });
  await expect(places.first()).toBeVisible();
  const before = await places.count();
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(places).toHaveCount(before + 1);
  await places.last().getByRole("textbox", { name: "Label" }).fill("Cairo");
  await places.last().getByRole("spinbutton", { name: "Latitude" }).fill("30");
  await places.last().getByRole("spinbutton", { name: "Longitude" }).fill("31.2");
  await places.last().getByRole("spinbutton", { name: "Longitude" }).blur();
  await expect
    .poll(async () => {
      const [clip] = (await project.doc()).tracks[0]!.clips as ClipOf<"graphic">[];
      return (clip!.graphic.content as { places: unknown[] }).places.at(-1);
    })
    .toEqual({ label: "Cairo", at: { lat: 30, lon: 31.2 } });
});

test("a place on a map can be a country without a pin", async ({ page, project }) => {
  await page.getByRole("tab", { name: "Graphics" }).click();
  await page.getByRole("button", { name: "Add Map" }).click();
  const place = page.getByRole("group", { name: "Places 1", exact: true });
  const remove = place.getByRole("button", { name: "Remove pin" });
  await expect(remove).toHaveAttribute("aria-disabled", "true");
  await place.getByRole("combobox", { name: "Country" }).click();
  await page.getByRole("option", { name: "Italy", exact: true }).click();
  await place.getByRole("spinbutton", { name: "Latitude" }).fill("");
  await remove.click();
  await expect(place.getByRole("button", { name: "Pin", exact: true })).toBeVisible();
  await expect
    .poll(async () => {
      const [clip] = (await project.doc()).tracks[0]!.clips as ClipOf<"graphic">[];
      return (clip!.graphic.content as { places: object[] }).places[0];
    })
    .toEqual({ label: "Xi'an", country: "Italy" });
});

test("who says a line is chosen by name", async ({ page, project }) => {
  await page.getByRole("tab", { name: "Graphics" }).click();
  await page.getByRole("button", { name: "Add Dialogue" }).click();
  const line = page.getByRole("group", { name: "Lines 1", exact: true });
  const who = line.getByRole("combobox", { name: "Who says it" });
  await expect(who).toContainText("Maya");
  await who.click();
  await page.getByRole("option", { name: "Leo", exact: true }).click();
  await expect
    .poll(async () => {
      const [clip] = (await project.doc()).tracks[0]!.clips as ClipOf<"graphic">[];
      return (clip!.graphic.content as { lines: { by: number }[] }).lines[0]!.by;
    })
    .toBe(1);
});

test("the example picture of a graphic is not asked for", async ({ page, project }) => {
  const asked: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/api/assets/example")) asked.push(request.url());
  });
  await page.getByRole("tab", { name: "Graphics" }).click();
  const photo = page.getByRole("button", { name: "Add Photo", exact: true });
  // It gets its size when it is drawn, after its pictures were looked for.
  await expect(photo.locator("canvas")).toHaveAttribute("width");
  await photo.click();
  await expect.poll(async () => (await project.doc()).tracks[0]!.clips.length).toBe(1);
  expect(asked).toEqual([]);
});

test("the gallery leaves room between its cards for a click or a key", async ({
  page,
  project: _,
}) => {
  const count = await page.evaluateHandle(() => {
    const count = { drawn: new Set<HTMLCanvasElement>(), most: 0 };
    const atOnce = new Set<HTMLCanvasElement>();
    const { clearRect } = CanvasRenderingContext2D.prototype;
    CanvasRenderingContext2D.prototype.clearRect = function (...area) {
      const { canvas } = this;
      if (canvas instanceof HTMLCanvasElement && canvas.closest("[role=tabpanel]")) {
        count.drawn.add(canvas);
        if (!atOnce.size) setTimeout(() => atOnce.clear());
        atOnce.add(canvas);
        count.most = Math.max(count.most, atOnce.size);
      }
      return clearRect.apply(this, area);
    };
    return count;
  });
  await page.getByRole("tab", { name: "Graphics" }).click();
  await expect.poll(() => count.evaluate((c) => c.drawn.size)).toBeGreaterThan(20);
  // A frame draws for a few milliseconds, so how many fit in one depends on the computer.
  expect(await count.evaluate((c) => c.most)).toBeLessThanOrEqual(14);
});

test("a graphic of a newer version is named on its clip and before an export", async ({
  page,
  project,
}) => {
  await page.getByRole("tab", { name: "Graphics" }).click();
  await page.getByRole("button", { name: "Add List" }).click();
  await expect.poll(async () => (await project.doc()).tracks[0]!.clips.length).toBe(1);
  const warning = page.getByText("The graphic at 0:00 can't be shown and will be missing");
  const clip = page.getByRole("gridcell").first();
  await expect(clip).not.toHaveAccessibleName(/Can't be shown/);

  const [added] = (await project.doc()).tracks[0]!.clips as ClipOf<"graphic">[];
  const graphic = { ...added!.graphic, template: "from-later" };
  await project.edit({ type: "clip.update", clipId: added!.id, patch: { graphic } });
  await expect(clip).toHaveAccessibleName(/Can't be shown/);
  await expect(clip).toContainText("Can't be shown");
  await expect(warning).toBeVisible();
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Export" });
  await expect(dialog.locator(warning)).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Export", exact: true }),
  ).toHaveAccessibleDescription(/can't be shown/);

  // Only what is in the export counts.
  const later = { ...added!, id: newId("clip"), startMs: 20_000 };
  await project.edit({ type: "clip.add", trackId: "trk_overlay", clip: later });
  // Until the new clip has arrived here, 15 seconds is past the end.
  await expect(dialog).toContainText(`0:${Math.round((later.startMs + later.durationMs) / 1000)}`);
  await dialog.getByText("Only a part").click();
  await dialog.getByRole("spinbutton", { name: "From" }).fill("15");
  await page.keyboard.press("Enter");
  await expect(dialog.locator(warning)).toBeHidden();
  await dialog.getByText("Everything").click();
  await expect(dialog.locator(warning)).toBeVisible();
  const [track] = (await project.doc()).tracks;
  await project.edit({ type: "track.update", trackId: track!.id, patch: { hidden: true } });
  await expect(dialog.locator(warning)).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(warning).toBeVisible();
});
