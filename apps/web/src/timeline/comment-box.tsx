import { type FormEvent, useEffect, useRef, useState } from "react";
import { useEditor } from "../editor/store.ts";
import { ago } from "../lib/format.ts";
import { Button } from "../ui/button.tsx";
import { Textarea } from "../ui/textarea.tsx";
import type { Comment } from "./comments.tsx";
import { timecode } from "./view.ts";

interface ThreadProps {
  pin: Comment[];
  fps: number;
  onDone(comment: Comment): void;
  onDelete(comment: Comment): void;
}
/** The comments that share a pin. */
export function Thread({ pin, fps, onDone, onDelete }: ThreadProps) {
  const isViewer = useEditor((s) => s.role === "viewer");
  return (
    <ul className="flex flex-col gap-3">
      {pin.map((comment) => (
        <li key={comment.id}>
          <p className="text-sm text-text-2">
            <span className="tabular-nums">{timecode(comment.atMs, fps)}</span>,{" "}
            {ago(comment.createdAt)}
            {comment.done && ", done"}
          </p>
          {comment.name && (
            <p className="wrap-anywhere mt-1 font-medium">
              <bdi>{comment.name}</bdi>{" "}
              <span className="font-normal text-text-2">through the public link</span>
            </p>
          )}
          <p className="wrap-anywhere mt-1 whitespace-pre-wrap">{comment.text}</p>
          {!isViewer && (
            <div className="mt-2 flex items-center gap-1">
              <Button size="sm" onClick={() => onDone(comment)}>
                {comment.done ? "Not done" : "Mark as done"}
              </Button>
              {comment.mayDelete && <Delete onDelete={() => onDelete(comment)} />}
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Asks by its second press, because a comment cannot be brought back. */
function Delete({ onDelete }: { onDelete(): void }) {
  const tell = useEditor((s) => s.tell);
  const [asked, setAsked] = useState(false);
  const ask = () => {
    setAsked(true);
    tell("Press again to delete for good");
  };
  return (
    <Button
      size="sm"
      look={asked ? "danger" : "quiet"}
      onClick={asked ? onDelete : ask}
      onBlur={() => setAsked(false)}
    >
      {asked ? "Delete for good" : "Delete"}
    </Button>
  );
}

interface WriteProps {
  label: string;
  unsent: { current: string };
  onSave(text: string): Promise<void>;
}
export function Write({ label, unsent, onSave }: WriteProps) {
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  // On a slow connection the popover opened without it, and has the focus itself.
  useEffect(() => {
    if (document.activeElement === field.current?.closest("[role=dialog]")) field.current?.focus();
  }, []);
  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (!unsent.current.trim()) return;
    setBusy(true);
    await onSave(unsent.current);
    setBusy(false);
  };
  return (
    <form onSubmit={send} className="flex flex-col gap-2">
      <Textarea
        ref={field}
        aria-label={label}
        placeholder="What should change here?"
        rows={3}
        maxLength={2000}
        className="max-h-60"
        defaultValue={unsent.current}
        onChange={(e) => {
          unsent.current = e.target.value;
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !busy)
            e.currentTarget.form!.requestSubmit();
        }}
      />
      <Button type="submit" size="sm" busy={busy} className="self-end">
        Add comment
      </Button>
    </form>
  );
}
