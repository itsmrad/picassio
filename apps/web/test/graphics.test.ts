import { applyOps, clipEnd, emptyProject, Op, type OpInput, type ProjectDoc } from "@picassio/core";
import { parseGraphic, TEMPLATES } from "@picassio/graphics";
import { themeOf } from "@picassio/render";
import { expect, test } from "vitest";
import {
  arrange,
  type Content,
  canLeaveOut,
  choiceLabel,
  fieldLabel,
  followRows,
  newRow,
  peopleIn,
  readable,
  sayProblem,
  setAt,
  shapeOf,
  startingContent,
  withContent,
  withOrder,
} from "../src/dock/graphic-content.ts";
import { placeClip } from "../src/dock/place.ts";

/** Drawings have no form. */
const FILLED_IN = Object.keys(TEMPLATES).filter((id) => !TEMPLATES[id]!.pictured);

const run = (doc: ProjectDoc, ops: OpInput[]) =>
  applyOps(
    doc,
    ops.map((op) => Op.parse(op)),
  );
const graphic = (template: string, more: Content = {}): Content => ({
  template,
  theme: "signal",
  content: startingContent(template),
  ...more,
});

test("every template can be added and filled in without knowing it", () => {
  for (const id of FILLED_IN) {
    expect(parseGraphic(graphic(id)), id).toMatchObject({ ok: true });
  }
});

test("a row can be added to any list of any template", () => {
  for (const id of FILLED_IN) {
    const start = graphic(id);
    for (const [name, field] of Object.entries(shapeOf(id).properties ?? {})) {
      const list = (start.content as Content)[name];
      if (!Array.isArray(list) || list.length >= (field.maxItems ?? 60)) continue;
      const add = newRow(field.items!, name, list.length + 1);
      const content = withOrder(start, `content.${name}`, [...list.keys(), { add }]);
      expect(content[name], `${id}.${name}`).toHaveLength(list.length + 1);
      expect(parseGraphic({ ...start, content }), `${id}.${name}`).toMatchObject({ ok: true });
    }
  }
});

test("a new place on the map starts where the last one is", () => {
  const start = graphic("map");
  const { places } = start.content as { places: unknown[] };
  const add = newRow(shapeOf("map").properties!.places!.items!, "places", 5);
  const content = withOrder(start, "content.places", [...places.keys(), { add }]);
  expect((content.places as unknown[]).at(-1)).toEqual(places.at(-1));
  expect(choiceLabel("United States")).toBe("United States");
  expect(choiceLabel("international")).toBe("International");
});

test("a pin can be removed from a place that has a country, and from no other", () => {
  const at = { lat: 33.3, lon: 44.4 };
  const places = [
    { label: "Rome", at, country: "Italy" },
    { label: "Baghdad", at },
  ];
  const start = graphic("map", { content: { places } });
  expect(canLeaveOut(start, "content.places.0.at")).toBe(true);
  expect(canLeaveOut(start, "content.places.1.at")).toBe(false);
});

test("the people of a dialogue are offered by name", () => {
  expect(peopleIn({ people: [{ look: "maya" }, { look: "leo", name: "Dr Rao" }] })).toEqual([
    "Maya",
    "Dr Rao",
  ]);
  expect(peopleIn({ people: [{ look: "maya" }, { look: "maya" }] })).toEqual([
    "Maya (1)",
    "Maya (2)",
  ]);
  expect(peopleIn(startingContent("list"))).toEqual([]);
});

test("each line of a dialogue stays with who says it when people move", () => {
  const people = [{ look: "maya" }, { look: "leo" }];
  const lines = [{ text: "Why?" }, { by: 1, text: "Because." }];
  const start = graphic("dialogue", { content: { people, lines } });
  const after = (order: number[]) => {
    const content = withOrder(start, "content.people", order);
    expect(parseGraphic({ ...start, content })).toMatchObject({ ok: true });
    return (content.lines as { by: number }[]).map((line) => line.by);
  };
  expect(after([1, 0])).toEqual([1, 0]);
  expect(after([1])).toEqual([0, 0]);
  expect(after([0])).toEqual([0, 0]);
});

test("no field is named by a letter or a number", () => {
  const labels = (id: string, shape = shapeOf(id)): string[] => [
    ...Object.entries(shape.properties ?? {}).flatMap(([name, field]) => [
      ...(name === "cue" ? [] : [fieldLabel(id, name)]),
      ...labels(id, field),
    ]),
    ...(shape.items ? labels(id, shape.items) : []),
  ];
  for (const id of FILLED_IN) {
    for (const label of labels(id)) expect(label, id).toMatch(/^[A-Z][a-z]{2}[^\d]*(\(0 to 1\))?$/);
  }
  expect(readable("content.points.1.y2: too long", "trend")).toBe(
    "Points 2, second value: too long",
  );
});

