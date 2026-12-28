import {
  type CaptionLook,
  type ClipOf,
  captionLook,
  captionWords,
  newCaptionStyle,
  type SpokenWord,
  shownWords,
  spokenWords,
} from "@picassio/core";
import { captionStyleOf } from "@picassio/render";
import { useQueries } from "@tanstack/react-query";
import { AudioLines, Ellipsis } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useEditor, useEditorStore } from "../editor/store.ts";
import { saveFile } from "../export/save-file.ts";
import { type ApiError, api, read } from "../lib/api.ts";
import { KeyMessage, providerName } from "../settings/key-link.tsx";
import { Button } from "../ui/button.tsx";
import { EmptyState } from "../ui/empty-state.tsx";
import { Menu } from "../ui/menu.tsx";
import { Progress } from "../ui/progress.tsx";
import { Segmented } from "../ui/segmented.tsx";
import { Select } from "../ui/select.tsx";
import { cutWords } from "./bring-back.ts";
import { CaptionGallery } from "./caption-gallery.tsx";
import { CaptionLook as LookFields } from "./caption-sections.tsx";
import { bringBack, CleanUp, CutFound, cutVideo } from "./clean-up.tsx";
import { cuesThatFit, TOO_MANY_CUES } from "./clip-edits.ts";
import { aboutHowLong, dollars } from "./draft.ts";
import { MissingLetters } from "./missing-letters.tsx";
import { readSubtitles, subtitleText, writeSrt } from "./subtitles.ts";
import {
  captionsOf,
  captionTrack,
  cutOps,
  joinOps,
  rewordOps,
  search,
  splitOps,
  wordNames,
} from "./transcript.ts";
import { TranscriptText } from "./transcript-text.tsx";
import { TranslateCaptions } from "./translate-captions.tsx";
import { useTranscripts } from "./use-transcripts.ts";

const languages = new Intl.DisplayNames("en", { type: "language" });
const AUTOMATIC = "auto";
const LANGUAGES = [
  { value: AUTOMATIC, label: "Detect the language" },
  ..."ar bn de en es fr gu hi id it ja kn ko ml mr nl pa pl pt ru ta te tr uk ur vi zh"
    .split(" ")
    .map((value) => ({ value, label: languages.of(value) ?? value }))
    .sort((a, b) => a.label.localeCompare(b.label)),
];

