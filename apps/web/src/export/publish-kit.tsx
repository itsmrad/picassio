import { type Chapter, markerChapters, markersLeftOut, projectDurationMs } from "@picassio/core";
import { withCover } from "@picassio/render";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { useEngines } from "../chat/server.ts";
import { dollars } from "../chat/words.ts";
import { clock } from "../dock/clock.ts";
import { Row, Section } from "../dock/fields.tsx";
import { isActive } from "../dock/use-smart-jobs.ts";
import { usePlayback } from "../editor/playback.ts";
import { useEditor } from "../editor/store.ts";
import { api, read } from "../lib/api.ts";
import { useKept } from "../lib/kept.ts";
import { readAgain } from "../lib/queries.ts";
import { lastFrameMs, NotHereYet, stillAt } from "../preview/player.ts";
import { KeyMessage } from "../settings/key-link.tsx";
import { CopyText } from "../settings/parts.tsx";
import { Button } from "../ui/button.tsx";
import { Input } from "../ui/input.tsx";
import { Segmented } from "../ui/segmented.tsx";
import { Select } from "../ui/select.tsx";
import { Slider } from "../ui/slider.tsx";

const WRITE = "publish.write";
/** What the job on the server answers with. */
interface Written {
  titles: string[];
  description: string;
  tags: string[];
  chapters: Chapter[];
  revision: number;
  cover?: { atMs: number; title: string };
}

/** What a person needs where they publish. Nothing is posted from here. */
export function PublishKit() {
  return (
    <div className="-mx-4 mt-3">
      <Section title="To publish" folds>
        <Kit />
      </Section>
    </div>
  );
}

export function Kit() {
  const projectId = useEditor((s) => s.projectId);
  const { data: jobs = [] } = useQuery({
    queryKey: ["jobs", projectId, WRITE],
    queryFn: () =>
      read(api.projects[":id"].jobs.$get({ param: { id: projectId }, query: { type: WRITE } })),
    refetchInterval: (query) => (query.state.data?.some(isActive) ? 1500 : false),
  });
  const written = jobs.find((job) => job.status === "succeeded")?.result as Written | undefined;
  const failed = jobs[0]?.status === "failed" ? jobs[0].error : null;
  return (
    <div className="flex flex-col gap-4">
      <Writer busy={jobs.some(isActive)} again={!!written} failed={failed} />
      {written && <Words written={written} />}
      <Chapters written={written} />
      <Cover title={written?.titles[0]} chosen={written?.cover} />
    </div>
  );
}

/** Picks a model, says what it will cost, and has the text written. */
function Writer({ busy, again, failed }: { busy: boolean; again: boolean; failed: string | null }) {
  const queries = useQueryClient();
  const projectId = useEditor((s) => s.projectId);
  const revision = useEditor((s) => s.revision);
  const saved = useEditor((s) => s.status === "saved");
  const engines = useEngines();
  const [chosen, choose] = useKept("picassio.publish.model", "");
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // Programs on this computer only answer in the chat.
  const models = engines.models.filter((m) => m.tier !== "own");
  const model = models.some((m) => m.id === chosen) ? chosen : engines.default;
  const needsKey = models.find((m) => m.id === model)?.unavailable;
  const cost = useQuery({
    queryKey: ["publish-cost", projectId, model, revision],
    enabled: !!model && !needsKey && saved,
    retry: false,
    queryFn: () => read(api.smart.publish.estimate.$post({ json: { projectId, model: model! } })),
  });
  const write = async () => {
    setAsking(true);
    setProblem(null);
    try {
      await read(api.smart.publish.$post({ json: { projectId, model: model! } }));
      await readAgain(queries, ["jobs", projectId, WRITE]);
    } catch (error) {
      setProblem((error as Error).message);
    }
    setAsking(false);
  };
  const usd = cost.data?.usd;
  const unheard = cost.data?.unheard ?? 0;
  const error = problem ?? (busy ? null : failed);
  const ready = again && !busy && !error;
  return (
    <div className="flex flex-col gap-1.5">
      <p className="text-sm text-text-2">
        A model writes titles, a description, tags, and chapters from what is said. Nothing is
        posted anywhere.
      </p>
      <div className="flex gap-2">
        <Select
          label="Model"
          size="sm"
          className="flex-1"
          value={model ?? null}
          options={models.map((m) => ({ value: m.id, label: m.label, hint: m.unavailable }))}
          onChange={choose}
        />
        <Button
          size="sm"
          busy={asking || busy}
          // The price is always seen before money is spent.
          disabled={!cost.data || !!needsKey || !saved}
          onClick={write}
        >
          {again ? "Write again" : "Write the text"}
        </Button>
      </div>
      <p aria-live="polite" className="text-sm text-text-2">
        {ready && "The text is ready below. "}
        {busy ? (
          "Writing. You can close this window."
        ) : needsKey ? (
          <KeyMessage>{needsKey}</KeyMessage>
        ) : cost.error ? (
          cost.error.message
        ) : cost.data ? (
          usd == null ? (
            "The price of this model is not known."
          ) : (
            `${ready ? "Writing it again costs" : "Costs"} about ${dollars(usd)}.`
          )
        ) : (
          "Working out the cost"
        )}
        {!busy &&
          !needsKey &&
          unheard > 0 &&
          ` ${unheard === 1 ? "1 file has" : `${unheard} files have`} no transcript, so what is said there is left out.`}
      </p>
      {error && (
        <p role="alert" className="text-danger text-sm">
          <KeyMessage>{error}</KeyMessage>
        </p>
      )}
    </div>
  );
}

