import { expect, type Page, test } from "./base.ts";

let projectId: string;
test.beforeEach(async ({ page, baseURL }) => {
  const headers = { origin: baseURL! };
  await page.request.post("/api/auth/sign-up/email", {
    headers,
    data: {
      name: "Ana",
      email: `ana-${crypto.randomUUID()}@example.com`,
      password: "correct horse battery",
    },
  });
  projectId = (await (await page.request.post("/test/project", { headers })).json()).id;
  await page.goto(`/project/${projectId}`);
});

const message = (page: Page) => page.getByRole("textbox", { name: "Message" });
const say = async (page: Page, text: string) => {
  await message(page).fill(text);
  await message(page).press("Enter");
};
const turn = (page: Page, status: string) => page.locator(`article[data-status=${status}]`);
/** How long the saved video is, in seconds. */
const seconds = async (page: Page) => {
  const { doc } = await (await page.request.get(`/api/projects/${projectId}`)).json();
  const clips = doc.tracks.flatMap((t: { clips: object[] }) => t.clips);
  return (
    Math.max(
      ...clips.map((c: { startMs: number; durationMs: number }) => c.startMs + c.durationMs),
    ) / 1000
  );
};

test("a request edits the project, and one click undoes the whole turn", async ({ page }) => {
  await say(page, "Please polish the opening");
  const done = turn(page, "done");
  await expect(done.getByText("The opening is tighter")).toBeVisible();
  await expect(done.getByRole("heading", { name: "3 changes" })).toBeVisible();
  expect(await seconds(page)).toBe(23.5);

  await done.getByRole("button", { name: "Undo this turn" }).click();
  await expect(done.getByRole("heading", { name: "3 changes, undone" })).toBeVisible();
  expect(await seconds(page)).toBe(24);
});

test("a reload in the middle of an answer picks it up where it is", async ({ page }) => {
  await say(page, "Explain it slowly");
  await expect(turn(page, "running").getByText("One moment.")).toBeVisible();
  await page.reload();
  const running = turn(page, "running");
  await expect(running.getByText("One moment.")).toBeVisible();
  const length = async () => (await running.innerText()).length;
  const before = await length();
  await expect.poll(length).toBeGreaterThan(before + 20);
  await expect(running.getByText("Explain it slowly")).toHaveCount(1);
});

test("stop ends the answer, and what waited is sent when asked", async ({ page }) => {
  await say(page, "Explain it slowly");
  await expect(turn(page, "running")).toBeVisible();
  await say(page, "Remove the first two seconds");
  await expect(page.getByRole("region", { name: "Next" })).toContainText("first two seconds");
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(turn(page, "stopped").getByText("Stopped.")).toBeVisible();
  expect(await seconds(page)).toBe(24);

  await page.getByRole("button", { name: "Send now" }).click();
  await expect(turn(page, "done").getByText("The video now starts at")).toBeVisible();
  expect(await seconds(page)).toBe(22);
});

test("a suggestion changes nothing until it is applied", async ({ page }) => {
  await page.getByRole("button", { name: /^How to work/ }).click();
  await page.getByRole("menuitemradio", { name: /Suggest/ }).click();
  await page.getByRole("button", { name: /^Attach/ }).click();
  await page.getByRole("button", { name: "Intro.mp4", exact: true }).click();
  await say(page, "Remove the first two seconds");
  await expect(page.getByRole("heading", { name: "1 change suggested" })).toBeVisible();
  await expect(page.getByRole("article").getByText("Intro.mp4")).toBeVisible();
  expect(await seconds(page)).toBe(24);
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByRole("button", { name: "Undo this turn" })).toBeVisible();
  expect(await seconds(page)).toBe(22);
});

