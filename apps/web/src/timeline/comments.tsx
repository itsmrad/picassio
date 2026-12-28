import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { InferResponseType } from "hono/client";
import { Check, MessageCircle } from "lucide-react";
import { type FormEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { playback } from "../editor/playback.ts";
import { useEditor } from "../editor/store.ts";
import { api, read } from "../lib/api.ts";
import { listen } from "../lib/events.ts";
import { ago } from "../lib/format.ts";
import { readAgain } from "../lib/queries.ts";
import { Button } from "../ui/button.tsx";
import { Popover } from "../ui/popover.tsx";
import { useFinder } from "../ui/shortcuts.ts";
import { Textarea } from "../ui/textarea.tsx";
import { toast } from "../ui/toast.tsx";
import { MARKERS_PX, ROW_GAP_PX, timecode, useView, view } from "./view.ts";

const route = api.projects[":id"].comments;
type Comment = InferResponseType<typeof route.$get, 200>[number];

const PIN_PX = 20;
/** Low in the row, so that a marker at the same moment can still be clicked above it. */
const PIN_BOX = { width: PIN_PX, height: 16, top: MARKERS_PX + ROW_GAP_PX - 16 };

function useComments() {
  const projectId = useEditor((s) => s.projectId);
  const tell = useEditor((s) => s.tell);
  const queries = useQueryClient();
  const queryKey = ["comments", projectId];
  const { data, error } = useQuery({
    queryKey,
    queryFn: () => read(route.$get({ param: { id: projectId } })),
  });
  useEffect(() => {
    const again = () => void readAgain(queries, ["comments", projectId]);
    return listen(projectId, { comments: again }, again);
  }, [projectId, queries]);
  useEffect(() => {
    if (error) toast(`Your comments did not load. ${error.message}`, { kind: "error" });
  }, [error]);
  /** Saves something and reads the list again. Says so and answers false when it did not work. */
  const save = async (done: string, task: () => Promise<unknown>) => {
    try {
      await task();
      await readAgain(queries, queryKey);
      tell(done);
      return true;
    } catch (error) {
      toast((error as Error).message, { kind: "error" });
      return false;
    }
  };
  const add = (atMs: number, text: string) =>
    save("Comment added", () =>
      read(route.$post({ param: { id: projectId }, json: { atMs, text } })),
    );
  const param = (commentId: string) => ({ id: projectId, commentId });
  return {
    list: data ?? [],
    add,
    setDone: ({ id }: Comment, done: boolean) =>
      save(done ? "Marked as done" : "Marked as not done", () =>
        read(route[":commentId"].$patch({ param: param(id), json: { done } })),
      ),
    remove: ({ id }: Comment) =>
      save("Comment deleted", () => read(route[":commentId"].$delete({ param: param(id) }))),
  };
}

/** Pins in the row of the markers. Those that would cover each other share one. */
export function Comments() {
  const comments = useComments();
  const fps = useEditor((s) => s.doc.canvas.fps);
  const pxPerMs = useView((s) => s.pxPerMs);
  const open = useView((s) => s.comment);
  const isViewer = useEditor((s) => s.role === "viewer");
  // Not in the next project that is opened.
  useEffect(() => close, []);
  const writing = typeof open === "number";
  // The button of a new comment goes when its popover closes, so the focus goes to where it was.
  useLayoutEffect(() => {
    if (!writing) return;
    const before = document.activeElement as HTMLElement | null;
    return () => {
      if (document.activeElement === document.body) before?.focus({ preventScroll: true });
    };
  }, [writing]);
  /** Kept when the popover closes, so that a click beside it loses nothing. */
  const unsent = useRef("");
  useFinder(
    () =>
      comments.list.map((comment) => ({
        label: comment.text,
        group: "Go to a comment",
        detail: timecode(comment.atMs, fps),
        run: () => show(comment),
      })),
    comments.list,
  );

  const pins: Comment[][] = [];
  for (const comment of comments.list) {
    const last = pins.at(-1);
    if (last && (comment.atMs - last[0]!.atMs) * pxPerMs < PIN_PX) last.push(comment);
    else pins.push([comment]);
  }
  const at = (ms: number) => ({
    ...PIN_BOX,
    // Whole at the very beginning, beside the names of the tracks.
    left: Math.max(0, ms * pxPerMs - PIN_PX / 2),
  });

  return (
    // What happens in a popover would otherwise reach the timeline, which would start a drag.
    // biome-ignore lint/a11y/noStaticElementInteractions: only keeps events in
    <div
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
    >
      {pins.map((pin) => {
        const [first] = pin as [Comment];
        const done = pin.every((c) => c.done);
        const time = timecode(first.atMs, fps);
        return (
          <Popover
            key={first.id}
            label={`Comments at ${time}`}
            className="w-72"
            open={pin.some((c) => c.id === open)}
            onOpenChange={(opens) => (opens ? show(first) : close())}
            trigger={
              <button
                type="button"
                aria-label={
                  pin.length > 1
                    ? `${pin.length} comments at ${time}${done ? ", done" : ""}`
                    : `Comment at ${time}${done ? ", done" : ""}: ${first.text}`
                }
                title={pin.length > 1 ? undefined : first.text}
                className={`absolute z-10 grid place-items-center ${done ? "text-text-3" : "text-mark"}`}
                style={at(first.atMs)}
              >
                <Pin done={done} />
              </button>
            }
          >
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
                      <Button size="sm" onClick={() => comments.setDone(comment, !comment.done)}>
                        {comment.done ? "Not done" : "Mark as done"}
                      </Button>
                      {comment.mayDelete && (
                        <Delete
                          onDelete={() => {
                            // The popover stays open for the others under this pin.
                            const other = pin.find((c) => c.id !== comment.id);
                            if (other && open === comment.id) view.setState({ comment: other.id });
                            void comments.remove(comment);
                          }}
                        />
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </Popover>
        );
      })}
      {typeof open === "number" && !isViewer && (
        <Popover
          open
          label={`New comment at ${timecode(open, fps)}`}
          className="w-72"
          onOpenChange={close}
          trigger={
            <button
              type="button"
              aria-label={`New comment at ${timecode(open, fps)}`}
              className="absolute z-10 grid place-items-center text-mark"
              style={at(open)}
            >
              <Pin />
            </button>
          }
        >
          <Write
            label={`New comment at ${timecode(open, fps)}`}
            unsent={unsent}
            onSave={async (text) => {
              if (!(await comments.add(open, text))) return;
              // The person may be writing the next one already.
              if (unsent.current === text) unsent.current = "";
              if (view.getState().comment === open) close();
            }}
          />
        </Popover>
      )}
    </div>
  );
}

const close = () => view.setState({ comment: null });
/** With its picture. */
const show = ({ id, atMs }: Comment) => {
  playback.getState().pause();
  playback.getState().seek(atMs);
  view.setState({ comment: id });
};

const Pin = ({ done }: { done?: boolean }) => (
  <span className="relative">
    <MessageCircle aria-hidden className="size-4 fill-bg-2" />
    {done && <Check aria-hidden className="absolute inset-1 size-2 stroke-3" />}
  </span>
);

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
function Write({ label, unsent, onSave }: WriteProps) {
  const [busy, setBusy] = useState(false);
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
