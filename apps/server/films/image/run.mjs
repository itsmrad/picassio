// Runs inside the container: `film <limit>` or `look <limit> <second>…`. The shot is in /in, which nobody
// can write to. The answer goes to stdout: the video, or one JSON object with what is wrong and pictures.
// All else goes to stderr.
import { spawn } from "node:child_process";
import { createReadStream } from "node:fs";
import { appendFile, cp, mkdir, readdir, readFile } from "node:fs/promises";
import { pipeline } from "node:stream/promises";

const [what, seconds, ...moments] = process.argv.slice(2);
// Also when nobody outside is left to stop it. The container ends with this program, and all in it.
setTimeout(() => process.exit(124), Number(seconds) * 1000);
const HYPERFRAMES = "/opt/films/node_modules/hyperframes/bin/hyperframes.mjs";
const work = "/tmp/work";

const run = (program, args) =>
  new Promise((resolve) => {
    const child = spawn(program, args, { cwd: work, env, stdio: ["ignore", "pipe", "pipe"] });
    let said = "";
    child.stdout.on("data", (data) => {
      said += data;
      if (what === "film") process.stderr.write(data);
    });
    child.stderr.pipe(process.stderr, { end: false });
    child.on("close", (code) => resolve({ code, said }));
  });
const hyperframes = (...args) => run(process.execPath, [HYPERFRAMES, ...args]);

/** Whether something in here was ended because it took all the memory. */
const isFull = async () =>
  /^oom_kill [1-9]/m.test(await readFile("/sys/fs/cgroup/memory.events", "utf8"));

/** A page can write errors without end. */
const cut = (report) => {
  try {
    return JSON.stringify(
      JSON.parse(report, (_, value) => {
        if (typeof value === "string") return value.slice(0, 500);
        return Array.isArray(value) ? value.slice(0, 200) : value;
      }),
    );
  } catch {
    return "";
  }
};

for (const name of ["home", "cache", "config", "fonts"])
  await mkdir(`/tmp/${name}`, { mode: 0o700 });
// It writes beside index.html, so it works on a copy.
await cp("/in", work, { recursive: true });
await mkdir(`${work}/lib`, { recursive: true });
// HyperFrames reads each script for mistakes, which takes four seconds for these, but not a `.min.js`.
for (const name of ["film", "world"])
  await cp(`/opt/films/${name}.js`, `${work}/lib/${name}.min.js`);
await cp(
  "/opt/films/node_modules/animejs/dist/bundles/anime.umd.min.js",
  `${work}/lib/anime.min.js`,
);

// Only for WebGL: starting with Mesa takes a second longer.
const page = await readFile(`${work}/compositions/shot.html`, "utf8");
const mesa = /film\.(space|paint)|webgl/i.test(page);
const env = !mesa
  ? process.env
  : {
      ...process.env,
      HYPERFRAMES_BROWSER_PATH: "/usr/local/bin/browser-with-mesa",
      PRODUCER_HEADLESS_SHELL_PATH: "/usr/local/bin/browser-with-mesa",
      LIBGL_ALWAYS_SOFTWARE: "1",
      // HyperFrames goes on as without a card, and does not insist on the browser's own drawer.
      PRODUCER_DISABLE_GPU: "true",
    };
const drawer = mesa ? "--browser-gpu" : "--no-browser-gpu";

if (what === "look") await appendFile(`${work}/lib/anime.min.js`, "\nwindow.__isLook = true;");

if (what === "film") {
  const flags = [
    // Named, because from the file name alone it guesses, and says nothing when it guesses wrong.
    "--format",
    "mp4",
    "-f",
    "30",
    "-w",
    "2",
    "--crf",
    "16",
    drawer,
    "--refuse-outside-files",
  ];
  const { code } = await hyperframes("render", ".", "-o", "/tmp/film.mp4", ...flags);
  if (code) process.exit((await isFull()) ? 137 : code);
  await pipeline(createReadStream("/tmp/film.mp4"), process.stdout);
} else {
  const at = moments.join(",");
  const [checked, seen] = await Promise.all([
    hyperframes("check", ".", "--json", drawer, "--no-craft", "--at", at),
    hyperframes("snapshot", ".", "--at", at, "--no-end", drawer, "-o", "/tmp/look"),
  ]);
  process.stderr.write(seen.said);
  if (await isFull()) process.exit(137);
  // One picture from after the middle, to see it beside the other shots.
  const frame = `/tmp/look/${(await readdir("/tmp/look")).filter((name) => name.endsWith(".png")).sort()[3]}`;
  await run("ffmpeg", ["-v", "error", "-i", frame, "-vf", "scale=-2:400", "/tmp/look/small.jpg"]);
  const [sheet, small] = await Promise.all(
    ["contact-sheet", "small"].map((name) => readFile(`/tmp/look/${name}.jpg`, "base64")),
  );
  const answer = { checked: cut(checked.said), sheet, small };
  await pipeline([JSON.stringify(answer)], process.stdout);
}
process.exit(0);
