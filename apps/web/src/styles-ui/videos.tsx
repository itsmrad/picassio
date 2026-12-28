import { useQueryClient } from "@tanstack/react-query";
import { CircleAlert, Trash2, Upload, X } from "lucide-react";
import { type DragEvent, useRef, useState } from "react";
import { clock, dollars } from "../chat/words.ts";
import { Button } from "../ui/button.tsx";
import { cx } from "../ui/cx.ts";
import { Dialog } from "../ui/dialog.tsx";
import { IconButton } from "../ui/icon-button.tsx";
import { Input } from "../ui/input.tsx";
import { Progress } from "../ui/progress.tsx";
import { toast } from "../ui/toast.tsx";
import { aboutShots } from "./fields.ts";
import { CutStrip } from "./samples.tsx";
import {
  type Analysis,
  addExample,
  type Example,
  removeExample,
  retryExample,
  type Saved,
  type Style,
  uploadReference,
  useJob,
} from "./server.ts";

const MOST = 10;
/** The server's limit for looking at one video, `MAX_LOOK_USD`. */
const MOST_USD = 0.1;

interface Props {
  style: Style;
  analyses: Map<string, Analysis>;
  onSaved: Saved;
}

/** The videos a style is learned from: adding them, watching the work, and what was found. */
export function Videos({ style, analyses, onSaved }: Props) {
  const queries = useQueryClient();
  // Its id can have changed since the work began, when the style was saved.
  const refresh = () => queries.invalidateQueries({ queryKey: ["style"] });
  const [uploads, setUploads] = useState<Array<{ name: string; sent: number; stop(): void }>>([]);
  const [removing, setRemoving] = useState<Example | null>(null);
  const [link, setLink] = useState("");
  const [adding, setAdding] = useState(false);
  const [over, setOver] = useState(false);
  const chooser = useRef<HTMLInputElement>(null);
  const room = MOST - style.examples.length - uploads.length;

  const attempt = async (run: () => Promise<unknown>) => {
    try {
      await run();
      return true;
    } catch (error) {
      toast((error as Error).message, { kind: "error" });
      return false;
    } finally {
      await refresh();
    }
  };
  const addFiles = async (files: File[]) => {
    const videos = files.filter((f) => f.type.startsWith("video/"));
    if (videos.length < files.length) toast("Only videos can be added here.", { kind: "error" });
    if (videos.length > room) toast(`A style can have ${MOST} videos. The rest were left out.`);
    // One at a time: each may use the whole connection.
    for (const file of videos.slice(0, room)) {
      const stopping = new AbortController();
      const row = { name: file.name, sent: 0, stop: () => stopping.abort() };
      setUploads((all) => [...all, row]);
      await attempt(async () => {
        const showSent = (sent: number) => {
          row.sent = sent;
          setUploads((all) => [...all]);
        };
        const assetId = await uploadReference(file, showSent, stopping.signal);
        if (assetId) await onSaved((id) => addExample(id, { assetId }));
      });
      setUploads((all) => all.filter((u) => u !== row));
    }
  };
  const addLink = async () => {
    setAdding(true);
    if (await attempt(() => onSaved((id) => addExample(id, { url: link })))) setLink("");
    setAdding(false);
  };

  return (
    <section
      aria-labelledby="videos"
      className={cx("rounded-dialog", over && "outline-2 outline-focus outline-offset-4")}
      onDragOver={(event: DragEvent) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event: DragEvent) => {
        event.preventDefault();
        setOver(false);
        void addFiles([...event.dataTransfer.files]);
      }}
    >
      <h2 id="videos" className="mb-1 font-semibold text-lg">
        Videos to learn from
      </h2>
      <p className="mb-1 max-w-140 text-text-2">
        Add up to {MOST} videos that you made or may use. We measure how they are edited, then
        delete our copy. More videos give surer values.
      </p>
      <p className="mb-3 max-w-140 text-text-2">
        To describe the look, one sheet of small pictures from each video goes to an AI model. This
        costs up to {dollars(MOST_USD)} a video.
      </p>
      <ul className="flex flex-col">
        {style.examples.map((example) => (
          <li key={example.id} className="border-line border-t py-2 last:border-b">
            <Video
              example={example}
              analysis={analyses.get(example.id)}
              onRemove={() => setRemoving(example)}
              onAgain={() => attempt(() => retryExample(style.id, example.id))}
            />
          </li>
        ))}
        {uploads.map((upload) => (
          <li key={upload.name} className="flex flex-col gap-1.5 border-line border-t py-3">
            <span className="flex justify-between gap-2">
              <span className="flex-1 truncate">{upload.name}</span>
              <span className="text-sm text-text-2">
                Uploading {Math.round(upload.sent * 100)}%
              </span>
              <IconButton size="sm" label={`Stop uploading ${upload.name}`} onClick={upload.stop}>
                <X aria-hidden />
              </IconButton>
            </span>
            <Progress value={upload.sent} label={`Uploading ${upload.name}`} />
          </li>
        ))}
      </ul>
      {room > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button
            look={Object.keys(style.values).length ? "secondary" : "primary"}
            onClick={() => chooser.current?.click()}
          >
            <Upload aria-hidden /> Upload videos
          </Button>
          <input
            ref={chooser}
            type="file"
            accept="video/*"
            multiple
            hidden
            onChange={(event) => {
              void addFiles([...(event.target.files ?? [])]);
              event.target.value = "";
            }}
          />
          <span className="text-text-2">or</span>
          <form
            className="flex min-w-60 flex-1 gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void addLink();
            }}
          >
            <Input
              type="url"
              aria-label="Link to a video"
              placeholder="Paste a YouTube or Instagram link"
              value={link}
              onChange={(event) => setLink(event.target.value)}
            />
            <Button type="submit" disabled={!link.trim()} busy={adding}>
              Add link
            </Button>
          </form>
        </div>
      )}
      <Dialog
        open={removing !== null}
        onClose={() => setRemoving(null)}
        title={`Remove "${removing?.name}"?`}
        description="The style stops following this video. Values you set yourself stay."
        footer={
          <>
            <Button onClick={() => setRemoving(null)}>Cancel</Button>
            <Button
              look="danger"
              onClick={() => {
                setRemoving(null);
                void attempt(() => removeExample(style.id, removing!.id));
              }}
            >
              Remove video
            </Button>
          </>
        }
      />
    </section>
  );
}

