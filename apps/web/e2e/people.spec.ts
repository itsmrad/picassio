import type { Browser, Page } from "@playwright/test";
import { expect, test } from "./base.ts";
import {
  addTitle,
  newProject,
  PASSWORD,
  renameTo,
  savedTitles,
  signUp,
  titles,
} from "./helpers.ts";
import { media, upload } from "./setup.ts";

const createAccount = async (page: Page, email: string) => {
  await page.getByRole("button", { name: "Create an account" }).click();
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
};

/** Invites a new person to the open project, who joins it in a browser of their own. */
async function invite(page: Page, browser: Browser, role: "Can edit" | "Can view") {
  const email = `guest-${crypto.randomUUID()}@example.com`;
  await page.getByRole("button", { name: "People", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "People in" });
  await dialog.getByLabel("Invite by email").fill(email);
  if (role === "Can view") {
    await dialog.getByRole("combobox", { name: "What they can do" }).click();
    await page.getByRole("option", { name: "Can view" }).click();
  }
  await dialog.getByRole("button", { name: "Invite", exact: true }).click();
  const link = await dialog.getByLabel("invitation link", { exact: true }).inputValue();
  await expect(dialog.getByRole("list", { name: "Invitations" })).toContainText(email);

  const guest = await (await browser.newContext()).newPage();
  await guest.goto(link);
  await expect(guest.getByText("You have an invitation to a project.")).toBeVisible();
  await createAccount(guest, email);
  await guest.getByRole("button", { name: "Join the project" }).click();
  await expect(guest.getByLabel("Project name")).toHaveValue("Coffee");
  return { guest, email, dialog };
}

test("an invited editor works on the same project, until the owner removes them", async ({
  page,
  browser,
}) => {
  await signUp(page);
  await newProject(page);
  await renameTo(page, "Coffee");
  const { guest, email, dialog } = await invite(page, browser, "Can edit");
  await dialog.getByRole("button", { name: "Close" }).click();
  const errors: Error[] = [];
  guest.on("pageerror", (error) => errors.push(error));

  await addTitle(guest, "FromGuest");
  await expect.poll(() => titles(page)).toEqual(["FromGuest"]);
  await addTitle(page, "FromOwner", 1000);
  await expect.poll(() => titles(guest)).toEqual(["FromGuest", "FromOwner"]);

  await page.getByRole("button", { name: "People", exact: true }).click();
  await expect(dialog.getByRole("list", { name: "People" })).toContainText(email);
  await dialog.getByRole("button", { name: "Remove guest-" }).click();
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(guest.getByText("You can't open this project any more")).toBeVisible();
  // The page would also look again when its stream reconnects, seconds later.
  expect(errors).toEqual([]);
  await guest.getByRole("button", { name: "All projects" }).click();
  await expect(guest.getByText("Make your first video")).toBeVisible();
  await guest.context().close();
});

test("a viewer sees every change and makes none, and can leave", async ({ page, browser }) => {
  await signUp(page);
  await newProject(page);
  await renameTo(page, "Coffee");
  const { guest } = await invite(page, browser, "Can view");
  await expect(guest.getByText("View only")).toBeVisible();
  await expect(guest.getByRole("button", { name: "Export" })).toBeHidden();
  await expect(guest.getByRole("region", { name: "Chat" })).toBeHidden();
  await expect(guest.getByLabel("Project name")).not.toBeEditable();

  await addTitle(page, "Seen");
  await expect.poll(() => titles(guest)).toEqual(["Seen"]);
  await addTitle(guest, "Refused");
  await expect(guest.getByText("You can only view this.").first()).toBeVisible();
  expect(await titles(guest)).toEqual(["Seen"]);
  expect(await savedTitles(page)).toEqual(["Seen"]);

  await page.keyboard.press("Escape");
  // It gives the focus back just after it has closed, which would close a comment opened before that.
  await expect(page.getByRole("button", { name: "People", exact: true })).toBeFocused();
  await page.keyboard.press("c");
  await page.getByRole("textbox", { name: /^New comment/ }).fill("Shorter");
  await page.getByRole("button", { name: "Add comment" }).last().click();
  await guest.getByRole("button", { name: /^Comment at .*Shorter/ }).click();
  const comments = guest.getByRole("dialog", { name: "Comments at" });
  await expect(comments.getByText("Shorter")).toBeVisible();
  await expect(comments.getByRole("button")).toHaveCount(0);
  await guest.keyboard.press("Escape");

  await guest.getByRole("button", { name: "All projects" }).click();
  await expect(guest.getByText("View only, ")).toBeVisible();
  await guest.getByRole("button", { name: "Options for Coffee" }).click();
  await expect(guest.getByRole("menuitem", { name: "Move to bin" })).toBeHidden();
  await guest.getByRole("menuitem", { name: "People" }).click();
  await guest.getByRole("button", { name: "Leave" }).click();
  await guest
    .getByRole("dialog", { name: "Leave this project?" })
    .getByText("Leave", { exact: true })
    .click();
  await expect(guest.getByRole("link", { name: "Coffee" })).toBeHidden();
  await guest.context().close();
});

