import { expect, type Page } from "@playwright/test";

export const PASSWORD = "correct horse battery";

/** Creates an account through the page and ends on the list of projects. */
export async function signUp(page: Page): Promise<string> {
  const email = `e2e-${crypto.randomUUID()}@example.com`;
  await page.goto("/");
  await page.getByRole("button", { name: "Create an account" }).click();
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: "Projects" })).toBeVisible();
  return email;
}

/** Makes a project and ends in the editor. */
export async function newProject(page: Page, format = "Vertical, 9:16") {
  await page.getByRole("button", { name: "New project" }).click();
  await page.getByRole("menuitem", { name: format }).click();
  await expect(page.getByLabel("Project name")).toHaveValue("Untitled project");
}

export async function renameTo(page: Page, name: string) {
  await page.getByLabel("Project name").fill(name);
  const saved = page.waitForResponse((r) => r.request().method() === "PATCH" && r.ok());
  await page.getByLabel("Project name").press("Enter");
  await saved;
}

/**
 * Adds a title to the open project.
 * shortcut: finds the editor's store inside React, replace with clicks once a panel can edit.
 */
export const addTitle = (page: Page, text: string) =>
  page.evaluate((words) => {
    // biome-ignore lint/suspicious/noExplicitAny: React's own tree has no public type.
    type Fiber = any;
    const root: Fiber = document.getElementById("root");
    const key = Object.keys(root).find((name) => name.startsWith("__reactContainer$"))!;
    const find = (fiber: Fiber): Fiber => {
      if (!fiber) return null;
      const value = fiber.memoizedProps?.value;
      if (value?.getState?.()?.commit) return value;
      return find(fiber.child) ?? find(fiber.sibling);
    };
    const editor = find(root[key].stateNode.current);
    const clip = { id: `c_${words}`, type: "text", startMs: 0, durationMs: 1000, text: words };
    editor.getState().commit("Add title", [{ type: "clip.add", trackId: "trk_overlay", clip }]);
  }, text);

/** Titles the server has for the open project. */
export const savedTitles = async (page: Page): Promise<string[]> => {
  const id = page.url().split("/").pop();
  const { doc } = await (await page.request.get(`/api/projects/${id}`)).json();
  return doc.tracks.flatMap((t: { clips: { text: string }[] }) => t.clips.map((c) => c.text));
};
