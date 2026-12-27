const S = process.env.OUT!;
import { expect, test } from "@playwright/test";

test("walk", async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "dark" });
  const shot = (name: string, what: any = page) => what.screenshot({ path: `${S}/${name}.png` });
  const say = async (name: string) => console.log(`--- ${name}\n${await page.locator("body").innerText()}`);

  await page.goto("http://localhost:18791/");
  await say("sign in");
  await page.getByRole("button", { name: "Create an account" }).click();
  await page.getByLabel("Email").fill("ana@example.com");
  await page.getByLabel("Password").fill("correct horse battery");
  await shot("1-account");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: "Projects" })).toBeVisible();
  await say("projects");
  await page.getByRole("button", { name: "New project" }).click();
  await page.getByRole("menuitem", { name: "Wide, 16:9" }).click();
  await expect(page.getByLabel("Project name")).toHaveValue("Untitled project");
  await page.getByLabel("Project name").fill("My first video");
  await page.getByLabel("Project name").press("Enter");

  await page.getByRole("tab", { name: "Library" }).click();
  await page.locator("input[type=file]").first().setInputFiles([`${S}/Intro.mp4`, `${S}/Garden.mp4`]);
  for (const name of ["Intro", "Garden"]) {
    const add = page.getByRole("button", { name: new RegExp(`^Add .*${name}\\.mp4 to the timeline$`) });
    await expect(add).toBeVisible({ timeout: 60_000 });
    await add.dblclick();
    await page.waitForTimeout(500);
  }
  await page.waitForTimeout(3000);
  await page.keyboard.press("Space");
  await page.waitForTimeout(2500);
  await page.keyboard.press("Space");
  await say("editor");
  await shot("2-editor");

  await page.getByRole("radio", { name: "Music" }).click();
  await page.keyboard.press("Home");
  await page.getByRole("button", { name: "Add Easy stroll to the timeline" }).click();
  await page.waitForTimeout(3000);
  await say("music");
  await shot("2b-music");
  await page.getByRole("radio", { name: "Your media" }).click();

  await page.getByRole("tab", { name: "Generate" }).click();
  await page.getByLabel("Prompt").fill("A warm sunset sky");
  const generate = page.getByRole("button", { name: /^Generate/ });
  await expect(generate).toHaveText(/\$/);
  await page.keyboard.press("Tab");
  await say("generate");
  await shot("3-generate");
  await generate.click();
  await expect(page.getByText("Add to timeline").first()).toBeVisible({ timeout: 60_000 });
  await page.waitForTimeout(1000);
  await say("generated");
  await page.getByRole("button", { name: "Add to timeline" }).first().click();
  await page.waitForTimeout(2000);

  const chat = page.getByRole("complementary", { name: "Chat" });
  const box = page.getByRole("textbox", { name: "Message" });
  await box.fill("Cut the first two seconds");
  await box.press("Enter");
  await expect(chat.getByText("two seconds later")).toBeVisible({ timeout: 60_000 });
  await page.waitForTimeout(2000);
  await say("chat");
  await shot("4-chat");

  await page.getByRole("button", { name: "Export", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Export" });
  await page.waitForTimeout(800);
  await say("export dialog");
  await shot("5-export", dialog);
  await dialog.getByRole("button", { name: "Export", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "Download" })).toBeVisible({ timeout: 180_000 });
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    dialog.getByRole("button", { name: "Download" }).click(),
  ]);
  console.log("downloaded", file.suggestedFilename());
  await file.saveAs(`${S}/out.mp4`);
  await dialog.getByRole("button", { name: "Create a public link" }).click();
  await expect(dialog.getByLabel("Public link")).toBeVisible();
  await page.waitForTimeout(4000);
  await say("done");
  await shot("6-done", dialog);
  const url = await dialog.getByLabel("Public link").inputValue();
  const other = await page.context().browser()!.newPage();
  await other.goto(url);
  await other.waitForTimeout(2000);
  console.log("public", url, await other.locator("body").innerText());
});
