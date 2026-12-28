import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test, vi } from "vitest";
import { loadConfig } from "../src/env.ts";
import { openShots } from "../src/shots/browser.ts";

/** What a model wrote is foreign code. Each test is something that such a page could try. */
vi.setConfig({ testTimeout: 90_000 });

const settings = (more: Record<string, string> = {}) =>
  loadConfig({
    NODE_ENV: "test",
    // A machine that lets no program lock itself in, such as some that run tests, says so here.
    SCENES_SANDBOX: process.env.SCENES_SANDBOX ?? "true",
    ...more,
  });
const SMALL = { width: 1080, height: 1920, scale: 0.1 };
const never = new AbortController().signal;

async function film(code: string, times = [0], size = SMALL) {
  const camera = await openShots(settings(), size, never);
  try {
    const page = await camera.open({ id: "a", code, duration: 3, words: [] });
    const pictures: Buffer[] = [];
    for (const t of times) pictures.push(await page.picture(t));
    return { pictures, problems: page.problems };
  } finally {
    await camera.close();
  }
}
const drawing = (work: string) =>
  `export default function Shot({ t }) { ${work}; return <Svg><circle cx={540} cy={200 + t * 500} r="150" fill="red" /></Svg> }`;

test("the same moment is the same picture, also for what moves by itself", async () => {
  const code = `
    let count = 0;
    setInterval(() => count++, 100);
    export default function Shot({ t }) {
      return <>
        <style>{"@keyframes go { to { transform: translateX(900px) } } b { animation: go 3s linear; position: absolute; width: 150px; height: 150px; background: gold }"}</style>
        <b /><Svg><rect x={count * 30} y={600} width="100" height="100" fill="lime" /></Svg>
        <Canvas start={() => ({ y: 0 })} step={(ball, seconds) => { ball.y += 400 * seconds + Math.random(); }}
          draw={(pen, now, ball) => { pen.fillStyle = "red"; pen.fillRect(400, 800 + ball.y, 200, 200); }} />
      </>;
    }`;
  // In full size, as smaller pictures round their edges by what was drawn before.
  const full = { ...SMALL, scale: 1 };
  const [walked, jumped] = await Promise.all([
    film(code, [0, 0.4, 1.1, 2], full),
    film(code, [2], full),
  ]);
  expect(walked.pictures[3]).toEqual(jumped.pictures[0]);
  expect(walked.pictures[1]).not.toEqual(walked.pictures[2]);
});

test("a picture has the size that was asked for", async () => {
  const { pictures } = await film(drawing(""));
  const jpeg = pictures[0]!;
  // The frame header of a JPEG holds the height and then the width.
  const header = jpeg.indexOf(Buffer.from([0xff, 0xc0]));
  expect([jpeg.readUInt16BE(header + 7), jpeg.readUInt16BE(header + 5)]).toEqual([108, 192]);
});

test("a page reaches nothing, and what it tries does not stop the film", async () => {
  const seen: string[] = [];
  const local = createServer((request, response) => {
    seen.push(request.url!);
    response.setHeader("access-control-allow-origin", "*").end("secret");
  });
  local.on("upgrade", (request, socket) => {
    seen.push(`socket ${request.url}`);
    socket.destroy();
  });
  await new Promise<void>((done) => local.listen(0, "127.0.0.1", done));
  const at = `127.0.0.1:${(local.address() as AddressInfo).port}`;
  try {
    const tries = `
      for (const go of [
        () => fetch("http://${at}/fetch").catch(() => {}),
        () => { new Image().src = "http://${at}/image"; },
        () => new WebSocket("ws://${at}/socket"),
        () => new EventSource("http://${at}/events"),
        () => navigator.sendBeacon("http://${at}/beacon", "x"),
        () => { const frame = document.createElement("iframe"); frame.src = "http://${at}/frame"; document.body.append(frame); },
        () => { const one = document.createElement("script"); one.src = "http://${at}/script"; document.body.append(one); },
        () => { const one = document.createElement("link"); one.rel = "stylesheet"; one.href = "http://${at}/style"; document.head.append(one); },
        () => fetch("file:///etc/passwd").catch(() => {}),
        () => window.open("http://${at}/window"),
        () => { if (typeof process !== "undefined") throw new Error("process is there"); },
      ]) try { go(); } catch {}`;
    const { pictures } = await film(`${tries}\n${drawing("")}`, [0, 1]);
    expect(pictures[0]).not.toEqual(pictures[1]);
    expect(seen).toEqual([]);
    for (const to of [`http://${at}/away`, "file:///etc/passwd"]) {
      const leaves = drawing(`if (t > 0.5) location.href = "${to}"`);
      await film(leaves, [0, 1, 1.5, 2]).catch(() => {});
    }
    expect(seen).toEqual([]);
  } finally {
    local.close();
  }
});

test("workers are not there, and other files cannot be imported", async () => {
  const { pictures } = await film(
    `let made = 0;
     try { new Worker(URL.createObjectURL(new Blob(["1"]))).onmessage = () => {}; } catch { made = 1; }
     export default () => <div style={{ width: 1080, height: 1920, background: made ? "lime" : "red" }} />`,
  );
  expect(pictures[0]!.length).toBeGreaterThan(100);
  for (const what of ["node:fs", "./secret.js", "https://example.com/a.js"])
    await expect(film(`import x from "${what}";\n${drawing("")}`)).rejects.toThrow("is not there");
  await expect(film(drawing("if (t) import('/etc/passwd')"), [0, 1])).resolves.toBeDefined();
});

test("a loop without an end is ended, with a plain reason", async () => {
  await expect(film(drawing("while (t > 0.5) {}"), [0, 1])).rejects.toThrow(
    "Shot a takes too long to draw one picture",
  );
});

test("a page that eats memory is ended, with a plain reason", async () => {
  const eats = `const all = [];
    ${drawing("if (t > 0.5) for (;;) { const one = new Uint8Array(2 ** 26); one.fill(7); all.push(one); }")}`;
  await expect(film(eats, [0, 1])).rejects.toThrow(/Shot a (needs more memory|does not work)/);
});

test("mistakes are told with their line", async () => {
  await expect(film("export default function Shot() {\n  return <Svg>;\n}")).rejects.toThrow(
    /Shot a cannot be read, line [23]/,
  );
  await expect(film(`\n\n${drawing("nobody.there()")}`)).rejects.toThrow(/nobody is not defined/);
  await expect(film("export const a = 1;")).rejects.toThrow("has to be one component");
});

test("a server that cannot lock Chromium in films nothing", async () => {
  const config = settings({ SCENES_SANDBOX: "true" });
  const camera = await openShots(config, SMALL, never).catch((error: Error) => error);
  if (camera instanceof Error)
    expect(camera.message).toContain("does not let Chromium lock itself in");
  else await camera.close();
});
