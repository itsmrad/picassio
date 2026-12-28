import type { CaptionLook } from "@picassio/core";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { isBeingFetched } from "../dock/assets.ts";
import { CaptionGallery } from "../dock/caption-gallery.tsx";
import { clock } from "../dock/clock.ts";
import { aboutHowLong, dollars } from "../dock/draft.ts";
import { AUTOMATIC, LANGUAGES } from "../dock/languages.ts";
import { SHAPES, type Shape } from "../dock/smart-edits.tsx";
import { continueWith, resumeUploads, retryUpload, useUploads } from "../dock/uploads.ts";
import { ApiError } from "../lib/api.ts";
import { ago } from "../lib/format.ts";
import { useKept } from "../lib/kept.ts";
import { useStuck } from "../lib/stuck.ts";
import { KeyMessage } from "../settings/key-link.tsx";
import { Button } from "../ui/button.tsx";
import { Field } from "../ui/field.tsx";
import { Loading } from "../ui/loading.tsx";
import { Progress } from "../ui/progress.tsx";
import { Segmented } from "../ui/segmented.tsx";
import { Select } from "../ui/select.tsx";
import { Textarea } from "../ui/textarea.tsx";
import { Thumb } from "./clips-page.tsx";
import {
  type ClipLength,
  type ClipRequest,
  clipsPrice,
  type LongVideo,
  makeClips,
  useRuns,
  useVideo,
} from "./server.ts";

const LENGTHS: { value: ClipLength; label: string }[] = [
  { value: "auto", label: "Auto" },
  { value: "short", label: "Under 30 s" },
  { value: "medium", label: "30 to 60 s" },
  { value: "long", label: "60 to 90 s" },
];
const COUNTS = [
  { value: "auto", label: "Auto" },
  ...[1, 3, 5, 8, 10, 15, 20].map((n) => ({
    value: String(n),
    label: n === 1 ? "1 clip" : `Up to ${n} clips`,
  })),
];

/** How the clips should be, the whole price, and one button. Every choice has an answer already. */
export function Choices({ videoId }: { videoId: string }) {
  const [, go] = useLocation();
  const { data: video, error, refetch } = useVideo(videoId);
  const [aspect, setAspect] = useKept<Shape>("picassio.clips.shape", "9:16");
  const [look, setLook] = useKept<CaptionLook>("picassio.clips.captions", "bold");
  const [length, setLength] = useState<ClipLength>("auto");
  const [count, setCount] = useState("auto");
  const [language, setLanguage] = useState(AUTOMATIC);
  const [about, setAbout] = useState("");
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  // What the clips are about is a line at most, and changes nothing in the price.
  const priced: ClipRequest = {
    ...{ assetId: videoId, aspect, length, captionStyle: look },
    ...(count !== "auto" && { count: Number(count) }),
    ...(language !== AUTOMATIC && !video?.transcript && { language }),
  };
  const ready = video?.status === "ready";
  const price = useQuery({
    queryKey: ["clips-price", priced],
    queryFn: () => clipsPrice(priced),
    enabled: ready,
    retry: false,
    placeholderData: keepPreviousData,
  });
  const known = price.data && !price.isPlaceholderData && !price.error;

  if (error && !video) {
    const missing = error instanceof ApiError && error.status === 404;
    return (
      <div role="alert" className="flex flex-col items-start gap-3">
        <p>{missing ? "This video was removed." : `This video did not load. ${error.message}`}</p>
        <div className="flex gap-2">
          {!missing && <Button onClick={() => refetch()}>Try again</Button>}
          <Button onClick={() => go("/clips")}>Choose another video</Button>
        </div>
      </div>
    );
  }
  if (!video) return <Loading what="the video" />;

  const start = async () => {
    setAsking(true);
    setProblem(null);
    try {
      const job = await makeClips({ ...priced, ...(about.trim() && { about: about.trim() }) });
      go(`/clips/${job.id}`);
    } catch (error) {
      setProblem((error as Error).message);
      setAsking(false);
    }
  };
  const failed = problem ?? (ready ? price.error?.message : null);
  return (
    <form
      aria-label="How the clips should be"
      className="flex flex-col gap-6"
      onSubmit={(event) => event.preventDefault()}
    >
      <Chosen video={video} />
      <Field
        label="What should the clips be about?"
        hint="Leave this empty to get the best parts, whatever they are about."
      >
        <Textarea
          rows={2}
          maxLength={300}
          className="max-h-40"
          placeholder="For example: pricing, and the story of the first customer"
          value={about}
          onChange={(event) => setAbout(event.target.value)}
        />
      </Field>
      <div className="grid gap-x-4 gap-y-5 sm:grid-cols-2">
        <Labelled text="Shape">
          <Select
            size="lg"
            label="Shape"
            className="w-full"
            value={aspect}
            options={SHAPES}
            onChange={setAspect}
          />
        </Labelled>
        <Labelled text="How many">
          <Select
            size="lg"
            label="How many"
            className="w-full"
            value={count}
            options={COUNTS}
            onChange={setCount}
          />
        </Labelled>
        <Labelled text="Length of each clip" className="sm:col-span-2">
          <Segmented
            size="md"
            label="Length of each clip"
            className="w-full"
            value={length}
            options={LENGTHS}
            onChange={setLength}
          />
        </Labelled>
        {!video.transcript && (
          <Labelled text="Spoken language" className="sm:col-span-2">
            <Select
              size="lg"
              label="Spoken language"
              className="w-full"
              value={language}
              options={LANGUAGES}
              onChange={setLanguage}
            />
          </Labelled>
        )}
      </div>
      <Labelled text="Captions">
        <CaptionGallery
          className="sm:grid-cols-4"
          isChosen={(one) => one === look}
          onChoose={setLook}
        />
      </Labelled>
      <div className="sticky bottom-0 -mx-4 border-line border-t bg-bg-1 px-4 py-3 sm:-mx-6 sm:px-6">
        {failed && (
          <p role="alert" className="mb-2 text-danger">
            <KeyMessage>{failed}</KeyMessage>
          </p>
        )}
        <div className="flex flex-wrap items-center justify-end gap-x-4 gap-y-2">
          <p role="status" className="min-w-48 flex-1 text-sm text-text-2">
            {known
              ? `Takes ${aboutHowLong(price.data.seconds)}. You can leave while it works.`
              : failed || video.status === "failed"
                ? ""
                : ready
                  ? "Working out the price"
                  : "The price shows here when the video is ready."}
          </p>
          {/* Nobody pays a price they have not seen. */}
          <Button look="primary" size="lg" busy={asking} disabled={!known} onClick={start}>
            Make clips
            {known && <span className="tabular-nums">{dollars(price.data.usd)}</span>}
          </Button>
        </div>
      </div>
    </form>
  );
}

