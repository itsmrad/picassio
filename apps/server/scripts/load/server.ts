import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, openSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { connect, createServer, type Socket } from "node:net";
import { homedir, loadavg, tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import pg from "pg";

const root = fileURLToPath(new URL("../../", import.meta.url));

const ADMIN_URL = process.env.LOAD_DATABASE_URL ?? "";
if (!ADMIN_URL) throw new Error("Set LOAD_DATABASE_URL to a Postgres made for tests.");
const PORT = Number(process.env.LOAD_PORT ?? 18_787);
/** Where a web process listens. There can be several, on ports next to each other. */
const originOf = (nth: number) => `http://127.0.0.1:${PORT + nth}`;
const ORIGIN = originOf(0);
const FFMPEG = join(homedir(), ".cache/picassio/bin/ffmpeg");
const TICK_MS = 10; // Linux counts processor time in hundredths of a second.

/** A database and a folder of their own, and the server's processes. `close` removes all of it. */
export async function openLab(options: { dataDir?: string; proxy?: boolean } = {}) {
  const name = `load_${randomBytes(4).toString("hex")}`;
  const admin = new pg.Client({ connectionString: ADMIN_URL });
  await admin.connect();
  await admin.query(`create database ${name}`);
  const url = new URL(ADMIN_URL);
  url.pathname = name;
  const sql = new pg.Pool({ connectionString: url.href, max: 2 });
  sql.on("error", () => {});
  const wire = options.proxy ? await openWire(url) : undefined;
  if (wire) url.host = `127.0.0.1:${wire.port}`;
  const dataDir = options.dataDir ?? mkdtempSync(join(tmpdir(), "picassio-load-"));
  const log = openSync(join(tmpdir(), `picassio-load-${PORT}.log`), "w");
  const running = new Set<ChildProcess>();
  const settings = {
    ...{ NODE_ENV: "production", ENCRYPTION_KEY: randomBytes(32).toString("base64") },
    ...{ AUTH_SECRET: randomBytes(32).toString("base64"), TRUSTED_PROXY: "127.0.0.1" },
    ...{ DATABASE_URL: url.href, DATA_DIR: dataDir, APP_URL: ORIGIN },
  };

  return {
    sql,
    name,
    dataDir,
    wire,
    async start(role: "web" | "worker", nth = 0) {
      const probe = fileURLToPath(new URL("probe.mjs", import.meta.url));
      const child = spawn(
        process.execPath,
        ["--expose-gc", "--import", "tsx", "--import", probe, "src/main.ts"],
        // Nothing from this shell, so that no provider can be paid.
        {
          cwd: root,
          env: {
            ...{ PATH: process.env.PATH, HOME: process.env.HOME, ...settings },
            ...{ ROLE: role, PORT: String(PORT + nth) },
          },
          stdio: ["ignore", log, log, "ipc"],
        },
      );
      const born = new Date();
      running.add(child);
      child.once("exit", () => running.delete(child));
      for (let tries = 0; ; tries++) {
        if (child.exitCode !== null || tries > 300) throw new Error(`The ${role} did not start.`);
        const up =
          role === "web"
            ? await fetch(`${originOf(nth)}/api/health`).then(
                (r) => r.ok,
                () => false,
              )
            : (
                await sql
                  .query("select 1 from workers where seen_at >= $1", [born])
                  .catch(() => ({ rowCount: 0 }))
              ).rowCount;
        if (up) return child;
        await sleep(100);
      }
    },
    async close() {
      for (const child of running) child.kill("SIGKILL");
      wire?.close();
      await sql.end();
      await admin.query(`drop database ${name} with (force)`);
      await admin.end();
      if (!options.dataDir) rmSync(dataDir, { recursive: true, force: true });
    },
  };
}
export type Lab = Awaited<ReturnType<typeof openLab>>;

/** Between the server and its database, so that the connection can be cut. */
async function openWire({ hostname, port }: URL) {
  const open = new Set<Socket>();
  let cut = false;
  const wire = createServer((near) => {
    if (cut) return near.destroy();
    const far = connect(Number(port), hostname);
    for (const [from, to] of [
      [near, far],
      [far, near],
    ] as const) {
      open.add(from);
      from.pipe(to);
      from.on("error", () => {});
      from.on("close", () => {
        open.delete(from);
        to.destroy();
      });
    }
  }).listen(0, "127.0.0.1");
  await once(wire, "listening");
  return {
    port: (wire.address() as { port: number }).port,
    cut() {
      cut = true;
      for (const socket of open) socket.destroy();
    },
    mend() {
      cut = false;
    },
    close: () => wire.close(),
  };
}

export class Refused extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Someone with an account, at an address of their own. */
export async function signUp(n: number) {
  const headers: Record<string, string> = {
    origin: ORIGIN,
    "x-forwarded-for": `10.0.${n >> 8}.${n & 255}`,
  };
  /** Asks one web process. */
  const through = (nth: number) => {
    const call = async (method: string, path: string, body?: unknown, signal?: AbortSignal) => {
      const file = body instanceof Uint8Array;
      const response = await fetch(originOf(nth) + path, {
        method,
        signal,
        headers: { ...headers, ...(body && !file ? { "content-type": "application/json" } : {}) },
        body: file ? (body as BodyInit) : body ? JSON.stringify(body) : undefined,
      });
      if (response.ok) return response;
      throw new Refused(response.status, await response.text());
    };
    // biome-ignore lint/suspicious/noExplicitAny: each caller knows the answer it asked for
    const json = async (method: string, path: string, body?: unknown): Promise<any> =>
      (await call(method, path, body)).json();
    return { call, json };
  };
  const account = { name: `Person ${n}`, email: `p${n}-${randomUUID()}@example.com` };
  const response = await through(0).call("POST", "/api/auth/sign-up/email", {
    ...account,
    password: "correct horse battery",
  });
  headers.cookie = response.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  const { user } = (await response.json()) as { user: { id: string } };
  return { id: user.id, origin: ORIGIN, ...through(0), through };
}
export type Person = Awaited<ReturnType<typeof signUp>>;
type Line = ReturnType<Person["through"]>;

/** About 300 KB of noise, which is as large as a small photo. */
export const makePicture = () =>
  makeMedia("nullsrc=s=640x480,geq=random(1)*255:128:128", [
    "-frames:v",
    "1",
    "-f",
    "image2",
    "-c:v",
    "png",
  ]);

export function makeMedia(source: string, output: string[]) {
  const file = join(tmpdir(), `picassio-load-${randomUUID()}`);
  execFileSync(FFMPEG, ["-v", "error", "-f", "lavfi", "-i", source, ...output, file]);
  const bytes = readFileSync(file);
  rmSync(file);
  return bytes;
}

export async function upload(
  person: Pick<Line, "json">,
  file: Uint8Array,
  name: string,
  mime: string,
) {
  const start = { name, mime, sizeBytes: file.length };
  const { asset, partBytes } = await person.json("POST", "/api/assets", start);
  for (let at = 0; at < file.length; at += partBytes) {
    const part = file.subarray(at, at + partBytes);
    await person.json("PUT", `/api/assets/${asset.id}/upload?offset=${at}`, part);
  }
  await person.json("POST", `/api/assets/${asset.id}/upload/finish`);
  return asset.id as string;
}

/**
 * Keeps the event stream open, as the editor does, and tells of each event's type and data. When it
 * ends, it connects again and asks for what came after the last event it saw.
 */
export async function listen(
  person: Pick<Line, "call">,
  projectId: string,
  onEvent: (type: string, data: string) => void,
  onDrop = () => {},
) {
  const stop = new AbortController();
  let last = "";
  const open = async () => {
    const path = `/api/events?projectId=${projectId}${last && `&after=${last}`}`;
    return (await person.call("GET", path, undefined, stop.signal)).body!;
  };
  const read = async (body: Awaited<ReturnType<typeof open>>) => {
    let text = "";
    for await (const chunk of body.pipeThrough(new TextDecoderStream())) {
      const parts = (text + chunk).split("\n\n");
      text = parts.pop()!;
      for (const part of parts) {
        last = /^id: (.*)$/m.exec(part)?.[1] ?? last;
        const type = /^event: (.*)$/m.exec(part)?.[1];
        if (type) onEvent(type, /^data: (.*)$/m.exec(part)?.[1] ?? "");
      }
    }
  };
  const first = await open();
  void (async () => {
    await read(first).catch(() => {});
    while (!stop.signal.aborted) {
      onDrop();
      await sleep(3000);
      await open()
        .then(read)
        .catch(() => {});
    }
  })();
  return () => stop.abort();
}

export async function makeProject(person: Person, clips = CLIPS) {
  const { id } = await person.json("POST", "/api/projects", { name: "Load" });
  const file = { name: "Load.mp4", mime: "video/mp4", sizeBytes: 1, projectId: id };
  const { asset } = await person.json("POST", "/api/assets", file);
  const ops = makeOps(clips, asset.id);
  await person.json("POST", `/api/projects/${id}/commits`, { label: "Fill", ops });
  return id as string;
}

/** Clips on the three picture tracks every project has: pictures, words, and captions. */
function makeOps(count: number, assetId: string) {
  const asset = {
    ...{ id: assetId, kind: "video", name: "Load.mp4", durationMs: null },
    ...{ width: 1920, height: 1080, hasAudio: true },
  };
  const clips = Array.from({ length: count }, (_, i) => {
    const at = { id: `clp_${i}`, startMs: Math.floor(i / 3) * 2000, durationMs: 2000 };
    const words = ["this", "is", "a", "caption"].map((text, w) => ({
      ...{ text, startMs: w * 400, endMs: w * 400 + 380 },
    }));
    const [role, clip] = [
      ["main", { type: "video", assetId: asset.id, inMs: at.startMs, ...at }],
      ["overlay", { type: "text", text: `Title ${i}`, ...at }],
      ["captions", { type: "caption", words, ...at }],
    ][i % 3] as [string, object];
    return { type: "clip.add", trackId: `trk_${role}`, clip };
  });
  return [{ type: "asset.add", asset }, ...clips];
}
const CLIPS = 300;

/** Moves or fades a random picture or title. Sent again with the same body, it is saved once. */
export function randomEdit(clips = CLIPS) {
  const index = Math.floor(Math.random() * (clips / 3)) * 3 + Math.round(Math.random());
  const transform = { x: Math.random(), y: Math.random(), opacity: Math.random() };
  return {
    label: "Move clip",
    commitId: randomUUID(),
    ops: [{ type: "clip.update", clipId: `clp_${index}`, patch: { transform } }],
  };
}

/** Processor seconds since the process began, and memory in MB. */
export function usageOf(pid: number) {
  // The name in brackets may hold spaces.
  const stat = readFileSync(`/proc/${pid}/stat`, "utf8").split(") ")[1]!.split(" ");
  const rss = /VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/status`, "utf8"));
  return {
    seconds: ((Number(stat[11]) + Number(stat[12])) * TICK_MS) / 1000,
    memoryMb: Math.round(Number(rss?.[1] ?? 0) / 1024),
  };
}

/** Processor seconds of the Postgres container on this machine that holds this database. */
export function databaseSeconds(name: string) {
  const pid = readdirSync("/proc").find((id) => {
    try {
      const command = readFileSync(`/proc/${id}/cmdline`, "utf8");
      return command.startsWith("postgres:") && command.includes(` ${name} `);
    } catch {
      return false;
    }
  });
  if (!pid) return Number.NaN;
  const group = readFileSync(`/proc/${pid}/cgroup`, "utf8").trim().split("::")[1];
  const used = readFileSync(`/sys/fs/cgroup${group}/cpu.stat`, "utf8");
  return Number(/usage_usec (\d+)/.exec(used)?.[1]) / 1e6;
}

export async function heapOf(child: ChildProcess): Promise<number> {
  child.kill("SIGUSR2");
  const [{ heapMb }] = (await once(child, "message")) as [{ heapMb: number }];
  return heapMb;
}

export function percentile(values: number[], part: number) {
  if (!values.length) return "none";
  const sorted = values.toSorted((a, b) => a - b);
  return Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * part))]!);
}

export const machineLoad = () => loadavg()[0]!.toFixed(0);
export const row = (cells: unknown[]) => console.log(`| ${cells.join(" | ")} |`);
export function heading(cells: string[]) {
  row(cells);
  row(cells.map(() => "---"));
}
