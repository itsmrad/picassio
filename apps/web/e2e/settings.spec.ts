import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, type Page, test } from "@playwright/test";
import { isFromPicassio } from "../../server/src/reference/verify-webhook.ts";
import { newProject, renameTo, signUp } from "./helpers.ts";

const callWith = (page: Page, key: string) =>
  fetch(new URL("/api/v1/projects", page.url()), { headers: { authorization: `Bearer ${key}` } });

test("an API key: make it with the keyboard, use it, see that it was used, revoke it", async ({
  page,
  browserName,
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
  // The others have no such permissions, and ask the person at every read.
  const canReadClipboard = browserName === "chromium";
  if (canReadClipboard) {
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  }
  await shown.getByRole("button", { name: "Copy key" }).click();
  if (canReadClipboard) expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(key);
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
  const listRead = Promise.withResolvers<void>();
  const receiver = createServer(async (request, response) => {
    let body = "";
    for await (const part of request) body += part;
    got.push({ headers: new Headers(request.headers as Record<string, string>), body });
    await listRead.promise;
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
    // The news that it was received overtakes the first list, which still says "Sending".
    await page.route(
      "**/deliveries",
      async (route) => {
        const response = await route.fetch();
        listRead.resolve();
        await page.waitForTimeout(700);
        await route.fulfill({ response });
      },
      { times: 1 },
    );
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

test("connecting a program puts a new key in the line to paste", async ({ page }) => {
  await signUp(page);
  await page.goto("/settings/connect");
  await page.getByRole("button", { name: "Connect Claude Code" }).click();
  const command = page.getByRole("dialog").getByLabel("command", { exact: true });
  await expect(command).toHaveValue(/^claude mcp add .*Bearer pcs_live_[\w-]+"$/);
  const key = /pcs_live_[\w-]+/.exec(await command.inputValue())![0];
  const hello = await page.request.post("/mcp", {
    headers: { authorization: `Bearer ${key}`, accept: "application/json, text/event-stream" },
    data: {
      ...{ jsonrpc: "2.0", id: 1, method: "initialize" },
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "test", version: "1" },
      },
    },
  });
  expect(await hello.text()).toContain("serverInfo");
  await page.getByRole("button", { name: "Done" }).click();
  await page.getByRole("link", { name: "API keys" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "Claude Code" })).toContainText(
    "Read, Edit",
  );
});

test("a token for Claude Code: refused, saved, checked, never shown again, removed", async ({
  page,
}) => {
  const good = "sk-ant-oat01-made-up-for-this-test-0123456789-Q7xZ";
  await signUp(page);
  await page.goto("/settings/connect");
  await page.getByRole("button", { name: "Add token" }).press("Enter");
  const form = page.getByRole("form", { name: "Token for Claude Code" });
  const field = form.getByRole("textbox", { name: "Token" });
  await expect(field).toBeFocused();
  await field.press("Enter");
  await expect(form.getByRole("alert")).toContainText("Paste the token here.");
  await field.fill("sk-ant-oat01-refused-0123456789-0123456789");
  await field.press("Enter");
  await expect(form.getByRole("alert")).toContainText("Claude Code did not accept your token.");
  await expect(field).toBeFocused();
  await field.fill(good);
  await field.press("Enter");
  await expect(page.getByText("Your token ends in Q7xZ.")).toBeVisible();
  await expect(page.getByText("Token checked and saved.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Replace" })).toBeFocused();
  expect(await page.content()).not.toContain(good);
  await page.reload();
  await page.getByRole("button", { name: "Check the token" }).click();
  await expect(page.getByText("Your token works.")).toBeVisible();
  await expect(page.getByText("5 hours: 75% left")).toBeVisible();
  await expect(page.getByRole("progressbar", { name: "Week, left" })).toBeVisible();
  await page.getByRole("button", { name: "Remove the token" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Remove token" }).click();
  await expect(page.getByText("Token removed.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Add token" })).toBeFocused();
});

test("on a phone, the open settings page is in view in the list", async ({ page }) => {
  await signUp(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/settings/connect");
  const list = page.getByRole("navigation", { name: "Settings" });
  await expect(list.getByRole("link", { name: "Claude Code and Codex" })).toBeInViewport({
    ratio: 1,
  });
  await page.goto("/settings/api-keys");
  await page.getByRole("main").getByRole("link", { name: "Your keys" }).last().click();
  await expect(page.getByRole("heading", { name: "Your keys" })).toBeVisible();
  await expect(list.getByRole("link", { name: "Your keys" })).toBeInViewport({ ratio: 1 });
});

test("in the chat, a model of Claude Code is chosen, and what is left of the plan shows", async ({
  page,
}, info) => {
  await signUp(page);
  const made = await page.request.post("/api/projects", { data: { name: "Talk" } });
  await page.goto(`/project/${(await made.json()).id}`);
  await page.getByRole("button", { name: /^Model:/ }).click();
  await page.getByRole("menuitemradio", { name: /^Claude Code: Opus/ }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("menu.png") });
  await page.getByRole("menuitemradio", { name: /^Claude Code: Opus/ }).click();
  await expect(page.getByText("shows after the next answer")).toBeVisible();
  const message = page.getByRole("textbox", { name: "Message" });
  await message.fill('PLAN[{"used":0.38},{"say":"Hello."}]');
  await message.press("Enter");
  await expect(page.getByText("5 hours: 62% left")).toBeVisible();
  await expect(page.getByText("Week: 60% left")).toBeVisible();
  await page.screenshot({ path: info.outputPath("left.png") });
});

test("a chat stays with its AI when that cannot answer, and changes only by hand", async ({
  page,
}, info) => {
  await signUp(page);
  const made = await page.request.post("/api/projects", { data: { name: "Talk" } });
  await page.goto(`/project/${(await made.json()).id}`);
  await expect(page.getByText("Claude Code answers in this chat.")).toBeVisible();
  const model = page.getByRole("button", { name: /^Model:/ });
  const message = page.getByRole("textbox", { name: "Message" });
  const ask = async () => {
    const sent = page.waitForRequest(/\/messages$/);
    await message.fill("PLAN[]");
    await message.press("Enter");
    return (await sent).postDataJSON().model;
  };
  const answers = page.locator("article:not([data-status=queued]):not([data-status=running])");
  expect(await ask()).toBe("local/claude-code");
  await expect(answers).toHaveCount(1);

  const why = "Claude Code is not signed in. Open it in a terminal and sign in.";
  await page.route("**/api/chats/models", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    const models = body.models.map((m: { id: string }) =>
      m.id.startsWith("local/claude-code") ? { ...m, unavailable: why } : m,
    );
    await route.fulfill({ response, json: { ...body, default: "local/codex", models } });
  });
  await page.reload();
  await expect(model).toHaveAccessibleName("Model: Claude Code");
  const note = page.getByRole("status").filter({ hasText: "This model cannot answer now." });
  await expect(note).toContainText(`${why} Or pick another one below.`);
  await page.screenshot({ path: info.outputPath("stays.png") });
  expect(await ask()).toBe("local/claude-code");
  await expect(answers).toHaveCount(2);

  // "Try again" is there after an answer that failed.
  await message.fill('PLAN[{"fails":"It broke."}]');
  await message.press("Enter");
  const again = page.waitForResponse(/\/retry$/);
  await page.getByRole("button", { name: "Try again" }).click();
  expect((await again).request().postDataJSON().model).toBe("local/claude-code");
  // Loaded again, the page knows for sure when that answer has ended.
  await page.reload();
  await expect(answers).toHaveCount(3);

  await model.click();
  await page.getByRole("menuitemradio", { name: /^Codex/ }).click();
  await expect(note).toHaveCount(0);
  expect(await ask()).toBe("local/codex");
  await expect(answers).toHaveCount(4);
  await page.reload();
  await expect(model).toHaveAccessibleName("Model: Codex");

  // A new chat begins with what the person chose last, and says so.
  await page.getByRole("button", { name: "New chat" }).click();
  await expect(page.getByText("Codex answers in this chat.")).toBeVisible();
});

test("inside a plan the chat says what it waits for, and goes on by itself", async ({ page }) => {
  await signUp(page);
  const made = await page.request.post("/api/projects", { data: { name: "Talk" } });
  await page.goto(`/project/${(await made.json()).id}`);
  await page.getByRole("button", { name: /^Model:/ }).click();
  await page.getByRole("menuitemradio", { name: /^Claude Code: Opus/ }).click();
  const message = page.getByRole("textbox", { name: "Message" });
  const ask = async (plan: object[]) => {
    await message.fill(`PLAN${JSON.stringify(plan)}`);
    await message.press("Enter");
  };
  const lines = [{ label: "Story", text: "A toy car looks for its wheel." }];
  const make = [{ kind: "video", count: 4, seconds: 5 }];
  await ask([{ tool: "show_plan", input: { lines, make } }]);
  await page.getByRole("button", { name: /^Yes, make it/ }).click();
  await expect(page.getByText("You agreed to this.")).toBeVisible();
  await expect(page.locator("article[data-status=done]")).toHaveCount(2);

  const clip = (prompt: string) => ({
    ...{ tool: "generate_media", input: { kind: "video", name: "Shot", seconds: 5, prompt } },
  });
  await ask([clip("a car"), clip("a wheel")]);
  await expect(page.getByText("The files are ready, so I go on.")).toBeVisible({ timeout: 20_000 });

  await ask([clip("a slow car"), clip("a slow wheel")]);
  await expect(
    page.getByText("2 clips are being made. I go on by myself when all are ready."),
  ).toBeVisible();
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(page.getByText("I go on by myself")).toHaveCount(0);
  await page.reload();
  await expect(page.getByText("The files are ready, so I go on.")).toBeVisible();
  await expect(page.getByText("I go on by myself")).toHaveCount(0);
});