const Part = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <section aria-label={title} className="flex flex-col gap-1.5">
    <h4 className="font-medium">{title}</h4>
    {children}
  </section>
);

function Words({ written }: { written: Written }) {
  return (
    <>
      <Part title="Title ideas">
        {written.titles.map((title, i) => (
          <CopyText key={title} prose label={`title ${i + 1}`} text={title} />
        ))}
      </Part>
      <Part title="Description">
        <CopyText prose label="description" text={written.description} />
      </Part>
      <Part title="Tags">
        <CopyText prose label="tags" text={written.tags.join(", ")} />
      </Part>
    </>
  );
}

function Chapters({ written }: { written?: Written }) {
  const doc = useEditor((s) => s.doc);
  const revision = useEditor((s) => s.revision);
  const [wanted, setWanted] = useState<"words" | "markers">("words");
  const lengthMs = projectDurationMs(doc);
  const lists = {
    words: written?.chapters ?? [],
    markers: useMemo(() => markerChapters(doc, lengthMs), [doc, lengthMs]),
  };
  const from = lists[wanted].length ? wanted : wanted === "words" ? "markers" : "words";
  const chapters = lists[from];
  const leftOut = from === "markers" ? markersLeftOut(doc, lengthMs) : 0;
  const old = from === "words" && written && written.revision !== revision;
  return (
    <Part title="Chapters">
      {lists.words.length > 0 && lists.markers.length > 0 && (
        <Segmented
          label="Chapters from"
          value={from}
          onChange={setWanted}
          options={[
            { value: "words", label: "From the words" },
            { value: "markers", label: "From your markers" },
          ]}
        />
      )}
      {chapters.length > 0 ? (
        <CopyText
          prose
          label="chapters"
          text={chapters.map(({ atMs, title }) => `${clock(atMs)} ${title}`).join("\n")}
        />
      ) : (
        <p className="text-sm text-text-2">
          {lengthMs < 30_000
            ? "A video needs at least 30 seconds for chapters."
            : "Add a marker where each part begins, or have the text written. Chapters need at least three parts of 10 seconds or longer."}
        </p>
      )}
      {leftOut > 0 && lengthMs >= 30_000 && (
        <p className="text-sm text-text-2">
          {leftOut === 1 ? "1 marker is" : `${leftOut} markers are`} left out. Each needs a name and
          at least 10 seconds of its own.
        </p>
      )}
      {chapters.length > 0 && old && (
        <p className="text-sm text-text-2">
          The video has changed since. Check the times, or write the text again.
        </p>
      )}
    </Part>
  );
}

