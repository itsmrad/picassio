import type { Marker } from "@picassio/core";
import { useState } from "react";
import { useEditor, useEditorStore } from "../editor/store.ts";
import { MARKERS_PX, useView } from "./view.ts";

/** Named points. Each one lasts until the next, so they read as the scenes of the video. */
export function Markers({ endMs }: { endMs: number }) {
  const markers = useEditor((s) => s.doc.markers);
  const pxPerMs = useView((s) => s.pxPerMs);
  return markers.map((marker, i) => (
    <MarkerView
      key={marker.id}
      marker={marker}
      left={marker.atMs * pxPerMs}
      width={((markers[i + 1]?.atMs ?? Math.max(endMs, marker.atMs)) - marker.atMs) * pxPerMs}
    />
  ));
}

function MarkerView({ marker, left, width }: { marker: Marker; left: number; width: number }) {
  const editor = useEditorStore();
  const [naming, setNaming] = useState(false);
  const isViewer = useEditor((s) => s.role === "viewer");
  const save = (label: string, change: (all: Marker[]) => Marker[]) => {
    const { doc, commit } = editor.getState();
    commit(label, [{ type: "markers.set", markers: change(doc.markers) }]);
  };
  const remove = () => save("Delete marker", (all) => all.filter((m) => m.id !== marker.id));
  const rename = (name: string) => {
    setNaming(false);
    if (name.trim() && name !== marker.name) {
      save("Rename marker", (all) =>
        all.map((m) => (m.id === marker.id ? { ...m, name: name.trim() } : m)),
      );
    }
  };
  const box = { left, width: Math.max(width - 1, naming ? 120 : 10), height: MARKERS_PX };
  if (naming) {
    return (
      <input
        // biome-ignore lint/a11y/noAutofocus: opened by a double-click or Enter on this very marker
        autoFocus
        defaultValue={marker.name}
        aria-label="Marker name"
        maxLength={200}
        className="absolute z-10 bg-bg-3 px-2 text-text-1 text-xs"
        style={box}
        onFocus={(e) => e.target.select()}
        onBlur={(e) => rename(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") rename(e.currentTarget.value);
          if (e.key === "Escape") setNaming(false);
        }}
      />
    );
  }
  return (
    <button
      type="button"
      data-part="marker"
      data-marker={marker.id}
      title={isViewer ? marker.name : `${marker.name}. Double-click to rename, Delete to remove.`}
      className="absolute truncate border-mark border-l-2 bg-bg-2 px-1.5 text-left text-text-2 text-xs hover:bg-bg-3 hover:text-text-1"
      style={box}
      onDoubleClick={() => setNaming(!isViewer)}
      onKeyDown={(e) => {
        if (isViewer) return;
        if (e.key === "Enter") setNaming(true);
        else if (e.key === "Delete" || e.key === "Backspace") remove();
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      {marker.name}
    </button>
  );
}
