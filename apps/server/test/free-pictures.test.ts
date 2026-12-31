import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { assets, usage } from "../src/db/schema.ts";
import { loadConfig } from "../src/env.ts";
import type { Making } from "../src/generate/maker.ts";
import { serverMaker } from "../src/generate/on-server.ts";
import { testServer, until } from "./helpers.ts";
import { findsNobody } from "./provider.ts";

/*
 * Free pictures, with a small program in place of the real one. It takes the same arguments, prints
 * the same lines, and does what the prompt says: "slow" never ends, and "broken" fails.
 */
const PROGRAM = `#!${process.execPath}
const { appendFileSync, readFileSync, writeFileSync } = require("node:fs");
const args = process.argv.slice(2);
const after = (name) => args[args.indexOf(name) + 1];
const prompt = readFileSync(after("--prompt-file"), "utf8");
appendFileSync(__dirname + "/../runs", JSON.stringify({ pid: process.pid, args, prompt, env: process.env }) + "\\n");
process.stdout.write("  |##    | 10/298 -  10.74MB/s\\r");
process.stdout.write("  |==>   | 1/4 -  31.26s/it - ETA 01:33\\r");
if (prompt.includes("slow")) setInterval(() => {}, 1000);
else if (prompt.includes("broken")) { console.error("[E] /secret/place not found"); process.exit(1); }
else setTimeout(() => {
  process.stdout.write("  |=====>| 4/4 -  28.91s/it\\n");
  writeFileSync(after("--output"), "picture");
}, 50);
`;
const folder = mkdtempSync(join(tmpdir(), "picassio-test-pictures-"));
interface Run {
  pid: number;
  args: string[];
  prompt: string;
  env: Record<string, string>;
}
const runs = (): Run[] =>
  existsSync(join(folder, "runs"))
    ? readFileSync(join(folder, "runs"), "utf8")
        .trim()
        .split("\n")
        .map((l) => JSON.parse(l))
    : [];
const isAlive = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

beforeAll(() => {
  for (const file of [
    "bin/sd-cli",
    "models/flux-2-klein-4b-Q4_K_M.gguf",
    "models/Qwen3-4B-Q4_K_M.gguf",
    "models/flux2-vae.safetensors",
  ]) {
    mkdirSync(dirname(join(folder, file)), { recursive: true });
    writeFileSync(join(folder, file), file === "bin/sd-cli" ? PROGRAM : "");
  }
  chmodSync(join(folder, "bin/sd-cli"), 0o755);
});
afterAll(() => rmSync(folder, { recursive: true, force: true }));
beforeEach(() => rmSync(join(folder, "runs"), { force: true }));

