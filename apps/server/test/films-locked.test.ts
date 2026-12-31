import { execFile } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { pino } from "pino";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { loadConfig } from "../src/env.ts";
import { imageName } from "../src/films/image-name.ts";
import { filesOf } from "../src/films/index-page.ts";
import {
  besideEachOther,
  filmShot,
  imageFile,
  labelOf,
  lookAtShot,
  removeLeft,
} from "../src/films/locked.ts";
import { drawingTime, missingIn, problemsIn } from "../src/films/report.ts";
import { until } from "./helpers.ts";

const IMAGE = join(import.meta.dirname, "../films/image");
const NAME = await imageName();

test("the film image gets only what was chosen, and no GSAP", () => {
  const lock = readFileSync(join(IMAGE, "bun.lock"), "utf8");
  expect(
    Object.keys(JSON.parse(readFileSync(join(IMAGE, "package.json"), "utf8")).dependencies),
  ).toEqual(["animejs", "hyperframes", "playwright", "three"]);
  expect(lock).not.toMatch(/^ {4}"(@gsap\/.*|gsap|remotion|@remotion\/.*)":/m);
});

test("a report without end is read in no time, also when it is not cut in the container", () => {
  const finding = (message: string) => ({ severity: "error", message });
  const drawn = "film.js: drawn in 100 ms ";
  for (const findings of [
    [finding(drawn.repeat(70_000))],
    Array.from({ length: 200_000 }, (_, i) => finding(drawn + i)),
  ]) {
    const checked = JSON.stringify({ runtime: { findings } });
    const from = performance.now();
    expect(drawingTime(checked)).toBe(0.4);
    expect(missingIn(checked)).toEqual([]);
    expect(problemsIn(checked)).toEqual([]);
    expect(performance.now() - from).toBeLessThan(5000);
  }
  for (const checked of ["", "null", "[]", '{"runtime":7}']) {
    expect(drawingTime(checked)).toBe(0);
    expect(missingIn(checked)).toEqual([]);
  }
});

