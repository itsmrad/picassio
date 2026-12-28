import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { chromium, type Page } from "@playwright/test";

// Start scripted-server.ts with README_SHOTS=1. Set BASE to its URL and OUT to a folder for the pictures.
const base = process.env.BASE!,
  out = process.env.OUT!;
const only = process.argv.slice(2);
const browser = await chromium.launch();
const headers = { origin: base };
async function open() {
  const context = await browser.newContext({
    baseURL: base,
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1.5,
    colorScheme: "dark",
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  const r = await page.request.post("/api/auth/sign-up/email", {
    headers,
    data: {
      name: "Studio",
      email: `${randomUUID()}@example.com`,
      password: randomUUID(),
    },
  });
  if (!r.ok()) throw new Error(await r.text());
  return page;
}
async function shoot(page: Page, name: string) {
  const image = await loadImage(await page.screenshot());
  const canvas = createCanvas(1440, 900);
  canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
  await writeFile(`${out}/${name}.webp`, canvas.toBuffer("image/webp", 88));
}
const post = async (page: Page, path: string, data: object) => {
  const r = await page.request.post(path, { headers, data });
  if (!r.ok()) throw new Error(`${path}: ${await r.text()}`);
  return r.json();
};
const graphic = (
  id: string,
  startMs: number,
  durationMs: number,
  name: string,
  template: string,
  content: object,
  more = {},
) => ({
  type: "clip.add",
  trackId: "trk_main",
  clip: {
    type: "graphic",
    id,
    name,
    startMs,
    durationMs,
    graphic: { template, theme: "newsprint", content, ...more },
  },
});
const LINE =
  "Why does every river bend? Follow one drop of water. It starts as rain high in the hills. Then it runs to the sea and slowly cuts into the softer bank".split(
    " ",
  );
async function rivers(page: Page) {
  const { id } = await post(page, "/api/projects", {
    name: "Why rivers bend",
    canvas: { width: 1920, height: 1080 },
  });
  const song = await post(page, "/api/sounds/looking-back", { projectId: id });
  const cues = [];
  for (let i = 0; i < LINE.length; i += 5)
    cues.push({
      type: "caption",
      id: `cap_${i}`,
      startMs: 500 + (i / 5) * 2200,
      durationMs: 2200,
      words: LINE.slice(i, i + 5).map((text, w) => ({
        text,
        startMs: w * 400,
        endMs: w * 400 + 380,
      })),
    });
  const { id: a, kind, name, durationMs, width, height, hasAudio } = song.asset ?? song;
  const ops = [
    graphic("clip_a", 0, 4500, "Title", "title", {
      kicker: "The long way home",
      title: "Why every river *bends*",
      subtitle: "A pebble, a fallen tree, and ten thousand years of patience",
    }),
    graphic("clip_b", 4500, 6500, "Where rain comes from", "process", {
      heading: "Where rain comes from",
      steps: [
        { text: "The sun warms the sea", icon: "sun" },
        { text: "Water rises as vapour", icon: "waves" },
        { text: "It cools into cloud", icon: "cloud" },
        { text: "Rain runs back to the sea", icon: "cloud-rain" },
      ],
    }),
    graphic("clip_c", 11000, 5500, "The soft bank", "causes", {
      center: { text: "The river *bends*" },
      parts: [
        { text: "One bank is softer", icon: "leaf" },
        { text: "Fast water on the outside", icon: "waves" },
        { text: "Sand settles on the inside", icon: "mountain" },
      ],
      flow: "in",
    }),
    { type: "captions.set", trackId: "trk_captions", clips: cues },
    { type: "asset.add", asset: { id: a, kind, name, durationMs, width, height, hasAudio } },
    {
      type: "clip.add",
      trackId: "trk_music",
      clip: {
        type: "audio",
        id: "clip_song",
        name,
        assetId: a,
        startMs: 0,
        durationMs: Math.min(16500, durationMs),
      },
    },
  ];
  await post(page, `/api/projects/${id}/commits`, { ops, label: "Prepare" });
  await page.goto(`/project/${id}`);
  await page.getByRole("grid", { name: "Tracks" }).waitFor();
  await page.getByTestId("picture").waitFor();
  return id as string;
}
/** Clicks the ruler at a moment. */
async function goTo(page: Page, ms: number) {
  const c = (await page.locator('[data-clip="clip_a"]').boundingBox())!;
  const ruler = (await page.getByRole("slider", { name: "Playhead" }).boundingBox())!;
  const all = (await page.locator('[data-clip="clip_c"]').boundingBox())!;
  const { doc } = await (
    await page.request.get(`/api/projects/${page.url().split("/").pop()}`)
  ).json();
  const end = Math.max(
    ...doc.tracks[0].clips.map(
      (x: { startMs: number; durationMs: number }) => x.startMs + x.durationMs,
    ),
  );
  await page.mouse.click(c.x + ((all.x + all.width - c.x) * ms) / end, ruler.y + ruler.height / 2);
}
const shots: Record<string, () => Promise<void>> = {
  async editor() {
    const page = await open();
    await rivers(page);
    const box = page.getByRole("textbox", { name: "Message" });
    await box.fill(
      "Start a little sooner, mark where the answer begins, and make the music quieter",
    );
    await box.press("Enter");
    await page.getByRole("button", { name: "Undo this turn" }).waitFor();
    await page.getByRole("tab", { name: "Graphics" }).click();
    await goTo(page, 9800);
    await page.waitForTimeout(1500);
    await shoot(page, "editor");
  },
  async words() {
    const page = await open();
    await rivers(page);
    await page.getByRole("tab", { name: "Captions" }).click();
    await goTo(page, 9800);
    await page.waitForTimeout(1500);
    await shoot(page, "captions");
  },
  async publish() {
    const page = await open();
    await rivers(page);
    await goTo(page, 5500);
    await page.waitForTimeout(800);
    await page.getByRole("button", { name: "Export", exact: true }).click();
    const kit = page
      .getByRole("dialog", { name: "Export" })
      .getByRole("region", { name: "To publish" });
    await kit.getByRole("button", { name: "To publish" }).click();
    await page.waitForTimeout(800);
    await kit.getByRole("img", { name: /^The cover/ }).scrollIntoViewIfNeeded();
    await page.waitForTimeout(500);
    await shoot(page, "export");
  },
  async video() {
    const page = await open();
    const { id } = await post(page, "/api/projects", {
      name: "Untitled project",
      canvas: { width: 1920, height: 1080 },
    });
    await page.goto(`/project/${id}`);
    await page.getByRole("button", { name: "Make a whole video from a brief" }).click();
    await page.getByLabel("What is the video about?").fill("Why rivers bend");
    await page.getByRole("combobox", { name: "Length" }).click();
    await page.getByRole("option", { name: "30 seconds" }).click();
    await page.getByRole("switch", { name: "A narrator speaks" }).uncheck();
    await page.getByText(/^Usually \$/).waitFor();
    await page.getByRole("button", { name: "Write the script", exact: true }).click();
    await page.getByLabel("Title").waitFor();
    await page.waitForTimeout(800);
    await shoot(page, "script");
    await page.getByRole("button", { name: "Make the video", exact: true }).click();
    await page.getByText("Your video is ready").first().waitFor({ timeout: 45_000 });
    await page.waitForTimeout(1500);
    const ruler = (await page.getByRole("slider", { name: "Playhead" }).boundingBox())!;
    await page.mouse.click(ruler.x + ruler.width * 0.12, ruler.y + ruler.height / 2);
    await page.waitForTimeout(1500);
    await shoot(page, "whole-video");
  },
  async style() {
    const page = await open();
    await page.goto("/styles");
    await page.waitForTimeout(1200);
    await page.getByRole("button", { name: /Fast talking head/ }).click();
    await page.waitForTimeout(1500);
    await shoot(page, "style");
  },
};
try {
  for (const name of only.length ? only : Object.keys(shots)) await shots[name]!();
} finally {
  await browser.close();
}