describe("the program", () => {
  const limits = { LOCAL_PICTURES_THREADS: 3, LOCAL_PICTURES_MEMORY_GB: 4 };
  const start = (prompt: string, maker = serverMaker(limits)) => {
    const stop = new AbortController();
    const said: string[] = [];
    const made = maker.make({
      ownerId: "ana",
      ...{ key: folder, seconds: 1, sent: null, signal: stop.signal, save: async () => {} },
      request: {
        kind: "image",
        model: "",
        prompt,
        aspect: "9:16",
        referenceAssetIds: [],
        params: {},
      },
      references: async () => [{ role: "image", path: "/tmp/fox.jpg", mime: "image/jpeg" }],
      progress: (_, message) => said.push(message!),
    } satisfies Making);
    made.catch(() => {});
    return { made, said, stop };
  };

  test("gets the words in a file, a shape, the pictures to keep to, its limits, and no keys", async () => {
    process.env.FAL_KEY = "secret";
    const { made, said } = start('$(touch x) "a fox" <lora:../../x:1> --steps 99');
    expect(Buffer.from((await made).source as Uint8Array).toString()).toBe("picture");
    delete process.env.FAL_KEY;
    const [run] = runs();
    expect(run!.prompt).toBe('$(touch x) "a fox"  lora:../../x:1> --steps 99');
    expect(run!.args.join(" ")).not.toContain('fox"');
    expect(run!.args.join(" ")).toMatch(
      /--threads 3 .*--ref-image \/tmp\/fox.jpg --width 496 --height 896 --steps 4 .*--disable-image-metadata/,
    );
    expect(Object.keys(run!.env)).not.toContain("FAL_KEY");
    expect(said).toEqual(["Reading your words", "Drawing, step 2 of 4", "Finishing the picture"]);
    // What it worked with is gone.
    expect(existsSync(run!.args.at(-1)!)).toBe(false);
  });

  test("runs one at a time, and says how many are before", async () => {
    const maker = serverMaker(limits);
    const first = start("slow one", maker);
    const second = start("slow two", maker);
    const third = start("three", maker);
    await until(async () => runs().length === 1);
    expect(second.said).toEqual(["1 picture is before yours"]);
    expect(third.said).toEqual(["2 pictures are before yours"]);
    // One that waits can leave, and never starts.
    second.stop.abort("cancelled");
    await expect(second.made).rejects.toBe("cancelled");
    expect(third.said.at(-1)).toBe("1 picture is before yours");
    // The one that is made is really stopped before the next one starts.
    const { pid } = runs()[0]!;
    first.stop.abort("cancelled");
    await expect(first.made).rejects.toBe("cancelled");
    expect(isAlive(pid)).toBe(false);
    await third.made;
    expect(runs().map((run) => run.prompt)).toEqual(["slow one", "three"]);
  });

  test("is stopped when it takes too long, and does not hold up the next one", async () => {
    const maker = serverMaker(limits, 1000);
    await expect(start("slow", maker).made).rejects.toThrow("took too long");
    expect(isAlive(runs()[0]!.pid)).toBe(false);
    await start("a fox", maker).made;
  });

  test("says in plain words that it failed", async () => {
    await expect(start("broken").made).rejects.toThrow(/^This server could not make the picture\./);
  });
});

test("a folder without the files is refused at the start", () => {
  const settings = { NODE_ENV: "test", DATA_DIR: folder, LOCAL_PICTURES: tmpdir() };
  expect(() => loadConfig(settings)).toThrow(/has no bin\/sd-cli.*install-pictures/);
  expect(loadConfig({ ...settings, LOCAL_PICTURES: "" }).LOCAL_PICTURES).toBeUndefined();
});

