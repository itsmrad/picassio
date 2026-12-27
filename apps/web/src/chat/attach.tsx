import { projectDurationMs } from "@picassio/core";
import { useQuery } from "@tanstack/react-query";
import { Paperclip } from "lucide-react";
import { useState } from "react";
import { playback } from "../editor/playback.ts";
import { useEditor } from "../editor/store.ts";
import { api, read } from "../lib/api.ts";
import { Button } from "../ui/button.tsx";
import { IconButton } from "../ui/icon-button.tsx";
import { Input } from "../ui/input.tsx";
import { Popover } from "../ui/popover.tsx";
import type { Attachment } from "./types.ts";
import { attachmentName, clock, readClock } from "./words.ts";

function useFiles() {
  const projectId = useEditor((s) => s.projectId);
  return useQuery({
    queryKey: ["chat-files", projectId],
    queryFn: () => read(api.assets.$get({ query: { projectId } })),
  });
}

export function useAttachmentName() {
  const doc = useEditor((s) => s.doc);
  const { data = [] } = useFiles();
  return (attachment: Attachment) => attachmentName(doc, data, attachment);
}

/** Adds a part of the timeline or a file to the message. */
export function AttachMenu({ onAdd }: { onAdd(attachment: Attachment): void }) {
  const [open, setOpen] = useState(false);
  const label = "Attach a part of the video or a file";
  const add = (attachment: Attachment) => {
    onAdd(attachment);
    setOpen(false);
  };
  return (
    <Popover
      label={label}
      open={open}
      onOpenChange={setOpen}
      align="end"
      side="top"
      className="flex w-72 flex-col gap-3"
      trigger={
        <IconButton label={label}>
          <Paperclip aria-hidden />
        </IconButton>
      }
    >
      <TimeRange onAdd={add} />
      <Files onAdd={add} />
    </Popover>
  );
}

function TimeRange({ onAdd }: { onAdd(attachment: Attachment): void }) {
  const lengthMs = useEditor((s) => projectDurationMs(s.doc));
  const [from, setFrom] = useState(() => clock(playback.getState().timeMs));
  const [to, setTo] = useState(() => clock(Math.min(lengthMs, playback.getState().timeMs + 5000)));
  const startMs = readClock(from);
  const endMs = readClock(to);
  const good = startMs !== null && endMs !== null && startMs < endMs && startMs < lengthMs;
  if (!lengthMs) return null;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        // A portal's events still reach the composer's form.
        e.stopPropagation();
        if (good) onAdd({ type: "range", startMs, endMs: Math.min(endMs, lengthMs) });
      }}
    >
      <h3 className="mb-1.5 font-semibold">Part of the video</h3>
      <div className="flex items-center gap-2">
        <Input aria-label="From" value={from} onChange={(e) => setFrom(e.target.value)} />
        <span className="text-text-2">to</span>
        <Input aria-label="To" value={to} onChange={(e) => setTo(e.target.value)} />
        <Button type="submit" disabled={!good}>
          Add
        </Button>
      </div>
      {!good && (
        <p className="mt-1 text-sm text-text-2">
          Write times like 0:12.5, inside the {clock(lengthMs)} of this video.
        </p>
      )}
    </form>
  );
}

function Files({ onAdd }: { onAdd(attachment: Attachment): void }) {
  const files = useFiles();
  const ready = files.data?.filter((a) => a.status === "ready" && a.source !== "export") ?? [];
  return (
    <section>
      <h3 className="mb-1 font-semibold">File</h3>
      {files.isError && <p className="text-sm text-text-2">{files.error.message}</p>}
      {files.data && !ready.length && (
        <p className="text-sm text-text-2">
          No files yet. Add some in the Library, then attach them here.
        </p>
      )}
      <ul className="-mx-1.5 max-h-56 overflow-y-auto">
        {ready.map((a) => (
          <li key={a.id}>
            <button
              type="button"
              className="flex w-full items-center gap-2 rounded-control px-1.5 py-1 max-md:min-h-11 text-left hover:bg-bg-3"
              onClick={() => onAdd({ type: "file", assetId: a.id })}
            >
              <span className="h-6 w-8 flex-none overflow-hidden rounded-clip bg-bg-3">
                {a.kind !== "audio" && (
                  <img
                    src={`/api/assets/${a.id}/files/thumb`}
                    alt=""
                    className="size-full object-cover"
                    onError={(e) => {
                      e.currentTarget.hidden = true;
                    }}
                  />
                )}
              </span>
              <span className="truncate">{a.name}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
