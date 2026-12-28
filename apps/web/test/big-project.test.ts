import { type AssetRef, applyOps, emptyProject, Op, type ProjectDoc } from "@picassio/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { bigProject } from "../e2e/big-project.ts";
import { CaptionsPanel } from "../src/dock/captions-panel.tsx";
import { createEditor, type Editor, EditorContext } from "../src/editor/store.ts";
import { Lane } from "../src/timeline/lane.tsx";

vi.hoisted(() => {
  vi.stubGlobal("localStorage", { getItem: () => null });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {} }));
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("location", new URL("http://localhost"));
  vi.stubGlobal("document", { documentElement: { dataset: {} }, addEventListener() {} });
});

const file = (id: string): AssetRef => ({
  id,
  kind: "video",
  name: id,
  durationMs: 30_000,
  width: 1280,
  height: 720,
  hasAudio: true,
});
const files = { counter: file("counter"), tall: file("tall"), tone: file("tone") };
const change = (doc: ProjectDoc, ops: unknown[]) =>
  applyOps(
    doc,
    ops.map((op) => Op.parse(op)),
  );
const doc = change(emptyProject(), [
  ...Object.values(files).map((asset) => ({ type: "asset.add", asset })),
  ...bigProject(files),
]);
const editorOf = (doc: ProjectDoc) =>
  createEditor({ id: "p", ownerId: "o", name: "Big", doc, revision: 1 }, {} as never);

const draw = (editor: Editor, what: ReactNode) =>
  renderToString(
    createElement(
      QueryClientProvider,
      { client: new QueryClient() },
      createElement(EditorContext.Provider, { value: editor }, what),
    ),
  );

test("the menus on the cuts are not made before someone opens one", () => {
  const editor = editorOf(doc);
  const asked = vi.spyOn(editor, "getState");
  const track = doc.tracks.find((t) => t.id === "trk_main")!;
  const html = draw(
    editor,
    createElement(Lane, {
      track,
      assets: doc.assets,
      height: 72,
      fps: 30,
      pxPerMs: 0.05,
      fromMs: 0,
      toMs: 80_000,
      selected: new Set<string>(),
    }),
  );
  expect(html.match(/data-cut/g)).toHaveLength(39);
  expect(asked.mock.calls.length).toBe(0);
});

test("the words of the captions wait until a drag ends", () => {
  const editor = editorOf(doc);
  const moved = change(doc, [
    { type: "clip.update", clipId: "caption0", patch: { words: [word("dragging")] } },
  ]);
  // Drawn without a browser, a component sees the state that a store began with.
  editor.getInitialState = () => ({ ...editor.getState(), doc: moved, settled: doc });
  const html = draw(editor, createElement(CaptionsPanel));
  expect(html.match(/role="option"/g)).toHaveLength(2000);
  expect(html).not.toContain("dragging");
});
const word = (text: string) => ({ text, startMs: 0, endMs: 300 });
