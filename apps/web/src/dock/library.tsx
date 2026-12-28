import {
  type AssetKind,
  clipEnd,
  findClip,
  type ProjectDoc,
  type Sound,
  type TrackRole,
} from "@picassio/core";
import { useQueryClient } from "@tanstack/react-query";
import { Link as LinkIcon, Mic, Upload as UploadIcon } from "lucide-react";
import { type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { create } from "zustand";
import { playback } from "../editor/playback.ts";
import { useEditor, useEditorStore } from "../editor/store.ts";
import { auth } from "../lib/api.ts";
import { readAgain } from "../lib/queries.ts";
import { Button } from "../ui/button.tsx";
import { Dialog } from "../ui/dialog.tsx";
import { EmptyState } from "../ui/empty-state.tsx";
import { IconButton } from "../ui/icon-button.tsx";
import { Input } from "../ui/input.tsx";
import { Loading } from "../ui/loading.tsx";
import { Menu } from "../ui/menu.tsx";
import { part } from "../ui/part.tsx";
import { Segmented } from "../ui/segmented.tsx";
import { type Option, Select } from "../ui/select.tsx";
import { type Action, isTyping, useFinder } from "../ui/shortcuts.ts";
import { AssetCard } from "./asset-card.tsx";
import { type Asset, applyStarted, isSeeThrough, refOf, useAssets } from "./assets.ts";
import { fitIn, musicStart, takeShape } from "./fit.ts";
import { fetchLink, LinkForm } from "./link-form.tsx";
import { placeAsset, placeOnTop, roleOf } from "./place.ts";
import { openRecorder, type Kind as Recordable, useRecorder } from "./recording.ts";
import { forgetStock } from "./stock-search.ts";
import { ACCEPT, addFiles, resumeUploads, sayProblems } from "./uploads.ts";

const waiting = <Loading className="px-4 py-1.5" />;
export const Recorder = part(async () => (await import("./recorder.tsx")).Recorder, waiting);
export const Stock = part(async () => (await import("./stock.tsx")).Stock, waiting);
const loadSounds = () => import("./sounds.tsx");
const Sounds = part(async () => (await loadSounds()).Sounds, waiting);

type Scope = "project" | "all";
const SCOPES: Option<Scope>[] = [
  { value: "project", label: "This project" },
  { value: "all", label: "Everything" },
];
type Kind = AssetKind | "any";
const KINDS: Option<Kind>[] = [
  { value: "any", label: "All kinds" },
  { value: "video", label: "Video" },
  { value: "image", label: "Pictures" },
  { value: "audio", label: "Sound" },
];

/** Adds files to the open project, and says which could not be used. */
export const upload = async (projectId: string, files: File[]) =>
  sayProblems(await addFiles(files, projectId));

type Source = "media" | "stock" | Sound["kind"];
const SOURCES: Option<Source>[] = [
  { value: "media", label: "Your media" },
  { value: "stock", label: "Stock" },
  { value: "music", label: "Music" },
  { value: "effect", label: "Effects" },
];

interface Shown {
  source: Source;
  scope: Scope;
  kind: Kind;
  search: string;
}
const START: Shown = { source: "media", scope: "project", kind: "any", search: "" };
/** Shows where to record, whatever the library showed. */
export function record(kind: Recordable) {
  show({ source: "media" });
  void openRecorder(kind);
}
export const RECORDINGS: { kind: Recordable; label: string }[] = [
  { kind: "voice", label: "Your voice" },
  { kind: "camera", label: "Your camera" },
  { kind: "screen", label: "Your screen" },
  { kind: "screen and voice", label: "Your screen and voice" },
];
/** What the library shows, kept while another tab is open. */
const useShown = create(() => START);
const show = (part: Partial<Shown>) => useShown.setState(part);

/** Uploads and live changes work for as long as the project is open, whichever tab shows. */
export function useLibrary(projectId: string) {
  const queries = useQueryClient();
  const editor = useEditorStore();
  const { data, error } = useAssets(projectId);
  const resumed = useRef(false);
  const add = useAddToTimeline();
  const [sounds, setSounds] = useState<Action[]>();
  useEffect(() => {
    loadSounds().then(
      ({ soundActions }) => setSounds(soundActions(queries, editor)),
      () => setSounds([]),
    );
  }, [queries, editor]);
  useFinder(() => sounds, sounds);
  useFinder(
    () =>
      (data ?? (error ? [] : undefined))?.map((asset) => ({
        label: asset.name,
        group: "Add to the timeline",
        run: () => add(asset),
        blocked: () =>
          asset.status === "failed"
            ? "This file could not be used. Upload it again."
            : asset.status !== "ready" && "Wait until it is uploaded and prepared.",
      })),
    data,
    error,
  );
  const before = useRef<Asset[]>([]);
  const used = useEditor((s) => Object.keys(s.doc.assets).join());
  const saved = useEditor((s) => s.status === "saved");
  const listed = useRef(used);

  // A file from another project belongs to this one's list from the moment that is saved.
  useEffect(() => {
    if (!saved || listed.current === used) return;
    listed.current = used;
    void readAgain(queries, ["assets", projectId]);
  }, [saved, used, queries, projectId]);

  // Another project starts afresh, and so does another person who signs in on this page.
  useEffect(
    () => () => {
      show(START);
      forgetStock();
    },
    [],
  );

  const me = auth.useSession().data?.user.id;
  useEffect(() => {
    if (!data || !me || resumed.current) return;
    resumed.current = true;
    void resumeUploads(data.filter((a) => a.status === "uploading" && a.ownerId === me));
  }, [data, me]);

  useEffect(() => {
    const arrived = data?.filter((a) => {
      const was = before.current.find((b) => b.id === a.id)?.status;
      return a.status === "ready" && was && was !== "ready";
    });
    before.current = data ?? [];
    if (arrived?.length)
      editor.getState().tell(arrived.map((a) => `${a.name} is ready.`).join(" "));
  }, [data, editor]);

  // The first picture gives an empty project its shape. Once, so that it can be undone.
  const shaped = useRef(false);
  useEffect(() => {
    const first = data?.findLast((a) => a.status === "ready" && a.width);
    if (!first || shaped.current) return;
    shaped.current = true;
    const { doc, commit, say } = editor.getState();
    const { ops, notice } = takeShape(doc, first);
    if (ops.length && commit("Match the first file", ops) && notice) say(notice);
  }, [data, editor]);

  // Files dropped or pasted, and links pasted, anywhere that no other panel wants.
  useEffect(() => {
    const take = (files: FileList | undefined, event: Event) => {
      if (!files?.length || event.defaultPrevented) return;
      event.preventDefault();
      void upload(projectId, [...files]);
    };
    const takeLink = async (link: string) => {
      const { say } = editor.getState();
      try {
        applyStarted(queries, (await fetchLink(link, projectId)).asset);
        say("Getting the video. It arrives in the Library.");
      } catch (error) {
        say((error as Error).message, "error");
      }
    };
    const onPaste = (event: ClipboardEvent) => {
      take(event.clipboardData?.files, event);
      const text = event.clipboardData?.getData("text/plain").trim() ?? "";
      if (event.defaultPrevented || isTyping() || !/^https?:\/\/\S+$/i.test(text)) return;
      event.preventDefault();
      void takeLink(text);
    };
    const onDrop = (event: DragEvent) => take(event.dataTransfer?.files, event);
    const onDragOver = (event: DragEvent) => {
      if (event.dataTransfer?.types.includes("Files")) event.preventDefault();
    };
    window.addEventListener("paste", onPaste);
    window.addEventListener("drop", onDrop);
    window.addEventListener("dragover", onDragOver);
    return () => {
      window.removeEventListener("paste", onPaste);
      window.removeEventListener("drop", onDrop);
      window.removeEventListener("dragover", onDragOver);
    };
  }, [projectId, queries, editor]);
}

/**
 * Puts an asset on the timeline and selects the new clip. The playhead stays, so sound added next
 * starts where the person is. Pictures go after the selected clip, or else to the nearest cut.
 */
export function useAddToTimeline() {
  const editor = useEditorStore();
  return (asset: Asset, role: TrackRole = roleOf(asset)) => {
    const { doc, commit, select, selection, say } = editor.getState();
    const before = selection.map((id) => findClip(doc, id)).find((f) => f?.track.role === "main");
    const { timeMs } = playback.getState();
    const atMs =
      role === "music"
        ? musicStart(doc, timeMs)
        : before && asset.kind !== "audio"
          ? clipEnd(before.clip)
          : timeMs;
    const placed = placeAsset(doc, refOf(asset), atMs, role);
    const { ops, notice } = fitIn(doc, refOf(asset), placed.ops, timeMs);
    if (!commit(`Add ${asset.name}`.slice(0, 200), ops)) return;
    select([placed.clipId]);
    if (notice) say(notice);
  };
}

/** Shows a picture or video over the others at the playhead, and selects it. */
export function useAddOnTop() {
  const editor = useEditorStore();
  return async (asset: Asset) => {
    const { timeMs } = playback.getState();
    // One that cannot be read here is still added, at full size.
    const isSticker = await isSeeThrough(asset).catch(() => false);
    const { doc, commit, select, say } = editor.getState();
    const { ops, clipId, notice } = placeOnTop(doc, refOf(asset), timeMs, isSticker);
    if (!commit(`Add ${asset.name}`.slice(0, 200), ops)) return;
    select([clipId]);
    if (notice) say(notice);
  };
}

const uses = (doc: ProjectDoc) => {
  const count = new Map<string, number>();
  for (const track of doc.tracks)
    for (const clip of track.clips)
      if ("assetId" in clip) count.set(clip.assetId, (count.get(clip.assetId) ?? 0) + 1);
  return count;
};

const matches = (asset: Asset, search: string) =>
  search
    .toLowerCase()
    .split(/\s+/)
    .every((word) => [asset.name, ...asset.tags].some((t) => t.toLowerCase().includes(word)));

export function Library({ onUpload }: { onUpload(): void }) {
  const source = useShown((s) => s.source);
  return (
    <div className="flex h-full flex-col">
      <div className="px-4 pt-1.5 pb-2">
        <Segmented
          label="Where from"
          className="w-full"
          value={source}
          onChange={(source: Source) => show({ source })}
          options={SOURCES}
        />
      </div>
      {/* The space above is for the ring around a field in focus. */}
      <div className="min-h-0 flex-1 overflow-y-auto pt-1">
        {source === "media" ? (
          <YourMedia onUpload={onUpload} />
        ) : source === "stock" ? (
          <Stock />
        ) : (
          <Sounds key={source} kind={source} />
        )}
      </div>
    </div>
  );
}

function YourMedia({ onUpload }: { onUpload(): void }) {
  const projectId = useEditor((s) => s.projectId);
  const doc = useEditor((s) => s.doc);
  const { scope, kind, search } = useShown();
  const uploadButton = useRef<HTMLButtonElement>(null);
  const recordButton = useRef<HTMLButtonElement>(null);
  const [linking, setLinking] = useState(false);
  const isRecording = useRecorder((s) => s.step !== "closed");
  const wasRecording = useRef(false);
  useEffect(() => {
    // The recorder took the focus away with it.
    if (wasRecording.current && !isRecording && document.activeElement === document.body)
      recordButton.current?.focus();
    wasRecording.current = isRecording;
  }, [isRecording]);
  const { data: assets, error, refetch } = useAssets(scope === "all" ? null : projectId);
  const used = useMemo(() => uses(doc), [doc]);

  const shown = assets?.filter(
    (a) => (kind === "any" || a.kind === kind) && matches(a, search.trim()),
  );
  const filtered = kind !== "any" || search.trim() !== "";
  if (isRecording) return <Recorder />;

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-col gap-2 px-4 pb-3">
        <div className="flex gap-2">
          <Input
            type="search"
            aria-label="Search media"
            placeholder="Search media"
            value={search}
            onChange={(e) => show({ search: e.target.value })}
          />
          <Button ref={uploadButton} onClick={onUpload}>
            <UploadIcon /> Upload
          </Button>
          <IconButton label="Paste a link" onClick={() => setLinking(true)}>
            <LinkIcon />
          </IconButton>
          <Menu
            align="end"
            items={RECORDINGS.map(({ kind, label }) => ({ label, onSelect: () => record(kind) }))}
          >
            <Button ref={recordButton}>
              <Mic /> Record
            </Button>
          </Menu>
        </div>
        <div className="flex gap-2">
          <Select
            label="Show media from"
            size="sm"
            className="flex-1"
            value={scope}
            onChange={(scope: Scope) => show({ scope })}
            options={SCOPES}
          />
          <Select
            label="Kind of media"
            size="sm"
            className="flex-1"
            value={kind}
            onChange={(kind: Kind) => show({ kind })}
            options={KINDS}
          />
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
        {shown?.length ? (
          // Cards out of sight cost nothing. With hundreds of them, everything else was slower.
          <ul className="grid grid-cols-2 gap-x-2 gap-y-3 *:[contain-intrinsic-height:auto_110px] *:[content-visibility:auto] *:[overflow-clip-margin:4px]">
            {shown.map((asset) => (
              <AssetCard key={asset.id} asset={asset} uses={used.get(asset.id) ?? 0} />
            ))}
          </ul>
        ) : error ? (
          <EmptyState
            className="h-full"
            title="Your media did not load"
            hint={error.message}
            action={<Button onClick={() => refetch()}>Try again</Button>}
          />
        ) : !shown ? null : filtered ? (
          <EmptyState
            className="h-full"
            title="No media matches"
            action={<Button onClick={() => show({ search: "", kind: "any" })}>Clear search</Button>}
          />
        ) : (
          <EmptyState
            className="h-full"
            title="Nothing here yet"
            hint={
              <>
                <span className="touch:hidden">
                  Drop videos, pictures or sound here, or paste them.
                </span>
                <span className="hidden touch:inline">Add videos, pictures or sound.</span>
              </>
            }
            action={
              <div className="flex flex-wrap justify-center gap-2">
                <Button
                  onClick={() => {
                    // This button goes away when the first file arrives.
                    uploadButton.current?.focus();
                    onUpload();
                  }}
                >
                  Upload files
                </Button>
                <Button onClick={() => setLinking(true)}>Paste a link</Button>
              </div>
            }
          />
        )}
      </div>
      <Dialog open={linking} onClose={() => setLinking(false)} title="Get a video from a link">
        <LinkForm
          label="Paste a link"
          projectId={projectId}
          autoFocus
          onAdded={() => setLinking(false)}
        />
      </Dialog>
    </div>
  );
}

export function FilePicker({
  ref,
  onFiles,
  multiple = true,
}: {
  ref: RefObject<HTMLInputElement | null>;
  onFiles: (files: File[]) => void;
  multiple?: boolean;
}) {
  return (
    <input
      ref={ref}
      type="file"
      hidden
      multiple={multiple}
      accept={ACCEPT}
      onChange={(event) => {
        onFiles([...(event.target.files ?? [])]);
        event.target.value = "";
      }}
    />
  );
}
