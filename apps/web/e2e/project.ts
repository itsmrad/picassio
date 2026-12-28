import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import type { AssetRef, OpInput, ProjectDoc } from "@picassio/core";
import {
  type APIRequestContext,
  type APIResponse,
  type BrowserContextOptions,
  expect,
  type Page,
} from "@playwright/test";
import { test as base } from "./base.ts";
import { PASSWORD } from "./helpers.ts";
import { makeImage, makeSound, makeVideo } from "./media.ts";

export interface TestProject {
  page: Page;
  assets: Record<"counter" | "tall" | "tone" | "still", AssetRef>;
  /** Saves operations as if they had been made earlier, then opens the editor. */
  open(ops: OpInput[]): Promise<void>;
  /** Saves an edit from somewhere else, such as an agent, while the editor is open. */
  elsewhere(ops: OpInput[]): Promise<void>;
  /** The document as the server has it. */
  saved(): Promise<ProjectDoc>;
  /** "id start-end" for every clip on a track, as saved. */
  places(trackId?: string): Promise<string[]>;
  clip(id: string): ReturnType<Page["locator"]>;
  /** Presses at a point of a clip, moves by some pixels in small steps, and lets go. */
  drag(id: string, by: { x?: number; y?: number }, from?: Grip): Promise<void>;
}
export interface Grip {
  at?: "middle" | "start" | "end";
  /** Runs before letting go. */
  before?(): Promise<void>;
}

const PART_BYTES = 8 * 1024 * 1024;

async function read(response: APIResponse) {
  expect(response.ok(), await response.text()).toBe(true);
  return response.json();
}

/** Uploads a file the way the app does, and waits until the server has made its previews too. */
async function upload(api: APIRequestContext, path: string, mime: string): Promise<AssetRef> {
  const data = await readFile(path);
  const { asset } = await read(
    await api.post("/api/assets", {
      data: { name: basename(path), mime, sizeBytes: data.length },
    }),
  );
  const url = `/api/assets/${asset.id}`;
  for (let offset = 0; offset < data.length; offset += PART_BYTES) {
    const part = data.subarray(offset, offset + PART_BYTES);
    await read(await api.put(`${url}/upload?offset=${offset}`, { data: part }));
  }
  await read(await api.post(`${url}/upload/finish`));
  let ready = await read(await api.get(url));
  await expect
    .poll(
      async () => {
        ready = await read(await api.get(url));
        const { status, kind, files } = ready;
        return status === "ready" && (kind === "image" || files.includes("proxy"));
      },
      { timeout: 60_000 },
    )
    .toBe(true);
  const { id, kind, name, durationMs, width, height, hasAudio } = ready;
  return { id, kind, name, durationMs, width, height, hasAudio };
}

interface Account {
  cookies: BrowserContextOptions["storageState"];
  assets: TestProject["assets"];
}

/** Every test has its own project on the real server. Tests in one process share an account. */
export const test = base.extend<{ project: TestProject }, { account: Account }>({
  viewport: { width: 1440, height: 900 },
  account: [
    async ({ playwright }, use, { project }) => {
      const baseURL = project.use.baseURL!;
      const api = await playwright.request.newContext({
        baseURL,
        extraHTTPHeaders: { origin: baseURL },
      });
      const email = `e2e-${crypto.randomUUID()}@example.com`;
      const data = { name: "Test", email, password: PASSWORD };
      await read(await api.post("/api/auth/sign-up/email", { data }));
      const [counter, tall, tone, still] = await Promise.all([
        makeVideo("counter.mp4", 20).then((path) => upload(api, path, "video/mp4")),
        makeVideo("tall.mp4", 10, "720x1280").then((path) => upload(api, path, "video/mp4")),
        makeSound("tone.m4a", 30, 330).then((path) => upload(api, path, "audio/mp4")),
        makeImage("still.png").then((path) => upload(api, path, "image/png")),
      ]);
      const cookies = await api.storageState();
      await use({ cookies, assets: { counter, tall, tone, still } });
      await api.dispose();
    },
    { scope: "worker", timeout: 120_000 },
  ],
  storageState: ({ account }, use) => use(account.cookies),
  project: async ({ page, account: { assets }, baseURL }, use) => {
    const headers = { origin: baseURL! };
    const data = { name: "Browser test" };
    const { id: projectId } = await read(
      await page.request.post("/api/projects", { headers, data }),
    );
    const url = `/api/projects/${projectId}`;
    const saved = async () => (await (await page.request.get(url)).json()).doc as ProjectDoc;
    const commit = async (ops: OpInput[], label: string) => {
      await read(await page.request.post(`${url}/commits`, { headers, data: { ops, label } }));
    };
    const clip = (id: string) => page.locator(`[data-clip="${id}"]`);
    await use({
      page,
      assets,
      saved,
      clip,
      elsewhere: (ops) => commit(ops, "Elsewhere"),
      async open(ops) {
        const all: OpInput[] = [
          ...Object.values(assets).map((asset): OpInput => ({ type: "asset.add", asset })),
          ...ops,
        ];
        await commit(all, "Prepare");
        await page.goto(`/project/${projectId}`);
        await page.getByRole("grid", { name: "Tracks" }).waitFor();
        // It loads beside the timeline, and answers to Space once it is there.
        await page.getByTestId("picture").waitFor();
        // The timeline zooms to fit once it knows its size.
        await page.waitForTimeout(200);
      },
      async places(trackId = "trk_main") {
        const track = (await saved()).tracks.find((t) => t.id === trackId);
        return track!.clips.map((c) => `${c.id} ${c.startMs}-${c.startMs + c.durationMs}`);
      },
      async drag(id, { x = 0, y = 0 }, { at = "middle", before } = {}) {
        const box = (await clip(id).boundingBox())!;
        const fromX = {
          start: box.x + 3,
          middle: box.x + box.width / 2,
          end: box.x + box.width - 3,
        }[at];
        const fromY = box.y + box.height * 0.7;
        await page.mouse.move(fromX, fromY);
        await page.mouse.down();
        for (let i = 1; i <= 8; i++)
          await page.mouse.move(fromX + (x * i) / 8, fromY + (y * i) / 8);
        await page.waitForTimeout(50);
        await before?.();
        await page.mouse.up();
      },
    });
  },
});
export { expect };

/** Pixels for a length of time at the current zoom, measured on a clip. */
export async function pixels(project: TestProject, id: string, clipMs: number, ms: number) {
  const box = (await project.clip(id).boundingBox())!;
  return ((box.width + 1) / clipMs) * ms;
}
