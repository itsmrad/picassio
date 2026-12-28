import { stripTileAt } from "@picassio/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { flushSync } from "react-dom";
import { Link } from "wouter";
import { fileUrl } from "../dock/assets.ts";
import { clock } from "../dock/clock.ts";
import type { Shape } from "../dock/smart-edits.tsx";
import type { Job } from "../dock/use-generated.ts";
import { isActive } from "../dock/use-smart-jobs.ts";
import { playback } from "../editor/playback.ts";
import { createEditor, EditorContext } from "../editor/store.ts";
import { ExportDialog } from "../export/export-dialog.tsx";
import { Kit } from "../export/publish-kit.tsx";
import { download, isActive as isExporting, useExports } from "../export/use-exports.ts";
import { ApiError, api, read } from "../lib/api.ts";
import { Button } from "../ui/button.tsx";
import { Checkbox } from "../ui/checkbox.tsx";
import { Dialog } from "../ui/dialog.tsx";
import { Progress } from "../ui/progress.tsx";
import { Badge, ClipPlayer, type ClipProject, PlayMark } from "./clip-player.tsx";
import { type MadeClip, type Scores, setRun, useVideo } from "./server.ts";

interface Props {
  clip: MadeClip;
  aspect: Shape;
  assetId: string;
  runId: string;
  project: ClipProject | undefined;
  missing: Error | null;
  /** The address of a picture of the finished clip, once there is one. */
  picture: string | undefined;
  chosen: boolean;
  onChoose(on: boolean): void;
  open: boolean;
  onOpen(): void;
}

const PARTS: [keyof Scores, string][] = [
  ["hook", "Opening"],
  ["flow", "Flow"],
  ["value", "Value"],
  ["share", "Sharing"],
];

/** A clip as it will look, why it was picked, and what can be done with it. */
export function ClipCard(props: Props) {
  const { clip, aspect, assetId, project, missing, picture, open, onOpen } = props;
  const { title, reason, score, scores, startMs, endMs } = clip;
  const [dialog, setDialog] = useState<"export" | "text" | null>(null);
  const editor = useMemo(() => project && createEditor(project), [project]);
  const [width = 9, height = 16] = aspect.split(":").map(Number);
  const tall = height > width;
  const show = (which: "export" | "text") => {
    // The dialog draws pictures with the player of this clip.
    onOpen();
    playback.getState().pause();
    setDialog(which);
  };
  const name = (
    <span className="min-w-0 wrap-anywhere">
      <span className="block font-medium">{title}</span>
      <span className="block text-sm text-text-2 tabular-nums">
        {clock(endMs - startMs)} long, from {clock(startMs)}
      </span>
    </span>
  );
  return (
    <li className={`min-w-0 ${tall ? "grid grid-cols-[2fr_3fr] gap-3 sm:block" : ""}`}>
      <div
        style={{ aspectRatio: width / height }}
        className="relative mb-2 self-start overflow-hidden rounded-control bg-bg-0"
      >
        <Poster clip={clip} assetId={assetId} />
        {picture && (
          <img alt="" src={picture} className="absolute inset-0 size-full object-cover" />
        )}
        {editor &&
          (open ? (
            <ClipPlayer key={editor.getState().projectId} editor={editor} title={title} />
          ) : (
            <button
              type="button"
              aria-label={`Play ${title}`}
              className="group absolute inset-0 grid place-items-center"
              onClick={() => {
                playback.setState({ timeMs: 0, playing: false });
                // The player that closes stops the playback, so it has to be gone before this plays.
                flushSync(onOpen);
                playback.getState().play();
              }}
            >
              <Badge>
                <PlayMark />
              </Badge>
            </button>
          ))}
      </div>
      <div className="flex min-w-0 flex-col items-start gap-1.5">
        {project ? (
          <Checkbox
            className="w-full items-start"
            checked={props.chosen}
            onChange={props.onChoose}
            label={name}
          />
        ) : (
          name
        )}
        <Score score={score} scores={scores} />
        <p className="text-sm text-text-2 wrap-anywhere">{reason}</p>
        {clip.note && <p className="text-sm text-text-2">{clip.note}</p>}
        {project && (
          <>
            <div className="mt-1 flex flex-wrap gap-2">
              <Button size="sm" aria-label={`Export ${title}`} onClick={() => show("export")}>
                Export
              </Button>
              <Button
                size="sm"
                aria-label={`Text to post with ${title}`}
                onClick={() => show("text")}
              >
                Text to post
              </Button>
              <Link
                href={`/project/${project.id}`}
                aria-label={`Edit ${title}`}
                className="inline-flex h-6 touch:h-11 items-center rounded-control px-2 font-medium text-sm text-text-2 hover:bg-bg-3 hover:text-text-1"
              >
                Edit
              </Link>
            </div>
            <LastExport projectId={project.id} title={title} />
          </>
        )}
        {missing && (
          <p role="alert" className="text-sm text-text-2">
            {missing instanceof ApiError && missing.status === 404
              ? "This project was removed. It may be in the bin."
              : `This project did not load. ${missing.message}`}
          </p>
        )}
        {!clip.projectId && <NotMade {...props} />}
      </div>
      {dialog && editor && open && (
        <EditorContext value={editor}>
          {dialog === "export" ? (
            <ExportDialog onClose={() => setDialog(null)} />
          ) : (
            <Dialog open onClose={() => setDialog(null)} title="Text to post" width={480}>
              {/* The parts of the kit are one level below this. */}
              <h3 className="sr-only">Words and cover</h3>
              <Kit />
            </Dialog>
          )}
        </EditorContext>
      )}
    </li>
  );
}

