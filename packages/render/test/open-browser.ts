import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { createServer } from "vite";
import type { Page } from "./browser.ts";

/** Opens the test page in Chromium, served from source as the web app is. */
export async function openBrowser(args: string[] = []) {
  const server = await createServer({
    configFile: false,
    logLevel: "error",
    root: fileURLToPath(new URL("../../..", import.meta.url)),
    cacheDir: "node_modules/.vite-render-test",
    server: { port: 0, host: "127.0.0.1", hmr: false, ws: false },
    optimizeDeps: { entries: ["packages/render/test/browser.html"] },
  });
  await server.listen();
  const browser = await chromium.launch({ args });
  const tab = await browser.newPage();
  await tab.goto(`${server.resolvedUrls!.local[0]}packages/render/test/browser.html`);
  await tab.waitForFunction(() => "page" in globalThis);
  return {
    picture: (name: string, longest: number) =>
      tab.evaluate(([n, l]) => (globalThis as unknown as { page: Page }).page.picture(n, l), [
        name,
        longest,
      ] as const),
    lines: (content: string, font: string) =>
      tab.evaluate(([c, f]) => (globalThis as unknown as { page: Page }).page.lines(c, f), [
        content,
        font,
      ] as const),
    removeFilters: () =>
      tab.evaluate(() => (globalThis as unknown as { page: Page }).page.removeFilters()),
    msPerFrame: (name: string, frames: number) =>
      tab.evaluate(([n, f]) => (globalThis as unknown as { page: Page }).page.msPerFrame(n, f), [
        name,
        frames,
      ] as const),
    async close() {
      await browser.close();
      await server.close();
    },
  };
}
