import {
  type CaptionLook,
  CaptionStyle,
  type ClipOf,
  captionCues,
  captionLook,
  captionWords,
  type SpokenWord,
  spokenWords,
} from "@picassio/core";
import { captionStyleOf } from "@picassio/render";
import { AudioLines, Ellipsis } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { useEditor, useEditorStore } from "../editor/store.ts";
import { Button } from "../ui/button.tsx";
import { EmptyState } from "../ui/empty-state.tsx";
import { Menu } from "../ui/menu.tsx";
import { Progress } from "../ui/progress.tsx";
import { Segmented } from "../ui/segmented.tsx";
import { Select } from "../ui/select.tsx";
import { CaptionGallery } from "./caption-gallery.tsx";
import { CaptionLook as LookFields } from "./caption-sections.tsx";
import { CleanUp } from "./clean-up.tsx";
import { same } from "./fields.tsx";
import { MissingLetters } from "./missing-letters.tsx";
import { readSubtitles, writeSrt } from "./subtitles.ts";
import { captionTrack, cutOps, rewordOps, shownWords } from "./transcript.ts";
import { TranscriptText } from "./transcript-text.tsx";
import { useTranscripts } from "./use-transcripts.ts";

const names = new Intl.DisplayNames("en", { type: "language" });
const AUTOMATIC = "auto";
const LANGUAGES = [
  { value: AUTOMATIC, label: "Any language" },
  ..."ar bn de en es fr gu hi id it ja kn ko ml mr nl pa pl pt ru ta te tr uk ur vi zh"
    .split(" ")
    .map((value) => ({ value, label: names.of(value) ?? value }))
    .sort((a, b) => a.label.localeCompare(b.label)),
];

/** The video as text: read it, cut it, correct it, and choose how captions look. */
export function CaptionsPanel() {
  const editor = useEditorStore();
  const projectId = useEditor((s) => s.projectId);
  const doc = useEditor((s) => s.doc);
  const said = useTranscripts(projectId, doc);
  const [view, setView] = useState<"words" | "style" | "clean">("words");
  const file = useRef<HTMLInputElement>(null);

  const track = doc.tracks.find((t) => t.role === "captions" && !t.locked);
  const cues = (track?.clips ?? []) as ClipOf<"caption">[];
  const spoken = useMemo(() => spokenWords(doc, said.transcripts), [doc, said.transcripts]);
  const words = useMemo(
    () => shownWords(spoken, track ? captionWords(doc, track.id) : []),
    [doc, spoken, track],
  );
  const { commit, say } = editor.getState();

  const setCaptions = (label: string, clips: ClipOf<"caption">[]) => {
    const { track, ops } = captionTrack(doc);
    commit(label, [...ops, { type: "captions.set", trackId: track.id, clips }]);
  };
  const addCaptions = () => {
    const { track, ops } = captionTrack(doc);
    // An untouched style becomes one that suits the shape of the picture.
    const untouched = same(captionStyleOf(track), CaptionStyle.parse({}));
    const captionStyle = untouched ? captionLook(doc, "classic") : captionStyleOf(track);
    const clips = captionCues(spoken, captionStyle.wordsPerCue);
    commit("Add captions", [
      ...ops,
      { type: "track.update", trackId: track.id, patch: { captionStyle, hidden: false } },
      { type: "captions.set", trackId: track.id, clips },
    ]);
  };
  const choose = (look: CaptionLook) => {
    if (!track) return;
    const captionStyle = captionLook(doc, look);
    commit("Change caption look", [
      { type: "track.update", trackId: track.id, patch: { captionStyle } },
      {
        type: "captions.set",
        trackId: track.id,
        clips: captionCues(captionWords(doc, track.id), captionStyle.wordsPerCue),
      },
    ]);
  };
  const importFile = async (chosen: File) => {
    try {
      const clips = readSubtitles(await chosen.text());
      setCaptions(`Import ${chosen.name}`, clips);
    } catch (error) {
      say((error as Error).message, "error");
    }
  };
  const download = () => {
    const url = URL.createObjectURL(new Blob([writeSrt(cues)], { type: "application/x-subrip" }));
    Object.assign(document.createElement("a"), { href: url, download: "captions.srt" }).click();
    URL.revokeObjectURL(url);
  };
  const importButton = <Button onClick={() => file.current?.click()}>Import subtitles</Button>;

  if (view === "clean")
    return (
      <CleanUp
        doc={doc}
        words={spoken}
        onBack={() => setView("words")}
        onCut={(ops, count) => {
          if (commit(`Cut ${count === 1 ? "1 part" : `${count} parts`}`, ops)) setView("words");
        }}
      />
    );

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
          value={view}
          onChange={(next: "words" | "style") => setView(next)}
          options={[
            { value: "words", label: "Words" },
            { value: "style", label: "Style" },
          ]}
        />
        <Menu
          align="end"
          items={[
            { label: "Import subtitles", onSelect: () => file.current?.click() },
            { label: "Download subtitles", disabled: !cues.length, onSelect: download },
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
            className="grid size-6 place-items-center rounded-control text-text-2 hover:bg-bg-3 hover:text-text-1"
          >
            <Ellipsis className="size-4" />
          </button>
        </Menu>
      </div>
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
          {said.error && <p className="px-4 pb-2 text-danger text-sm">{said.error.message}</p>}
          {spoken.length > 0 && (
            <div className="flex gap-2 px-4 pb-2">
              {!cues.length && (
                <Button size="sm" look="primary" onClick={addCaptions}>
                  Add captions
                </Button>
              )}
              <Button size="sm" onClick={() => setView("clean")}>
                Cut pauses and fillers
              </Button>
            </div>
          )}
          {words.length > 0 ? (
            <TranscriptText
              words={words}
              canFix={(word) => cues.some((c) => c.id === word.clipId)}
              onFix={(word, text) => commit("Correct caption", rewordOps(doc, word, text))}
              onCut={(range, chosen) => {
                const text = chosen.map((w: SpokenWord) => w.text).join(" ");
                commit(`Cut "${text.slice(0, 40)}"`, cutOps([range]));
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

/** Files on the timeline whose words are not known yet. */
function ToWriteDown({ said }: { said: ReturnType<typeof useTranscripts> }) {
  const editor = useEditorStore();
  const assets = useEditor((s) => s.doc.assets);
  const [language, setLanguage] = useState(AUTOMATIC);
  if (!said.missing.length) return null;
  const waiting = said.missing.filter((m) => !m.active);
  const start = async () => {
    try {
      for (const { assetId } of waiting)
        await said.transcribe(assetId, language === AUTOMATIC ? undefined : language);
    } catch (error) {
      editor.getState().say((error as Error).message, "error");
    }
  };
  return (
    <section aria-label="Files to write down" className="mx-4 mb-3 rounded-control bg-bg-2 p-3">
      <ul className="flex flex-col gap-2">
        {said.missing.map(({ assetId, job, active }) => {
          const name = assets[assetId]?.name ?? "A file";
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
                </>
              )}
              {job?.status === "failed" && (
                <p className="mt-0.5 text-danger text-sm">{job.error}</p>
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
            options={LANGUAGES}
          />
          <Button size="sm" look="primary" onClick={start}>
            Transcribe
          </Button>
        </div>
      )}
    </section>
  );
}
