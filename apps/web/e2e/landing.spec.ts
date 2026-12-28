import type { Page } from "@playwright/test";
import { expect, test } from "./base.ts";
import { createAccount, landing, newProject, PASSWORD, signUp } from "./helpers.ts";
import { check } from "./readable.ts";

const SENTENCE = "A fox digs for treasure and finds a friend.";
const inputs = (page: Page) => landing(page).getByRole("textbox");
const message = (page: Page) => page.getByRole("textbox", { name: "Message" });
const projects = async (page: Page) => (await page.request.get("/api/projects")).json();

test("a visitor sees the landing page before the server says who they are, without the app", async ({
  page,
}) => {
  const asked: string[] = [];
  page.on("request", (request) => asked.push(new URL(request.url()).pathname));
  let answer = () => {};
  const slow = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await page.route("**/get-session", async (route) => {
    await slow;
    await route.continue();
  });
  await page.goto("/", { waitUntil: "commit" });
  await expect(inputs(page).first()).toBeVisible();
  answer();
  await page.waitForLoadState("networkidle");
  await expect(landing(page)).toBeVisible();
  expect(asked.filter((path) => /^\/assets\/(app|projects|editor|chat)/.test(path))).toEqual([]);
  expect(asked.filter((path) => path.startsWith("/api/") && !/get-session/.test(path))).toEqual([]);
  await expect(page).toHaveTitle(/^Picassio: /);
});

test("somebody signed in never sees the landing page, also not for a moment", async ({ page }) => {
  await signUp(page);
  await page.addInitScript(() => {
    const seen = window as unknown as { landed?: boolean };
    new MutationObserver(() => {
      if (document.querySelector(".landing")) seen.landed = true;
    }).observe(document, { subtree: true, childList: true });
  });
  await page.route("**/get-session", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 700));
    await route.continue();
  });
  for (const address of ["/", "/sign-in", "/sign-in?new"]) {
    await page.goto(address);
    await expect(page.getByRole("heading", { name: "Projects" })).toBeVisible();
    await expect(page).toHaveURL("/");
    await expect(page).toHaveTitle("Picassio");
    expect(await page.evaluate(() => "landed" in window)).toBe(false);
  }
});

test("a session from elsewhere opens the projects, and one that ended the landing page", async ({
  page,
  baseURL,
}) => {
  const data = { email: `e2e-${crypto.randomUUID()}@example.com`, password: PASSWORD, name: "Ana" };
  await page.request.post("/api/auth/sign-up/email", { data, headers: { origin: baseURL! } });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Projects" })).toBeVisible();
  await page.context().clearCookies();
  await page.goto("/");
  await expect(landing(page)).toBeVisible();
  await expect(page).toHaveTitle(/^Picassio: /);
});

test("a link into the app asks to sign in, and goes on there", async ({ page }) => {
  await page.goto("/settings/appearance");
  await expect(page.getByRole("heading", { name: "Sign in to Picassio" })).toBeVisible();
  await page.getByRole("button", { name: "Create an account" }).click();
  await createAccount(page);
  await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
  await expect(page).toHaveURL("/settings/appearance");
});

test("the sentence is kept, and waits in the chat of a new project until it is sent", async ({
  page,
}) => {
  await page.goto("/");
  const [first, last] = [inputs(page).first(), inputs(page).last()];
  await first.press("Enter");
  await expect(page, "nothing to send").toHaveURL("/");
  await first.fill(SENTENCE);
  await expect(last).toHaveValue(SENTENCE);
  await page.reload();
  await expect(last).toHaveValue(SENTENCE);
  await last.press("End");
  await last.press("Shift+Enter");
  await last.pressSequentially("In the snow.");
  const whole = `${SENTENCE}\nIn the snow.`;
  await expect(first).toHaveValue(whole);
  await last.press("Enter");
  await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
  await expect(page).toHaveURL("/sign-in?new");
  await page.reload();
  await createAccount(page);
  await expect(page).toHaveURL(/\/project\//);
  await expect(message(page)).toHaveValue(whole);
  await expect(message(page)).toBeFocused();

  const [project, ...more] = await projects(page);
  expect(more).toEqual([]);
  const { doc } = await (await page.request.get(`/api/projects/${project.id}`)).json();
  expect(doc.canvas).toMatchObject({ width: 1080, height: 1920 });
  const chats = await page.request.get(`/api/chats?projectId=${project.id}`);
  expect(await chats.json(), "nothing is sent by itself").toEqual([]);

  // Many leave here to link a program first, and close the tab.
  const later = await page.context().newPage();
  await later.goto(`/project/${project.id}`);
  await expect(message(later)).toHaveValue(whole);
  await later.goto("/");
  await expect(later.getByRole("heading", { name: "Projects" })).toBeVisible();
  expect(await projects(page)).toHaveLength(1);
});

test("a film's own sentence takes the same way, and shows on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await inputs(page).first().fill("Something else");
  await landing(page).getByRole("button", { name: "Make one like this" }).first().click();
  await createAccount(page);
  await expect(message(page)).toBeVisible();
  await expect(message(page)).toHaveValue(/^A 30 second story about a fox/);
});