test("a message sent again undoes what it did first", async ({ page }) => {
  await say(page, "Remove the first two seconds");
  await expect(page.getByRole("button", { name: "Undo this turn" })).toBeVisible();
  await page.getByRole("button", { name: "Edit and send again" }).click();
  await page.getByRole("textbox", { name: "Edit your message" }).fill("Please polish the opening");
  await page.getByRole("button", { name: "Send again" }).click();
  await expect(page.getByText("The opening is tighter")).toBeVisible();
  expect(await seconds(page)).toBe(23.5);
});

test("a refused key says so, with the way to Settings next to it", async ({ page }) => {
  await say(page, "Use the broken key");
  const failed = turn(page, "failed");
  await expect(failed.getByText("did not accept the key")).toBeVisible();
  await expect(failed.getByRole("button", { name: "Open Settings" })).toBeVisible();
  await expect(failed.getByRole("button", { name: "Try again" })).toBeVisible();
});

test("what cannot be made says why under its step, and leads to the right key", async ({
  page,
}) => {
  await say(page, "Make a clip of a toy car");
  const done = turn(page, "done");
  await expect(done.getByText("Nothing here can make video clips yet.")).toBeVisible();
  const links = done.getByRole("link", { name: "Settings" });
  // One under the step, and one in the answer, which names no other site.
  await expect(links).toHaveCount(2);
  for (const link of await links.all())
    await expect(link).toHaveAttribute("href", "/settings/your-keys#fal");
  await expect(done.getByText("(localhost")).toHaveCount(0);
});

test("a plan shows its price, and one press agrees to it", async ({ page, baseURL }) => {
  await page.request.put("/api/providers/elevenlabs/key", {
    headers: { origin: baseURL! },
    data: { key: "a-key-that-is-long-enough" },
  });
  await say(page, "Make me a whole video");
  const card = page.getByRole("region", { name: "Plan" });
  await expect(card).toContainText("My wheel left without me.");
  await expect(card).toContainText(/4 voices of 60 s, with .*\$/);
  await expect(card).toContainText("Not possible now. Nothing here can make video clips yet.");
  await expect(card.getByRole("link", { name: "Settings" })).toBeVisible();
  const yes = card.getByRole("button", { name: /^Yes, make it, up to \$\d+\.\d\d$/ });
  await expect(card).toContainText(/About \$\d\.\d\d, never more than \$\d+\.\d\d\./);
  await yes.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("I start with the first shot.")).toBeVisible();
  await expect(card).toContainText("You agreed to this.");
  await expect(card.getByRole("button")).toHaveCount(0);
  await page.reload();
  await expect(card).toContainText("You agreed to this.");
});

test("a model that cannot answer says why before it is chosen, and after", async ({ page }) => {
  const model = page.getByRole("button", { name: /^Model:/ });
  // The usual model has a key here, so nothing is in the way.
  await expect(page.getByText("This model cannot answer now.")).toHaveCount(0);
  await model.press("Enter");
  const row = page.getByRole("menuitemradio").filter({ hasText: "for OpenAI" }).first();
  await expect(row).toContainText("Not ready. Add a key for OpenAI in Settings.");
  await row.press("Enter");
  const note = page.getByRole("status").filter({ hasText: "This model cannot answer now." });
  await expect(note.getByRole("link", { name: "Settings" })).toHaveAttribute(
    "href",
    "/settings/your-keys#openai",
  );
});

test("without a key for the usual model, one that can answer is picked", async ({ page }) => {
  await page.route("**/api/chats/models", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    const models = body.models.map((m: { id: string }) => ({
      ...m,
      unavailable: m.id.startsWith("openai/") ? null : "Add a key for Anthropic in Settings.",
    }));
    await route.fulfill({ response, json: { ...body, models } });
  });
  await page.reload();
  await expect(page.getByRole("button", { name: /^Model: .*GPT/ })).toBeVisible();
});

