import { chmod, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import {
  importLink,
  isPublic,
  openGate,
  publicAddress,
  readLink,
} from "../../src/style/import-link.ts";
import { until } from "../helpers.ts";

describe("reading a link", () => {
  const video = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
  test.each([
    ["https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL123&t=10", video],
    ["https://youtu.be/dQw4w9WgXcQ?si=abc", video],
    [" https://m.youtube.com/shorts/dQw4w9WgXcQ ", video],
    [
      "https://www.instagram.com/reel/C1a2b3c4d5e/?igsh=x",
      "https://www.instagram.com/reel/C1a2b3c4d5e/",
    ],
    [
      "https://instagram.com/someone/reel/C1a2b3c4d5e/",
      "https://www.instagram.com/reel/C1a2b3c4d5e/",
    ],
  ])("%s", (typed, url) => expect(readLink(typed).url).toBe(url));

  test.each([
    "not a link",
    "file:///etc/passwd",
    "http://169.254.169.254/latest/meta-data",
    "https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ",
    "https://user:pass@youtube.com/watch?v=dQw4w9WgXcQ",
    "https://youtube.com:8443/watch?v=dQw4w9WgXcQ",
    "https://www.youtube.com/playlist?list=PL123",
    "https://www.youtube.com/watch?v=--exec=rm",
    "https://www.instagram.com/someone/",
    // Neither holds the id of a video.
    "https://www.instagram.com/share/reel/BAx1b2c3d4",
    "https://www.instagram.com/reels/audio/1234567890/",
  ])("refuses %s", (typed) => expect(() => readLink(typed)).toThrow("Paste the link"));
});

describe("the gate the download program goes through", () => {
  const to = (address: string) => async () => [{ address }];
  test("only opens listed sites", async () => {
    expect(await publicAddress("rr1.googlevideo.com", to("142.250.1.1"))).toBe("142.250.1.1");
    expect(await publicAddress("example.com", to("93.184.216.34"))).toBeNull();
    expect(await publicAddress("notyoutube.com", to("93.184.216.34"))).toBeNull();
  });
  test("refuses a listed name that leads to an internal address", async () => {
    for (const address of ["127.0.0.1", "10.0.0.5", "169.254.169.254", "::1", "fd00::1"]) {
      expect(await publicAddress("www.youtube.com", to(address))).toBeNull();
    }
    const mixed = async () => [{ address: "142.250.1.1" }, { address: "192.168.1.1" }];
    expect(await publicAddress("www.youtube.com", mixed)).toBeNull();
  });
  test.each([
    ["8.8.8.8", true],
    ["2607:f8b0::1", true],
    ["100.64.1.1", false],
    ["172.31.0.1", false],
    ["::ffff:127.0.0.1", false],
    ["2002:7f00:1::", false],
    ["fe80::1", false],
  ])("%s public: %s", (address, expected) => expect(isPublic(address)).toBe(expected));

  test("answers 403 to a redirect towards this machine", async () => {
    const gate = await openGate();
    const status = await new Promise((resolve, reject) => {
      for (const path of ["127.0.0.1:443"]) {
        request({ port: gate.port, method: "CONNECT", path, host: "127.0.0.1" })
          .on("connect", (response) => resolve(response.statusCode))
          .on("error", reject)
          .end();
      }
    });
    gate.close();
    expect(status).toBe(403);
  });
});

test("says what to do when a site refuses this server", async () => {
  const dir = await mkdtemp(join(tmpdir(), "picassio-link-"));
  const program = join(dir, "refused");
  await writeFile(
    program,
    "#!/bin/sh\necho 'ERROR: Sign in to confirm you are not a bot. Use --cookies' >&2\nexit 1\n",
  );
  await chmod(program, 0o755);
  const link = readLink("https://youtu.be/dQw4w9WgXcQ");
  const attempt = (path: string) => importLink(link, { program: path, ffmpeg: "ffmpeg", dir });
  await expect(attempt(program)).rejects.toThrow("Download it yourself and upload the file");
  await expect(attempt(join(dir, "missing"))).rejects.toThrow("cannot fetch links");
});

describe("the download program", () => {
  const link = readLink("https://youtu.be/dQw4w9WgXcQ");
  const pretend = async (script: string) => {
    const dir = await mkdtemp(join(tmpdir(), "picassio-link-"));
    const program = join(dir, "fetch");
    await writeFile(program, `#!/bin/sh\n${script}\n`);
    await chmod(program, 0o755);
    return { dir, program, ffmpeg: "ffmpeg" };
  };
  const runs = (pid: number) => {
    try {
      return process.kill(pid, 0);
    } catch {
      return false;
    }
  };

  test("is stopped together with the programs it started", async () => {
    const options = await pretend("sleep 60 &\necho $! > child\nwait");
    const stop = new AbortController();
    const started = importLink(link, { ...options, signal: stop.signal });
    const pid = await until(() =>
      readFile(join(options.dir, "child"), "utf8").then(Number, () => null),
    );
    expect(runs(pid)).toBe(true);
    stop.abort(new Error("cancelled"));
    await expect(started).rejects.toThrow("cancelled");
    await until(async () => !runs(pid));
  });

  test("is stopped when a file grows past the limit", async () => {
    const options = await pretend("while :; do head -c 100000 /dev/zero >> video.mp4.part; done");
    const started = importLink(link, { ...options, maxBytes: 1_000_000 });
    await expect(started).rejects.toThrow("too long or too large");
  }, 15_000);

  test("does not take the sound alone for the video", async () => {
    // What is left when the picture is over the limit and its sound is not.
    const options = await pretend("echo Title; echo sound > video.f140.m4a");
    await expect(importLink(link, options)).rejects.toThrow("too long or too large");
    const whole = await pretend("echo Title; echo film > video.mp4");
    expect(await importLink(link, whole)).toEqual({
      path: join(whole.dir, "video.mp4"),
      title: "Title",
    });
  });

  test("does not start when the work was cancelled already", async () => {
    const options = await pretend("touch started");
    const signal = AbortSignal.abort(new Error("cancelled"));
    await expect(importLink(link, { ...options, signal })).rejects.toThrow("cancelled");
    await expect(readFile(join(options.dir, "started"))).rejects.toThrow("ENOENT");
  });
});