describe("on a server", () => {
  let server: Awaited<ReturnType<typeof testServer>>;
  let ana: Awaited<ReturnType<typeof server.signUp>>;
  let calls: string[] = [];
  const FREE = "server/flux-2-klein-4b";

  beforeAll(async () => {
    server = await testServer({ LOCAL_PICTURES: folder, LOCAL_PICTURES_A_DAY: "2" });
    vi.stubGlobal("fetch", async (input: string | URL, init: RequestInit = {}) => {
      const checked = findsNobody(String(input), init);
      if (checked) return checked;
      calls.push(String(input));
      throw new Error("Unexpected call");
    });
    const { jobs, assets } = server.services;
    jobs.handle("asset.ingest", async ({ job }) => {
      await assets.update(String(job.payload.assetId), { status: "ready" });
      return {};
    });
    await jobs.start(1);
  });
  afterAll(async () => {
    vi.unstubAllGlobals();
    await server.close();
  });
  beforeEach(async () => {
    server.services.config.ANTHROPIC_API_KEY = "test";
    server.services.config.LOCAL_PICTURES = folder;
    calls = [];
    ana = await server.signUp("ana");
  });
  afterEach(() => {
    server.services.config.FAL_KEY = undefined;
  });

  const generate = (body: object) => ana("POST", "/api/generate", { kind: "image", ...body });
  const settled = (id: string) =>
    until(async () => {
      const { body } = await ana("GET", `/api/assets/${id}`);
      return ["ready", "failed"].includes(body.status) && body;
    });
  const booked = () =>
    server.services.database.db.select().from(usage).where(eq(usage.ownerId, ana.userId));

  test("a person without a key for pictures makes one for nothing", async () => {
    const { body: estimate } = await ana("POST", "/api/generate/estimate", {
      ...{ kind: "image", prompt: "a fox" },
    });
    expect(estimate).toMatchObject({ model: FREE, seconds: 180 });
    const { body } = await generate({ prompt: "a fox" });
    expect(await settled(body.id)).toMatchObject({ status: "ready", mime: "image/png" });
    const made = (await booked()).filter((row) => row.purpose !== "check");
    expect(made).toMatchObject([{ provider: "server", status: "spent", costUsd: 0 }]);
    // It is no service that takes a key.
    const { body: keys } = await ana("GET", "/api/providers");
    expect(keys.map((k: { id: string }) => k.id)).not.toContain("server");
    expect(calls).toEqual([]);
  });

  test("neither takes the place of the other", async () => {
    // Nobody with a key gets the slow one without choosing it.
    server.services.config.FAL_KEY = "test";
    const { body } = await ana("POST", "/api/generate/estimate", {
      kind: "image",
      prompt: "a fox",
    });
    expect(body.model).toBe("fal/flux-schnell");
    server.services.config.FAL_KEY = undefined;
    const paid = await generate({ prompt: "a fox", model: "fal/flux-schnell" });
    expect(paid.body.error.code).toBe("no_key");
    expect(runs()).toEqual([]);
    const free = await generate({ prompt: "broken", model: FREE });
    expect(await settled(free.body.id)).toMatchObject({
      ...{ status: "failed", error: expect.stringContaining("choose another model") },
    });
    expect(calls).toEqual([]);
    expect(runs()).toHaveLength(1);
  });

  test("without a model to check for real people, nothing is made", async () => {
    server.services.config.ANTHROPIC_API_KEY = undefined;
    const { status, body } = await generate({ prompt: "a fox" });
    expect([status, body.error.code]).toEqual([422, "no_key"]);
    expect(body.error.message).toContain("no real person is imitated");
    expect(runs()).toEqual([]);
  });

  test("each person has a number for a day, also when they ask all at once", async () => {
    const made = await Promise.all(["one", "two", "three"].map((prompt) => generate({ prompt })));
    expect(made.map((m) => m.status).sort()).toEqual([201, 201, 429]);
    const { error } = made.find((m) => m.status === 429)!.body;
    expect(error.message).toContain("2 free pictures in 24 hours");
    await Promise.all(made.flatMap(({ body }) => (body.id ? [settled(body.id)] : [])));
  });

  test("cancelling stops the program and does not count", async () => {
    const { body } = await generate({ prompt: "slow" });
    const { pid } = await until(async () => runs()[0]);
    const jobs = await server.services.jobs.ofAsset(ana.userId, body.id, { type: "generate" });
    await ana("POST", `/api/jobs/${jobs[0]!.id}/cancel`);
    expect((await settled(body.id)).error).toBe("Cancelled.");
    expect(isAlive(pid)).toBe(false);
    expect((await booked()).filter((row) => row.provider === "server")).toEqual([]);
  });

  test("a step that is stopped takes its picture out of the line", async () => {
    const stop = new AbortController();
    const context = { ownerId: ana.userId, purpose: "image" };
    const request = { kind: "image" as const, prompt: "slow" };
    const made = server.services.generate.makeNow(context, request, "ast_step", {
      signal: stop.signal,
    });
    made.catch(() => {});
    const { pid } = await until(async () => runs()[0]);
    stop.abort("cancelled");
    await expect(made).rejects.toBe("cancelled");
    expect(isAlive(pid)).toBe(false);
    const again = { again: false, signal: new AbortController().signal };
    expect(await server.services.generate.pickUp("ast_step", ana.userId, again)).toBeNull();
  });

  test("a server that is not set up for it does not offer it", async () => {
    server.services.config.LOCAL_PICTURES = undefined;
    const { body } = await ana("GET", "/api/generate/models?kind=image");
    expect(body.map((m: { provider: string }) => m.provider)).not.toContain("server");
    const { status, body: refused } = await generate({ prompt: "a fox", model: FREE });
    expect(status).toBe(422);
    expect(refused.error.message).toContain("Choose another model");
    expect(await server.services.database.db.$count(assets, eq(assets.ownerId, ana.userId))).toBe(
      0,
    );
  });
});
