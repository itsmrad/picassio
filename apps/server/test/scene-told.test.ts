import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { SHOP, saw, storyServer } from "./scene-story.ts";

/** What has to be seen and said before a film is made. A real browser draws the shots. */
vi.setConfig({ testTimeout: 200_000, hookTimeout: 60_000 });

let here: Awaited<ReturnType<typeof storyServer>>;
beforeAll(async () => {
  // What it orders stays in the queue: other tests film.
  here = await storyServer({ films: false });
});
afterAll(() => here?.server.close());

test("a film is made when each shot was seen and shows its sentence", async () => {
  const { use, filmId } = await here.newProject();
  const wrote = await use("scene", { title: "The cake", label: "PART 1", ...SHOP });
  expect(wrote.text).toContain("3 shots, 2.0s");
  await expect(use("film_scene", {})).rejects.toThrow("You have not seen these shots");
  const seen = await use("scene_look", {});
  expect(seen.images).toHaveLength(1);

  // Seen is not enough: it has to say what each shot shows. One that shows nothing goes back.
  expect(seen.text).toContain('claim: ivy: "[This cake is] alive."');
  await expect(use("film_scene", {})).rejects.toThrow("Say in saw what you see");
  const shows = [
    saw("claim", "partly", "a woman with curls talks to somebody"),
    saw("both", "yes", "a boy looks at the counter, and she stands beside him"),
    saw("end", "no", "a boy looks to the side"),
  ];
  await expect(use("film_scene", { saw: shows })).rejects.toThrow(
    "You saw: a boy looks to the side",
  );
  await use("scene", { shots: [{ id: "end", camera: { angle: 30 } }] });
  await expect(use("film_scene", {})).rejects.toThrow("since they last changed: end.");
  const closer = await use("scene_look", {});
  expect(closer.said).toBe("Looked at 1 shots");
  const filming = await use("film_scene", {
    saw: [saw("end", "yes", "a scared boy pulls at a door that stays shut")],
  });
  expect(filming.text).toContain("show theirs only in part: claim. Say so.");
  expect(filming.text).toContain("there is sound from start to end");
  expect(filming.text).toContain("Filming 3 shots");
  expect((await here.stored(filmId())).status).toBe("processing");
});
