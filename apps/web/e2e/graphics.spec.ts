import type { ClipOf } from "@picassio/core";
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
  await page.getByRole("button", { name: `Move ${count + 1} up` }).click();
  await page.getByRole("button", { name: /staircase/ }).click();

  await expect
    .poll(async () => {
      const [clip] = (await project.doc()).tracks[0]!.clips as ClipOf<"graphic">[];
      const { theme, variant, content } = clip!.graphic;
      const { heading, items } = content as { heading: string; items: { text: string }[] };
      return [theme, variant, heading, items.length, items[count - 1]!.text];
    })
    .toEqual(["signal", "steps", "Three small habits", count + 1, "Water before coffee"]);

  await expect(page.getByText(/can't be shown yet/)).toBeHidden();
  await heading.fill("ひらがな");
  await expect(page.getByText("Some Japanese text can't be shown yet")).toBeVisible();
});