/** The video as text: read it, cut it, correct it, and choose how captions look. */
export function CaptionsPanel() {
  const editor = useEditorStore();
  const projectId = useEditor((s) => s.projectId);
  const [view, setView] = useState<"words" | "style" | "clean" | "translate" | "found">("words");
  const [find, setFind] = useState("");
  // Finding every word again for each step of a drag would hold it up. A look does show at once.
  const doc = useEditor((s) => (view === "style" ? s.doc : s.settled));
  const said = useTranscripts(projectId, doc);
  const file = useRef<HTMLInputElement>(null);
  /** The file whose words are to be written down once more. */
  const [again, setAgain] = useState<string | null>(null);
  const findField = useRef<HTMLInputElement>(null);

  const track = captionsOf(doc);
  const cues = (track?.clips ?? []) as ClipOf<"caption">[];
  const spoken = useMemo(() => spokenWords(doc, said.transcripts), [doc, said.transcripts]);
  const words = useMemo(
    () => shownWords(spoken, track ? captionWords(doc, track.id) : []),
    [doc, spoken, track],
  );
  const names = useMemo(() => wordNames(doc, words), [doc, words]);
  const cuts = useMemo(() => cutWords(doc, said.transcripts), [doc, said.transcripts]);
  const matches = useMemo(() => search(words, find), [words, find]);
  const { commit, say } = editor.getState();
  const inCaption = (word: SpokenWord) => !track?.locked && cues.some((c) => c.id === word.clipId);
  /** A change to the captions around a word, or null when there is nothing to change. */
  const captionEdit = (label: string, edit: typeof splitOps) => (word: SpokenWord) => {
    const ops = inCaption(word) ? edit(doc, word) : null;
    return ops && (() => commit(label, ops));
  };

  const setCaptions = (label: string, clips: ClipOf<"caption">[]) => {
    const { track, ops } = captionTrack(doc);
    commit(label, [
      ...ops,
      ...(clips.length
        ? [{ type: "track.update" as const, trackId: track.id, patch: { hidden: false } }]
        : []),
      { type: "captions.set", trackId: track.id, clips },
    ]);
  };
  const addCaptions = () => {
    const { track, ops } = captionTrack(doc);
    const style = newCaptionStyle(doc, track);
    const cues = cuesThatFit(spoken, style.wordsPerCue);
    if (!cues) return say(TOO_MANY_CUES, "error");
    const { clips, wordsPerCue, notice } = cues;
    const captionStyle = { ...style, wordsPerCue };
    const added = commit("Add captions", [
      ...ops,
      { type: "track.update", trackId: track.id, patch: { captionStyle, hidden: false } },
      { type: "captions.set", trackId: track.id, clips },
    ]);
    if (added && notice) say(notice);
  };
  const choose = (look: CaptionLook) => {
    if (!track) return;
    const style = captionLook(doc, look);
    // Grouping again would undo captions that were split or joined by hand.
    const regroup = style.wordsPerCue !== captionStyleOf(track).wordsPerCue;
    const cues = regroup ? cuesThatFit(captionWords(doc, track.id), style.wordsPerCue) : undefined;
    if (cues === null) return say(TOO_MANY_CUES, "error");
    const captionStyle = { ...style, wordsPerCue: cues?.wordsPerCue ?? style.wordsPerCue };
    const changed = commit("Change caption look", [
      { type: "track.update", trackId: track.id, patch: { captionStyle } },
      ...(cues ? [{ type: "captions.set" as const, trackId: track.id, clips: cues.clips }] : []),
    ]);
    if (changed && cues?.notice) say(cues.notice);
  };
  const importFile = async (chosen: File) => {
    try {
      const clips = readSubtitles(subtitleText(await chosen.arrayBuffer()));
      setCaptions(`Import ${chosen.name}`.slice(0, 200), clips);
    } catch (error) {
      say((error as Error).message, "error");
    }
  };
  const download = () =>
    saveFile("captions.srt", new Blob([writeSrt(cues)], { type: "application/x-subrip" }));
  const importButton = <Button onClick={() => file.current?.click()}>Import subtitles</Button>;

  const backToFind = () => {
    flushSync(() => setView("words"));
    // On a phone the keyboard would open over the text.
    if (!matchMedia("(pointer: coarse)").matches) findField.current?.focus();
  };

  if (view === "clean")
    return <CleanUp doc={doc} words={spoken} back="Transcript" onBack={() => setView("words")} />;
  if (view === "translate")
    return (
      <TranslateCaptions
        version={cues.map((c) => c.words.map((w) => w.text).join(" ")).join("\n")}
        onBack={() => setView("words")}
      />
    );

  if (view === "found") return <CutFound doc={doc} words={words} text={find} onBack={backToFind} />;

  return (
    <div className="flex min-h-full flex-col">
      <input
        ref={file}
        type="file"
        hidden
        accept=".srt,.vtt"
        aria-label="Subtitle file"
        onChange={(event) => {
          const [chosen] = event.target.files ?? [];
          event.target.value = "";
          if (chosen) importFile(chosen);
        }}
      />
      <div className="flex items-center justify-between gap-2 px-4 pt-1.5 pb-2">
        <Segmented
          label="View"
          className="flex-1"
          value={view}
          onChange={(next: "words" | "style") => setView(next)}
          options={[
            { value: "words", label: "Words" },
            { value: "style", label: "Style" },
          ]}
        />
        {view === "words" && (
          <div className="flex gap-1">
            {spoken.length > 0 && (
              <Button size="sm" onClick={() => setView("clean")}>
                Cut pauses
              </Button>
            )}
            {cues.length > 0 && (
              <Button size="sm" onClick={() => setView("translate")}>
                Translate
              </Button>
            )}
          </div>
        )}
        <Menu
          align="end"
          items={[
            { label: "Import subtitles", onSelect: () => file.current?.click() },
            { label: "Download subtitles", disabled: !cues.length, onSelect: download },
            {
              label: "Transcribe again",
              disabled: !said.known.length,
              onSelect: () => {
                setView("words");
                setAgain(said.known[0]!.assetId);
              },
            },
            "separator",
            {
              label: "Remove captions",
              danger: true,
              disabled: !cues.length,
              onSelect: () => setCaptions("Remove captions", []),
            },
          ]}
        >
          <button
            type="button"
            aria-label="More for captions"
            className="grid size-6 touch:size-11 place-items-center rounded-control text-text-2 hover:bg-bg-3 hover:text-text-1"
          >
            <Ellipsis className="size-4" />
          </button>
        </Menu>
      </div>
      {track?.locked && cues.length > 0 && (
        <p className="px-4 pb-2 text-sm text-warn">
          {track.name} is locked. Unlock it in the timeline to change captions or cut words.
        </p>
      )}
      {track && <MissingLetters doc={doc} clipIds={cues.map((c) => c.id)} className="px-4 pb-2" />}

      {view === "style" ? (
        track && cues.length ? (
          <>
            <CaptionGallery doc={doc} track={track} onChoose={choose} />
            <LookFields track={track} />
          </>
        ) : (
          <EmptyState
            className="flex-1"
            title="No captions yet"
            hint="Add them under Words first, then choose how they look."
          />
        )
      ) : (
        <>
          <ToWriteDown said={said} />
          <ToWriteDown
            said={{
              ...said,
              missing: said.known.filter((f) => f.active || f.assetId === again),
            }}
            again={{ known: said.known, onChange: setAgain }}
          />
          {said.error && (
            <p role="alert" className="px-4 pb-2 text-danger text-sm">
              {said.error.message}
            </p>
          )}
          {spoken.length > 0 && !cues.length && (
            <Button size="sm" look="primary" className="mx-4 mb-2" onClick={addCaptions}>
              Add captions
            </Button>
          )}
          {words.length > 0 ? (
            <TranscriptText
              words={words}
              names={names}
              cuts={cuts}
              onBringBack={(cut) => bringBack(editor, cut, said.transcripts)}
              find={find}
              onFind={setFind}
              findField={findField}
              matches={matches}
              onCutMatches={() => setView("found")}
              captioned={cues.length > 0}
              canFix={inCaption}
              split={captionEdit("Split caption", splitOps)}
              join={captionEdit("Join captions", joinOps)}
              onFix={(word, text) => {
                const ops = rewordOps(doc, word, text);
                if (ops.length) commit("Correct caption", ops);
              }}
              onCut={(range, chosen) => {
                const text = chosen.map((w: SpokenWord) => w.text).join(" ");
                cutVideo(editor, `Cut "${text.slice(0, 40)}"`, cutOps([range]));
              }}
            />
          ) : (
            !said.missing.length &&
            !said.loading && (
              <EmptyState
                className="flex-1"
                title={said.transcripts.size ? "Nobody speaks" : "Nothing to write down yet"}
                hint={
                  said.transcripts.size
                    ? "No words were found in the sound of this video."
                    : "Add a video with speech or a voice recording to the timeline, or import subtitles."
                }
                action={importButton}
              />
            )
          )}
        </>
      )}
    </div>
  );
}

