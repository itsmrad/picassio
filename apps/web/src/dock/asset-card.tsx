import { stripLayout } from "@picassio/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AudioLines, Ellipsis, Image, Plus, TriangleAlert, Video, X } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { useEditor, useEditorStore } from "../editor/store.ts";
import { api, auth, read } from "../lib/api.ts";
import { lacksPreview } from "../preview/preparing.ts";
import { ASSET_DRAG_TYPE } from "../timeline/drop.ts";
import { Button } from "../ui/button.tsx";
import { Dialog } from "../ui/dialog.tsx";
import { IconButton } from "../ui/icon-button.tsx";
import { Input } from "../ui/input.tsx";
import { Menu } from "../ui/menu.tsx";
import { Progress } from "../ui/progress.tsx";
import {
  type Asset,
  applyAsset,
  fileUrl,
  isBeingFetched,
  isPreparing,
  rightsTo,
} from "./assets.ts";
import { clock } from "./clock.ts";
import { prepareAgain, useCanPrepareAgain, useStuckFiles } from "./import.ts";
import { FilePicker, useAddOnTop, useAddToTimeline } from "./library.tsx";
import { Listen } from "./listen.tsx";
import { useDock } from "./open.ts";
import { isLongTalk, SMART } from "./smart.ts";
import { cancelUpload, continueWith, retryUpload, type Upload, useUploads } from "./uploads.ts";
import { Waveform } from "./waveform.tsx";

/** Whose file it is, and what this person may do with it here. */
export function useRights(asset: Asset) {
  const me = auth.useSession().data?.user.id;
  const projectId = useEditor((s) => s.projectId);
  const role = useEditor((s) => s.role);
  return rightsTo(asset, { me, role, projectId });
}

/** Saves a change to an asset and shows it in every list. */
function useAssetActions(asset: Asset) {
  const queries = useQueryClient();
  const editor = useEditorStore();
  const param = { id: asset.id };
  const attempt = async (task: () => Promise<void>) => {
    try {
      await task();
      return true;
    } catch (error) {
      editor.getState().say((error as Error).message, "error");
      return false;
    }
  };
  return {
    change: (json: { name?: string; tags?: string[] }) =>
      attempt(async () => {
        applyAsset(queries, await read(api.assets[":id"].$patch({ param, json })));
      }),
    remove: () =>
      attempt(async () => {
        await read(api.assets[":id"].$delete({ param }));
        // Only now: without a connection the file must stay, or the upload could never go on.
        cancelUpload(asset.id);
        applyAsset(queries, { ...asset, deletedAt: new Date().toISOString() });
      }),
  };
}

export function AssetCard({ asset, uses }: { asset: Asset; uses: number }) {
  const upload = useUploads((s) => s.uploads[asset.id]);
  const stuck = useStuckFiles((s) => s.text);
  // First, because it can have been uploaded elsewhere after it stopped here.
  const filmFailed = asset.film && asset.error;
  if (asset.status === "ready" && !filmFailed) return <ReadyCard asset={asset} uses={uses} />;
  if (isPreparing(asset) && stuck) return <Problem asset={asset} />;
  if (
    asset.status === "failed" ||
    filmFailed ||
    upload?.state === "failed" ||
    upload?.state === "lost"
  )
    return <Problem asset={asset} upload={upload} />;
  return <ArrivingCard asset={asset} upload={upload} />;
}

export const KIND_ICON = { video: Video, image: Image, audio: AudioLines };

type Credit = NonNullable<Asset["attribution"]>;

