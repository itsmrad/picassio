import { expect, test } from "./base.ts";
import { landing, newProject, PASSWORD, signUp } from "./helpers.ts";

test("a person deletes their account, after reading what goes and giving the password", async ({
  page,
}, info) => {
  const email = await signUp(page);
  await newProject(page);
  const waiting = "picassio.chat.queue.cht_1";
  await page.evaluate((key) => localStorage.setItem(key, "[]"), waiting);
  await page.goto("/settings/account");
  await page.getByRole("button", { name: "Delete account" }).click();
  const dialog = page.getByRole("dialog", { name: "Delete your account?" });
  await expect(dialog).toContainText(email);
  await expect(dialog.getByRole("list", { name: "What is deleted" })).toContainText("1 project");
  await page.screenshot({ path: info.outputPath("dialog.png") });
  await dialog.getByRole("button", { name: "Delete everything" }).click();
  await expect(dialog.getByText("Enter your password.")).toBeVisible();
  await dialog.getByLabel("Your password").fill("not my password");
  await page.keyboard.press("Enter");
  await expect(dialog.getByText("This is not your password.")).toBeVisible();
  await page.setViewportSize({ width: 360, height: 640 });
  await page.screenshot({ path: info.outputPath("phone.png") });
  await dialog.getByLabel("Your password").fill(PASSWORD);
  await page.keyboard.press("Enter");
  await expect(landing(page)).toBeVisible();
  await expect(page).toHaveURL("/");
  await expect(page.getByText("Your account is deleted.", { exact: true })).toBeVisible();

  expect(await page.evaluate((key) => localStorage.getItem(key), waiting)).toBeNull();

  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Email or password is wrong.")).toBeVisible();
  // The address is free again, and the new account is empty.
  await signUp(page, email);
  await expect(page.getByText("Untitled project")).toBeHidden();
});

// No test can sign in with Google, so the server's two answers are stand-ins here. The server's own
// check is in delete-account.test.ts.
test("a person without a password types their email address", async ({ page }, info) => {
  const email = await signUp(page);
  await page.route("**/api/account", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ json: { ...(await response.json()), proof: "email" } });
  });
  const sent: string[] = [];
  await page.route("**/api/account/delete", (route) => {
    const typed = route.request().postDataJSON().email;
    sent.push(typed);
    if (typed === email) return route.fulfill({ json: { ok: true } });
    const error = { code: "wrong_email", message: "This is not your email address." };
    return route.fulfill({ status: 403, json: { error } });
  });
  await page.goto("/settings/account");
  await page.getByRole("button", { name: "Delete account" }).click();
  const dialog = page.getByRole("dialog", { name: "Delete your account?" });
  const field = dialog.getByLabel("Your email address");
  await expect(field).toHaveValue("");
  await page.screenshot({ path: info.outputPath("dialog.png") });
  await dialog.getByRole("button", { name: "Delete everything" }).click();
  await expect(dialog.getByText("Enter your email address.")).toBeVisible();
  expect(sent).toEqual([]);
  await field.fill("somebody@example.com");
  await page.keyboard.press("Enter");
  await expect(dialog.getByText("This is not your email address.")).toBeVisible();
  await page.setViewportSize({ width: 360, height: 640 });
  await page.screenshot({ path: info.outputPath("phone.png") });
  await field.fill(email);
  await page.keyboard.press("Enter");
  await expect(page.getByText("Your account is deleted.", { exact: true })).toBeVisible();
  expect(sent).toEqual(["somebody@example.com", email]);
  // What is deleted may be asked for once more while the test ends.
  await page.unrouteAll({ behavior: "ignoreErrors" });
});
