import { join } from "node:path";
import { CHOSEN_SOUNDS } from "@picassio/core";
import { afterAll, beforeAll, expect, test } from "vitest";
import { soundFiles } from "../src/assets/service.ts";
import { isNoise } from "../src/media/noise.ts";
import { testServer, VOICE } from "./helpers.ts";

let server: Awaited<ReturnType<typeof testServer>>;
beforeAll(async () => {
  server = await testServer();
}, 60_000);
afterAll(() => server.close());

const signal = new AbortController().signal;

test("no music that is chosen for someone is a hum or noise", async () => {
  const { config, ffmpeg, storage } = server.services;
  const music = CHOSEN_SOUNDS.filter((s) => s.kind === "music");
  expect(music.length).toBeGreaterThan(5);
  const noise = await Promise.all(
    music.map(async (sound) => {
      const path = join(config.DATA_DIR, `${sound.id}.webm`);
      await storage.getFile(soundFiles(sound).original, path);
      return (await isNoise(ffmpeg, path, { signal })) ? [sound.id] : [];
    }),
  );
  expect(noise.flat()).toEqual([]);
}, 60_000);

const HUM = "sine=f=60:d=20,volume=-12dB[a];anoisesrc=c=pink:d=20:a=0.02[b];[a][b]amix";
for (const [name, source, expected] of [
  ["white noise", "anoisesrc=c=white:d=20:a=0.3", true],
  ["brown noise, like wind", "anoisesrc=c=brown:d=20:a=0.3", true],
  ["a hum", HUM, true],
  ["a voice", `aevalsrc='${VOICE}':d=20:s=48000`, false],
  [
    "notes",
    "aevalsrc='0.3*sin(2*PI*(220+110*mod(floor(2*t),4))*t)*exp(-4*mod(t,0.5))':d=20",
    false,
  ],
] as const) {
  test(`${name} is ${expected ? "" : "not "}noise`, async () => {
    const { config, ffmpeg } = server.services;
    const path = join(config.DATA_DIR, `${name}.wav`);
    await ffmpeg.run(["-f", "lavfi", "-i", source, path]);
    expect(await isNoise(ffmpeg, path, { signal })).toBe(expected);
  }, 30_000);
}
