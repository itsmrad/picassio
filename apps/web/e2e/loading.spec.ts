import type { Page } from "@playwright/test";
import { expect, test } from "./base.ts";
import { newProject, signUp } from "./helpers.ts";
import { test as withProject } from "./project.ts";

test("a project loads side by side, and its panels open without a connection", async ({
  page,
  browserName,
}) => {
  await signUp(page);
  await newProject(page);
  const asked: string[] = [];
  page.on("request", (request) => asked.push(new URL(request.url()).pathname));
  // Held back until the editor is asked for. An editor that waits for the session would never open.
  const editor = page.waitForRequest("**/assets/editor-*.js");
  await page.route("**/get-session", async (route) => {
    await editor;
    await route.continue();
  });
  await page.reload();
  await expect(page.getByLabel("Project name")).toBeVisible();
  // The page and the app ask for the session in the same way, so the browser asks once.
  // WebKit does not reuse the page's request here and asks a second time, which only costs a request.
  expect(asked.filter((path) => path.endsWith("/get-session")).length).toBeLessThanOrEqual(
    browserName === "webkit" ? 2 : 1,
  );

  await page.waitForLoadState("load");
  await expect.poll(() => asked.some((path) => path.startsWith("/assets/graphics-"))).toBe(true);
  await page.waitForTimeout(500);
  await page.context().setOffline(true);
  for (const name of ["Graphics", "Captions", "Generate", "Inspect"]) {
    await page.getByRole("tab", { name }).click();
    await expect(page.getByRole("tabpanel", { name })).not.toBeEmpty();
    await expect(page.getByText("This part did not load")).toBeHidden();
  }
  await page.getByRole("tab", { name: "Library" }).click();
  await page.getByRole("radio", { name: "Stock" }).click();
  await expect(page.getByLabel("Search stock media")).toBeVisible();
  await page.getByRole("radio", { name: "Effects" }).click();
  await expect(page.getByRole("button", { name: "Add Pop to the timeline" })).toBeVisible();
  await page.getByRole("button", { name: "History" }).click();
  await page.getByRole("tab", { name: "Versions" }).click();
  await expect(page.getByLabel("Version name")).toBeVisible();
});

test("a part that is slow shows that it is loading, and one that is lost can be tried again", async ({
  page,
}) => {
  // Before the first load: WebKit takes what it has loaded once from its memory, past a route.
  let arrive = () => {};
  const slow = new Promise<void>((resolve) => {
    arrive = resolve;
  });
  await page.route(/\/assets\/(stock|comment-box)-[^/]*\.js$/, async (route) => {
    await slow;
    await route.continue();
  });
  const recorder = "**/assets/recorder-*.js";
  await page.route(recorder, (route) => route.abort());
  await signUp(page);
  await newProject(page);
  await page.reload();

  const library = page.getByRole("tabpanel", { name: "Library" });
  await library.getByRole("radio", { name: "Stock" }).click();
  await expect(library.getByRole("status").filter({ hasText: "Loading" })).toBeVisible();
  const add = page.getByRole("button", { name: "Add comment" });
  // Safari on a Mac gives a clicked button no focus.
  await add.press("Enter");
  const comment = page.getByRole("dialog", { name: /^New comment at/ });
  await expect(comment.getByRole("status")).toBeVisible();
  arrive();
  await expect(comment.getByRole("textbox")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(add).toBeFocused();
  await expect(library.getByLabel("Search stock media")).toBeVisible();

  const record = async () => {
    await page.getByRole("button", { name: "Record", exact: true }).click();
    await page.getByRole("menuitem", { name: "Your voice", exact: true }).click();
  };
  await library.getByRole("radio", { name: "Your media" }).click();
  await record();
  await expect(library.getByText("This part did not load")).toBeVisible();
  await expect(page.getByLabel("Project name"), "the rest goes on").toBeVisible();
  await page.unroute(recorder);
  await library.getByRole("button", { name: "Try again" }).click();
  await expect(library.getByText("This part did not load")).toBeHidden();
  await record();
  await expect(page.getByRole("region", { name: "Recorder" })).toBeVisible();
});

const caption = (id: string, words: string[], startMs: number) => ({
  type: "clip.add" as const,
  trackId: "trk_captions",
  clip: {
    type: "caption" as const,
    id,
    startMs,
    durationMs: 1000,
    words: words.map((text, i) => ({ text, startMs: i * 100, endMs: i * 100 + 90 })),
  },
});

/** Waits until the page has a Japanese font for every one of these letters. */
const japaneseFor = (page: Page, letters: string) =>
  page.waitForFunction(
    (letters) =>
      [...letters].every((letter) =>
        [...document.fonts].some((face) => {
          const code = letter.codePointAt(0)!;
          return (
            face.family.includes("Noto Sans JP") &&
            face.unicodeRange.split(",").some((range) => {
              const [first, last = first] = range.trim().slice(2).split("-");
              return Number.parseInt(first!, 16) <= code && code <= Number.parseInt(last!, 16);
            })
          );
        }),
      ),
    letters,
  );

withProject("Japanese brings only the parts of its font that it needs", async ({ project }) => {
  const { page, open, elsewhere } = project;
  const asked: string[] = [];
  page.on("request", (request) => asked.push(new URL(request.url()).pathname.split("/").pop()!));
  await open([caption("latin", ["We", "make", "coffee"], 0)]);
  await page.waitForLoadState("networkidle");
  const east = () => asked.filter((name) => /^(noto-sans-)?(sc|tc|jp|kr)-/.test(name));
  expect(east()).toEqual([]);

  await elsewhere([caption("japanese", ["今日は", "コーヒーを", "淹れます"], 1000)]);
  await japaneseFor(page, "今日はコーヒーを淹れます");
  const fonts = east().filter((name) => name.endsWith(".woff2"));
  expect(fonts.length).toBeLessThan(8);
  expect(fonts.every((name) => name.startsWith("jp-"))).toBe(true);
});

withProject("a part of a font that did not load comes later by itself", async ({ project }) => {
  const { page, open } = project;
  const lost: string[] = [];
  /** Loses the first answer for a file like this. */
  const loseOne = (name: RegExp) =>
    page.route(
      name,
      (route) => {
        lost.push(new URL(route.request().url()).pathname.split("/").pop()!);
        return route.abort();
      },
      { times: 1 },
    );
  await loseOne(/\/jp-[^/]*\.js$/);
  await loseOne(/\/jp-[^/]*\.woff2$/);
  await open([caption("japanese", ["今日は"], 0)]);
  await expect.poll(() => lost.length, { timeout: 15_000 }).toBe(2);
  const picture = page.getByTestId("picture");
  const shown = () => picture.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
  const before = await shown();
  await japaneseFor(page, "今日は");
  await expect.poll(shown).not.toBe(before);
});
