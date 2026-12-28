import type { Canvas } from "@picassio/core";
import { type ClipBox, cssFont } from "@picassio/render";
import { useEffect, useRef, useState } from "react";
import { useEditorStore } from "../editor/store.ts";
import type { TextClip } from "./stage.ts";

interface Props {
  clip: TextClip;
  box: ClipBox;
  canvas: Canvas;
  /** Screen pixels for each project pixel. */
  scale: number;
  onDone(): void;
}

/** Typing right on the picture. The drawn text is hidden meanwhile, so there is only one. */
export function TextEditor({ box, canvas, scale, onDone, ...props }: Props) {
  const editor = useEditorStore();
  // As it was at the start: hiding the drawn text changes the clip.
  const [clip] = useState(props.clip);
  const [text, setText] = useState(clip.text);
  const field = useRef<HTMLTextAreaElement>(null);
  const finished = useRef(false);
  const { style, transform } = clip;

  useEffect(() => {
    field.current!.focus();
    field.current!.select();
    const { keyframes: _, ...plain } = transform;
    editor.getState().preview([
      {
        type: "clip.update",
        clipId: clip.id,
        patch: { transform: { ...plain, opacity: 0, keyframes: { opacity: [] } } },
      },
    ]);
    return () => void editor.getState().preview(null);
  }, [editor, clip.id, transform]);

  const finish = (keep: boolean) => {
    if (finished.current) return;
    finished.current = true;
    const { preview, commit } = editor.getState();
    preview(null);
    const next = text.trim();
    if (keep && next && next !== clip.text) {
      commit("Edit text", [{ type: "clip.update", clipId: clip.id, patch: { text: next } }]);
    }
    onDone();
  };

  const size = style.size * canvas.height * transform.scale * scale;
  const width = style.maxWidth * canvas.width * transform.scale * scale;
  return (
    <textarea
      ref={field}
      aria-label="Text"
      value={text}
      maxLength={2000}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => finish(true)}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") finish(false);
        if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) finish(true);
      }}
      className="field-sizing-content -translate-x-1/2 -translate-y-1/2 absolute resize-none overflow-hidden rounded-clip bg-[#0004] outline-2 outline-mark"
      style={{
        left: box.x * scale,
        top: box.y * scale,
        width,
        rotate: `${box.rotation}deg`,
        font: cssFont(text, style.font, style.weight, size),
        lineHeight: style.lineHeight,
        letterSpacing: `${style.letterSpacing}em`,
        fontStyle: style.italic ? "italic" : "normal",
        textTransform: style.uppercase ? "uppercase" : "none",
        textAlign: style.align,
        color: style.color,
        backgroundColor: style.background?.color,
      }}
    />
  );
}