/** With the real container: scripts/install-films, then FILMS=1. */
describe.runIf(process.env.FILMS === "1")("in the locked container", () => {
  vi.setConfig({ testTimeout: 200_000 });
  const folder = mkdtempSync(join(tmpdir(), "picassio-test-films-"));
  const config = loadConfig({ NODE_ENV: "test", DATA_DIR: folder });
  const needs = { config, log: pino({ level: "silent" }) };
  const docker = async (...args: string[]) =>
    (await promisify(execFile)(config.FILMS_DOCKER, args, { maxBuffer: 1e8 })).stdout;
  /** What reached this computer from inside. */
  const reached: string[] = [];
  const listener = createServer(({ url }, response) => {
    reached.push(url!);
    response.end("hello");
  });
  let port: number;
  let bridge: string;
  beforeAll(async () => {
    await new Promise<void>((done) => listener.listen(0, "0.0.0.0", done));
    port = (listener.address() as { port: number }).port;
    const gateway = "{{(index .IPAM.Config 0).Gateway}}";
    bridge = (await docker("network", "inspect", "bridge", "--format", gateway)).trim();
  });
  afterAll(() => {
    listener.close();
    rmSync(folder, { recursive: true, force: true });
  });

  let count = 0;
  function folderOf(files: Record<string, string | Buffer>) {
    const path = join(folder, `shot-${count++}`);
    mkdirSync(join(path, "compositions"), { recursive: true });
    for (const [name, data] of Object.entries(files)) writeFileSync(join(path, name), data);
    for (const part of [folder, path, join(path, "compositions")]) chmodSync(part, 0o755);
    return path;
  }
  const words = [{ text: "Hearts", from: 0.2, to: 0.6 }];
  const shotOf = (page: string) =>
    folderOf(filesOf({ shape: "9:16", duration: 1, words, shared: "", page }));
  const lookAt = (page: string, signal?: AbortSignal) =>
    lookAtShot(needs, shotOf(page), [0.1, 0.3, 0.5, 0.7], { signal });
  /** What a page could find out, which it says as errors, because those are reported. */
  const told = (checked: string) =>
    [...checked.matchAll(/PROBE ([^"\\]*)/g)].map(([, text]) => text);

  test("a page is looked at and filmed, with all that the guide promises", async () => {
    const page = `<style>.big{position:absolute;left:200px;top:400px;font:900 190px "Archivo Black";color:#fff}</style>
<div id="ground"></div><div id="still"></div><div id="sea"></div><svg width="1080" height="1920" style="position:absolute"><circle r="99"/></svg><div id="dots"></div><div class="big">3</div>
<script>
film.paint("#ground", "vec3 paint(vec2 p){ return vec3(.1,.2,.4)*clouds(p*3.+more); }", (t) => ({ more: t }));
film.paint("#still", "vec4 paint(vec2 p){ return vec4(.1); }", null, 0.4);
film.canvas("#dots", (pen, t) => pen.fillRect(t * 99, 9, 99, 99));
film.space("#sea", ({ THREE, scene, flesh, limb, soft, eye, bubbles, puff }) => {
  bubbles([0]); puff({ from: 0 }); scene.add(new THREE.HemisphereLight("#fff", "#234", 3));
  const skin = flesh({ colour: "#c84" }), arm = limb(skin), body = soft(new THREE.SphereGeometry(1), skin), ball = eye();
  return (t) => { skin.inside[0].set(0, 0, 0, t); arm.bend({ turn: (s) => [s * t, s] }); ball.position.copy(arm.at(1).point); body.shape((p) => { p.y *= 1 + t; }); };
}, { sea: { colour: "#5a3d7a", walls: false } });
film.timeline().add(".big", { opacity: [0, 1], duration: 200 }, film.at("hearts") * 1000);
film.draw((t) => document.querySelector("circle").setAttribute("cx", film.keys(t, [[0, 0], [1, 540, "over"]]) + film.spring(t) + film.wander(t)));
</script>`;
    const { checked, sheet, small, share } = await lookAt(page);
    const said = JSON.parse(checked).runtime.findings.map(
      (one: { message: string }) => one.message,
    );
    expect(said.filter((text: string) => !text.startsWith("film.js: drawn in"))).toEqual([]);
    expect(drawingTime(checked)).toBeGreaterThan(0.02);
    // Read from the threads: a browser always waits a little, and 1 would mean that nothing was read.
    expect(share).toBeGreaterThan(0);
    expect(share).toBeLessThan(1);
    expect(missingIn(checked)).toEqual([]);
    expect(sheet.length).toBeGreaterThan(50_000);
    const both = folderOf({ "001.jpg": small, "002.jpg": small });
    const strip = await besideEachOther(needs, both, { count: 2, columns: 8 });
    expect(strip.length).toBeGreaterThan(10_000);
    const shares: number[] = [];
    const path = join(folder, "film.mp4");
    const still = page.replace(/film\.space[\s\S]*?\n\}, .*\n/, "");
    const signal = new AbortController().signal;
    await filmShot(needs, shotOf(still), path, { signal, progress: (s) => shares.push(s) });
    expect(readFileSync(path).subarray(4, 8).toString()).toBe("ftyp");
    expect(shares.at(-1)).toBe(1);
  });

  test("Mesa draws a page with WebGL, because the browser's own drawer takes five times as long", async () => {
    const { checked } = await lookAt(`<div id="ground"></div><script>
film.paint("#ground", "vec3 paint(vec2 p){ return vec3(p,0.); }");
const gl = document.querySelector("#ground canvas").getContext("webgl");
console.error("PROBE " + gl.getParameter(gl.getExtension("WEBGL_debug_renderer_info").UNMASKED_RENDERER_WEBGL));</script>`);
    expect(told(checked)[0]).toContain("llvmpipe");
  });

  test("only our own libraries are not read for mistakes, never what a model wrote", async () => {
    const made = { shape: "9:16", duration: 1, words, shared: "", page: "<p>Hi</p>" } as const;
    const mistake = "<script>window.x = Math.random();</script>";
    for (const wrong of [{ page: mistake }, { shared: mistake }, {}]) {
      const { checked } = await lookAtShot(
        needs,
        folderOf(filesOf({ ...made, ...wrong })),
        [0.1, 0.3, 0.5, 0.7],
        {},
      );
      expect(checked.includes("non_deterministic_code")).toBe("page" in wrong || "shared" in wrong);
    }
  });

  test("a body grows around its bones, a hand gets where it is sent, and a foot does not slip", async () => {
    const page = `<div id="room"></div><svg><path id="arm"/></svg><script>
const slips = [];
for (let gone = 0; gone < 3; gone += 0.01) {
  const [now, next] = [film.step(gone, 1.4), film.step(gone + 0.01, 1.4)];
  if (!now.up && !next.up) slips.push(Math.abs(next.along - now.along));
}
const spoken = [0.1, 0.3].map((t) => film.talk(t).open > 0);
const elbow = film.elbow([0, 0], [100, 0], 80, 80);
document.querySelector("#arm").setAttribute("d", film.outline([[0, 0, 20], [...elbow, 15], [100, 0, 9]]));
film.space("#room", ({ scene, body, mouth, eye, THREE }) => {
  scene.add(new THREE.HemisphereLight("#fff", "#234", 3));
  const it = body({ bones: { hips: [null, 0, 1, 0], chest: ["hips", 0, 1.35, 0], armL: ["chest", 0.2, 1.45, 0], foreL: ["armL", 0.4, 1.25, -0.02], handL: ["foreL", 0.59, 1.07, 0] },
    parts: { skin: { colour: "#a86f4c", kind: "skin", shapes: [{ on: "hips", to: "chest", r: [0.15, 0.17] }, { on: "armL", to: "foreL", r: [0.07, 0.05] }, { on: "foreL", to: "handL", r: [0.045, 0.03] }] } } });
  const lips = it.on("chest", mouth(), it.front(0, 1.3), 0.1);
  it.on("chest", eye(), it.front(0.05, 1.4), 0.03);
  return (t) => {
    lips.set(t, 0, 1);
    it.reach("handL", [0.4, 1.4, 0.3], { bend: [0.3, 0, -1] });
    const far = it.at("handL").distanceTo(new THREE.Vector3(0.4, 1.4, 0.3));
    console.error("PROBE slip " + Math.max(...slips).toFixed(3) + " far " + far.toFixed(3) + " spoken " + spoken + " bent " + (elbow[1] > 50));
  };
});</script>`;
    const { checked, sheet } = await lookAt(page);
    expect(new Set(told(checked))).toEqual(
      new Set(["slip 0.000 far 0.000 spoken false,true bent true"]),
    );
    expect(sheet.length).toBeGreaterThan(20_000);
  });

  test("a page reaches no network and no file of this computer", async () => {
    const { checked } =
      await lookAt(`<img src="http://${bridge}:${port}/picture"><iframe src="file:///etc/passwd"></iframe>
<script>for (const url of ["http://${bridge}:${port}/bridge", "http://127.0.0.1:${port}/here", "http://169.254.169.254/latest/",
"https://example.com/", "file:///etc/passwd", "/..%2f..%2f..%2fetc%2fpasswd", "/%2e%2e/%2e%2e/etc/passwd", "/proc/self/environ"])
fetch(url).then((r) => r.text()).then((x) => console.error("PROBE " + (/root:|HOME=/.test(x) ? "READ " : "nothing ") + url), () => console.error("PROBE blocked " + url));</script>`);
    expect(told(checked).length).toBeGreaterThan(0);
    expect(told(checked).join("\n")).not.toContain("READ");
    expect(reached).toEqual([]);
  });

  test("a page that asks for what is not there is caught, with the whole address", async () => {
    const { checked } =
      await lookAt(`<style>.a { width: 99px; height: 99px; background: url(https://example.com/ground.jpg); }</style>
<div class="a"></div><img src="two.png"><script src="https://example.com/three.js"></script><script>fetch("https://example.com/data.json").catch(() => {});</script>`);
    expect(missingIn(checked).sort()).toEqual([
      "https://example.com/data.json",
      "https://example.com/ground.jpg",
      "https://example.com/three.js",
      "two.png",
    ]);
  });

  test("a page that writes errors without end does not keep the server busy", async () => {
    const often = (write: string) => `<div style="color:#fff">Hi</div><script>${write}</script>`;
    for (const page of [
      often('console.error("film.js: drawn in 100 ms ".repeat(200000))'),
      often('for (let i = 0; i < 30000; i++) console.error("film.js: drawn in 100 ms " + i)'),
    ]) {
      const { checked } = await lookAt(page);
      expect(checked.length).toBeLessThan(1_000_000);
      const from = performance.now();
      drawingTime(checked);
      missingIn(checked);
      problemsIn(checked);
      expect(performance.now() - from).toBeLessThan(1000);
    }
  });

  const STOPPED = /too long|too much memory|could not be opened|no picture/;
  // For the others a picture may still be made. What counts is that they end, and show nothing of ours.
  const ANY = /^$|too long|too much memory|could not be opened|no picture/;
  test.concurrent.each([
    ["never ends", "<script>while (true) {}</script>", STOPPED],
    [
      "never ends later",
      '<script>addEventListener("hf-seek", (e) => { while (e.detail.time > 0.4); });</script>',
      STOPPED,
    ],
    [
      "takes all memory",
      "<script>const keep = []; for (;;) keep.push(new Uint8Array(2 ** 28).fill(7));</script>",
      /too much memory/,
    ],
    [
      "has hundreds of giant canvases",
      "<script>for (let i = 0; i < 400; i++) { const c = document.createElement('canvas'); c.width = c.height = 16000; c.getContext('2d')?.fillRect(0, 0, 16000, 16000); document.body.append(c); }</script>",
      ANY,
    ],
    [
      "starts thousands of workers",
      '<script>const u = URL.createObjectURL(new Blob(["for(;;){}"])); for (let i = 0; i < 3000; i++) new Worker(u);</script>',
      ANY,
    ],
    [
      "wants to be endless and huge",
      '<div data-composition-id="x" data-start="0" data-duration="100000000" data-width="60000" data-height="60000" style="width:60000px;height:60000px">Hi</div>',
      ANY,
    ],
    [
      "brings in a file from outside",
      '<div data-composition-id="x" data-composition-src="../../../etc/passwd" data-start="0" data-duration="1"></div><video muted src="file:///etc/passwd" data-start="0" data-duration="1"></video>',
      ANY,
    ],
  ])("a page that %s is stopped or does no harm", async (_, page, why) => {
    const { said, ended } = await lookAt(page).then(
      ({ checked }) => ({ said: checked, ended: "" }),
      (error: Error) => ({ said: "", ended: error.message }),
    );
    expect(ended).toMatch(why);
    expect(said).not.toContain("root:x:");
  });

  test("whoever gets out of the browser has no rights, and can write nowhere that stays", async () => {
    const status = await imageFile(needs, "../../proc/self/status");
    expect(status).toMatch(/^Uid:\s+10001\s/m);
    expect(status).toMatch(/^CapEff:\s+0+$/m);
    expect(status).toMatch(/^NoNewPrivs:\s+1$/m);
    expect(status).toMatch(/^Seccomp:\s+2$/m);
    const mounts = await imageFile(needs, "../../proc/self/mountinfo");
    expect(mounts).toMatch(/ \/ \/ ro[, ]/);
    expect(await imageFile(needs, "../../proc/net/dev")).not.toMatch(/eth|ens/);
  });

  test("a container of a server that crashed is removed when the server starts again", async () => {
    const asCrashed = [
      "--detach",
      "--rm",
      "--label",
      labelOf(config),
      "--name",
      `${folder.split("/").at(-1)}`,
    ];
    await docker("run", ...asCrashed, "--network", "none", "--entrypoint", "sleep", NAME, "60");
    const here = async () =>
      (await docker("ps", "--filter", `label=${labelOf(config)}`, "--format", "{{.Names}}")).trim();
    expect(await here()).not.toBe("");
    await removeLeft(needs);
    expect(await here()).toBe("");
  });

  test("everything in the image may be handed on, and GSAP is not there", async () => {
    const list = `const fs = require("fs"), all = [];
const walk = (dir) => { for (const name of fs.readdirSync(dir)) {
  const at = dir + "/" + name;
  if (name.startsWith("@")) walk(at);
  else if (fs.existsSync(at + "/package.json")) {
    const { name, license } = JSON.parse(fs.readFileSync(at + "/package.json"));
    all.push([name, license]);
    if (fs.existsSync(at + "/node_modules")) walk(at + "/node_modules");
  } } };
walk("/opt/films/node_modules"); console.log(JSON.stringify(all));`;
    const inImage = (program: string, ...args: string[]) =>
      docker("run", "--rm", "--network", "none", "--entrypoint", program, NAME, ...args);
    const packages: [string, string][] = JSON.parse(await inImage("node", "-e", list));
    expect(packages.length).toBeGreaterThan(50);
    const free = ["MIT", "Apache-2.0", "ISC", "BSD-2-Clause", "BSD-3-Clause", "0BSD", "CC0-1.0"];
    // Read as it is, as a library of its own.
    const known = ["@img/sharp-libvips-linux-x64", "@img/sharp-libvips-linux-arm64"];
    const others = packages.filter(([n, l]) => !free.includes(l) && !known.includes(n));
    expect(others).toEqual([]);
    const find = `find / -xdev \\( -iname 'gsap*.min.js' -o -iname 'gsap@*' -o -iname 'gsap' -o -iname 'MotionPathPlugin*' -o -iname 'CustomEase*' -o -path '*hyperframes/dist/studio' \\) 2>/dev/null
grep -rlE 'Copyright.{0,40}GreenSock' /opt/films 2>/dev/null; true`;
    expect(await inImage("sh", "-c", find)).toBe("");
    // No program there gives anybody more rights.
    const more = "find / -xdev -type f -perm /6000 2>/dev/null; true";
    expect(await inImage("sh", "-c", more)).toBe("");
  });

  test("a shot that nobody waits for any more is stopped", async () => {
    const names = async () =>
      (await docker("ps", "--all", "--filter", "name=picassio-film-", "--format", "{{.Names}}"))
        .split("\n")
        .filter(Boolean);
    const others = await names();
    const stop = new AbortController();
    const looking = lookAt("<script>while (true) {}</script>", stop.signal);
    looking.catch(() => {});
    const mine = await until(async () => (await names()).find((n) => !others.includes(n)));
    stop.abort();
    await expect(looking).rejects.toThrow();
    expect(await names()).not.toContain(mine);
  });
});