function ReadyCard({ asset, uses }: { asset: Asset; uses: number }) {
  const add = useAddToTimeline();
  const addOnTop = useAddOnTop();
  const { remove } = useAssetActions(asset);
  const queries = useQueryClient();
  const rights = useRights(asset);
  const editor = useEditorStore();
  const [dialog, setDialog] = useState<"rename" | "tags" | "delete" | null>(null);
  const audio = asset.kind === "audio";
  const close = () => setDialog(null);
  const copyCredit = async ({ title, author, license, licenseUrl, sourceUrl }: Credit) => {
    const { say } = editor.getState();
    const by = author ? ` by ${author}` : "";
    try {
      await navigator.clipboard.writeText(
        [`"${title}"${by}, ${sourceUrl}`, license, licenseUrl].filter(Boolean).join(", "),
      );
      say("Credit copied. Paste it where you publish the video.");
    } catch {
      say("The credit could not be copied. Allow this page to use the clipboard.", "error");
    }
  };

  return (
    <li className="group relative min-w-0">
      <Frame>
        {/* biome-ignore lint/a11y/useSemanticElements: it can be dragged, which a button cannot everywhere */}
        <div
          role="button"
          tabIndex={0}
          aria-label={`Add ${asset.name} to the timeline`}
          title={asset.name}
          draggable
          className="peer h-full outline-none"
          onDragStart={(event) => {
            event.dataTransfer.setData(ASSET_DRAG_TYPE, JSON.stringify({ assetId: asset.id }));
            event.dataTransfer.effectAllowed = "copy";
          }}
          onDoubleClick={() => add(asset)}
          // A screen reader sends a click that no pointer made. One of a pointer counts from 1.
          onClick={(event) => event.detail === 0 && add(asset)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" && event.key !== " ") return;
            event.preventDefault();
            add(asset);
          }}
        >
          {audio ? <Waves asset={asset} /> : <Picture asset={asset} />}
        </div>
        {audio && <ListenTo asset={asset} />}
        <span className="absolute right-1 bottom-1 opacity-0 group-hover:opacity-100 touch:opacity-100">
          {/* For a pointer. The picture does the same for keys and screen readers. */}
          <IconButton
            size="sm"
            tabIndex={-1}
            aria-hidden
            className="bg-bg-1"
            label="Add to timeline"
            onClick={() => add(asset)}
          >
            <Plus />
          </IconButton>
        </span>
      </Frame>
      <Caption
        name={asset.name}
        detail={
          <>
            {asset.durationMs ? clock(asset.durationMs) : "Picture"}
            {uses > 0 && <> · used {uses === 1 ? "once" : `${uses} times`}</>}
          </>
        }
      >
        <Menu
          align="end"
          items={[
            ...(audio
              ? [
                  { label: "Add as voice", onSelect: () => add(asset, "voice") },
                  { label: "Add as music", onSelect: () => add(asset, "music") },
                  { label: "Add as sound effect", onSelect: () => add(asset, "sfx") },
                ]
              : [
                  { label: "Add to timeline", onSelect: () => add(asset) },
                  { label: "Add on top", onSelect: () => void addOnTop(asset) },
                ]),
            isLongTalk(asset) && {
              label: SMART.moments.title,
              onSelect: () => useDock.setState({ moments: { id: asset.id, name: asset.name } }),
            },
            "separator",
            rights.mayChange && { label: "Rename", onSelect: () => setDialog("rename") },
            rights.mayChange && { label: "Tags", onSelect: () => setDialog("tags") },
            rights.isMine &&
              !!asset.error &&
              lacksPreview(asset) && {
                label: "Make the preview again",
                onSelect: () =>
                  void prepareAgain(queries, asset).catch((e) =>
                    editor.getState().say(e.message, "error"),
                  ),
              },
            {
              label: "Download",
              onSelect: () => window.location.assign(`/api/assets/${asset.id}/download`),
            },
            asset.attribution && {
              label: "Copy credit",
              onSelect: () => void copyCredit(asset.attribution!),
            },
            rights.mayDelete && "separator",
            rights.mayDelete && {
              label: "Delete",
              danger: true,
              onSelect: () => setDialog("delete"),
            },
          ]}
        >
          <button
            type="button"
            aria-label={`More for ${asset.name}`}
            className="grid size-6 touch:size-11 shrink-0 place-items-center rounded-control text-text-2 hover:bg-bg-3 hover:text-text-1"
          >
            <Ellipsis className="size-3.5" />
          </button>
        </Menu>
      </Caption>
      {(dialog === "rename" || dialog === "tags") && (
        <EditDialog asset={asset} field={dialog} onClose={close} />
      )}
      {dialog === "delete" && (
        <Dialog
          open
          onClose={close}
          title={`Delete ${asset.name}?`}
          footer={
            <>
              <Button onClick={close}>Cancel</Button>
              <Button look="danger" onClick={() => remove().then(close)}>
                Delete
              </Button>
            </>
          }
        >
          It leaves your library. Clips already on a timeline keep working.
          {asset.source === "export" &&
            " If it has a public link, the link stops working, and comments sent through it are deleted in 7 days."}
        </Dialog>
      )}
    </li>
  );
}

const Frame = ({ children }: { children: ReactNode }) => (
  <div className="relative aspect-video overflow-hidden rounded-clip bg-bg-0 outline-focus outline-offset-1 has-[>[role=button]:focus-visible]:outline-2">
    {children}
  </div>
);

const Caption = ({
  name,
  detail,
  children,
}: {
  name: string;
  detail: ReactNode;
  children?: ReactNode;
}) => (
  <div className="flex items-start gap-1 pt-1">
    <div className="min-w-0 flex-1">
      <p className="truncate text-sm">{name}</p>
      <p className="truncate text-text-3 text-xs">{detail}</p>
    </div>
    {children}
  </div>
);

