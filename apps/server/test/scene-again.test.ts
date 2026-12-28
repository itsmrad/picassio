import { basename } from "node:path";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { sceneOf } from "../src/scenes/film.ts";
import { SHOP, SHOP_SECONDS, saw, storyServer } from "./scene-story.ts";

/** A film that is changed after it was filmed. */
vi.setConfig({ testTimeout: 300_000, hookTimeout: 60_000 });

let here: Awaited<ReturnType<typeof storyServer>>;
beforeAll(async () => {
  here = await storyServer();
});
afterAll(() => here?.server.close());

test("a change films only the shot that changed, and a part that came out black is drawn again", async () => {
  const { services, ana, stored } = here;
  const { use, filmId, projectId } = await here.newProject();
  await use("scene", { title: "The cake", ...SHOP });
  await use("scene_look", {});
  const shows = [
    saw("claim", "yes", "a woman with curls says that the cake is alive"),
    saw("both", "yes", "a boy looks at the counter, and she stands beside him"),
    saw("end", "yes", "a scared boy pulls at a door that stays shut"),
  ];
  await use("film_scene", { saw: shows });
  const id = filmId();
  const film = await here.filmed(id, SHOP_SECONDS * 1000);
  expect(sceneOf(film)!.broken).toEqual([]);

  // The first time that a part is drawn it turns out black. It is drawn again, once.
  const { ffmpeg } = services;
  const run = ffmpeg.run.bind(ffmpeg);
  const drawn: string[] = [];
  vi.spyOn(ffmpeg, "run").mockImplementation((args, options) => {
    if (!args.includes("image2pipe")) return run(args, options);
    drawn.push(basename(args.at(-1)!));
    if (drawn.length > 1) return run(args, options);
    const black = ["-f", "lavfi", "-i", "color=black:s=1080x1920:r=24", "-vf", "format=yuv420p"];
    return run([...black, ...args.slice(args.indexOf("-r"))]);
  });

  // One shot changes. Its cast is not sent again, and the other shots are taken from the first film.
  await use("scene", { shots: [{ id: "end", camera: { angle: -20 } }] });
  await use("scene_look", { shots: ["end"] });
  await use("film_scene", { saw: [saw("end", "yes", "the boy looks round at the closed door")] });
  const again = filmId();
  expect(again).not.toBe(id);
  const second = await here.filmed(again, SHOP_SECONDS * 1000);
  expect(drawn).toEqual(["full-2.mp4", "again-2.mp4"]);
  expect(sceneOf(second)!.broken).toEqual([]);
  const hashes = (a: typeof film) => sceneOf(a)!.shots.map((s) => s.hash);
  expect(hashes(second).slice(0, 2)).toEqual(hashes(film).slice(0, 2));
  expect(hashes(second)[2]).not.toBe(hashes(film)[2]);
  expect(sceneOf(await stored(id))!.old).toBe(true);
  expect(await services.scenes.known(ana.userId, projectId)).toMatchObject({
    cast: { tom: { kind: "person" }, ivy: { kind: "person" } },
  });
});