function Video({
  example,
  analysis,
  onRemove,
  onAgain,
}: {
  example: Example;
  analysis: Analysis | undefined;
  onRemove(): void;
  onAgain(): Promise<unknown>;
}) {
  const { name, status, error, notes, jobId, costUsd, canRetry } = example;
  const working = status === "waiting" || status === "analysing";
  return (
    <div className="flex items-start gap-3">
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex h-6 items-center justify-between gap-3">
          <span className="truncate font-medium">{name}</span>
          {analysis && (
            <span className="shrink-0 text-sm text-text-2">
              {aboutShots(analysis.durationMs, analysis.shots.length)}, {dollars(costUsd)}
            </span>
          )}
        </div>
        {analysis && (
          <CutStrip
            shots={analysis.shots.map((s) => s.endMs - s.startMs)}
            label={`Shots of ${name}, ${clock(analysis.durationMs)}`}
          />
        )}
        {working && jobId && <Working jobId={jobId} name={name} />}
        {status === "failed" && (
          <p role="status" className="flex items-center gap-2 text-sm">
            <CircleAlert aria-hidden className="size-3.5 shrink-0 text-danger" />
            <span className="flex-1">
              {error}
              {costUsd > 0 && ` It has cost ${dollars(costUsd)}.`}
            </span>
            <TryAgain onAgain={onAgain} />
          </p>
        )}
        {notes.map((note) => (
          <p key={note} className="text-sm text-text-2">
            {note}
          </p>
        ))}
        {status === "ready" && canRetry && jobId && (
          <Undescribed jobId={jobId} name={name} costUsd={costUsd} onAgain={onAgain} />
        )}
      </div>
      <IconButton size="sm" label={`Remove ${name}`} onClick={onRemove}>
        <Trash2 aria-hidden />
      </IconButton>
    </div>
  );
}

function TryAgain({ onAgain }: { onAgain(): Promise<unknown> }) {
  const [trying, setTrying] = useState(false);
  return (
    <Button
      size="sm"
      busy={trying}
      onClick={async () => {
        setTrying(true);
        await onAgain();
        setTrying(false);
      }}
    >
      Try again
    </Button>
  );
}

/** Measured, but the model did not describe the pictures. It can be asked again without the video. */
function Undescribed({
  jobId,
  name,
  costUsd,
  onAgain,
}: {
  jobId: string;
  name: string;
  costUsd: number;
  onAgain(): Promise<unknown>;
}) {
  const { data: job } = useJob(jobId);
  if (job?.status === "queued" || job?.status === "running")
    return <Working jobId={jobId} name={name} />;
  return (
    <p role="status" className="flex items-center gap-2 text-sm">
      <span className="flex-1">
        {job?.status === "failed" && `${job.error} `}
        It has cost {dollars(costUsd)} of at most {dollars(MOST_USD)}.
      </span>
      <TryAgain onAgain={onAgain} />
    </p>
  );
}

function Working({ jobId, name }: { jobId: string; name: string }) {
  const { data } = useJob(jobId);
  const progress = data?.progress ?? 0;
  return (
    <div className="flex flex-col gap-1.5">
      <Progress value={progress} label={`Watching ${name}`} />
      <span className="text-sm text-text-2">
        {data?.message ? `${data.message}, ${Math.round(progress * 100)}%` : "Waiting to start"}
      </span>
    </div>
  );
}
