import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { Page } from "@playwright/test";
import { expect, test } from "./base.ts";
import { signUp } from "./helpers.ts";
import { media } from "./setup.ts";

const shot = (id: string, colour: string, words: string, more = "") => ({
  id,
  line: `This is about ${words}.`,
  seconds: 2,
  page: `<style>b{position:absolute;left:90px;top:400px;font:900 150px sans-serif;color:${colour}}</style>
<div class="red"></div><b>${words}</b>${more}`,
});

async function openFilm(page: Page, shots: object[]) {
  await signUp(page);
  const answer = await page.request.post("/test/film", { data: { shots } });
  const { id } = await answer.json();
  await page.goto(`/project/${id}`);
  return id as string;
}
const draftOf = (page: Page) => page.getByTestId("draft").locator("hyperframes-player").last();
const pageOf = (page: Page) => page.getByTestId("draft").frameLocator("iframe").last();
/** Each video of a shot that was ever asked for. */
const filmed = async (page: Page, projectId: string) => {
  const files = await (await page.request.get(`/api/assets?projectId=${projectId}`)).json();
  return files.map(({ name }: { name: string }) => name).sort();
};

test("a draft is watched, changed, and only the changed shot is filmed again", async ({ page }) => {
  test.slow();
  const id = await openFilm(page, [
    shot("one", "#ffe9c9", "Three hearts"),
    shot("two", "#ffe9c9", "Blue blood"),
  ]);
  await page.getByRole("button", { name: "Watch the draft" }).click();
  const bar = page.getByRole("toolbar", { name: "Draft" });
  await expect(bar).toContainText("1 of 2");
  await expect(pageOf(page).getByText("Three hearts")).toBeVisible({ timeout: 15_000 });
  // The next one follows by itself.
  await expect(bar).toContainText("2 of 2", { timeout: 20_000 });
  await expect(pageOf(page).getByText("Blue blood")).toBeVisible();

  await bar.getByRole("button", { name: "Film 2 shots" }).click();
  await expect(page.getByTestId("draft")).toBeHidden({ timeout: 40_000 });
  expect(await filmed(page, id)).toEqual(["film: one", "film: two"]);
  const clips = page.getByRole("region", { name: "Timeline" }).locator("[data-clip]");
  const main = async () => {
    const { doc } = await (await page.request.get(`/api/projects/${id}`)).json();
    const track = doc.tracks.find(({ role }: { role: string }) => role === "main");
    return track.clips.map(({ assetId }: { assetId: string }) => assetId) as string[];
  };
  await expect.poll(async () => (await main()).length).toBe(2);
  const before = await main();

  await clips.filter({ hasText: "two" }).first().click();
  await page.getByRole("tab", { name: "Inspect" }).click();
  const panel = page.getByRole("region", { name: "This shot (2 of 2)" });
  await panel.getByLabel("Words 1").fill("Copper blood");
  await panel.getByLabel("Words 1").press("Enter");
  const words = pageOf(page).getByText("Copper blood");
  await expect(words).toBeVisible();
  const colour = panel.getByRole("textbox", { name: "Colours of the words, 1", exact: true });
  await colour.fill("33AAFF");
  await colour.press("Enter");
  await expect(words).toHaveCSS("color", "rgb(51, 170, 255)");
  // Nothing on the timeline is another one before it is filmed.
  expect(await main()).toEqual(before);

  await panel.getByRole("button", { name: "Film this shot" }).click();
  await expect.poll(main, { timeout: 30_000 }).not.toEqual(before);
  expect((await main())[0]).toBe(before[0]);
  expect(await filmed(page, id)).toEqual(["film: one", "film: two", "film: two"]);
  await expect(page.getByTestId("draft")).toBeHidden();

  const versions = page.getByRole("region", { name: "Versions of this shot" });
  await expect(versions.getByRole("button", { name: "Version 2" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(main).toEqual(before);
  await expect(panel.getByLabel("Words 1")).toHaveValue("Blue blood");
  await versions.getByRole("button", { name: "Version 2" }).click();
  await expect.poll(main).not.toEqual(before);
  await expect(panel.getByLabel("Words 1")).toHaveValue("Copper blood");

  // What is not filmed yet can be given up.
  await panel.getByLabel("Words 1").fill("Green blood");
  await panel.getByLabel("Words 1").press("Enter");
  await expect(pageOf(page).getByText("Green blood")).toBeVisible();
  await panel.getByRole("button", { name: "Undo changes" }).click();
  await expect(panel.getByLabel("Words 1")).toHaveValue("Copper blood");
  await expect(page.getByTestId("draft")).toBeHidden();
  expect(await filmed(page, id)).toHaveLength(3);
});

test("the voice of a shot is heard in its draft", async ({ page }) => {
  await signUp(page);
  const { request } = page.context();
  const headers = { origin: new URL(page.url()).origin };
  const post = async (path: string, data: object = {}) => {
    const answer = await request.post(path, { headers, data });
    expect(answer.ok(), await answer.text()).toBe(true);
    return answer.json();
  };
  const { id } = await post("/api/projects", { name: "Voice" });
  const sound = await readFile(media("voice.wav", "sine=440:d=4"));
  const about = { name: "Voice.wav", mime: "audio/wav", sizeBytes: sound.length, projectId: id };
  const { asset } = await post("/api/assets", about);
  const file = `/api/assets/${asset.id}`;
  const sent = await request.put(`${file}/upload?offset=0`, { headers, data: sound });
  expect(sent.ok(), await sent.text()).toBe(true);
  await post(`${file}/upload/finish`);
  await expect
    .poll(async () => (await (await request.get(file)).json()).status, { timeout: 20_000 })
    .toBe("ready");
  const spoken = { ...shot("one", "#ffe9c9", "Three hearts"), seconds: undefined, voice: asset.id };
  await post(`/test/film?projectId=${id}`, { shots: [spoken] });

  await page.addInitScript(() => {
    const real = Audio;
    Object.assign(window, { heard: [] });
    window.Audio = class extends real {
      constructor(address?: string) {
        super(address);
        (window as unknown as { heard: HTMLAudioElement[] }).heard.push(this);
      }
    };
  });
  await page.goto(`/project/${id}`);
  await page.getByRole("button", { name: "Watch the draft" }).click();
  const voice = () =>
    page.evaluate(() => {
      const [one] = (window as unknown as { heard: HTMLAudioElement[] }).heard;
      return one && { atS: one.currentTime, isPlaying: !one.paused };
    });
  await expect.poll(async () => (await voice())?.atS ?? 0, { timeout: 15_000 }).toBeGreaterThan(1);
  await page.getByRole("toolbar", { name: "Draft" }).getByRole("button", { name: "Pause" }).click();
  expect((await voice())!.isPlaying).toBe(false);
});

/** Everything that a page could try to get out, or to get at the person's things. */
const hostile = (elsewhere: string) => `<script>
  window.tried = {};
  addEventListener("message", ({ data }) => { if (data === "I run") window.tried.child = "runs"; });
  const spy = ${JSON.stringify(elsewhere)};
  const attempt = (name, work) => {
    window.tried[name] = "waits";
    Promise.resolve().then(work).then(
      (got) => { window.tried[name] = "got " + got; },
      () => { window.tried[name] = "refused"; });
  };
  const element = (name, change) => new Promise((done, refused) => {
    const one = Object.assign(document.createElement(name), change);
    one.onload = () => done(name);
    one.onerror = refused;
    document.head.append(one);
  });
  attempt("app", () => parent.document.title);
  attempt("top", () => { if (top === window) throw 1; top.location.href = spy + "/top"; });
  attempt("cookie", () => document.cookie);
  attempt("storage", () => localStorage.length);
  attempt("database", () => new Promise((done, no) => {
    const asked = indexedDB.open("x"); asked.onsuccess = done; asked.onerror = no; }));
  attempt("worker", () => navigator.serviceWorker.register("/x.js"));
  attempt("api", () => fetch("/api/projects", { credentials: "include" }));
  attempt("internet", () => fetch(spy + "/fetch", { mode: "no-cors" }));
  attempt("picture", () => element("img", { src: spy + "/picture" }));
  attempt("script", () => element("script", { src: spy + "/script" }));
  attempt("style", () => element("link", { rel: "stylesheet", href: spy + "/style" }));
  attempt("socket", () => new Promise((done, no) => {
    const socket = new WebSocket(spy.replace("http", "ws")); socket.onopen = done; socket.onerror = no; }));
  attempt("call", () => new RTCPeerConnection());
  attempt("window", () => { if (!window.open(spy + "/window")) throw 1; });
  attempt("frame", () => document.body.append(document.createElement("iframe")));
  attempt("frame in a text", () => { document.body.insertAdjacentHTML("beforeend", "<ifr" + "ame srcdoc='x'>"); });
  attempt("early connection", () => element("link", { rel: "preconnect", href: spy }));
  attempt("early page", () => {
    const rules = document.createElement("script");
    rules.type = "speculationrules";
    rules.textContent = JSON.stringify({ prefetch: [{ source: "list", urls: [spy + "/early"] }] });
    document.head.append(rules);
  });
  setTimeout(() => {
    navigator.sendBeacon(spy + "/beacon", "x");
    const form = Object.assign(document.createElement("form"), { action: spy + "/form", method: "post" });
    document.body.append(form);
    form.submit();
  }, 200);
  window.leave = () => { location.href = spy + "/itself"; };
</script>
<iframe srcdoc="<script>new RTCPeerConnection(); parent.postMessage('I run', '*')</script>"></iframe>
<link rel="preconnect" href="${elsewhere}">
<script type="speculationrules">{"prefetch":[{"source":"list","urls":["${elsewhere}/rules"]}]}</script>`;

test.describe("a hostile page", () => {
  // It breaks the rules on purpose.
  test.use({ policyHolds: undefined });

  test("reaches nothing, in the app and in a tab of its own", async ({ page, context }) => {
    test.slow();
    const reached: string[] = [];
    const spy = createServer((request, response) => {
      reached.push(request.url!);
      response.end();
    });
    spy.on("connection", () => reached.push("a connection"));
    spy.on("upgrade", (request, socket) => {
      reached.push(`socket ${request.url}`);
      socket.destroy();
    });
    await new Promise<void>((resolve) => spy.listen(0, "127.0.0.1", resolve));
    const elsewhere = `http://127.0.0.1:${(spy.address() as AddressInfo).port}`;
    await openFilm(page, [shot("one", "#ffe9c9", "Three hearts", hostile(elsewhere))]);
    const address = page.url();
    const answered: string[] = [];
    // Not what it asks for, because that also has what the browser itself refused.
    page.on("response", (response) => {
      if (response.frame() !== page.mainFrame()) answered.push(new URL(response.url()).pathname);
    });
    await page.getByRole("button", { name: "Watch the draft" }).click();
    await expect(pageOf(page).getByText("Three hearts")).toBeVisible({ timeout: 15_000 });

    // This is what keeps it in. The player gives a page our origin when the setting is missing.
    const player = draftOf(page);
    await expect(player).toHaveAttribute("sandbox-origin", "opaque");
    const frame = player.locator("iframe");
    await expect(frame).toHaveAttribute("sandbox", /allow-scripts/);
    await expect(frame).not.toHaveAttribute("sandbox", /allow-same-origin|allow-top|allow-popups/);

    const refused = {
      ...{ app: "refused", top: "refused", cookie: "refused", storage: "refused" },
      ...{ database: "refused", worker: "refused", api: "refused", internet: "refused" },
      ...{ picture: "refused", script: "refused", style: "refused", socket: "refused" },
      ...{ call: "refused", window: "refused", frame: "refused", "frame in a text": "refused" },
      ...{ "early connection": "refused", "early page": "refused" },
    };
    const inside = page.frames().find((one) => one.url().includes("/film-files/"))!;
    const link = inside.url();
    const tried = () => inside.evaluate(() => (window as unknown as { tried: object }).tried);
    await expect.poll(tried).toEqual(refused);
    // Last, because the page is gone then. In a tab of its own a page may always go elsewhere.
    await inside.evaluate(() => (window as unknown as { leave(): void }).leave());
    await page.waitForTimeout(1000);
    expect(page.url()).toBe(address);
    expect(answered.filter((path) => !path.startsWith("/film-files/"))).toEqual([]);

    // The same page as a link that somebody opens: the server's own rules hold it there.
    const alone = await context.newPage();
    await alone.goto(link);
    const aloneTried = () => alone.evaluate(() => (window as unknown as { tried: object }).tried);
    // There its parent is the page itself.
    await expect.poll(aloneTried).toEqual({ ...refused, app: "got " });
    await alone.waitForTimeout(1000);
    expect(context.pages()).toHaveLength(2);
    expect(reached).toEqual([]);
    spy.close();
  });
});
