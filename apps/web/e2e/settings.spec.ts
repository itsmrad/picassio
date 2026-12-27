import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, type Page, test } from "@playwright/test";
import { isFromPicassio } from "../../server/src/reference/verify-webhook.ts";
import { newProject, renameTo, signUp } from "./helpers.ts";

const callWith = (page: Page, key: string) =>
  fetch(new URL("/api/v1/projects", page.url()), { headers: { authorization: `Bearer ${key}` } });

test("an API key: make it with the keyboard, use it, see that it was used, revoke it", async ({
  page,
}) => {
  await signUp(page);
  await newProject(page);
  await renameTo(page, "Coffee");
  await page.goto("/settings/api-keys");
  await page.getByRole("button", { name: "Create a key" }).press("Enter");
  const form = page.getByRole("dialog", { name: "Create a key" });
  await expect(form.getByLabel("Name")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(form.getByRole("alert")).toContainText("Give it a name");

  await page.keyboard.type("Upload script");
  const limit = form.getByLabel("Most it may spend in a month");
  await expect(limit).toBeHidden();
  await form.getByLabel("Generate").press("Space");
  await limit.fill("ten");
  await limit.press("Enter");
  await expect(form.getByRole("alert")).toContainText("Write an amount");
  await limit.fill("2.50");
  await limit.press("Enter");

  const shown = page.getByRole("dialog", { name: "Copy your key now" });
  const key = await shown.getByLabel("key", { exact: true }).inputValue();
  expect(key).toMatch(/^pcs_live_/);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await shown.getByRole("button", { name: "Copy key" }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(key);
  // Escape must not throw away the only copy.
  await page.keyboard.press("Escape");
  await expect(shown).toBeVisible();
  await shown.getByRole("button", { name: "Done" }).click();

  const row = page.getByRole("list", { name: "API keys" }).getByRole("listitem");
  await expect(row).toContainText("Read, Edit, Generate");
  await expect(row).toContainText("$0.00 of $2.50 this month");
  await expect(row).toContainText("Never used");
  expect(await page.content()).not.toContain(key);

  expect((await (await callWith(page, key)).json())[0].name).toBe("Coffee");
  await page.reload();
  await expect(row).toContainText("Used just now");
  await row.getByRole("button", { name: "Revoke Upload script" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Revoke" }).click();
  await expect(page.getByText("No keys yet")).toBeVisible();
  expect((await callWith(page, key)).status).toBe(401);
});

test("a webhook: add it, get a signed test, repeat a failed one, pause, delete", async ({
  page,
}) => {
  const got: { headers: Headers; body: string }[] = [];
  let answer = 200;
  const receiver = createServer(async (request, response) => {
    let body = "";
    for await (const part of request) body += part;
    got.push({ headers: new Headers(request.headers as Record<string, string>), body });
    response.writeHead(answer).end();
  }).listen(0);
  try {
    await signUp(page);
    await page.goto("/settings/webhooks");
    await page.getByRole("button", { name: "Add a webhook" }).click();
    await page.getByLabel("Address").fill("example.com");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("alert")).toContainText("Write the whole address");
    await page
      .getByLabel("Address")
      .fill(`http://localhost:${(receiver.address() as AddressInfo).port}/news`);
    await page.keyboard.press("Enter");
    const shown = page.getByRole("dialog", { name: "Copy the secret now" });
    const secret = await shown.getByLabel("secret", { exact: true }).inputValue();
    await shown.getByRole("button", { name: "Done" }).click();

    const row = page.getByRole("list", { name: "Webhooks" });
    const messages = page.getByRole("list", { name: "Last messages" }).getByRole("listitem");
    await expect(row).toContainText("Nothing sent yet");
    await row.getByRole("button", { name: "Send a test" }).click();
    await expect(messages).toContainText("Received");
    await expect(row).toContainText("Received just now");
    expect(isFromPicassio(secret, got[0]!.headers, got[0]!.body)).toBe(true);

    answer = 500;
    await row.getByRole("button", { name: "Send a test" }).click();
    await expect(messages.first()).toContainText("Your server answered 500.");
    answer = 200;
    await messages.first().getByRole("button", { name: "Try again" }).click();
    await expect(messages.first()).toContainText("Received");
    expect(got).toHaveLength(3);

    await row.getByRole("button", { name: "Pause" }).click();
    await expect(row).toContainText("Paused.");
    await page.reload();
    await row.getByRole("button", { name: "Resume" }).click();
    await expect(row).toContainText("Received just now");

    await row.getByRole("button", { name: /^Delete/ }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
    await expect(page.getByText("No webhooks yet")).toBeVisible();
  } finally {
    receiver.close();
  }
});

// The server's part is on another branch, so this one answers for it.
test("connecting a program puts a new key in the line to paste", async ({ page }) => {
  await signUp(page);
  await page.route("**/api/connections", (route) =>
    route.fulfill({
      json: {
        url: "http://localhost/mcp",
        programs: [
          {
            id: "claude-code",
            name: "Claude Code",
            command: 'claude mcp add picassio --header "Authorization: Bearer YOUR_KEY"',
            after: "Then ask it to list your projects.",
          },
        ],
      },
    }),
  );
  await page.goto("/settings/connect");
  await page.getByRole("button", { name: "Connect Claude Code" }).click();
  const command = page.getByRole("dialog").getByLabel("command", { exact: true });
  await expect(command).toHaveValue(/Bearer pcs_live_[\w-]+"$/);
  const key = /pcs_live_[\w-]+/.exec(await command.inputValue())![0];
  expect((await callWith(page, key)).status).toBe(200);
  await page.getByRole("button", { name: "Done" }).click();
  await page.getByRole("link", { name: "API keys" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "Claude Code" })).toContainText(
    "Read, Edit",
  );
});
