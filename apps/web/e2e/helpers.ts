import { expect, type Locator, type Page, type Request } from "@playwright/test";

export const PASSWORD = "correct horse battery";

/** Creates an account through the page and ends on the list of projects. */
export async function signUp(
  page: Page,
  email = `e2e-${crypto.randomUUID()}@example.com`,
): Promise<string> {
  await page.goto("/sign-in?new");
  await createAccount(page, email);
  await expect(page.getByRole("heading", { name: "Projects" })).toBeVisible();
  return email;
}

/** Fills in the open form for a new account. */
export async function createAccount(
  page: Page,
  email = `e2e-${crypto.randomUUID()}@example.com`,
): Promise<string> {
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  return email;
}

/** The whole landing page, whatever stands on it. */
export const landing = (page: Page) => page.locator(".landing");

/**
 * Makes a project and ends in the editor, with everything it asked the server for. A test that
 * signs out earlier would see the sign-in page instead of the editor.
 */
export async function newProject(page: Page, format = "Vertical, 9:16") {
  const settled = waitUntilSettled(page);
  await page.getByRole("button", { name: "New project" }).click();
  await page.getByRole("menuitem", { name: format }).click();
  await expect(page.getByLabel("Project name")).toHaveValue("Untitled project");
  // The chat loads its code separately, and asks the server for more once it is there.
  await expect(page.locator("[data-region]:empty")).toHaveCount(0);
  await settled();
}

/** Panels ask once when they open, and again when the stream of events does. */
function waitUntilSettled(page: Page) {
  const asking = new Set<Request>();
  let streaming = false;
  let changedAt = 0;
  const isStream = (request: Request) => request.url().includes("/api/events?projectId=");
  const answered = (request: Request) => {
    if (asking.delete(request)) changedAt = Date.now();
  };
  page.on("request", (request) => {
    if (request.url().includes("/api/") && !isStream(request)) asking.add(request);
  });
  page.on("requestfinished", answered);
  page.on("requestfailed", answered);
  page.on("response", (response) => {
    if (!isStream(response.request())) return;
    streaming = true;
    changedAt = Date.now();
  });
  return () => {
    changedAt = Date.now();
    return expect
      .poll(() => streaming && !asking.size && Date.now() - changedAt > 250, {
        message: "the editor has everything it asked for",
        intervals: [50],
      })
      .toBe(true);
  };
}

export async function renameTo(page: Page, name: string) {
  await page.getByLabel("Project name").fill(name);
  const saved = page.waitForResponse((r) => r.request().method() === "PATCH" && r.ok());
  await page.getByLabel("Project name").press("Enter");
  await saved;
}

/**
 * The open editor's state.
 * shortcut: finds the store inside React, replace with clicks once a panel can edit.
 */
const editorState = (page: Page) =>
  page.evaluateHandle(() => {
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
    return find(root[key].stateNode.current).getState();
  });

/** Adds a title to the open project. */
export async function addTitle(page: Page, text: string, startMs = 0) {
  const state = await editorState(page);
  await state.evaluate(
    ({ commit }, [words, startMs]) => {
      const clip = { id: `c_${words}`, type: "text", startMs, durationMs: 1000, text: words };
      commit("Add title", [{ type: "clip.add", trackId: "trk_overlay", clip }]);
    },
    [text, startMs] as const,
  );
}

const titlesIn = (doc: { tracks: { clips: { text: string }[] }[] }) =>
  doc.tracks.flatMap((track) => track.clips.map((clip) => clip.text));

/** Titles the open page shows. */
export const titles = async (page: Page): Promise<string[]> =>
  titlesIn(await (await editorState(page)).evaluate(({ doc }) => doc));

/** Titles the server has for the open project. */
export const savedTitles = async (page: Page): Promise<string[]> => {
  const id = page.url().split("/").pop();
  const { doc } = await (await page.request.get(`/api/projects/${id}`)).json();
  return titlesIn(doc);
};

/** Safari on a Mac stops only at fields with Tab, and at buttons too with Option held. */
export const tabKey = (page: Page) =>
  process.platform === "darwin" && page.context().browser()?.browserType().name() === "webkit"
    ? "Alt+Tab"
    : "Tab";

/** Presses Tab until the control has the focus. Every stop on the way must show where it is. */
export async function tabTo(page: Page, control: Locator, key = "Tab") {
  for (let i = 0; i < 60; i++) {
    if (await control.evaluate((e) => e === document.activeElement).catch(() => false)) return;
    await page.keyboard.press(key.replace("Tab", tabKey(page)));
    const hidden = await page.evaluate(() => {
      const at = document.activeElement!;
      const shown = (e: Element | null): boolean => {
        const style = e && getComputedStyle(e);
        return (
          !!style && style.outlineStyle !== "none" && Number.parseFloat(style.outlineWidth) > 0
        );
      };
      return at === document.body || shown(at) || shown(at.parentElement) ? null : at.outerHTML;
    });
    expect(hidden, "a stop without a visible focus").toBeNull();
  }
  throw new Error(`Tab does not reach ${control}`);
}
