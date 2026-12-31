import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { stepIn, whyFailed } from "../src/films/setup.ts";
import { testServer, until } from "./helpers.ts";

const statfs = vi.hoisted(() => vi.fn());
vi.mock("node:fs/promises", async (original) => ({
  ...(await original<typeof import("node:fs/promises")>()),
  statfs,
}));

const DOCKER = join(import.meta.dirname, "fake-docker.mjs");
const folder = mkdtempSync(join(tmpdir(), "picassio-test-setup-"));
const built = join(folder, "built");
let server: Awaited<ReturnType<typeof testServer>>;
let ana: Awaited<ReturnType<typeof server.signUp>>;
/** Free space in GB, where Picassio and where Docker keep their files. */
const disk = (here: number, docker = here) =>
  statfs.mockImplementation(async (path: string) => {
    if (path === "/unknown") throw new Error("ENOENT");
    return { bavail: path === "/docker" ? docker : here, bsize: 1024 ** 3 };
  });

beforeAll(async () => {
  server = await testServer();
  ana = await server.signUp("ana");
});
beforeEach(() => {
  vi.unstubAllEnvs();
  vi.stubEnv("FAKE_DOCKER_BUILT", built);
  vi.stubEnv("FAKE_DOCKER_ROOT", "/docker");
  rmSync(built, { force: true });
  server.services.config.FILMS_DOCKER = DOCKER;
  disk(100);
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await server.close();
  rmSync(folder, { recursive: true });
});
const setup = async (method = "GET") => (await ana(method, "/api/films/setup")).body;

test("each thing that is missing is said in one line, with a button or a command", async () => {
  expect(await setup()).toMatchObject({ offered: true, ready: true, missing: null });
  const missing = async (state: string) => {
    vi.stubEnv("FAKE_DOCKER", state);
    const { ready, missing } = await setup();
    expect(ready).toBe(false);
    return missing;
  };
  expect(await missing("no image")).toMatchObject({ button: "Set up films" });
  expect(await missing("old image")).toMatchObject({
    text: expect.stringContaining("Films need an update"),
    button: "Update films",
  });
  expect((await missing("stopped")).text).toContain("it is not running. Open it");
  expect(await missing("no rights")).toMatchObject({ command: "sudo usermod -aG docker $USER" });
  server.services.config.FILMS_DOCKER = "no-such-program";
  expect(await missing("")).toMatchObject({ link: { text: "Get Docker" } });
});

test("a full disk is said before anything is downloaded or filmed", async () => {
  disk(0.5);
  expect((await setup()).missing.text).toBe("The disk is full. Free at least 1 GB");
  vi.stubEnv("FAKE_DOCKER", "no image");
  // There is room for films, but not where Docker keeps its images.
  disk(100, 2);
  expect((await setup()).missing.text).toBe("The disk is full. Free at least 5 GB");
  disk(100, 0);
  expect((await setup()).missing.text).toContain("The disk is full");
  // Docker Desktop keeps them in a machine of its own.
  vi.stubEnv("FAKE_DOCKER_ROOT", "/unknown");
  expect((await setup()).missing.button).toBe("Set up films");
});

test("the button sets films up, and shows how far it is", async () => {
  vi.stubEnv("FAKE_DOCKER", "no image");
  writeFileSync(`${built}.wait`, "");
  expect(await setup("POST")).toMatchObject({ ready: false, missing: null });
  await until(async () => (await setup()).building?.share > 0.5);
  expect((await setup()).building.doing).toBe("Downloading the browser that films");
  // A second press goes on with the first.
  expect((await setup("POST")).building.share).toBeGreaterThan(0.5);
  rmSync(`${built}.wait`);
  await until(async () => (await setup()).ready);
});

test("when setting up fails, the reason is shown beside the button", async () => {
  vi.stubEnv("FAKE_DOCKER", "no image");
  vi.stubEnv("FAKE_DOCKER_BUILD", "write /usr/lib/x: no space left on device");
  await setup("POST");
  const state = await until(async () => {
    const now = await setup();
    return now.failed && now;
  });
  expect(state).toMatchObject({
    failed: "The disk is full. Free at least 5 GB, then try again.",
    missing: { button: "Set up films" },
  });
});

test("only whoever is at this computer can set films up, and no API key", async () => {
  vi.stubEnv("FAKE_DOCKER", "no image");
  const away = (method: string) => {
    const headers = { cookie: ana.cookie, origin: "http://localhost:5173" };
    const env = { incoming: { socket: { remoteAddress: "192.168.1.7" } } };
    return server.app.request("/api/films/setup", { method, headers }, env);
  };
  expect((await (await away("GET")).json()).missing).toEqual({
    text: "Films are not set up. Do that on the computer that runs Picassio.",
  });
  expect((await away("POST")).status).toBe(403);
  const { key } = (await ana("POST", "/api/api-keys", { name: "K", scopes: ["read", "edit"] }))
    .body;
  const asKey = (method: string) =>
    ana(method, "/api/films/setup", undefined, { cookie: "", authorization: `Bearer ${key}` });
  expect((await asKey("GET")).status).toBe(200);
  expect((await asKey("POST")).status).toBe(403);
  Object.assign(server.services.config, { APP_URL: "https://example.com" });
  try {
    expect(await setup()).toEqual({ offered: false });
    expect((await ana("POST", "/api/films/setup")).status).toBe(403);
  } finally {
    Object.assign(server.services.config, { APP_URL: "http://localhost:5173" });
  }
});

test("the step is read from what Docker prints, new or old", () => {
  expect(stepIn("#5 [internal] load metadata\n")).toBeUndefined();
  expect(stepIn("#7 [ 3/11] COPY scripts/install-ffmpeg /install-ffmpeg\n#7 DONE")?.share).toBe(
    2 / 11,
  );
  expect(stepIn("Step 7/11 : RUN npm install --global bun && bun install")).toEqual({
    share: 6 / 11,
    doing: "Downloading the browser that films",
  });
});

test("a failure is told by its cause", () => {
  expect(whyFailed("#5 resolve docker.io/library/node done\nexit code: 1")).toContain(
    "Run scripts/install-films",
  );
  expect(whyFailed("failed to resolve source metadata")).toContain("internet connection");
});
