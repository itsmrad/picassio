import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { OpInput, ProjectDoc } from "@picassio/core";
import type { Page } from "@playwright/test";
import { test as base } from "./base.ts";
import { FFMPEG } from "./ffmpeg.ts";

/** Emptied before every run, with the server's own files. */
const DIR = "node_modules/.e2e/made";

/** Makes a small media file with FFmpeg. `source` is its input, such as "sine=440:d=2". */
export function media(name: string, ...source: string[]): string {
  // Tests may use one name for different sounds, so each source has its own folder.
  const folder = join(DIR, createHash("sha1").update(source.join()).digest("hex").slice(0, 8));
  const path = join(folder, `${process.pid}-${name}`);
  if (!existsSync(path)) {
    mkdirSync(folder, { recursive: true });
    const input = source.flatMap((s) => ["-f", "lavfi", "-i", s]);
    const video = name.endsWith(".mp4") ? ["-pix_fmt", "yuv420p", "-shortest"] : [];
    execFileSync(FFMPEG, ["-loglevel", "error", ...input, ...video, path]);
  }
  return path;
}

interface Project {
  id: string;
  /** The project as the server has it. */
  doc(): Promise<ProjectDoc>;
  /** An edit from another window. */
  edit(...ops: OpInput[]): Promise<void>;
}

/** Gives each test a new person with one empty project, open in the editor. */
export const test = base.extend<{ project: Project }>({
  project: async ({ page, baseURL }, use) => {
    const headers = { origin: baseURL! };
    const { request } = page.context();
    const post = async (path: string, data: object) => {
      const response = await request.post(path, { headers, data });
      if (!response.ok()) throw new Error(await response.text());
      return response.json();
    };
    await post("/api/auth/sign-up/email", {
      name: "Ana",
      email: `ana-${crypto.randomUUID()}@example.com`,
      password: "correct horse battery",
    });
    const { id } = await post("/api/projects", { name: "Test" });
    await page.goto(`/project/${id}`);
    await use({
      id,
      doc: async () => (await (await request.get(`/api/projects/${id}`)).json()).doc,
      edit: async (...ops) => {
        await post(`/api/projects/${id}/commits`, { ops, label: "Edit", clientId: "other-window" });
      },
    });
    // An answer that is still on its way when a test ends must not fail it.
    if (!page.isClosed()) await page.unrouteAll({ behavior: "ignoreErrors" });
  },
});
export { expect } from "@playwright/test";

/** Uploads through the library. Files from `media` start with a process id. */
export async function upload(page: Page, ...paths: string[]) {
  await page.getByRole("tab", { name: "Library" }).click();
  await page.locator("input[type=file]").first().setInputFiles(paths);
}

/** Selects clips on the timeline by id. */
export async function choose(page: Page, ...ids: string[]) {
  for (const [i, id] of ids.entries()) {
    const modifiers = i ? (["ControlOrMeta"] as const) : [];
    await page.locator(`[data-clip="${id}"]`).click({ modifiers: [...modifiers] });
  }
}