test("a viewer moves through the video with the keys, and hears when a file is ready", async ({
  page,
  browser,
}) => {
  await signUp(page);
  await newProject(page);
  await renameTo(page, "Coffee");
  const { guest, dialog } = await invite(page, browser, "Can view");
  await dialog.getByRole("button", { name: "Close" }).click();
  await upload(page, media("film.mp4", "testsrc=s=320x240:r=30:d=2"));
  const film = page.getByRole("button", { name: /^Add .*film\.mp4 to the timeline$/ });
  await film.dblclick();
  const clip = guest.locator("[data-clip]").first();
  await expect(clip).toBeVisible();

  const playhead = guest.getByRole("slider", { name: "Playhead" });
  const at = async () => Number(await playhead.getAttribute("aria-valuenow"));
  await guest.locator("body").press("Home");
  expect(await at()).toBe(0);
  await guest.keyboard.press("ArrowRight");
  await expect.poll(at).toBeGreaterThan(0);
  await guest.keyboard.press("End");
  await expect.poll(at).toBeGreaterThan(1900);
  await guest.keyboard.press("Home");
  await expect.poll(at).toBe(0);
  await guest.keyboard.press("Space");
  await expect.poll(at).toBeGreaterThan(100);
  await clip.click();
  await guest.keyboard.press("Delete");
  await expect(clip).toBeVisible();

  // The list still has the file as it was before its preview was made. Only the news says more.
  await guest.route("**/api/assets?projectId=*", async (route) => {
    const response = await route.fetch();
    const list: { files: string[] }[] = await response.json();
    const early = { status: "processing", files: ["original", "thumb"] };
    await route.fulfill({ response, json: list.map((asset) => ({ ...asset, ...early })) });
  });
  await guest.reload();
  await expect(guest.getByText(/is getting ready/).first()).toBeVisible();
  const projectId = page.url().split("/").pop();
  const [asset] = await (await page.request.get(`/api/assets?projectId=${projectId}`)).json();
  const renamed = await page.request.patch(`/api/assets/${asset.id}`, {
    headers: { origin: new URL(page.url()).origin },
    data: { name: "ready.mp4" },
  });
  expect(renamed.ok()).toBe(true);
  await expect(guest.getByText(/is getting ready/)).toHaveCount(0);
  await guest.context().close();
});

test("a file that somebody else is uploading is left to them, and so is deleting it", async ({
  page,
  browser,
}) => {
  await signUp(page);
  await newProject(page);
  await renameTo(page, "Coffee");
  await upload(page, media("owners.wav", "sine=440:d=1"));
  const more = (on: Page) => on.getByRole("button", { name: /^More for .*owners\.wav$/ });
  await expect(more(page)).toBeVisible();
  const { guest, dialog } = await invite(page, browser, "Can edit");
  await dialog.getByRole("button", { name: "Close" }).click();

  await guest.getByRole("tab", { name: "Library" }).click();
  await more(guest).click();
  await expect(guest.getByRole("menuitem", { name: "Rename" })).toBeVisible();
  await expect(guest.getByRole("menuitem", { name: "Delete" })).toHaveCount(0);
  await guest.keyboard.press("Escape");

  const started = await guest.request.post("/api/assets", {
    headers: { origin: new URL(guest.url()).origin },
    data: {
      name: "guests.mp4",
      mime: "video/mp4",
      sizeBytes: 1_000_000,
      projectId: page.url().split("/").pop(),
    },
  });
  expect(started.ok()).toBe(true);
  await page.reload();
  await page.getByRole("tab", { name: "Library" }).click();
  await expect(page.getByText("Someone else is uploading this")).toBeVisible();
  await expect(page.getByText(/^Stopped at/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Cancel upload of guests.mp4" })).toHaveCount(0);
  await guest.context().close();
});

test("an invitation for another address says so", async ({ page, browser }) => {
  await signUp(page);
  await newProject(page);
  await renameTo(page, "Coffee");
  await page.getByRole("button", { name: "People", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "People in" });
  await dialog.getByLabel("Invite by email").fill("friend@example.com");
  await dialog.getByRole("button", { name: "Invite", exact: true }).click();
  const link = await dialog.getByLabel("invitation link", { exact: true }).inputValue();
  const other = await (await browser.newContext()).newPage();
  await signUp(other);
  await other.goto(link);
  await expect(other.getByText("This invitation is for friend@example.com.")).toBeVisible();
  await expect(other.getByRole("button", { name: "Join the project" })).toBeHidden();
  await dialog
    .getByRole("button", { name: "Cancel the invitation for friend@example.com" })
    .click();
  await expect(dialog.getByRole("list", { name: "Invitations" })).toBeHidden();
  await other.reload();
  await expect(other.getByText("This invitation has ended or was used already.")).toBeVisible();
  await other.context().close();
});