const Labelled = (props: { text: string; className?: string; children: React.ReactNode }) => (
  <div className={`grid min-w-0 gap-1.5 ${props.className ?? ""}`}>
    {/* The control says the same to a screen reader. */}
    <span aria-hidden className="font-medium">
      {props.text}
    </span>
    {props.children}
  </div>
);

/** The long video, and how far it is on its way. */
function Chosen({ video }: { video: LongVideo }) {
  const runs = useRuns();
  const before = runs.data?.find((run) => run.assetId === video.id && run.status === "succeeded");
  return (
    <section aria-label="Video" className="rounded-dialog bg-bg-2 p-3">
      <div className="flex items-center gap-3">
        <Thumb video={video} className="w-24 shrink-0 sm:w-32" />
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{video.name}</p>
          <p className="text-sm text-text-2">
            {video.durationMs ? clock(video.durationMs) : "Length not known yet"}
          </p>
          <Link href="/clips" className="text-sm underline underline-offset-2 hover:no-underline">
            Choose another video
          </Link>
        </div>
      </div>
      <Arriving video={video} />
      {before && (
        <p className="mt-3 text-sm text-text-2">
          You made clips from this video {ago(before.createdAt)}.{" "}
          <Link
            href={`/clips/${before.id}`}
            className="font-medium text-text-1 underline underline-offset-2 hover:no-underline"
          >
            See them
          </Link>
        </p>
      )}
    </section>
  );
}

function Arriving({ video }: { video: LongVideo }) {
  const { id, name, status, error, sizeBytes } = video;
  const upload = useUploads((s) => s.uploads[id]);
  const picker = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const preparing = status === "processing";
  // One from a link is fetched first, which can take minutes.
  const stuck = useStuck(preparing, preparing && sizeBytes ? id : "");
  // A reload stops an upload. This browser may still have the file.
  useEffect(() => {
    if (status === "uploading" && sizeBytes) void resumeUploads([{ id, sizeBytes }]);
  }, [id, status, sizeBytes]);

  if (status === "ready") return null;
  if (status === "failed")
    return (
      <p role="alert" className="mt-3 text-danger text-sm">
        {error ?? "This video can't be used. Choose another one."}
      </p>
    );
  if (stuck.text)
    return (
      <div role="alert" className="mt-3 flex flex-wrap items-center gap-2 text-sm">
        <p className="min-w-48 flex-1 text-danger">{stuck.text}</p>
        <Button size="sm" onClick={stuck.again}>
          Try again
        </Button>
      </div>
    );
  if (!upload)
    return (
      <p role="status" className="mt-3 text-sm text-text-2">
        {status === "uploading" || isBeingFetched(video)
          ? "Getting the video"
          : "Preparing the video"}
        . You can choose everything below in the meantime.
      </p>
    );
  const sent = upload.sentBytes / upload.totalBytes;
  if (upload.state === "failed" || upload.state === "lost") {
    const lost = upload.state === "lost";
    const goOn = async (file: File) => {
      try {
        const same = await continueWith(id, file);
        setProblem(same ? null : `That is not the same file as ${name}.`);
      } catch (error) {
        setProblem((error as Error).message);
      }
    };
    return (
      <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
        <p role="alert" className="min-w-48 flex-1 text-danger">
          {problem ??
            (lost
              ? `The upload stopped at ${Math.floor(sent * 100)}%. Choose the same file to go on.`
              : upload.error)}
        </p>
        <input
          ref={picker}
          type="file"
          hidden
          aria-label={`Choose ${name} again`}
          onChange={({ target }) => {
            const [file] = target.files ?? [];
            target.value = "";
            if (file) void goOn(file);
          }}
        />
        <Button size="sm" onClick={() => (lost ? picker.current?.click() : retryUpload(id))}>
          {lost ? "Choose the file" : "Try again"}
        </Button>
      </div>
    );
  }
  return (
    <div className="mt-3 flex flex-col gap-1.5">
      <Progress value={sent} label={`Uploading ${name}`} />
      <p className="text-sm text-text-2">
        {upload.state === "offline"
          ? "No connection. The upload goes on when it is back."
          : `Uploading, ${Math.floor(sent * 100)}%. Keep this page open until it is done.`}
      </p>
    </div>
  );
}
