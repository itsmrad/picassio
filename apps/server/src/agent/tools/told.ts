import { type FilmInput, MOODS } from "@picassio/scenes";
import { RUNNER, RunLine, runFilm } from "@picassio/scenes/run/tell";
import { TALK_PLACES, TwoLine, twoFilm } from "@picassio/scenes/two/tell";
import { z } from "zod";
import { AppError } from "../../errors.ts";
import { type Change, changed } from "../../scenes/change.ts";
import type { EditSession } from "../session.ts";
import { quoted } from "../view.ts";
import { SceneName, savedText } from "./scenes.ts";
import { defineTool } from "./tool.ts";

/** Films whose words come from the model, and whose shots come from code. */

const Someone = z
  .looseObject({})
  .describe(
    'As in scene_kit: {"kind":"person","hair":"bun","top":"#d9480f"}, {"kind":"person","head":"fox"} for a fox with hands, {"kind":"animal","animal":"cat","colour":"#e8862e"}',
  );
const title = z.string().min(1).max(80);
const mood = z.enum(MOODS).optional().describe("day if not given");

export const storyOverRun = defineTool({
  name: "story_over_run",
  title: "Writing the story over a run",
  description:
    "Write a whole film in which somebody tells a story while they run and jump over an endless course: for a confession, a story from the internet, or parkour behind a story. Read scene_kit with way run first. Send all lines in one call. Code chooses the shots, the post at the start, and the music. To change it, send all of it again.",
  input: z.object({
    scene: SceneName,
    title,
    from: z.string().max(40).optional().describe("The name on the post. Anonymous if not given"),
    runner: Someone.describe("Who tells it and runs: a person as in scene_kit, in clear colours"),
    cast: z.record(z.string(), Someone).optional().describe("Everybody else in shows, by name"),
    lines: z.array(RunLine).min(4).max(24),
    mood,
  }),
  does: "edit",
  async run(session, { scene, cast = {}, ...story }) {
    const names = story.lines.flatMap(({ shows = [] }) => shows.map(({ who }) => who));
    refuseUnknown(names, Object.keys(cast), "shows");
    if (Object.hasOwn(cast, RUNNER)) throw wrong(`"${RUNNER}" is the runner. Use another name.`);
    return write(session, scene, runFilm({ ...story, cast }));
  },
});

export const explainByTwo = defineTool({
  name: "explain_by_two",
  title: "Writing what the two say",
  description:
    "Write a whole film in which two characters explain something to one another in short lines, with a board between them that shows the numbers. Read scene_kit with way two first. Send all lines in one call. Code chooses the shots and the music. To change it, send all of it again.",
  input: z.object({
    scene: SceneName,
    title,
    cast: z.record(z.string(), Someone).describe("The two, by name. The first stands on the left"),
    lines: z.array(TwoLine).min(4).max(24),
    place: z.enum(TALK_PLACES).optional().describe("park if not given"),
    mood,
  }),
  does: "edit",
  async run(session, { scene, ...story }) {
    const names = Object.keys(story.cast);
    if (names.length !== 2) throw wrong(`cast has ${names.length}. There have to be two.`);
    refuseUnknown(
      story.lines.map(({ who }) => who),
      names,
      "who",
    );
    if (!story.lines.some(({ board }) => board && Object.keys(board).length))
      throw wrong("No line has a board. Show the numbers on it in 4 to 6 lines.");
    return write(session, scene, twoFilm(story));
  },
});

const wrong = (text: string) => new AppError(422, "bad_scene", text);

function refuseUnknown(names: string[], known: string[], where: string) {
  const missing = [...new Set(names)].filter((name) => !known.includes(name));
  if (missing.length) throw wrong(`${where}: ${missing.join(", ")} is not in cast.`);
}

/** Puts it in the place of the scene that was there. Words that stay the same keep their voices. */
async function write(session: EditSession, name: string, film: FilmInput) {
  const { ownerId, projectId } = session.options;
  const old = await session.services.scenes.get(ownerId, projectId, name);
  const gone = (what: "cast" | "places") =>
    Object.fromEntries(Object.keys(old?.film[what] ?? {}).map((one) => [one, null]));
  const change = {
    ...film,
    cast: { ...gone("cast"), ...film.cast },
    places: { ...gone("places"), ...film.places },
    order: film.shots.map(({ id }) => id),
  } as unknown as Change;
  const nobody = { cast: {}, places: {} };
  const made = changed(old && { ...old.film, shots: [] }, change, nobody);
  return {
    text: await savedText(session, name, made),
    said: old ? "Changed the scene" : `Wrote ${quoted(film.title)}`,
  };
}
