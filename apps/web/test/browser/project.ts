import type { AssetRef, OpInput, ProjectDoc } from "@picassio/core";
import { test as base, expect, type Page } from "playwright/test";

const headers = { origin: `http://localhost:${process.env.WEB_PORT ?? 24173}` };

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

/** Every test has its own account and project on the real server. */
export const test = base.extend<{ project: TestProject }>({
  project: async ({ page }, use) => {
    const setup = await page.request.post("/setup", { headers });
    const { projectId, assets } = await setup.json();
    const url = `/api/projects/${projectId}`;
    const saved = async () => (await (await page.request.get(url)).json()).doc as ProjectDoc;
    const commit = async (ops: OpInput[], label: string) => {
      const response = await page.request.post(`${url}/commits`, { headers, data: { ops, label } });
      expect(response.ok(), await response.text()).toBe(true);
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
          ...Object.values(assets as TestProject["assets"]).map(
            (asset): OpInput => ({ type: "asset.add", asset }),
          ),
          ...ops,
        ];
        await commit(all, "Prepare");
        await page.goto(`/project/${projectId}`);
        await page.getByRole("grid", { name: "Tracks" }).waitFor();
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