/** The thumbnail. Moving the pointer across a video runs through it. */
export function Picture({ asset }: { asset: Asset }) {
  const [at, setAt] = useState<number | null>(null);
  const { durationMs, width, height } = asset;
  const strip =
    asset.files.includes("strip") && durationMs && width && height
      ? stripLayout({ durationMs, width, height })
      : null;
  const tile = strip && at !== null ? Math.min(strip.tiles - 1, Math.floor(at * strip.tiles)) : 0;
  return (
    <div
      // What is drawn changes under the pointer. In Safari's engine a double click whose first
      // click hit something that is gone by the second one is lost.
      className="grid h-full place-items-center *:pointer-events-none"
      onPointerMove={(event) => {
        const box = event.currentTarget.getBoundingClientRect();
        setAt(Math.min(0.999, Math.max(0, (event.clientX - box.left) / box.width)));
      }}
      onPointerLeave={() => setAt(null)}
    >
      {strip && at !== null ? (
        <>
          <div
            className="h-full max-w-full"
            style={{
              aspectRatio: `${strip.tileWidth} / ${strip.tileHeight}`,
              backgroundImage: `url(${fileUrl(asset.id, "strip")})`,
              backgroundSize: `${strip.tiles * 100}% 100%`,
              backgroundPositionX: strip.tiles > 1 ? `${(tile / (strip.tiles - 1)) * 100}%` : 0,
            }}
          />
          <span
            className="absolute inset-y-0 w-px bg-(--playhead) shadow-[0_0_0_1px_var(--playhead-case)]"
            style={{ left: `${at * 100}%` }}
          />
          <span className="absolute bottom-1 left-1 rounded-clip bg-bg-1 px-1 text-xs">
            {clock(at * durationMs!)}
          </span>
        </>
      ) : asset.files.includes("thumb") ? (
        <img
          src={fileUrl(asset.id, "thumb")}
          alt=""
          draggable={false}
          loading="lazy"
          className="absolute inset-0 h-full w-full object-contain"
        />
      ) : (
        <Image className="size-5 text-text-3" />
      )}
    </div>
  );
}

const Waves = ({ asset }: { asset: Asset }) => (
  <div className="h-full px-2 py-3 text-text-3">
    <Waveform asset={asset} />
  </div>
);

const ListenTo = ({ asset }: { asset: Asset }) => (
  <span className="absolute bottom-1 left-1">
    <Listen
      name={asset.name}
      src={fileUrl(asset.id, asset.files.includes("proxy") ? "proxy" : "original")}
    />
  </span>
);

export const SoundPicture = ({ asset }: { asset: Asset }) => (
  <>
    <Waves asset={asset} />
    <ListenTo asset={asset} />
  </>
);

/** How far a video from a link is. Only whoever asked for it sees that. */
const useFetching = ({ id }: Asset, enabled: boolean) =>
  useQuery({
    queryKey: ["fetching", id],
    queryFn: () =>
      read(api.assets[":id"].jobs.$get({ param: { id }, query: { type: "asset.link" } })),
    enabled,
    refetchInterval: 1000,
  }).data?.[0];

/** Being uploaded, fetched from a link, or prepared. */
function ArrivingCard({ asset, upload }: { asset: Asset; upload?: Upload }) {
  const { remove } = useAssetActions(asset);
  const { isMine } = useRights(asset);
  const Icon = KIND_ICON[asset.kind];
  const projectId = useEditor((s) => s.projectId);
  const fetching = isBeingFetched(asset);
  const job = useFetching(asset, fetching && isMine);
  const share = upload ? upload.sentBytes / upload.totalBytes : (job?.progress ?? 0);
  const status = fetching
    ? `Getting the video${job ? `, ${Math.floor(share * 100)}%` : ""}`
    : asset.status === "processing"
      ? "Preparing"
      : upload?.state === "queued"
        ? "Waiting"
        : upload?.state === "offline"
          ? `Offline, at ${Math.floor(share * 100)}%`
          : upload
            ? `Uploading, ${Math.floor(share * 100)}%`
            : !isMine
              ? "Someone else is uploading this"
              : asset.projectId === projectId
                ? "Uploading in another window"
                : "Uploading in another project";
  return (
    <li className="min-w-0">
      <Frame>
        <Icon className="absolute inset-0 m-auto size-5 text-text-3" />
        {(upload || (fetching && job)) && (
          <div className="absolute inset-x-2 bottom-2">
            <Progress value={share} label={`${fetching ? "Getting" : "Uploading"} ${asset.name}`} />
          </div>
        )}
      </Frame>
      <Caption name={asset.name} detail={<span title={status}>{status}</span>}>
        {(asset.status === "uploading" || fetching) && isMine && (
          <IconButton
            size="sm"
            label={fetching ? `Stop getting ${asset.name}` : `Cancel upload of ${asset.name}`}
            onClick={remove}
          >
            <X />
          </IconButton>
        )}
      </Caption>
    </li>
  );
}