test("when nobody can answer, the way is to link Claude, not to buy a key", async ({ page }) => {
  let claude = {
    unavailable: "Claude Code is not signed in.",
    command: "claude auth login" as string | null,
  };
  await page.route("**/api/chats/models", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    const models = body.models.map((m: object) => ({
      ...m,
      unavailable: "Add a key for Anthropic in Settings.",
    }));
    const own = {
      ...models[0],
      id: "local/claude-code",
      label: "Claude Code",
      tier: "own",
      ...claude,
    };
    await route.fulfill({ response, json: { ...body, models: [...models, own], hint: null } });
  });
  await page.reload();
  const link = page.getByRole("button", { name: "Link your Claude" });
  await expect(page.getByText("on the plan you already pay for")).toBeVisible();
  await expect(page.getByText("Add a key")).toHaveCount(0);
  const [settings] = await Promise.all([page.waitForEvent("popup"), link.click()]);
  await expect(settings).toHaveURL(/\/settings\/connect$/);
  await settings.close();

  // It is linked, and only has to wait.
  claude = { unavailable: "Your Claude Code subscription allows no more for now.", command: null };
  await page.reload();
  await expect(page.getByText("This model cannot answer now.")).toBeVisible();
  await expect(link).toHaveCount(0);
});

test("a model kept from before gives way when its key is gone", async ({ page }) => {
  const [kept] = (await (await page.request.get("/api/chats/models")).json()).models.filter(
    (m: { id: string }) => m.id.startsWith("openai/"),
  );
  await page.evaluate((id) => localStorage.setItem("picassio.chat.model", id), kept.id);
  await page.reload();
  await expect(page.getByRole("button", { name: /^Model: .*Haiku/ })).toBeVisible();
  await expect(page.getByText("This model cannot answer now.")).toHaveCount(0);
});

const SEND = "**/api/chats/*/messages";
const refuse = {
  status: 402,
  json: { error: { code: "limit", message: "Your limit is used up." } },
};
const asked = async (page: Page) => {
  const [chat] = await (await page.request.get(`/api/chats?projectId=${projectId}`)).json();
  const { messages } = await (await page.request.get(`/api/chats/${chat.id}`)).json();
  return messages
    .filter((m: { role: string }) => m.role === "user")
    .map((m: { parts: { text: string }[] }) => m.parts[0]!.text);
};

test("two tabs keep each other's waiting messages, and send each once", async ({
  page,
  context,
}) => {
  // Long enough to open the second tab and write in both before it ends.
  await say(page, "Explain it slowly");
  await expect(turn(page, "running")).toBeVisible();
  const other = await context.newPage();
  await other.goto(`/project/${projectId}`);
  await expect(turn(other, "running")).toBeVisible();
  await say(page, "This is from the first tab");
  await say(other, "This is from the second tab");
  for (const tab of [page, other]) {
    await expect(turn(tab, "done")).toHaveCount(3, { timeout: 20_000 });
  }
  await expect(page.getByRole("region", { name: "Next" })).toHaveCount(0);
  expect(await asked(page)).toEqual([
    "Explain it slowly",
    "This is from the first tab",
    "This is from the second tab",
  ]);
});

test("a message is sent once when the reply to it is lost", async ({ page }) => {
  await say(page, "Answer briefly");
  await expect(turn(page, "done")).toHaveCount(1);
  let lost = 0;
  await page.route(SEND, async (route) => {
    await route.fetch();
    lost++;
    await route.abort();
  });
  await say(page, "Remove the first two seconds");
  // The chat shows it, so it is no longer in the box.
  await expect(turn(page, "done")).toHaveCount(2);
  await expect(message(page)).toHaveValue("");
  expect(lost).toBe(1);
  await page.unroute(SEND);
  await message(page).press("Enter");
  expect(await asked(page)).toEqual(["Answer briefly", "Remove the first two seconds"]);
  expect(await seconds(page)).toBe(22);
});

/** The server gets what is sent, and the page hears nothing back. */
const cutOff = async (page: Page) => {
  await page.route("**/api/events*", (route) => route.abort());
  await page.reload();
  await expect(turn(page, "done")).toHaveCount(1);
  await page.route(SEND, async (route) => {
    await route.fetch();
    await route.abort();
  });
};

