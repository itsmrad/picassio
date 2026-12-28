import { basename } from "node:path";
import { expect, media, test, upload } from "./setup.ts";

/** Six lines of ten words, one word a second. */
const words = ["Hello", "Nobody", "Always", "So", "Here", "Two"].flatMap((first, line) =>
  Array.from({ length: 10 }, (_, i) => ({
    text: i ? `word${line * 10 + i}${i === 9 ? "." : ""}` : first,
    startMs: (line * 10 + i) * 1000 + 200,
    endMs: (line * 10 + i) * 1000 + 700,
  })),
);

test("the best moments of a long video are priced, found, played, and made into projects", async ({
  page,
  project,
}) => {
  test.slow(); // It really looks for people in the picture.
  const video = media("talk.mp4", "testsrc2=s=320x180:r=10:d=62", "sine=220:d=62");
  const short = media("short.mp4", "testsrc2=s=320x180:r=10:d=3", "sine=220:d=3");
  await upload(page, video, short);
  const more = (file: string) => page.getByRole("button", { name: `More for ${basename(file)}` });
  await more(short).click();
  await expect(page.getByRole("menuitem", { name: "Find the best moments" })).toBeHidden();
  await page.keyboard.press("Escape");
  await more(video).click();
  await page.getByRole("menuitem", { name: "Find the best moments" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("this video needs a transcript")).toBeVisible();
  await expect(dialog.getByRole("combobox", { name: "Spoken language" })).toBeVisible();

  const { request } = page.context();
  const [{ id }] = (await (await request.get(`/api/assets?projectId=${project.id}`)).json()).filter(
    (asset: { name: string }) => asset.name === basename(video),
  );
  await request.post(`/test/transcript/${id}`, { data: { language: "en", words } });
  await page.reload();

  // The same from a clip on the timeline.
  await page.getByRole("button", { name: `Add ${basename(video)} to the timeline` }).dblclick();
  await page.getByRole("tab", { name: "Inspect" }).click();
  const edit = page.getByRole("region", { name: "Find the best moments" });
  await edit.getByRole("button", { name: "Open" }).press("Enter");
  let asked = 0;
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().endsWith("/smart/highlights")) asked++;
  });
  const find = dialog.getByRole("button", { name: "Find moments under $0.01" });
  await expect(find).toBeEnabled();
  expect(asked).toBe(0);
  await find.click();
  await expect(dialog.getByRole("heading", { name: "2 moments found" })).toBeVisible({
    timeout: 20_000,
  });

  const moments = dialog.getByRole("list", { name: "Moments" }).getByRole("listitem");
  await expect(moments.first()).toContainText("The one rule nobody tells you");
  await expect(moments.first()).toContainText("It opens on a surprising claim.");
  await expect(moments.first()).toContainText("0:20 long, from 0:10");
  const player = dialog.locator("video");
  const now = () => player.evaluate((v: HTMLVideoElement) => v.currentTime);
  await dialog.getByRole("button", { name: "Play Two pans are enough" }).click();
  await expect.poll(now).toBeGreaterThan(40.2);
  expect(await now()).toBeLessThan(45);
  await dialog.getByRole("button", { name: "Play The one rule nobody tells you" }).click();
  await expect.poll(now).toBeLessThan(15);
  await player.evaluate((v: HTMLVideoElement) => {
    v.playbackRate = 16;
  });
  await expect.poll(() => player.evaluate((v: HTMLVideoElement) => v.paused)).toBe(true);
  expect(await now()).toBeLessThan(31.5);

  const make = dialog.getByRole("button", { name: "Make a project" });
  await expect(make).toBeDisabled();
  await dialog.getByRole("checkbox", { name: /Two pans are enough/ }).click();
  await make.click();
  await expect(make).toBeDisabled();
  // It goes on, and stays in view, when the dialog is closed. What was found is not paid for again.
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(edit.getByRole("button", { name: "Open" })).toBeFocused();
  await page.keyboard.press("Enter");
  await moments
    .nth(1)
    .getByRole("link", { name: "Open the project Two pans are enough, Vertical 9:16" })
    .click({ timeout: 60_000 });
  expect(asked).toBe(1);
  await expect(page).not.toHaveURL(new RegExp(project.id));
  await expect(page.getByText("Two pans are enough").first()).toBeVisible();
  await expect(dialog).toBeHidden();
  const made = await (await request.get(`/api/projects/${page.url().split("/").pop()}`)).json();
  expect(made.doc.canvas).toMatchObject({ width: 1080, height: 1920 });
  expect(made.doc.tracks[0].clips[0]).toMatchObject({ assetId: id });
});
