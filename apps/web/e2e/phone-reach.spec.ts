import type { ClipOf } from "@picassio/core";
import type { Page } from "@playwright/test";
import { expect, test } from "./setup.ts";

// The height that a phone's browser leaves with its own bars on the screen.
test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 664 } });
test.skip(({ browserName }) => browserName === "firefox", "Firefox cannot act as a phone");

const title = {
  type: "clip.add" as const,
  trackId: "trk_overlay",
  clip: {
    type: "text" as const,
    id: "title",
    text: "Hello",
    startMs: 0,
    durationMs: 1000,
  },
};

/** Where the picture is, once it has grown out of the small preview of an empty project. */
async function pictureOn(page: Page) {
  const box = () => page.getByTestId("picture").boundingBox();
  await expect.poll(async () => (await box())?.height ?? 0).toBeGreaterThan(100);
  return (await box())!;
}

test("on a phone a new project opens on the chat, with a small preview until there is a video", async ({
  page,
  project,
}) => {
  await expect(page.getByRole("tab", { name: "Chat" })).toHaveAttribute("aria-selected", "true");
  const heightOf = async (name: string) =>
    (await page.getByRole("region", { name, exact: true }).boundingBox())!.height;
  await expect(page.getByText("Your video shows here.")).toBeVisible();
  expect(await heightOf("Preview")).toBeLessThan(664 / 8);
  expect(await heightOf("Side panel")).toBeGreaterThan(664 * 0.75);
  await expect(page.getByRole("textbox", { name: "Message" })).toBeInViewport({ ratio: 1 });

  await project.edit(title);
  await expect(page.getByRole("button", { name: "Play", exact: true })).toBeVisible();
  await expect.poll(() => heightOf("Preview")).toBeGreaterThan(664 * 0.4);
});

test("on a phone a finger beside a corner resizes what is on the picture", async ({
  page,
  project,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "only Chromium lets a test move a finger");
  await project.edit(title);
  const clip = async () =>
    (await project.doc()).tracks.flatMap((t) => t.clips)[0] as ClipOf<"text">;
  const middle = await pictureOn(page);
  const tap = [middle.x + middle.width / 2, middle.y + middle.height / 2] as const;
  const frame = page.getByTestId("stage-frame");
  await expect(async () => {
    await page.touchscreen.tap(...tap);
    await expect(frame).toBeVisible({ timeout: 500 });
  }).toPass();
  const box = (await frame.boundingBox())!;
  const [x, y] = [box.x + box.width + 22, box.y + box.height + 22];
  const session = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", ...at: number[]) =>
    session.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: at.length ? [{ x: at[0]!, y: at[1]! }] : [],
    });
  await touch("touchStart", x, y);
  for (let i = 1; i <= 5; i++) await touch("touchMove", x + i * 8, y + i * 4);
  await touch("touchEnd");
  await expect.poll(async () => (await clip()).transform.scale).toBeGreaterThan(1.2);
});

test("on a phone a tap beside a chosen title goes to what is there", async ({ page, project }) => {
  const places = { upper: 0.4, lower: 0.55 };
  await project.edit(
    ...Object.entries(places).map(([id, y]) => ({
      ...title,
      // Each on its own track, because they are there at the same time.
      trackId: id === "upper" ? "trk_overlay" : "trk_main",
      clip: { ...title.clip, id, transform: { x: 0.5, y } },
    })),
  );
  const picture = await pictureOn(page);
  const x = picture.x + picture.width / 2;
  const at = (part: number) => picture.y + picture.height * part;
  const tap = async (y: number) => {
    // Two taps in a row would open the text.
    await page.waitForTimeout(500);
    await page.touchscreen.tap(x, y);
  };
  const partAt = (y: number) =>
    page.evaluate(
      ([x, y]) =>
        document.elementFromPoint(x!, y!)?.closest("[data-part]")?.getAttribute("data-part"),
      [x, y],
    );
  const frame = page.getByTestId("stage-frame");
  await expect(async () => {
    await tap(at(places.upper));
    await expect(frame).toHaveAttribute("data-framed", "upper", { timeout: 500 });
  }).toPass();

  expect(await partAt(at(places.lower))).toBe("rotate");
  await tap(at(places.lower));
  await expect(frame).toHaveAttribute("data-framed", "lower");

  const box = (await frame.boundingBox())!;
  const empty = box.y + box.height + 32;
  expect(await partAt(empty)).toBe("rotate");
  await tap(empty);
  await expect(frame).toHaveCount(0);
});

test("on a phone an export that was just started is on the screen", async ({ page, project }) => {
  await project.edit(title);
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Export", exact: true }).tap();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Export", exact: true }).tap();
  const started = dialog.getByRole("region", { name: "Exports" }).getByRole("listitem");
  await expect(started).toBeInViewport({ ratio: 0.9 });
});

test("on a phone the button that adds a sound fits a finger", async ({ page, project: _ }) => {
  await page.getByRole("tab", { name: "Library" }).tap();
  await page.getByRole("radio", { name: "Music" }).tap();
  const add = page.getByRole("button", { name: /^Add .* to the timeline$/ }).first();
  expect((await add.boundingBox())!.width).toBeGreaterThanOrEqual(44);
});

test("on a phone a message leaves the composer free", async ({ page, project }) => {
  await page.route(`**/api/projects/${project.id}`, (route) =>
    route.request().method() === "PATCH"
      ? route.fulfill({ status: 400, json: { error: "That did not work" } })
      : route.fallback(),
  );
  await page.getByRole("tab", { name: "Chat" }).tap();
  await page.getByLabel("Project name").fill("Other");
  await page.getByLabel("Project name").press("Enter");
  const message = page.getByRole("button", { name: "Dismiss" });
  await expect(message).toBeInViewport({ ratio: 1 });
  // The whole button to send takes a press while the message is there.
  await page.getByRole("textbox", { name: "Message" }).fill("Cut the first two seconds");
  await page.getByRole("button", { name: "Send" }).tap({ trial: true });
  const { y, height } = (await message.boundingBox())!;
  const tabs = (await page.getByRole("tablist", { name: "Dock" }).boundingBox())!;
  expect(y + height).toBeLessThan(tabs.y);
});