/** For a film that failed. It keeps its place on the timeline. */
export function FilmAgain({ asset }: { asset: Asset }) {
  const queries = useQueryClient();
  const editor = useEditorStore();
  const { mayChange } = useRights(asset);
  const [asking, setAsking] = useState(false);
  if (!mayChange) return null;
  const film = async () => {
    setAsking(true);
    try {
      const param = { id: asset.id };
      applyAsset(queries, await read(api.assets[":id"]["film-again"].$post({ param })));
    } catch (error) {
      editor.getState().say((error as Error).message, "error");
    }
    setAsking(false);
  };
  return (
    <Button size="sm" busy={asking} onClick={() => void film()}>
      Film it again
    </Button>
  );
}

/** Says what went wrong and what to do. Takes a full row, so the text has room. */
function Problem({ asset, upload }: { asset: Asset; upload?: Upload }) {
  const { remove } = useAssetActions(asset);
  const { mayDelete } = useRights(asset);
  const editor = useEditorStore();
  const picker = useRef<HTMLInputElement>(null);
  const [checking, setChecking] = useState(false);
  const lost = upload?.state === "lost";
  const stuck = useStuckFiles();
  const queries = useQueryClient();
  const canPrepareAgain = useCanPrepareAgain(asset);
  const waits = isPreparing(asset);
  const again = async () => {
    if (waits) return stuck.again();
    setChecking(true);
    await prepareAgain(queries, asset).catch((e) => editor.getState().say(e.message, "error"));
    setChecking(false);
  };
  const goOnWith = async (file: File) => {
    const { say } = editor.getState();
    setChecking(true);
    try {
      if (!(await continueWith(asset.id, file)))
        say(`That is not the same file as ${asset.name}.`, "error");
    } catch (error) {
      say((error as Error).message, "error");
    }
    setChecking(false);
  };
  const text = lost
    ? `Stopped at ${Math.floor((upload.sentBytes / upload.totalBytes) * 100)}%. Choose the same file to continue.`
    : (waits && stuck.text) ||
      upload?.error ||
      asset.error ||
      "This file could not be used. Upload it again.";
  return (
    <li className="col-span-2 rounded-control bg-bg-2 p-3">
      <p className="flex items-center gap-2 text-sm">
        <TriangleAlert className={`size-4 shrink-0 ${lost ? "text-warn" : "text-danger"}`} />
        <span className="truncate font-medium">{asset.name}</span>
      </p>
      <p className="mt-1 text-sm text-text-2">{text}</p>
      <div className="mt-2 flex gap-2">
        {lost && (
          <>
            <Button size="sm" busy={checking} onClick={() => picker.current?.click()}>
              Choose file
            </Button>
            <FilePicker
              ref={picker}
              multiple={false}
              onFiles={([file]) => file && void goOnWith(file)}
            />
          </>
        )}
        {upload?.state === "failed" && (
          <Button size="sm" onClick={() => retryUpload(asset.id)}>
            Try again
          </Button>
        )}
        {asset.film && <FilmAgain asset={asset} />}
        {(waits || canPrepareAgain) && (
          <Button size="sm" busy={checking} onClick={again}>
            Try again
          </Button>
        )}
        {mayDelete && (
          <Button size="sm" look="quiet" className="first:-ml-2" onClick={remove}>
            Remove
          </Button>
        )}
      </div>
    </li>
  );
}

function EditDialog({
  asset,
  field,
  onClose,
}: {
  asset: Asset;
  field: "rename" | "tags";
  onClose: () => void;
}) {
  const { change } = useAssetActions(asset);
  const renaming = field === "rename";
  const [value, setValue] = useState(renaming ? asset.name : asset.tags.join(", "));
  const tags = [...new Set(value.split(",").map((t) => t.trim()))].filter(Boolean);
  const problem = renaming
    ? null
    : tags.length > 30
      ? "Use up to 30 tags."
      : tags.some((t) => t.length > 40)
        ? "Keep each tag under 40 letters."
        : null;
  const ready = renaming ? !!value.trim() : !problem;
  const save = async () => {
    if (await change(renaming ? { name: value.trim() } : { tags })) onClose();
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={renaming ? "Rename" : "Tags"}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button look="primary" disabled={!ready} onClick={save}>
            Save
          </Button>
        </>
      }
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (ready) void save();
        }}
      >
        <Input
          autoFocus
          aria-label={renaming ? "Name" : "Tags, separated by commas"}
          maxLength={renaming ? 300 : undefined}
          value={value}
          onChange={(event) => setValue(event.target.value)}
        />
        {!renaming && (
          <p
            role={problem ? "alert" : undefined}
            className={`mt-2 text-sm ${problem ? "text-danger" : "text-text-3"}`}
          >
            {problem ?? "Separate tags with commas. Search finds them."}
          </p>
        )}
      </form>
    </Dialog>
  );
}
