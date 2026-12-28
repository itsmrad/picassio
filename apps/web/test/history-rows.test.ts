import { expect, it } from "vitest";
import type { Revision } from "../src/editor/history.ts";
import { historyRows } from "../src/pages/history-rows.ts";

const at = (seconds: number) => new Date(Date.UTC(2026, 0, 1) + seconds * 1000).toISOString();
const edit = (revision: number, more: Partial<Revision>): Revision => ({
  revision,
  kind: "edit",
  author: "user",
  label: "Trim clip",
  groupId: null,
  undone: false,
  mine: true,
  person: "Ana",
  createdAt: at(revision),
  ...more,
});

it("keeps the same edit by two people apart, and names the other one", () => {
  const theirs = { mine: false, person: "Ed" };
  const rows = historyRows([edit(3, {}), edit(2, theirs), edit(1, theirs)]);
  expect(rows.map((r) => [r.key, r.count, r.person])).toEqual([
    [3, 1, null],
    [2, 2, "Ed"],
  ]);
});

it("shows an agent turn and a repeated edit as one row each", () => {
  const rows = historyRows([
    edit(8, { kind: "undo", label: "Undo: Trim clip" }),
    edit(7, { undone: true }),
    edit(6, {}),
    edit(5, {}),
    edit(4, { author: "agent", groupId: "g", label: "Cut pauses", undone: true }),
    edit(3, { author: "agent", groupId: "g", label: "Add captions" }),
    edit(2, { label: "Split clip" }),
  ]);
  expect(rows.map((r) => [r.key, r.label, r.count, r.undone])).toEqual([
    [7, "Trim clip", 1, true],
    [6, "Trim clip", 2, false],
    [4, "Add captions", 2, false],
    [2, "Split clip", 1, false],
  ]);
});

it("keeps edits that are minutes apart as separate rows", () => {
  expect(historyRows([edit(90, {}), edit(10, {})])).toHaveLength(2);
});
