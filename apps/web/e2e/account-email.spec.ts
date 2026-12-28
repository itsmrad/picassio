import { createHmac } from "node:crypto";
import { openMailbox } from "../../server/test/mailbox.ts";
import { expect, type Page, test } from "./base.ts";
import { PASSWORD, signUp } from "./helpers.ts";
import { E2E_SECRET } from "./server.ts";

let mailbox: Awaited<ReturnType<typeof openMailbox>>;
test.beforeAll(async () => {
  mailbox = await openMailbox(Number(process.env.E2E_MAIL_PORT));
});
test.afterAll(() => mailbox.close());

const NEXT = "a very different one";
const linkFor = async (address: string, count: number) => {
  await expect.poll(() => mailbox.links(address).length).toBe(count);
  return mailbox.links(address)[count - 1]!;
};
const askForReset = async (page: Page, email: string) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Forgot password?" }).click();
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Send link" }).click();
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
};

test("a forgotten password is replaced, and other devices are signed out", async ({
  page,
  browser,
}) => {
  const email = await signUp(page);
  const elsewhere = await browser.newPage();
  await askForReset(elsewhere, email);
  const link = await linkFor(email, 2);
  await elsewhere.goto(link);
  await elsewhere.getByLabel("New password").fill("short");
  await elsewhere.getByRole("button", { name: "Change password" }).click();
  await expect(elsewhere.getByText("Use at least 10 characters.")).toBeVisible();
  await elsewhere.getByLabel("New password").fill(NEXT);
  await elsewhere.getByRole("button", { name: "Change password" }).click();
  await expect(elsewhere.getByRole("heading", { name: "Password changed" })).toBeVisible();
  await expect(elsewhere.getByText("Your API keys stopped working too.")).toBeVisible();
  await expect(elsewhere.getByText("Your webhooks are paused.")).toBeVisible();
  const keys = elsewhere.getByRole("link", { name: "check your keys" });
  await expect(keys).toHaveAttribute("href", "/settings/your-keys");

  await page.reload();
  await expect(page.getByRole("heading", { name: "Sign in to Picassio" })).toBeVisible();

  await elsewhere.getByRole("link", { name: "Sign in" }).click();
  await elsewhere.getByLabel("Email").fill(email);
  await elsewhere.getByLabel("Password").fill(PASSWORD);
  await elsewhere.getByRole("button", { name: "Sign in" }).click();
  await expect(elsewhere.getByText("Email or password is wrong.")).toBeVisible();
  await elsewhere.getByLabel("Password").fill(NEXT);
  await elsewhere.getByRole("button", { name: "Sign in" }).click();
  await expect(elsewhere.getByRole("heading", { name: "Projects" })).toBeVisible();

  // The same link again.
  await page.goto(link);
  await expect(page.getByRole("heading", { name: "This link has expired" })).toBeVisible();
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Send link" }).click();
  await page.goto(await linkFor(email, 3));
  await expect(page.getByRole("heading", { name: "Choose a new password" })).toBeVisible();
  await elsewhere.close();
});

test("a reset that fails says that the password may have changed", async ({ page }) => {
  await page.route("**/api/auth/reset-password", (route) => route.fulfill({ status: 500 }));
  await page.goto("/new-password?token=any");
  await page.getByLabel("New password").fill(NEXT);
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByText("Your password may already have changed.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Sign in" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Send link" })).toBeVisible();
});

test("an address without an account gets the same answer and no email", async ({ page }) => {
  await askForReset(page, "nobody@example.com");
  await expect(page.getByText("If nobody@example.com has an account")).toBeVisible();
  expect(mailbox.links("nobody@example.com")).toEqual([]);
});

test("a new account confirms its address, also after the first link has expired", async ({
  page,
}) => {
  const email = await signUp(page);
  const link = await linkFor(email, 1);
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const old = `${part({ alg: "HS256" })}.${part({ email, exp: 1_700_000_000 })}`;
  const signed = createHmac("sha256", E2E_SECRET).update(old).digest("base64url");
  const press = () => page.getByRole("button", { name: "Confirm email address" }).click();
  await page.goto(link.replace(/token=.+/, `token=${old}.${signed}`));
  await press();
  await expect(page.getByRole("heading", { name: "This link has expired" })).toBeVisible();
  await expect(page.getByLabel("Email")).toHaveValue(email);
  await page.getByRole("button", { name: "Send link" }).click();
  // Opened without a link, the page says what to do.
  await page.goto("/confirm-email");
  await expect(page.getByText("Open the link in the email we sent you")).toBeVisible();
  await page.goto(await linkFor(email, 2));
  await expect(page.getByRole("heading", { name: "Confirm your email" })).toBeVisible();
  await press();
  await expect(page.getByRole("heading", { name: "Your email is confirmed" })).toBeVisible();
  await page.getByRole("link", { name: "Continue to Picassio" }).click();
  await expect(page.getByRole("heading", { name: "Projects" })).toBeVisible();
});

test("the pages say when the server cannot send email", async ({ page }) => {
  let links = "nowhere";
  await page.route("**/api/auth/mail", (route) => route.fulfill({ json: { links } }));
  await page.goto("/forgot-password");
  await expect(page.getByText("This server cannot send email. Ask the person")).toBeVisible();
  await expect(page.getByLabel("Email")).toBeHidden();
  links = "log";
  await page.reload();
  await page.getByLabel("Email").fill("someone@example.com");
  await expect(page.getByText("The link goes to its log.")).toBeVisible();
  await page.getByRole("button", { name: "Send link" }).click();
  await expect(page.getByText("the link is in the server's log")).toBeVisible();
});

test("no connection is said, and the address stays", async ({ page }) => {
  await page.goto("/forgot-password");
  await page.route("**/request-password-reset", (route) => route.abort());
  await page.getByLabel("Email").fill("someone@example.com");
  await page.getByRole("button", { name: "Send link" }).click();
  await expect(page.getByText("Can't reach the server")).toBeVisible();
  await expect(page.getByLabel("Email")).toHaveValue("someone@example.com");
});

test("someone Google sent back is told to use the password", async ({ page }) => {
  await page.goto("/?error=account_not_linked");
  await expect(
    page.getByText("This address has a password. Sign in with it, or reset it."),
  ).toBeVisible();
});
