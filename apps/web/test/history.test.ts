import { expect, test } from "vitest";
import { possibleSteps } from "../src/editor/history.ts";

const edit = { kind: "edit" as const, undone: false, mine: true };
const undone = { kind: "edit" as const, undone: true, mine: true };
const undo = { kind: "undo" as const, undone: false, mine: true };
const redo = { kind: "redo" as const, undone: false, mine: true };

test("undo and redo are possible only when there is something to step to", () => {
  // Newest first, as the server sends them.
  expect(possibleSteps([])).toEqual({ undo: false, redo: false });
  expect(possibleSteps([edit])).toEqual({ undo: true, redo: false });
  expect(possibleSteps([undo, undone])).toEqual({ undo: false, redo: true });
  expect(possibleSteps([redo, undo, edit])).toEqual({ undo: true, redo: false });
  expect(possibleSteps([redo, undo, undo, edit, undone])).toEqual({ undo: true, redo: true });
  expect(possibleSteps([edit, undo, undone])).toEqual({ undo: true, redo: false });
  // What somebody else did in between is not in the way, and cannot be undone here.
  const theirs = { ...edit, mine: false };
  expect(possibleSteps([theirs])).toEqual({ undo: false, redo: false });
  expect(possibleSteps([theirs, undo, undone])).toEqual({ undo: false, redo: true });
});

test("nothing is ruled out when older revisions may follow", () => {
  expect(possibleSteps(Array(200).fill(undo))).toMatchObject({ undo: true });
  expect(possibleSteps(Array(200).fill(redo))).toEqual({ undo: true, redo: true });
});