test("two tabs that open signed in at the same moment make one project", async ({
  page,
  context,
  baseURL,
}) => {
  await page.goto("/");
  await inputs(page).first().fill(SENTENCE);
  // As when a tab is duplicated.
  const typed = await page.evaluate(() => ({ ...sessionStorage }));
  const other = await context.newPage();
  await other.addInitScript((kept) => {
    for (const [key, value] of Object.entries(kept)) sessionStorage.setItem(key, value);
  }, typed);
  const data = { email: `e2e-${crypto.randomUUID()}@example.com`, password: PASSWORD, name: "Ana" };
  await page.request.post("/api/auth/sign-up/email", { data, headers: { origin: baseURL! } });
  await Promise.all([page.goto("/"), other.goto("/")]);
  const inProject = () => [page, other].filter((tab) => tab.url().includes("/project/"));
  await expect.poll(() => inProject().length).toBe(1);
  const without = inProject()[0] === page ? other : page;
  await expect(without.getByRole("heading", { name: "Projects" })).toBeVisible();
  expect(await projects(page)).toHaveLength(1);
});

test("a project that could not be made can be tried again, with the sentence", async ({ page }) => {
  await page.goto("/");
  await inputs(page).first().fill(SENTENCE);
  await inputs(page).first().press("Enter");
  await page.route("**/api/projects", (route) => route.abort());
  await createAccount(page);
  await expect(page.getByText("Your project did not start")).toBeVisible();
  await check(page);
  await page.unroute("**/api/projects");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(message(page)).toHaveValue(SENTENCE);
});

test("the next person at this computer does not find the sentence", async ({ page, context }) => {
  await page.goto("/");
  await inputs(page).first().fill(SENTENCE);
  // Somebody else, in a tab of their own.
  const other = await context.newPage();
  await other.goto("/");
  await expect(inputs(other).first()).toHaveValue("");
  await other.close();

  await inputs(page).first().press("Enter");
  await createAccount(page);
  await expect(message(page)).toHaveValue(SENTENCE);
  await page.getByRole("button", { name: "All projects" }).click();
  await page.getByRole("button", { name: "Account" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL("/sign-in");
  await expect(page.getByRole("heading", { name: "Sign in to Picassio" })).toBeVisible();
  await page.goto("/");
  await expect(inputs(page).first()).toHaveValue("");
  await page.goto("/sign-in?new");
  await createAccount(page);
  await expect(page.getByText("Make your first video")).toBeVisible();
  await newProject(page);
  await expect(message(page)).toHaveValue("");
});

for (const theme of ["dark", "light"]) {
  test(`the landing page is readable in ${theme}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript((name) => localStorage.setItem("picassio.theme", name), theme);
    for (const width of [360, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto("/");
      await expect(landing(page)).toBeVisible();
      await check(page);
    }
  });
}

test("what other sites show of a link has a whole address", async ({ request, baseURL }) => {
  const html = await (await request.get("/")).text();
  expect(html).toContain(`property="og:image" content="${baseURL}/landing/share.jpg"`);
  expect(html).toMatch(/<meta\s+name="description"\s+content="[^"]{50,160}"/);
});
