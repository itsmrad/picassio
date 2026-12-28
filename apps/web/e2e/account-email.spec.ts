import { createHmac } from "node:crypto";
import { openMailbox } from "../../server/test/mailbox.ts";
import { startProcess } from "../../server/test/process.ts";
import { test as base, expect, type Page } from "./base.ts";
import { createAccount, landing, PASSWORD } from "./helpers.ts";
import { freePort } from "./server.ts";

/** Lets a test sign a link that is already too old. */
const SECRET = "only-for-browser-tests-0123456789abcdef";
/** A server of its own, because one that sends email lets nobody in before they open a link. */
const test = base.extend<object, { mailbox: Awaited<ReturnType<typeof openMailbox>>; url: string }>(
  {
    mailbox: [
      // biome-ignore lint/correctness/noEmptyPattern: the runner reads what it needs from here
      async ({}, use) => {
        const mailbox = await openMailbox();
        await use(mailbox);
        await mailbox.close();
      },
      { scope: "worker" },
    ],
    url: [
      async ({ mailbox }, use) => {
        // Known before it starts, because links and allowed pages follow its address.
        const port = await freePort();
        const url = `http://localhost:${port}`;
        const { close } = await startProcess({
          ...{ PORT: String(port), APP_URL: url },
          ...{
            SMTP_URL: mailbox.url,
            MAIL_FROM: "Picassio <hello@example.com>",
            AUTH_SECRET: SECRET,
          },
        });
        await use(url);
        close();
      },
      { scope: "worker", timeout: 130_000 },
    ],
    baseURL: ({ url }, use) => use(url),
  },
);
let mailbox: Awaited<ReturnType<typeof openMailbox>>;
test.beforeEach(({ mailbox: own }) => {
  mailbox = own;
});

const NEXT = "a very different one";
const linkFor = async (address: string, count: number) => {
  await expect.poll(() => mailbox.links(address).length).toBe(count);
  return mailbox.links(address)[count - 1]!;
};
/** Fills in the form for a new account. */
const signUp = async (page: Page, email = `mail-${crypto.randomUUID()}@example.com`) => {
  await page.goto("/sign-in?new");
  await createAccount(page, email);
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
  return email;
};
const signIn = async (page: Page, email: string, password: string) => {
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
};
const press = (page: Page) => page.getByRole("button", { name: "Confirm email address" }).click();
const askForReset = async (page: Page, email: string) => {
  await page.goto("/sign-in");
  await page.getByRole("link", { name: "Forgot password?" }).click();
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Send link" }).click();
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
};

test("a forgotten password is replaced, and other devices are signed out", async ({
  page,
  browser,
  url,
}) => {
  const email = await signUp(page);
  await page.goto(await linkFor(email, 1));
  await press(page);
  await page.getByRole("link", { name: "Sign in" }).click();
  await signIn(page, email, PASSWORD);
  await expect(page.getByRole("heading", { name: "Projects" })).toBeVisible();
  const elsewhere = await browser.newPage({ baseURL: url });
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
  await expect(landing(page)).toBeVisible();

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
  // Signing in before that says what may be missing.
  await page.getByRole("button", { name: "Back to sign in" }).click();
  await signIn(page, email, PASSWORD);
  await expect(page.getByText("New here? First open the link we emailed you.")).toBeVisible();
  const link = await linkFor(email, 1);
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const old = `${part({ alg: "HS256" })}.${part({ email, exp: 1_700_000_000 })}`;
  const signed = createHmac("sha256", SECRET).update(old).digest("base64url");
  await page.goto(link.replace(/token=.+/, `token=${old}.${signed}`));
  await press(page);
  await expect(page.getByRole("heading", { name: "This link has expired" })).toBeVisible();
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Send link" }).click();
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
  // Opened without a link, the page says what to do.
  await page.goto("/confirm-email");
  await expect(page.getByText("Open the link in the email we sent you")).toBeVisible();
  await page.goto(await linkFor(email, 2));
  await expect(page.getByRole("heading", { name: "Confirm your email" })).toBeVisible();
  await press(page);
  await expect(page.getByRole("heading", { name: "Your email is confirmed" })).toBeVisible();
  await page.getByRole("link", { name: "Sign in" }).click();
  await signIn(page, email, PASSWORD);
  await expect(page.getByRole("heading", { name: "Projects" })).toBeVisible();
});

test("a sentence from the landing page waits for the account that is confirmed in another tab", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await landing(page).getByRole("textbox").first().fill("A fox finds a friend.");
  await page.keyboard.press("Enter");
  const email = await createAccount(page, `mail-${crypto.randomUUID()}@example.com`);
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
  const other = await context.newPage();
  await other.goto(await linkFor(email, 1));
  await press(other);
  await other.getByRole("link", { name: "Sign in" }).click();
  await signIn(other, email, PASSWORD);
  await expect(other.getByRole("textbox", { name: "Message" })).toHaveValue(
    "A fox finds a friend.",
  );
});

test("an address that is taken looks like a new one, and its owner gets an email", async ({
  page,
}) => {
  const email = await signUp(page);
  await linkFor(email, 1);
  await signUp(page, email);
  await page.goto(await linkFor(email, 2));
  await expect(page.getByRole("heading", { name: "Forgot password?" })).toBeVisible();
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

  const say = page.getByText("This server cannot send email. Keep your password safe");
  const create = page.getByRole("button", { name: "Create an account" });
  await page.goto("/sign-in");
  await create.click();
  await expect(page.getByLabel("Password")).toBeVisible();
  await expect(say).toBeHidden();
  await page.route("**/api/setup", (route) =>
    route.fulfill({ json: { google: false, confirmFirst: false } }),
  );
  await page.reload();
  await create.click();
  await expect(say).toBeVisible();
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
  await page.goto("/sign-in?new&error=account_not_linked");
  await expect(
    page.getByText("This address has a password. Sign in with it, or reset it."),
  ).toBeVisible();
});

test("the email pages put the focus on what came of a press", async ({ page }) => {
  await page.goto("/forgot-password");
  await expect(page).toHaveTitle("Forgot password? - Picassio");
  await page.getByLabel("Email").fill("nobody@example.com");
  await page.keyboard.press("Enter");
  const answer = page.getByRole("heading", { name: "Check your email" });
  await expect(answer).toBeFocused();
  await expect(answer).toHaveCSS("outline-style", "none");

  await page.goto("/new-password?token=wrong");
  await page.getByLabel("New password").fill("a very different one");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "This link has expired" })).toBeFocused();
  await expect(page).toHaveTitle("This link has expired - Picassio");
});
