import { createCanvas } from "@napi-rs/canvas";
import { type Area, FREE_IN_ALL, type ProjectDoc, SAFE } from "@picassio/core";
import { type Ctx, drawFrame } from "@picassio/render";
import { registerFonts } from "@picassio/render/node";
import { Film, planFilm } from "@picassio/scenes";
import { Acting } from "@picassio/scenes/act";
import { letteringOf } from "@picassio/scenes/effects/room";
import { expect, test } from "vitest";
import * as stories from "../../../packages/scenes/test/stories/index.ts";
import type { Story } from "../../../packages/scenes/test/stories/tell.ts";
import { hung, voicesOf } from "../../../packages/scenes/test/told.ts";
import { projectOf } from "../src/scenes/finished.ts";

const [WIDE, HIGH] = [270, 480];

/** Where something is written at a moment, measured on the drawn picture. */
function writtenAt(doc: ProjectDoc, timeMs: number): Area | undefined {
  const canvas = createCanvas(WIDE, HIGH);
  drawFrame(canvas.getContext("2d") as unknown as Ctx, doc, timeMs, { picture: () => null });
  const { data } = canvas.getContext("2d").getImageData(0, 0, WIDE, HIGH);
  const at = { top: 1, bottom: 0, left: 1, right: 0 };
  for (let i = 0; i < WIDE * HIGH; i++) {
    if (data[i * 4]! + data[i * 4 + 1]! + data[i * 4 + 2]! < 200) continue;
    const [x, y] = [(i % WIDE) / WIDE, Math.floor(i / WIDE) / HIGH];
    at.left = Math.min(at.left, x);
    at.right = Math.max(at.right, x + 1 / WIDE);
    at.top = Math.min(at.top, y);
    at.bottom = Math.max(at.bottom, y + 1 / HIGH);
  }
  return at.right ? at : undefined;
}

/** By how much something leaves the free area, as a part of the picture. */
const outside = (at: Area) =>
  Math.max(
    FREE_IN_ALL.top - at.top,
    at.bottom - FREE_IN_ALL.bottom,
    FREE_IN_ALL.left - at.left,
    at.right - FREE_IN_ALL.right,
  );

test("what the editor calls free is free in every app", () => {
  expect(outside(SAFE)).toBeLessThanOrEqual(0);
});

/** Letters of Hindi reach further up and down. */
const hindi: Pick<Story, "film" | "phrases"> = {
  phrases: { one: "मेरे कुत्ते", two: "और वह" },
  film: {
    title: "रोटी",
    cast: { ivy: { kind: "person" } },
    places: { yard: { ground: "grass", people: { ivy: { at: [0, 0] } } } },
    shots: [
      { id: "one", place: "yard", text: "मेरे कुत्ते ने दादी की रोटियाँ चुराईं।" },
      { id: "two", place: "yard", text: "और वह बग़ीचे में ज़िम्मेदारी से छिप गया!" },
    ].map(({ text, ...shot }) => ({ ...shot, says: [{ who: "ivy", text }] })),
  },
};

test.each(Object.entries({ ...stories, hindi }))(
  "nothing that is written in the story %s lies under the buttons of an app",
  (_, story) => {
    registerFonts();
    const input = hung(story);
    const film = Film.parse({
      ...{ ...input, label: "PART 1" },
      // A long sound and a short one, wherever the shot leaves room for them.
      shots: input.shots.map((shot, i) => ({
        ...shot,
        sounds: [{ sound: "pop", word: i % 2 ? "knock knock" : "no", at: 0.1 }],
      })),
    });
    const { plan, problems } = planFilm(film, voicesOf(input));
    expect(problems).toEqual([]);
    const doc = projectOf(plan, film);
    const wrong: string[] = [];
    const tell = (what: string, at: Area) => {
      if (outside(at) > 1 / HIGH)
        wrong.push(`${what}: ${JSON.stringify(at, (_k, v) => (v.toFixed ? +v.toFixed(3) : v))}`);
    };
    for (const track of doc.tracks) {
      const alone = { ...doc, tracks: [track] };
      for (const clip of track.clips) {
        const at = writtenAt(alone, clip.startMs + clip.durationMs / 2);
        const text = clip.type === "caption" ? clip.words.map((w) => w.text).join(" ") : clip.name;
        if (at) tell(`${clip.type} ${clip.type === "text" ? clip.text : text}`, at);
      }
    }
    for (const shot of plan.shots)
      for (const { effect, box } of letteringOf(new Acting(shot), plan.shape))
        tell(`shot ${shot.id}, ${effect.show} ${effect.text}`, {
          ...{ top: box.y - box.high / 2, bottom: box.y + box.high / 2 },
          ...{ left: box.x - box.wide / 2, right: box.x + box.wide / 2 },
        });
    expect(wrong).toEqual([]);
  },
);