type Said = ReturnType<typeof useTranscripts>;

/** Files on the timeline whose words are not known yet, or are wrong and wanted `again`. */
export function ToWriteDown({
  said,
  name: only,
  again,
}: {
  said: Omit<Said, "known">;
  /** For one file that need not be in the project. */
  name?: string;
  again?: { known: Said["known"]; onChange(assetId: string | null): void };
}) {
  const editor = useEditorStore();
  const assets = useEditor((s) => s.doc.assets);
  const [language, setLanguage] = useState<string | null>(null);
  const waiting = said.missing.filter((m) => !m.active);
  const waited = useRef(new Set<string>());
  // This box goes away when the words are there, so that has to be read out.
  useEffect(() => {
    for (const { assetId, active } of said.missing) if (active) waited.current.add(assetId);
    // The old words are there all the while, so then only the job tells.
    const isDone = (id: string) =>
      again
        ? again.known.some((f) => f.assetId === id && f.job?.status === "succeeded")
        : said.transcripts.has(id);
    const done = [...waited.current].filter(isDone);
    if (!done.length) return;
    for (const id of done) waited.current.delete(id);
    const names = done.map((id) => assets[id]?.name ?? "A file");
    editor.getState().tell(`Written down: ${names.join(", ")}.`);
    again?.onChange(null);
  }, [said.missing, said.transcripts, again, assets, editor]);
  const spoken = language === AUTOMATIC ? undefined : (language ?? undefined);
  const estimates = useQueries({
    queries: waiting.map(({ assetId }) => ({
      queryKey: ["transcript-price", assetId, language],
      queryFn: () =>
        read(
          api.generate[":assetId"].transcript.estimate.$post({
            param: { assetId },
            json: { language: spoken },
          }),
        ),
      enabled: !!language,
      retry: false,
      // A key added in another tab changes who listens, and the price.
      refetchOnWindowFocus: "always" as const,
      refetchInterval: ({ state }: { state: { error: Error | null } }) =>
        (state.error as ApiError | null)?.code === "not_ready" && 2000,
    })),
  });
  if (!said.missing.length) return null;

  const files = waiting.map(({ assetId }, i) => ({ assetId, ...estimates[i]! }));
  const priced = files.flatMap(({ assetId, data, error }) =>
    data && !error ? [{ assetId, ...data }] : [],
  );
  const usd = priced.reduce((sum, p) => sum + p.usd, 0);
  const seconds = priced.reduce((sum, p) => sum + p.seconds, 0);
  const listeners = [...new Set(priced.flatMap((p) => p.provider ?? []))].map(providerName);
  // What holds for every file is said once.
  const problems = new Set(files.map((f) => f.error?.message));
  const [problem] = problems;
  const refused = problems.size === 1 ? problem : undefined;
  const price =
    !refused &&
    priced.length > 0 &&
    `${usd === 0 ? "Free. " : ""}Takes ${aboutHowLong(seconds)}${
      listeners.length ? `, with ${listeners.join(" and ")}` : ""
    }.`;
  const start = async () => {
    for (const { assetId } of priced) {
      try {
        await said.transcribe(assetId, spoken);
      } catch (error) {
        editor.getState().say((error as Error).message, "error");
        // Somebody else may be writing down this file, and not the next one.
        if ((error as { code?: string }).code !== "already_running") return;
      }
    }
  };
  return (
    <section
      aria-label={again ? "Transcribe again" : "Files to write down"}
      className="mx-4 mb-3 rounded-control bg-bg-2 p-3"
    >
      {again && waiting.length > 0 && (
        <div className="mb-3 flex flex-col gap-2">
          <p className="text-sm text-text-2">
            The new words take the place of the old ones. Captions stay until you make them again.
          </p>
          {again.known.length > 1 && (
            <Select
              label="File"
              size="sm"
              value={waiting[0]!.assetId}
              onChange={again.onChange}
              options={again.known
                .filter((f) => !f.active)
                .map(({ assetId }) => ({
                  value: assetId,
                  label: assets[assetId]?.name ?? "A file",
                }))}
            />
          )}
        </div>
      )}
      <ul className="flex flex-col gap-2">
        {said.missing.map(({ assetId, job, active }) => {
          const name = only ?? assets[assetId]?.name ?? "A file";
          const problem = !refused && files.find((f) => f.assetId === assetId)?.error?.message;
          return (
            <li key={assetId}>
              <p className="flex items-center gap-1.5">
                <AudioLines className="size-3.5 shrink-0 text-text-3" />
                <span className="truncate">{name}</span>
              </p>
              {active && job && (
                <>
                  <p className="mt-0.5 mb-1.5 text-sm text-text-2">
                    {job.message ?? "Waiting to start"}
                  </p>
                  <Progress value={job.progress} label={`Listening to ${name}`} />
                  {/* Others are paid for once they have started, so stopping saves nothing. */}
                  {job.type === "asset.transcribe.local" && (
                    <Button
                      size="sm"
                      className="mt-2"
                      aria-label={`Stop listening to ${name}`}
                      onClick={() =>
                        said
                          .stop(job.id)
                          .catch((e: Error) => editor.getState().say(e.message, "error"))
                      }
                    >
                      Stop
                    </Button>
                  )}
                </>
              )}
              {job?.status === "failed" && job.error && (
                <p role="alert" className="mt-0.5 text-danger text-sm">
                  <KeyMessage>{job.error}</KeyMessage>
                </p>
              )}
              {problem && (
                <p role="alert" className="mt-0.5 text-danger text-sm">
                  <KeyMessage>{problem}</KeyMessage>
                </p>
              )}
            </li>
          );
        })}
      </ul>
      {waiting.length > 0 && (
        <div className="mt-3 flex gap-2">
          <Select
            label="Spoken language"
            size="sm"
            className="min-w-0 flex-1"
            value={language}
            onChange={setLanguage}
            placeholder="Spoken language"
            options={LANGUAGES}
          />
          {/* Nobody pays a price they have not seen. */}
          <Button
            size="sm"
            look="primary"
            disabled={!priced.length || estimates.some((e) => e.isFetching)}
            onClick={start}
          >
            Transcribe
            {usd > 0 && <span className="tabular-nums">{dollars(usd)}</span>}
          </Button>
          {again && (
            <Button size="sm" look="quiet" onClick={() => again.onChange(null)}>
              Cancel
            </Button>
          )}
        </div>
      )}
      {refused && (
        <p role="alert" className="mt-2 text-danger text-sm">
          <KeyMessage>{refused}</KeyMessage>
        </p>
      )}
      <p role="status" className={price ? "mt-2 text-sm text-text-2" : "sr-only"}>
        {price}
      </p>
    </section>
  );
}