/** A picture of the video with a title on it. The export draws the same one in full quality. */
function Cover({ title: idea, chosen }: { title?: string; chosen?: Written["cover"] }) {
  const queries = useQueryClient();
  const projectId = useEditor((s) => s.projectId);
  const name = useEditor((s) => s.name);
  const doc = useEditor((s) => s.doc);
  const saved = useEditor((s) => s.status === "saved");
  const last = Math.floor(lastFrameMs(doc));
  const playheadMs = usePlayback((s) => s.timeMs);
  const [picked, setAtMs] = useState<number | null>(null);
  const [openedMs] = useState(Math.round(playheadMs));
  const [typed, setTyped] = useState<string | null>(null);
  const [doing, setDoing] = useState<"copy" | "save" | null>(null);
  const [said, setSaid] = useState<{ text: string; bad?: boolean } | null>(null);
  const atMs = Math.min(picked ?? chosen?.atMs ?? openedMs, last);
  const title = typed ?? chosen?.title ?? (idea ?? name).slice(0, 60);
  const cover = useMemo(() => withCover(doc, title, atMs), [doc, title, atMs]);
  const canvas = useRef<HTMLCanvasElement>(null);
  const missing = useDrawn(canvas, cover, atMs);
  const { width, height } = doc.canvas;

  const attempt = async (
    what: "copy" | "save",
    task: () => Promise<unknown>,
    done: string,
    failed?: string,
  ) => {
    setDoing(what);
    setSaid(null);
    try {
      await task();
      setSaid({ text: done });
    } catch (error) {
      setSaid({ text: failed ?? (error as Error).message, bad: true });
    }
    setDoing(null);
  };
  const save = async () => {
    const json = { format: "png", startMs: atMs, cover: title } as const;
    await read(api.projects[":id"].exports.$post({ param: { id: projectId }, json }));
    await queries.invalidateQueries({ queryKey: ["exports", projectId] });
  };
  const copy = () => {
    // Given as a promise, because Safari forgets the press while the picture is made.
    const picture = new Promise<Blob>((resolve, reject) =>
      canvas.current!.toBlob((blob) => (blob ? resolve(blob) : reject()), "image/png"),
    );
    return navigator.clipboard.write([new ClipboardItem({ "image/png": picture })]);
  };
  return (
    <Part title="Cover picture">
      <canvas
        ref={canvas}
        role="img"
        aria-label={`The cover at ${clock(atMs)}`}
        width={width}
        height={height}
        className="mx-auto max-h-64 max-w-full rounded-clip bg-bg-3"
      />
      <Row label="Moment">
        <Slider
          label="Moment"
          value={atMs}
          max={last}
          step={100}
          valueText={clock(atMs)}
          onDrag={(ms) => ms !== null && setAtMs(ms)}
          onChange={setAtMs}
        />
        <span className="w-12 shrink-0 text-right text-sm text-text-2 tabular-nums">
          {clock(atMs)}
        </span>
      </Row>
      <Row label="Title">
        <Input
          size="sm"
          aria-label="Title on the cover"
          placeholder="No title"
          maxLength={60}
          value={title}
          onChange={(event) => setTyped(event.target.value)}
        />
      </Row>
      <div className="flex items-center gap-2">
        <p
          role={said?.bad || missing ? "alert" : "status"}
          className={
            said?.bad || missing ? "flex-1 text-danger text-sm" : "flex-1 text-sm text-text-2"
          }
        >
          {said?.text ?? missing}
        </p>
        <Button
          size="sm"
          aria-label="Copy cover picture"
          busy={doing === "copy"}
          disabled={!!missing || doing === "save"}
          onClick={() =>
            attempt("copy", copy, "Copied", "The picture could not be copied. Save it instead.")
          }
        >
          Copy
        </Button>
        <Button
          size="sm"
          busy={doing === "save"}
          disabled={!saved || doing === "copy"}
          onClick={() => attempt("save", save, "It is in the list of exports below.")}
        >
          Save picture
        </Button>
      </div>
    </Part>
  );
}

const MOST_TRIES = 5;

/** Draws the newest cover, one at a time. Answers with what to say when it cannot be drawn. */
function useDrawn(
  canvas: React.RefObject<HTMLCanvasElement | null>,
  cover: ReturnType<typeof withCover>,
  atMs: number,
) {
  const [failed, setFailed] = useState<{ cover: typeof cover; tries: number } | null>(null);
  const next = useRef<{ cover: typeof cover; atMs: number } | null>(null);
  const drawing = useRef(false);
  const [again, setAgain] = useState(0);
  const gaveUp = !!failed && failed.tries >= MOST_TRIES;
  useEffect(() => {
    if (!failed || gaveUp) return;
    const timer = setTimeout(() => setAgain((n) => n + 1), 3000);
    return () => clearTimeout(timer);
  }, [failed, gaveUp]);
  useEffect(() => {
    next.current = { cover, atMs };
    if (drawing.current) return;
    drawing.current = true;
    void (async () => {
      while (next.current) {
        const now = next.current;
        next.current = null;
        try {
          const still = await stillAt(now.cover, now.atMs);
          if (still) canvas.current?.getContext("2d")?.drawImage(still, 0, 0);
          setFailed(null);
        } catch (error) {
          // A file that is still on its way can take minutes, and asking for it is free.
          const more = error instanceof NotHereYet ? 0 : 1;
          setFailed((before) => ({
            cover: now.cover,
            tries: (before?.cover === now.cover ? before.tries : 0) + more,
          }));
        }
      }
      drawing.current = false;
    })();
  }, [canvas, cover, atMs, again]);
  if (!failed) return null;
  return gaveUp
    ? "This picture does not load. Pick another moment, or close this window and try again."
    : "This picture is not ready yet. Wait a moment, or pick another one.";
}
