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
  ])("refuses %s", (typed) =>
    expect(() => readLink(typed)).toThrow(/Paste the link of one|only from YouTube/),
  );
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

test("says which sites it knows", () => {
  expect(() => readLink("https://example.com/a.mp4")).toThrow("only from YouTube and Instagram");
  expect(() => readLink("https://www.youtube.com/@somebody")).toThrow("Paste the link of one");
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

  // What the program really says, shortened.
  const advice = "Use --cookies-from-browser or --cookies for the authentication. See https://x";
  test.each([
    ["[youtube] a: Private video. Please sign in", "This video is private."],
    ["This content is only available for registered users who follow this account", "is private."],
    ["[youtube] a: This video is unavailable", "This video is no longer there."],
    [
      "[youtube] a: Video unavailable. This video has been removed",
      "This video is no longer there.",
    ],
    [
      "[Instagram] a: Instagram sent an empty media response",
      "without an account, or it was removed",
    ],
    ["[youtube] a: Sign in to confirm your age", "only to people who sign in"],
    ["[Instagram] a: You need to log in to access this content", "only to people who sign in"],
    ["[youtube] a: Sign in to confirm you're not a bot", "does not let our server fetch"],
    ["Unable to download webpage: HTTP Error 429: Too Many Requests", "Try again in an hour"],
    ["You have exceeded the rate-limit for accessing posts anonymously", "Try again in an hour"],
    ["[Instagram] a: There is no video in this post", "There is no video behind this link."],
    ["[youtube] a: Premieres in 3 hours", "has not started yet"],
    ["[youtube] a: This live event will begin in 2 hours", "has not started yet"],
    ["[youtube] a: This live event has ended", "We could not fetch this video from YouTube."],
    [
      "[youtube] a: Requested format is not available. Use --list-formats for a list",
      "We could not fetch this video from YouTube.",
    ],
    [
      "[youtube] a: Video unavailable. The uploader has not made this video available in your country",
      "does not let our server fetch",
    ],
    ["Something new", "We could not fetch this video from YouTube. Upload the file instead."],
  ])("%s", async (says, expected) => {
    const options = await pretend(`cat >&2 <<'EOF'\nERROR: ${says}. ${advice}\nEOF\nexit 1`);
    const error = await importLink(link, options).catch((e: Error) => e.message);
    expect(error).toContain(expected);
    // One or two short sentences, and none of the program's own words.
    expect(error).not.toContain("cookies");
  });

  test("says that a video is still live", async () => {
    await expect(importLink(link, await pretend("exit 101"))).rejects.toThrow("still live");
  });

  test("tells how far it is, and never goes back", async () => {
    const title = "done: my first film";
    const lines = [title, ...["NA", "40.5", "100.0", "3.0"].map((p) => `picassio-progress:${p}`)];
    const options = await pretend(
      `echo film > video.mp4; ${lines.map((l) => `echo ${l}`).join(";")}`,
    );
    const told: number[] = [];
    const video = await importLink(link, { ...options, progress: (done) => told.push(done) });
    expect(video.title).toBe(title);
    expect(told).toEqual([0, 0.405, 1, 1]);
  });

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
