import type { Page } from "@playwright/test";
import type { AnswerNews, FilmNews } from "../../server/test/filming.ts";
import { expect, test } from "./setup.ts";

const tell = async (page: Page, what: string, data: AnswerNews | FilmNews) => {
  const headers = { origin: new URL(page.url()).origin };
  const id = page.url().split("/").pop();
  const response = await page.request.post(`/test/${what}/${id}`, { headers, data });
  expect(response.ok()).toBe(true);
};
/** The pictures have loaded, and are not only places for them. */
const loaded = (page: Page, selector: string) =>
  page
    .locator(selector)
    .evaluateAll((all) => all.filter((img) => (img as HTMLImageElement).naturalWidth).length);
/** What the middle of the preview looks like. */
const color = (page: Page) =>
  page.getByTestId("picture").evaluate((picture) => {
    const small = new OffscreenCanvas(1, 1).getContext("2d")!;
    const { width, height } = picture as HTMLCanvasElement;
    small.drawImage(picture as HTMLCanvasElement, width / 2, height / 2, 1, 1, 0, 0, 1, 1);
    const [r, g, b] = [...small.getImageData(0, 0, 1, 1).data].map((n) => n > 90);
    if (r) return g ? "yellow" : "red";
    return g ? "green" : b ? "blue" : "black";
  });

test("while the assistant prepares a film, its step and first pictures show at once", async ({
  page,
  project: _,
}) => {
  const message = page.getByRole("textbox", { name: "Message" });
  await message.fill("Film a story for me");
  await message.press("Enter");
  const answer = page.locator("article[data-status=running]");
  const preview = page.getByTestId("first-picture");
  await expect(answer).toContainText("Writing the story");
  await expect(preview).toHaveText("Writing the story. What is made shows here.");

  await tell(page, "answer", { message: "Looking at shot 2 of 3", leftMs: 170_000, shots: 2 });
  const shows = async () => {
    const step = "Looking at shot 2 of 3, about 3 minutes left";
    await expect(answer).toContainText(step);
    await expect(answer.getByRole("list", { name: "First pictures" }).getByRole("img")).toHaveCount(
      2,
    );
    await expect(preview).toHaveText(`${step}. The film follows.`);
    await expect.poll(() => loaded(page, "article img")).toBe(2);
    await expect.poll(() => loaded(page, "[data-testid=first-picture] img")).toBe(1);
  };
  await shows();
  await page.reload();
  await shows();
});

test("two chats at work each show their own step and pictures", async ({ page, project: _ }) => {
  const message = page.getByRole("textbox", { name: "Message" });
  const answer = page.locator("article[data-status=running]");
  const pictures = answer.getByRole("list", { name: "First pictures" });
  await message.fill("Film a story of a fox");
  await message.press("Enter");
  await expect(answer).toContainText("Writing the story");
  await tell(page, "answer", { message: "Looking at shot 2 of 3", leftMs: 170_000, shots: 2 });
  await expect(pictures).toBeVisible();

  await page.getByRole("button", { name: "New chat" }).click();
  await message.fill("Film a story of a crow");
  await message.press("Enter");
  await expect(answer).toContainText("Writing the story");
  await expect(answer).not.toContainText("Looking at shot");
  await expect(pictures).toHaveCount(0);

  await page.getByRole("button", { name: "Past chats" }).click();
  await page.getByRole("menuitem", { name: /fox/ }).click();
  await expect(answer).toContainText("Looking at shot 2 of 3");
  await expect(pictures).toBeVisible();
});

test("a film shows its shots, then its draft, then itself, and says when it is ready", async ({
  page,
  project: _,
}) => {
  test.slow(); // It makes two films.
  const list = page.getByRole("region", { name: "Being made" });
  const note = page.locator("[data-preview] [role=status]").filter({ hasText: "The bowl" });
  const draft = { message: "Filming a quick draft", leftMs: 230_000 };
  await tell(page, "film", { ...draft, progress: 0.1 });
  const shows = async (percent: number) => {
    const how = `${percent}%, about 4 minutes left`;
    await expect(list).toContainText("The bowl");
    await expect(list).toContainText(how);
    await expect(list).toContainText("Filming a quick draft");
    await expect(note).toContainText(`"The bowl": Filming a quick draft, ${how}.`);
    await expect.poll(() => color(page)).toBe("red");
  };
  await shows(10);
  const beside = list.locator("img");
  await expect(beside).toHaveAttribute("src", /bowl\/red/);
  // Every number is on the page, but nobody has to hear them all.
  await tell(page, "film", { ...draft, progress: 0.11, atMs: 1000 });
  await shows(11);
  await expect(beside, "the shot that is drawn").toHaveAttribute("src", /bowl\/blue/);
  await expect(note).toHaveAttribute("aria-live", "off");
  await expect(page.locator("[data-told]")).not.toContainText("%");

  await page.reload();
  await shows(11);
  await page.keyboard.press("Home");
  for (let i = 0; i < 5; i++) await page.keyboard.press("Shift+ArrowRight");
  await expect.poll(() => color(page), "the second shot").toBe("blue");

  const full = "Filming in full size. You can watch the draft";
  await tell(page, "film", { progress: 0.4, message: full, leftMs: null, draft: true });
  await expect.poll(() => color(page), { timeout: 20_000 }).toBe("green");
  await expect(note).toHaveCount(0);
  await expect(list).toContainText(full);
  await expect(list, "nobody knows how long").not.toContainText("left");

  // Someone looks at another tab when it ends.
  const look = (away: boolean) =>
    page.evaluate((away) => {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => away });
      document.dispatchEvent(new Event("visibilitychange"));
    }, away);
  await look(true);
  await tell(page, "film", { progress: 0.97, message: "Saving", leftMs: null, done: true });
  await expect(page).toHaveTitle(/^Ready: Test/, { timeout: 20_000 });
  await look(false);
  await expect(page).toHaveTitle(/^Test/);
  await expect(page.getByText('"The bowl" is ready to watch.')).toBeVisible();
  await expect(list).toHaveCount(0);
  await expect.poll(() => color(page), { timeout: 20_000 }).toBe("yellow");
});
