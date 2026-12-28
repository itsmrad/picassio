import { useState } from "react";
import { Link, useLocation, useSearchParams } from "wouter";
import { type Asset, fileUrl, useAssets } from "../dock/assets.ts";
import { clock } from "../dock/clock.ts";
import { isLongTalk } from "../dock/smart.ts";
import { ACCEPT, addFiles, mediaType } from "../dock/uploads.ts";
import { isActive } from "../dock/use-smart-jobs.ts";
import { ago } from "../lib/format.ts";
import { DropToStart } from "../pages/drop-to-start.tsx";
import { Page } from "../pages/page.tsx";
import { Button } from "../ui/button.tsx";
import { Input } from "../ui/input.tsx";
import { usePageTitle } from "../ui/use-page-title.ts";
import { Choices } from "./choices.tsx";
import { type ClipsMade, fetchLink, useRuns } from "./server.ts";

const TITLE = "Make clips from a long video";
const VIDEOS = ACCEPT.split(",")
  .filter((ending) => mediaType({ name: `a${ending}`, type: "" })?.startsWith("video/"))
  .join(",");
const FIRST = 12;

/** Choose a long video, then how the clips should be. The video is in the address. */
export function ClipsPage() {
  usePageTitle(TITLE);
  const [search] = useSearchParams();
  const videoId = search.get("video");
  return (
    <Page>
      <h1 tabIndex={-1} className="mb-1 font-semibold text-xl">
        {TITLE}
      </h1>
      <p className="mb-6 max-w-140 text-text-2">
        We find the parts that work on their own, cut them out, and add captions. Each clip becomes
        a project you can change. Your video stays as it is.
      </p>
      {videoId ? <Choices key={videoId} videoId={videoId} /> : <PickVideo />}
    </Page>
  );
}

function PickVideo() {
  const [, go] = useLocation();
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState<"file" | "link" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const choose = (id: string) => go(`/clips?video=${id}`);

  const upload = async ([file]: File[]) => {
    if (!file || busy) return;
    setProblem(null);
    if (!mediaType(file)?.startsWith("video/")) {
      return setProblem(`${file.name} is not a video. Use MP4, MOV, WebM or MKV.`);
    }
    setBusy("file");
    // Its choices can be made while it is on its way.
    const problems = await addFiles([file], null, choose);
    setBusy(null);
    if (problems.length) setProblem(problems.join(" "));
  };
  const addLink = async () => {
    setBusy("link");
    setProblem(null);
    try {
      choose((await fetchLink(link.trim())).asset.id);
    } catch (error) {
      setProblem((error as Error).message);
    }
    setBusy(null);
  };

  return (
    <div className="flex flex-col gap-8">
      <DropToStart label="Drop a long video" onFiles={upload} />
      <section aria-label="Add a video" className="flex flex-col gap-4">
        <label className="flex flex-col items-center gap-1 rounded-dialog border border-line-control border-dashed px-4 py-8 text-center has-focus-visible:outline-2 has-focus-visible:outline-focus hover:bg-bg-2">
          <input
            type="file"
            accept={VIDEOS}
            className="sr-only"
            onChange={({ target }) => {
              void upload([...(target.files ?? [])]);
              target.value = "";
            }}
          />
          <span className="font-medium">
            {busy === "file" ? "Starting the upload" : "Choose a video, or drop it here"}
          </span>
          <span className="text-sm text-text-2">
            A talk, an interview, a lesson, or a stream. Over a minute, up to three hours.
          </span>
        </label>
        <form
          className="flex flex-col gap-1.5"
          onSubmit={(event) => {
            event.preventDefault();
            void addLink();
          }}
        >
          <label htmlFor="clips-link" className="font-medium">
            Or paste a link
          </label>
          <div className="flex gap-2">
            <Input
              id="clips-link"
              type="url"
              size="lg"
              placeholder="YouTube or Instagram"
              aria-describedby="clips-link-note"
              value={link}
              onChange={(event) => setLink(event.target.value)}
            />
            <Button type="submit" size="lg" disabled={!link.trim()} busy={busy === "link"}>
              Get video
            </Button>
          </div>
          <p id="clips-link-note" className="text-sm text-text-2">
            Use videos you own or may reuse.
          </p>
        </form>
        {problem && (
          <p role="alert" className="text-danger">
            {problem}
          </p>
        )}
      </section>
      <Library onChoose={choose} />
    </div>
  );
}

/** Long videos that are here already, and the clips that were made of them. */
function Library({ onChoose }: { onChoose(id: string): void }) {
  const { data: files = [], error, refetch } = useAssets(null);
  const runs = useRuns();
  const [all, setAll] = useState(false);
  const videos = files.filter((file) => file.status === "ready" && isLongTalk(file));
  const nameOf = (id: string | null) => files.find((file) => file.id === id)?.name;
  return (
    <>
      {!!runs.data?.length && (
        <section aria-labelledby="clips-made">
          <h2 id="clips-made" className="mb-2 font-semibold text-lg">
            Your clips
          </h2>
          <ul className="flex flex-col divide-y divide-line border-line border-y">
            {runs.data.map((run) => (
              <li key={run.id}>
                <Link
                  href={`/clips/${run.id}`}
                  className="flex min-h-11 items-center gap-3 px-1 py-2 hover:bg-bg-2"
                >
                  <span className="min-w-0 flex-1 truncate font-medium">
                    {nameOf(run.assetId) ?? "A video that was removed"}
                  </span>
                  <span className="shrink-0 text-sm text-text-2">
                    {stateOf(run)}, {ago(run.createdAt)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {error && !files.length && (
        <p className="text-text-2">
          Your library did not load. {error.message}{" "}
          <Button size="sm" onClick={() => refetch()}>
            Try again
          </Button>
        </p>
      )}
      {videos.length > 0 && (
        <section aria-labelledby="clips-library">
          <h2 id="clips-library" className="mb-2 font-semibold text-lg">
            Or take one from your library
          </h2>
          <ul className="grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-[repeat(auto-fill,minmax(180px,1fr))]">
            {videos.slice(0, all ? undefined : FIRST).map((video) => (
              <li key={video.id}>
                <button
                  type="button"
                  className="block w-full rounded-control text-left"
                  onClick={() => onChoose(video.id)}
                >
                  <Thumb video={video} className="mb-1.5 w-full" />
                  <span className="block truncate font-medium">{video.name}</span>
                  <span className="block text-sm text-text-2">{clock(video.durationMs ?? 0)}</span>
                </button>
              </li>
            ))}
          </ul>
          {!all && videos.length > FIRST && (
            <Button className="mt-4" onClick={() => setAll(true)}>
              Show all {videos.length}
            </Button>
          )}
        </section>
      )}
    </>
  );
}

function stateOf(run: Parameters<typeof isActive>[0]): string {
  if (isActive(run)) return "Being made";
  if (run.status !== "succeeded") return run.status === "failed" ? "Did not work" : "Stopped";
  const count = (run.result as unknown as ClipsMade).clips.length;
  return count === 1 ? "1 clip" : `${count} clips`;
}

export const Thumb = ({
  video,
  className,
}: {
  video: Pick<Asset, "id" | "files">;
  className: string;
}) => (
  <span className={`block aspect-video overflow-hidden rounded-clip bg-bg-0 ${className}`}>
    {video.files.includes("thumb") && (
      <img
        alt=""
        loading="lazy"
        src={fileUrl(video.id, "thumb")}
        className="size-full object-cover"
      />
    )}
  </span>
);