test("after a cut connection and a reload, the same words are not sent twice", async ({ page }) => {
  await say(page, "Answer briefly");
  await expect(turn(page, "done")).toHaveCount(1);
  await cutOff(page);
  await say(page, "Remove the first two seconds");
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(message(page)).toHaveValue("Remove the first two seconds");
  await page.unrouteAll();
  await page.reload();
  await expect(turn(page, "done")).toHaveCount(2);
  await expect(message(page)).toHaveValue("");
  await message(page).press("Enter");
  expect(await asked(page)).toEqual(["Answer briefly", "Remove the first two seconds"]);
});

test("sending again closes its box when the message turns out to be sent", async ({ page }) => {
  await say(page, "Answer briefly");
  await expect(turn(page, "done")).toHaveCount(1);
  await cutOff(page);
  await page.getByRole("button", { name: "Edit and send again" }).click();
  const field = page.getByRole("textbox", { name: "Edit your message" });
  await field.fill("Remove the first two seconds");
  await page.getByRole("button", { name: "Send again" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(field).toHaveValue("Remove the first two seconds");
  // The page tries the connection again by itself.
  await page.unrouteAll();
  await expect(turn(page, "done")).toHaveCount(2);
  await expect(field).toHaveCount(0);
  expect(await asked(page)).toEqual(["Answer briefly", "Remove the first two seconds"]);
});

test("a refused first message stays in the box, also after a reload", async ({ page }) => {
  await page.route(SEND, (route) => route.fulfill(refuse));
  await say(page, "Please polish the opening");
  await expect(page.getByRole("alert")).toContainText("Your limit is used up.");
  await expect(message(page)).toHaveValue("Please polish the opening");
  await page.reload();
  await expect(message(page)).toHaveValue("Please polish the opening");
});

test("words written while a message is on its way are kept", async ({ page }) => {
  await page.route(SEND, async (route) => {
    await new Promise((done) => setTimeout(done, 700));
    await route.continue();
  });
  await say(page, "Answer briefly");
  await message(page).pressSequentially(" and louder");
  await expect(turn(page, "done")).toHaveCount(1);
  await expect(message(page)).toHaveValue("and louder");
});

test("sending again stops when the edits cannot be undone or the message is refused", async ({
  page,
}) => {
  await say(page, "Remove the first two seconds");
  await expect(page.getByRole("button", { name: "Undo this turn" })).toBeVisible();
  const field = page.getByRole("textbox", { name: "Edit your message" });
  const again = page.getByRole("button", { name: "Send again" });
  await page.getByRole("button", { name: "Edit and send again" }).click();
  await field.fill("Please polish the opening");

  const undo = `**/api/projects/${projectId}/undo`;
  const inTheWay = { code: "undo_blocked", message: "Later edits are in the way." };
  await page.route(undo, (route) => route.fulfill({ status: 409, json: { error: inTheWay } }));
  await again.click();
  const why = "Later edits are in the way. Undo those first.";
  await expect(page.getByText(why, { exact: true })).toBeVisible();
  await expect(field).toHaveValue("Please polish the opening");
  expect(await asked(page)).toHaveLength(1);
  await page.unroute(undo);

  await page.route(SEND, (route) => route.fulfill(refuse));
  await again.click();
  await expect(page.getByRole("alert")).toContainText("Your limit is used up.");
  await expect(field).toHaveValue("Please polish the opening");
  await page.unroute(SEND);

  await again.click();
  await expect(page.getByText("The opening is tighter")).toBeVisible();
  await expect(field).toHaveCount(0);
  expect(await seconds(page)).toBe(23.5);
});

test("Ctrl+. stops the answer from the message box", async ({ page }) => {
  await say(page, "Explain it slowly");
  await expect(turn(page, "running")).toBeVisible();
  await message(page).press("ControlOrMeta+.");
  await expect(turn(page, "stopped")).toBeVisible();
});

test("a chat is deleted only after a question", async ({ page }) => {
  await say(page, "Answer briefly");
  await expect(turn(page, "done")).toHaveCount(1);
  const remove = async () => {
    await page.getByRole("button", { name: "Past chats" }).click();
    await page.getByRole("menuitem", { name: "Delete this chat" }).click();
  };
  await remove();
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  await expect(turn(page, "done")).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Past chats" })).toBeFocused();
  await remove();
  await page.getByRole("button", { name: "Delete chat" }).click();
  await expect(turn(page, "done")).toHaveCount(0);
});

test("after undo the focus is on what says the result", async ({ page }) => {
  await say(page, "Remove the first two seconds");
  await page.getByRole("button", { name: "Undo this turn" }).press("Enter");
  await expect(page.getByRole("heading", { name: "1 change, undone" })).toBeFocused();
});

test("a long list of models is searched by name", async ({ page }) => {
  await page.route("**/api/chats/models", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    const many = Array.from({ length: 400 }, (_, i) => ({
      ...body.models[0],
      id: `openrouter/made/up-${i}`,
      label: `Made up ${i}`,
    }));
    await route.fulfill({ response, json: { ...body, models: [...body.models, ...many] } });
  });
  await page.reload();
  const model = page.getByRole("button", { name: /^Model:/ });
  const rows = page.getByRole("menuitemradio");
  await model.press("Enter");
  const field = page.getByRole("searchbox", { name: "Find: Model" });
  await expect(field).toBeFocused();
  await rows.last().scrollIntoViewIfNeeded();
  await page.keyboard.type("up made 399");
  // It forgives typing mistakes, so there are more, but this one is the best.
  await expect(rows.first()).toContainText("Made up 399");
  await expect(rows.first()).toBeInViewport();
  await page.keyboard.press("ArrowDown");
  await expect(rows.first()).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(field).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.type("xyz");
  await expect(page.getByText("Nothing has this name. Try another word.")).toBeVisible();
  await field.fill("Made up 398");
  await expect(rows.first()).toContainText("Made up 398");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Model: Made up 398" })).toBeFocused();
});

test("a link in a message becomes a video on the timeline", async ({ page }) => {
  await say(page, "Put this at the end: https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  const done = turn(page, "done");
  await expect(turn(page, "running").getByText("Your video is on its way.")).toBeVisible();
  await expect(done.getByText("The video from your link now plays at the end")).toBeVisible({
    timeout: 25_000,
  });
  expect(await seconds(page)).toBe(86);
});

test("a new person is told how to get films, does it with one press, and the chat goes on", async ({
  page,
  baseURL,
}) => {
  const headers = { origin: baseURL! };
  const films = page.getByRole("region", { name: "Films" });
  // Whoever edits footage is not asked about films.
  await expect(message(page)).toBeVisible();
  await expect(films).toHaveCount(0);
  const { id } = await (
    await page.request.post("/api/projects", { headers, data: { name: "Sea" } })
  ).json();
  await page.goto(`/project/${id}`);
  await expect(films).toContainText("Films have to be set up once.");
  await say(page, "A film about an octopus");
  await expect(turn(page, "done").getByText('Press "Set up films" in the chat')).toBeVisible();

  await films.getByRole("button", { name: "Set up films" }).click();
  await expect(films).toContainText("Films can be made now.");
  await films.getByRole("button", { name: "Go on" }).click();
  await expect(page.getByText("Now I write the shots.")).toBeVisible({ timeout: 15_000 });
  await expect(films).toHaveCount(0);

  await page.getByRole("button", { name: "New chat" }).click();
  await expect(page.getByText(/30 seconds of film take about \d+ minutes here/)).toBeVisible();
  await page.getByRole("button", { name: /octopus has three hearts/ }).click();
  await expect(message(page)).toHaveValue(/octopus/);
});
