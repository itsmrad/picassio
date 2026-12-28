/** Clicks through the sketch and takes pictures: `node e2e/sketch-look.ts <folder>` in apps/web. */
import { chromium } from "@playwright/test";
import { createServer } from "vite";

const out = process.argv[2]!;
const server = await createServer({ configFile: "e2e/sketch.config.ts", logLevel: "warn" });
await server.listen();
const browser = await chromium.launch();
const at = "http://localhost:5199";
try {
  for (const theme of ["dark", "light"])
    for (const width of [1440, 1024, 390]) {
      const context = await browser.newContext({
        viewport: { width, height: width === 390 ? 844 : 900 },
        hasTouch: width === 390,
      });
      await context.addInitScript((t) => localStorage.setItem("picassio.theme", t), theme);
      const page = await context.newPage();
      page.on("pageerror", (error) => console.log("page error", width, error.message));
      const shoot = async (name: string, fullPage = false) => {
        await page.waitForTimeout(500);
        const wide = await page.evaluate(() => document.documentElement.scrollWidth);
        if (wide > width) console.log("wider than the window:", name, theme, width, wide);
        // The page scrolls inside itself, so a tall window shows all of it.
        if (fullPage) {
          const tall = await page.evaluate(() => {
            const main = document.querySelector("main")!;
            return main.scrollHeight + 60;
          });
          await page.setViewportSize({ width, height: tall });
          await page.waitForTimeout(400);
        }
        await page.screenshot({ path: `${out}/${name}-${theme}-${width}.png` });
        await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      };
      await page.goto(at, { timeout: 90_000 });
      await page
        .getByRole("link", { name: "Make a video like this one" })
        .waitFor({ timeout: 90_000 });
      await shoot("1-projects");
      await page.getByRole("link", { name: "Make a video like this one" }).click();
      await page.getByLabel("Link to a video").fill("https://youtube.com/shorts/abcdefghijk");
      await shoot("2-start");
      await page.getByRole("button", { name: "Look at it" }).click();
      await page.getByRole("progressbar").waitFor();
      await shoot("3-reading");
      await page.getByRole("heading", { name: "Characters" }).waitFor({ timeout: 20_000 });
      await shoot("4-video");
      await shoot("4-video-all", true);
      await page.getByRole("button", { name: "Next: make it yours" }).click();
      await page
        .getByLabel("What is your video about?")
        .fill("Two friends argue about who bakes the better cake.");
      await page.getByLabel("Who plays Boaster").fill("A tall baker with a huge white hat");
      await shoot("5-yours", true);
      await page.getByRole("button", { name: "Next: see the price" }).click();
      await shoot("6-make");
      await page.getByRole("button", { name: /^Make the pictures/ }).click();
      await page.waitForURL(/project/);
      await page.waitForTimeout(3000);
      await shoot("7-making");
      await page.waitForTimeout(10_000);
      await page.reload();
      await page.waitForTimeout(3000);
      await shoot("7-pictures-ready");
      await page.goto(`${at}/recreate/broken`);
      await page.getByText("We could not look").waitFor();
      await shoot("8-failed");
      await context.close();
    }
  const page = await browser.newPage({ viewport: { width: 1440, height: 2400 } });
  await page.goto(`${at}/recreate/anime`);
  await page.getByRole("heading", { name: "Shots" }).waitFor();
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${out}/9-anime.png` });
} finally {
  await browser.close();
  await server.close();
}
process.exit(0);
