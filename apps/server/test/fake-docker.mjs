#!/usr/bin/env node
// Stands in for Docker with the film image: takes the same commands, runs no page, and makes a plain video
// in the colour that the page names. What a page can do in the real container is tested in films-locked.test.ts.
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

const args = process.argv.slice(2);
const note = (line) =>
  process.env.FAKE_DOCKER_LOG && appendFileSync(process.env.FAKE_DOCKER_LOG, `${line}\n`);
note(JSON.stringify(args));
const installed = join(homedir(), ".cache/picassio/bin/ffmpeg");
const ffmpeg = process.env.FFMPEG_PATH || (existsSync(installed) ? installed : "ffmpeg");
const film = (...more) =>
  execFileSync(ffmpeg, ["-v", "error", "-y", ...more], { maxBuffer: 1e8, stdio: "pipe" });
const answer = (data) => process.stdout.write(data);

if (args[0] === "info") {
  if (process.env.FAKE_DOCKER === "stopped") process.exit(1);
  if (process.env.FAKE_DOCKER === "no rights") {
    console.error(
      "permission denied while trying to connect to the docker API at unix:///var/run/docker.sock",
    );
    process.exit(1);
  }
  answer(`4 ${process.env.FAKE_DOCKER_ROOT ?? ""}\n`);
} else if (args[0] === "image" && args[1] === "ls") {
  if (process.env.FAKE_DOCKER === "old image") answer("8ad57862d20f\n");
} else if (args[0] === "image") {
  if (["no image", "old image"].includes(process.env.FAKE_DOCKER)) {
    const { FAKE_DOCKER_BUILT: built } = process.env;
    if (!built || !existsSync(built)) process.exit(1);
  }
  answer("ok\n");
} else if (args[0] === "build") {
  const { FAKE_DOCKER_BUILD: script, FAKE_DOCKER_BUILT: built } = process.env;
  console.error("#7 [ 2/11] RUN apt-get update");
  console.error("#12 [ 7/11] RUN npm install --global bun@1.4.4 && bun install");
  // Until the test has seen how far it is.
  while (existsSync(`${built}.wait`))
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
  if (script) {
    console.error(script);
    process.exit(1);
  }
  writeFileSync(built, "");
} else if (args[0] === "ps") {
  answer(process.env.FAKE_DOCKER_LEFT ?? "");
} else if (args[0] === "run") {
  if (process.env.FAKE_DOCKER === "cannot start") process.exit(125);
  note("begins");
  process.on("exit", () => note("ends"));
  // As long as this file is there, everything takes longer.
  const hold = process.env.FAKE_DOCKER_HOLD;
  while (hold && existsSync(hold)) await new Promise((resolve) => setTimeout(resolve, 50));
  const folder = args.find((a) => a.startsWith("type=bind"))?.match(/src=([^,]+)/)[1];
  const what = args.slice(args.findIndex((a) => a.startsWith("picassio-films:")) + 1);
  const picture = (colour, size) =>
    film(
      ...["-f", "lavfi", "-i", `color=${colour}:s=${size}`, "-frames:v", "1"],
      ...["-f", "mjpeg", "-"],
    );
  if (args.includes("ffmpeg")) answer(picture("gray", "320x180"));
  else if (args.includes("cat")) answer(`The file ${what[0]}`);
  else {
    const page = readFileSync(join(folder, "compositions/shot.html"), "utf8");
    const colour = page.match(/class="(\w+)"/)?.[1] ?? "gray";
    const forged = page.match(/forged: (\S+)/)?.[1];
    if (forged) {
      const big = `/9j/${"A".repeat(400_000)}`;
      answer(
        forged === "big"
          ? JSON.stringify({ checked: "{}", sheet: big, small: big, share: 1 })
          : forged,
      );
    } else if (what[0] === "look") {
      const said = page.match(/wrong: ([^<]*)/)?.[1];
      const findings = said ? [{ severity: "error", message: said }] : [];
      const ms = page.match(/heavy: (\d+)/)?.[1] ?? 100;
      for (const drawn of [1, 1, 1, ms])
        findings.push({ severity: "error", message: `film.js: drawn in ${drawn} ms` });
      const url = page.match(/<img src="([^"]*)"/)?.[1];
      if (url) findings.push({ code: "request_failed", severity: "error", message: "Failed", url });
      answer(
        JSON.stringify({
          checked: JSON.stringify({ runtime: { findings } }),
          sheet: picture(colour, "640x360").toString("base64"),
          small: picture(colour, "226x400").toString("base64"),
          share: Number(page.match(/share: ([\d.]+)/)?.[1] ?? 1),
        }),
      );
    } else {
      if (page.includes("too much")) {
        process.stderr.write(page);
        process.exit(137);
      }
      const seconds = page.match(/data-duration="([\d.]+)"/)[1];
      process.stderr.write('@hf-progress {"code":"capture","done":30,"total":60,"pct":50}\n');
      const path = join(tmpdir(), `picassio-test-docker-${process.pid}.mp4`);
      const source = `color=${colour}:s=108x192:r=30:d=${seconds}`;
      film("-f", "lavfi", "-i", source, "-pix_fmt", "yuv420p", path);
      answer(readFileSync(path));
      rmSync(path);
    }
  }
}