test("a full graphic joins the main track, one for footage starts at the playhead above it", () => {
  let doc = emptyProject();
  const add = (template: string, role: "main" | "overlay", atMs: number) => {
    const clip = { type: "graphic", name: "", durationMs: 3000, graphic: graphic(template) };
    doc = run(doc, placeClip(doc, clip as never, role, atMs).ops);
  };
  add("title", "main", 0);
  add("list", "main", 2000);
  add("lowerThird", "overlay", 1000);
  add("lowerThird", "overlay", 2000);
  add("lowerThird", "overlay", 4000);
  const spans = doc.tracks
    .filter((t) => t.clips.length)
    .map((t) => [t.role, ...t.clips.map((c) => [c.startMs, clipEnd(c)])]);
  expect(spans).toEqual([
    ["main", [0, 3000], [3000, 6000]],
    ["overlay", [1000, 4000]],
    ["overlay", [2000, 5000]],
    // The first track is free at 4 s, but the clip above it plays until 5 s.
    ["overlay", [4000, 7000]],
  ]);
  expect(themeOf(doc)).toBe("signal");
});

test("times set for each item are dropped when their number changes", () => {
  const content = { heading: "Three", items: [{ text: "a" }, { text: "b" }] };
  const timed = graphic("list", { content, beats: [100, 900] });
  expect(withContent(timed, { ...content, heading: "Two" }).beats).toEqual([100, 900]);
  const more = { ...content, items: [...content.items, { text: "c" }] };
  expect(withContent(timed, more)).not.toHaveProperty("beats");
});

test("advice names the field as the form does", () => {
  expect(readable("content.items.0.text: too long to read")).toBe(
    "Items 1, text: too long to read",
  );
  expect(readable("durationMs: too fast. Make it longer")).toBe("Too fast. Make it longer");
  expect(readable("title: runs outside. Shorten it or choose another variant")).toBe(
    "Title: runs outside. Shorten it or choose another layout",
  );
});

test("one field changes without touching the others, and what was typed follows its row", () => {
  const content = { heading: "Three", items: [{ text: "a" }, { text: "b" }, { text: "c" }] };
  expect(setAt(content, "content.items.1.text", "B")).toEqual({
    heading: "Three",
    items: [{ text: "a" }, { text: "B" }, { text: "c" }],
  });
  expect(setAt(content, "content.heading", undefined)).not.toHaveProperty("heading");
  // Someone else removed the row.
  expect(setAt(content, "content.items.7.text", "late")).toEqual(content);

  const typed = { "content.heading": "", "content.items.2.text": "", "content.items.0.text": "x" };
  const upAndGone = [2, 1];
  expect(arrange(content.items, upAndGone)).toEqual([{ text: "c" }, { text: "b" }]);
  expect(followRows(typed, "content.items", upAndGone)).toEqual({
    "content.heading": "",
    "content.items.0.text": "",
  });
});

test("a refused value is explained in plain words", () => {
  const raw = "Too big: expected number to be <=100";
  const percent = { type: "number", minimum: 0, maximum: 100 } as const;
  expect(sayProblem(percent, 200, raw)).toBe("Use a number from 0 to 100.");
  expect(sayProblem({ type: "integer" }, 1.5, raw)).toBe("Use a whole number.");
  expect(sayProblem({ type: "number", minimum: 0 }, -1, raw)).toBe("Use 0 or more.");
  expect(sayProblem({ type: "string" }, " ", raw)).toBe("Write something here.");
  // Within its limits, but wrong next to another field.
  expect(sayProblem(percent, 50, "more than the total")).toBe("More than the total.");
});

test("a list that is refused as a whole says why, in words from the form", () => {
  const start = startingContent("trend") as { points: { x: string }[] };
  const mixed = start.points.with(1, { ...start.points[1]!, x: "1900" });
  const checked = parseGraphic(graphic("trend", { content: { ...start, points: mixed } }));
  const problem = checked.ok ? "" : checked.problems[0]!;
  expect(problem).toMatch(/^content\.points: /);
  const said = sayProblem(shapeOf("trend").properties!.points!, mixed, problem.slice(16));
  expect(said).toMatch(/^The numbers along the bottom must grow .* like "Jan"\.$/);
});

test("a clip that is too short is told in seconds, with the name people see", () => {
  const { minMs, title } = TEMPLATES.trend!;
  expect(readable(`durationMs: ${title} needs at least ${minMs} ms, this has 2000`)).toBe(
    `${title} needs at least ${minMs / 1000} seconds, this has 2. Make the clip longer`,
  );
});
