import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { OpInput, ProjectDoc } from "@picassio/core";
import { test as base, type Page } from "@playwright/test";
import type { EditorState } from "../src/editor/store.ts";

/** Emptied before every run, with the server's own files. */
const DIR = "node_modules/.e2e/made";
const INSTALLED = join(homedir(), ".cache/picassio/bin/ffmpeg");
const FFMPEG = process.env.FFMPEG_PATH ?? (existsSync(INSTALLED) ? INSTALLED : "ffmpeg");

/** Makes a small media file with FFmpeg. `source` is its input, such as "sine=440:d=2". */
export function media(name: string, ...source: string[]): string {
  const path = join(DIR, `${process.pid}-${name}`);
  if (!existsSync(path)) {
    mkdirSync(DIR, { recursive: true });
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
  },
});
export { expect } from "@playwright/test";

/** Uploads through the library. Files from `media` start with a process id. */
export async function upload(page: Page, ...paths: string[]) {
  await page.getByRole("tab", { name: "Library" }).click();
  await page.locator("input[type=file]").first().setInputFiles(paths);
}

/**
 * Selects clips by id.
 * shortcut: reaches into the page because nothing here shows clips yet; click them once the timeline is in.
 */
export async function choose(page: Page, ...ids: string[]) {
  const found = await page.waitForFunction((ids) => {
    interface Node {
      memoizedProps?: { value?: { getState?(): Partial<EditorState> } };
      child?: Node;
      sibling?: Node;
    }
    const root = document.getElementById("root") as unknown as Record<string, Node>;
    const queue = [root[Object.keys(root).find((k) => k.startsWith("__reactContainer")) ?? ""]];
    while (queue.length) {
      const node = queue.pop();
      if (!node) continue;
      const editor = node.memoizedProps?.value?.getState?.();
      if (editor?.select && editor.doc) {
        const clips = editor.doc.tracks.flatMap((t) => t.clips);
        if (!ids.every((id) => clips.some((c) => c.id === id))) return false;
        editor.select(ids);
        return true;
      }
      queue.push(node.sibling, node.child);
    }
    return false;
  }, ids);
  await found.dispose();
}
