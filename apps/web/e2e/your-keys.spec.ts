import { basename } from "node:path";
import { tabKey } from "./helpers.ts";
import { expect, media, test, upload } from "./setup.ts";

const GOOD = "sk_made_up_for_this_test_9f3c";

test("a missing key leads to its place, is checked, works, and is never shown again", async ({
  page,
  project: _,
  context,
}) => {
  await page.getByRole("tab", { name: "Generate" }).click();
  await page.getByRole("radio", { name: "Voice" }).click();
  await page.getByRole("textbox", { name: "Prompt" }).fill("Pour slowly.");
  const panel = page.getByRole("form", { name: "Generate" });
  const [settings] = await Promise.all([
    context.waitForEvent("page"),
    panel.getByRole("link", { name: /^Settings/ }).click(),
  ]);
  await expect(settings).toHaveURL(/\/settings\/your-keys#elevenlabs$/);
  const key = settings.getByRole("textbox", { name: "Key", exact: true });
  await expect(key).toBeFocused();

  const answers: Promise<string>[] = [];
  settings.on("response", (response) => {
    if (response.url().includes("/api/")) answers.push(response.text().catch(() => ""));
  });
  await key.fill("two words");
  await key.press("Enter");
  await expect(settings.getByRole("alert")).toContainText("This does not look like a key.");
  await key.fill("sk_wrong_but_long_enough");
  await key.press("Enter");
  await expect(settings.getByRole("alert")).toContainText("ElevenLabs did not accept this key.");
  await expect(key).toBeFocused();
  await key.fill(GOOD);
  await key.press("Enter");
  const row = settings.getByRole("listitem").filter({ hasText: "ElevenLabs" });
  await expect(row).toContainText("Your key ends in 9f3c.");
  await expect(row.getByRole("status")).toContainText("99,000 characters left this month.");
  await expect(settings.getByRole("button", { name: /^Replace/ })).toBeFocused();

  // Neither the page, its memory of the server, nor the browser has it.
  expect(await settings.content()).not.toContain(GOOD);
  expect(
    await settings.evaluate(() => JSON.stringify([localStorage, sessionStorage])),
  ).not.toContain(GOOD);
  await settings.reload();
  await expect(row).toContainText("Your key ends in 9f3c.");
  expect((await Promise.all(answers)).join()).not.toContain(GOOD);

  // The panel sees it without a reload.
  await page.bringToFront();
  await page.evaluate(() =>
    document.dispatchEvent(new Event("visibilitychange", { bubbles: true })),
  );
  await expect(panel.getByRole("button", { name: /^Generate/ })).toBeEnabled();

  await settings.bringToFront();
  await settings.getByRole("button", { name: "Check the key for ElevenLabs" }).press("Enter");
  await expect(row.getByRole("status")).toContainText("This key works.");
  await settings.getByRole("button", { name: "Remove the key for ElevenLabs" }).press("Enter");
  await settings.getByRole("dialog").getByRole("button", { name: "Remove key" }).press("Enter");
  await expect(row.getByRole("status")).toHaveText("Key removed.");
  await expect(settings.getByRole("button", { name: "Add key for ElevenLabs" })).toBeFocused();
});

test("a problem with the address of an own service is shown there", async ({
  page,
  project: _,
}) => {
  await page.goto("/settings/your-keys#custom");
  const form = page.getByRole("form", { name: "Key for Your own service" });
  const address = form.getByRole("textbox", { name: "Address" });
  const names = form.getByRole("textbox", { name: "Model names" });
  await address.fill("https://localhost/v1");
  await form.getByRole("textbox", { name: "Key", exact: true }).fill("made-up");
  await names.fill("x".repeat(201));
  await names.press(tabKey(page));
  await page.keyboard.press("Enter");
  await expect(names).toHaveAccessibleDescription(/at most 200 letters/);
  await names.fill("local");
  await names.press(tabKey(page));
  await page.keyboard.press("Enter");
  await expect(address).toHaveAccessibleDescription(
    "Use an https address that is open to the internet.",
  );
  await expect(address).toBeFocused();
});

test("spending shows what was made, by company and project", async ({ page, project }) => {
  await page.goto("/settings/spending");
  await expect(page.getByText("Nothing was spent in this time")).toBeVisible();
  const { request } = page.context();
  const made = await request.post("/api/generate", {
    headers: { origin: new URL(page.url()).origin },
    data: { projectId: project.id, kind: "image", model: "fal/flux-schnell", prompt: "A cup" },
  });
  expect(made.ok(), await made.text()).toBe(true);
  await expect(async () => {
    await page.reload();
    const companies = page.getByRole("table", { name: "By company" });
    await expect(companies.getByRole("row", { name: /fal 1 call/ })).toBeVisible({ timeout: 1000 });
  }).toPass();
  // The picture, and the check that comes before it.
  const projects = page.getByRole("table", { name: "By project" });
  await expect(projects.getByRole("row", { name: /Test 2 calls under \$0\.01/ })).toBeVisible();
});

test("captions and the chat lead to the missing key too", async ({ page, project: _, context }) => {
  const opened = async (press: Promise<unknown>) => {
    const [settings] = await Promise.all([context.waitForEvent("page"), press]);
    const address = new URL(settings.url());
    await settings.close();
    return address.pathname + address.hash;
  };
  const talk = media("said.wav", "sine=220:d=2");
  await upload(page, talk);
  await page.getByRole("button", { name: `More for ${basename(talk)}` }).click();
  await page.getByRole("menuitem", { name: "Add as voice" }).click();
  await page.getByRole("tab", { name: "Captions" }).click();
  await page.getByRole("combobox", { name: "Spoken language" }).click();
  // English needs no key.
  await page.getByRole("option", { name: "French" }).click();
  const refused = page.getByRole("region", { name: "Files to write down" }).getByRole("alert");
  const settings = refused.getByRole("link", { name: /^Settings/ });
  expect(await opened(settings.click())).toBe("/settings/your-keys#elevenlabs");

  await page.getByRole("button", { name: /^Model:/ }).click();
  await page.getByRole("menuitemradio", { name: /GPT-6 Luna/ }).click();
  const chat = page.getByRole("region", { name: "Chat" });
  const open = chat.getByRole("link", { name: /^Settings/ });
  expect(await opened(open.click())).toBe("/settings/your-keys#openai");
  // Claude Code is linked here, so a message sent all the same points to it and not to a key.
  await page.getByRole("textbox", { name: "Message" }).fill("Cut the pauses");
  await page.keyboard.press("Enter");
  await expect(chat.getByRole("alert")).toContainText("Pick Claude Code instead.");
});