/** The four parts are missing in clips that were found before they were counted. */
const Score = ({ score, scores }: Pick<MadeClip, "score" | "scores">) => (
  <div className="w-full text-sm text-text-2">
    <p>
      Score{" "}
      <span className="font-semibold text-lg text-text-1 tabular-nums">{Math.round(score)}</span> of
      100
    </p>
    {scores && (
      <dl className="mt-1 grid grid-cols-2 gap-x-3 gap-y-1">
        {PARTS.map(([part, name]) => (
          <div key={part} className="relative flex justify-between gap-1 pb-1">
            <dt>{name}</dt>
            <dd className="tabular-nums">
              {Math.round(scores[part])}
              <span
                aria-hidden
                className="absolute inset-x-0 bottom-0 h-0.75 overflow-hidden rounded-full bg-bg-3"
              >
                <span className="block h-full bg-text-2" style={{ width: `${scores[part]}%` }} />
              </span>
            </dd>
          </div>
        ))}
      </dl>
    )}
  </div>
);

/** The frame of the long video where the clip begins, until its own picture is there. */
function Poster({ clip, assetId }: Pick<Props, "clip" | "assetId">) {
  const { data: video } = useVideo(assetId);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  if (!video?.files.includes("strip") || !video.width || !video.height) return null;
  const ratio = Math.min(8, Math.max(1 / 8, video.width / video.height));
  const tileWidth = size && 2 * Math.round((size.height * ratio) / 2);
  const tiles = size && tileWidth ? Math.max(1, Math.round(size.width / tileWidth)) : 1;
  const played = { fromMs: clip.startMs, toMs: clip.endMs };
  const tile = stripTileAt(clip.startMs, played, { tiles, tileMs: video.durationMs! / tiles });
  return (
    <img
      alt=""
      src={fileUrl(assetId, "strip")}
      onLoad={({ currentTarget: { naturalWidth: width, naturalHeight: height } }) =>
        setSize({ width, height })
      }
      // The middle of its tile in the middle of the card.
      style={{ transform: `translateX(-${((tile + 0.5) / tiles) * 100}%)` }}
      className={`absolute left-1/2 h-full max-w-none ${size ? "" : "opacity-0"}`}
    />
  );
}

/** How the newest export goes, so that the dialog can be closed. */
function LastExport({ projectId, title }: { projectId: string; title: string }) {
  const { data } = useExports(projectId, true);
  const last = data?.find((one) => one.settings.format !== "png");
  if (!last) return null;
  const { assetId } = last;
  if (isExporting(last))
    return (
      <div className="flex w-full flex-col gap-1">
        <Progress value={last.progress} label={`Exporting ${title}`} />
        <p className="text-sm text-text-2">Exporting, {Math.round(last.progress * 100)}%</p>
      </div>
    );
  if (last.status === "failed")
    return (
      <p role="alert" className="text-danger text-sm">
        The export failed. {last.error}
      </p>
    );
  return (
    last.status === "succeeded" &&
    assetId && (
      <Button size="sm" aria-label={`Download ${title}`} onClick={() => download(assetId)}>
        Download
      </Button>
    )
  );
}

/** One clip that did not become a project never takes the others with it, and can be made again. */
function NotMade({ clip, aspect, assetId, runId }: Props) {
  const queries = useQueryClient();
  // shortcut: forgets a new try on a reload, but the project is then in the list of projects
  const [trying, setTrying] = useState<Job | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const { data: job = trying } = useQuery({
    queryKey: ["clip-again", trying?.id],
    queryFn: () => read(api.jobs[":id"].$get({ param: { id: trying!.id } })),
    enabled: !!trying,
    refetchInterval: ({ state }) => (!state.data || isActive(state.data)) && 1500,
  });
  const projectId = (job?.result as { projectId?: string } | null)?.projectId;
  useEffect(() => {
    if (!projectId) return;
    const run = queries.getQueryData<Job>(["clips", runId]);
    const made = run?.result as unknown as { clips: MadeClip[] } | undefined;
    if (!run || !made) return;
    const clips = made.clips.map((one) =>
      one.startMs === clip.startMs ? { ...one, projectId, problem: undefined } : one,
    );
    void setRun(queries, { ...run, result: { ...made, clips } } as unknown as Job);
  }, [queries, projectId, runId, clip.startMs]);
  const again = async () => {
    setProblem(null);
    const { startMs, endMs, title } = clip;
    try {
      const json = { assetId, aspect, clips: [{ startMs, endMs, title }] };
      const [started] = await read(api.smart.highlights.projects.$post({ json }));
      setTrying(started!);
    } catch (error) {
      setProblem((error as Error).message);
    }
  };
  if (job && isActive(job))
    return (
      <div className="flex w-full flex-col gap-1">
        <Progress value={job.progress} label={`Making ${clip.title}`} />
        <p className="text-sm text-text-2">{job.message ?? "Waiting to start"}</p>
      </div>
    );
  return (
    <>
      <p role="alert" className="text-danger text-sm">
        {problem ?? job?.error ?? clip.problem ?? "This clip was not made."}
      </p>
      <Button size="sm" aria-label={`Try again: ${clip.title}`} onClick={again}>
        Try again
      </Button>
    </>
  );
}
