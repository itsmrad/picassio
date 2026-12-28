import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { sceneOf } from "../src/scenes/film.ts";
import { SHOP, SHOP_SECONDS, saw, storyServer } from "./scene-story.ts";

/** A whole film through the tools of the chat. */
vi.setConfig({ testTimeout: 300_000, hookTimeout: 60_000 });

let here: Awaited<ReturnType<typeof storyServer>>;
beforeAll(async () => {
  here = await storyServer();
});
afterAll(() => here?.server.close());

/** To look at by eye. */
const { SCENE_OUT } = process.env;

test("a story becomes a film on the timeline", async () => {
  const { services } = here;
  const { session, use, filmId } = await here.newProject();
  await use("scene", { title: "The cake", label: "PART 1", ...SHOP });
  const seen = await use("scene_look", {});
  const filming = await use("film_scene", {
    saw: [
      saw("claim", "yes", "a woman with curls talks to somebody"),
      saw("both", "yes", "a boy looks at the counter, and she stands beside him"),
      saw("end", "yes", "a scared boy pulls at a door that stays shut"),
    ],
  });
  const film = await here.filmed(filmId(), SHOP_SECONDS * 1000);
  // Every frame was looked at, and the model is told.
  expect(sceneOf(film)!.broken).toEqual([]);
  const [, file] = /as file (\w+)/.exec(filming.text)!;
  expect((await use("progress", { files: [file] })).text).toContain("nothing is black, frozen");
  expect(session.doc.canvas).toMatchObject({ width: 1080, height: 1920, fps: 24 });
  const roles = session.doc.tracks.filter((t) => t.clips.length).map((t) => t.role);
  expect(new Set(roles)).toEqual(new Set(["main", "captions", "music", "sfx", "overlay"]));
  if (!SCENE_OUT) return;
  mkdirSync(SCENE_OUT, { recursive: true });
  writeFileSync(join(SCENE_OUT, "look.jpg"), seen.images![0]!.data);
  const path = join(services.config.DATA_DIR, "film.mp4");
  await services.storage.getFile(film.files.original!, path);
  copyFileSync(path, join(SCENE_OUT, "film.mp4"));
});
