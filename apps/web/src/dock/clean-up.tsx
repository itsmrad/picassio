import {
  type Clip,
  type Cut,
  findCleanUp,
  mergeRanges,
  type OpInput,
  type ProjectDoc,
  rangeOfWords,
  type SpokenWord,
  type Transcripts,
  totalMs,
} from "@picassio/core";
import { ArrowLeft } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { playback } from "../editor/playback.ts";
import { type Editor, useEditorStore } from "../editor/store.ts";
import { Button } from "../ui/button.tsx";
import { Checkbox } from "../ui/checkbox.tsx";
import { cx } from "../ui/cx.ts";
import { NumberField } from "../ui/number-field.tsx";
import { bringBackOps, type CutWords, lockedAgainst } from "./bring-back.ts";
import { clock } from "./clock.ts";
import { afterCuts } from "./cut-time.ts";
import { SMART } from "./smart.ts";
import { cutName, cutOps, cutsIn, search, staysBehind, wordNames } from "./transcript.ts";

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const unlock = (name: string, then = "cut") =>
  `${name} is locked. Unlock it in the timeline, then ${then}.`;

function describe(cut: Cut) {
  const { startMs, endMs, pauseMs } = cut;
  if (pauseMs !== undefined)
    return `${seconds(endMs - startMs)} of a ${seconds(pauseMs)} pause ${cut.text}`;
  return cut.reason === "filler" ? `"${cut.text}"` : `Said again: "${cut.text}"`;
}

/** Cuts the video, unless a part of it is locked and would get out of step. */
export function cutVideo(editor: Editor, label: string, ops: OpInput[]) {
  const { settled, commit, say } = editor.getState();
  const starts = ops.flatMap((op) => (op.type === "range.delete" ? [op.startMs] : []));
  const locked = staysBehind(settled, Math.min(...starts));
  if (!locked) {
    const { timeMs, seek } = playback.getState();
    if (!commit(label, ops)) return false;
    // At the same words as before.
    seek(afterCuts(timeMs, ops));
    return true;
  }
  say(unlock(locked.name), "error");
  return false;
}

/** Plays cut words again, unless a locked part would get out of step. */
export function bringBack(editor: Editor, cut: CutWords, transcripts: Transcripts) {
  const { doc, commit, say } = editor.getState();
  const locked = lockedAgainst(doc, cut);
  if (locked) return say(unlock(locked.name, "bring the words back"), "error");
  commit(`Bring back "${cut.text.slice(0, 40)}"`, bringBackOps(doc, cut, transcripts));
}

/** Finds pauses, filler words, and repeated takes, and cuts the ones that stay ticked. */
export function CleanUp({
  doc,
  words,
  clips,
  back,
  onBack,
}: {
  doc: ProjectDoc;
  words: SpokenWord[];
  /** Looks only in these. Left out: in the whole video. */
  clips?: Clip[];
  /** Where `onBack` goes. It is called after a cut too. */
  back: string;
  onBack(): void;
}) {
  const [pauses, setPauses] = useState(true);
  const [longest, setLongest] = useState(0.6);
  const [fillers, setFillers] = useState(true);
  const [repeats, setRepeats] = useState(false);

  const everywhere = useMemo(
    () =>
      findCleanUp(doc, words, {
        pausesOverMs: pauses ? longest * 1000 : undefined,
        leaveMs: Math.min(300, longest * 1000),
        fillers,
        repeats,
      }),
    [doc, words, pauses, longest, fillers, repeats],
  );
  const found = clips ? cutsIn(clips, everywhere) : everywhere;
  const parts = found.map((cut) => ({
    ...{ key: cutName(doc, cut), startMs: cut.startMs, endMs: cut.endMs },
    text: describe(cut),
  }));

  return (
    <PartsToCut doc={doc} title={SMART.cut.title} parts={parts} back={back} onBack={onBack}>
      <div className="flex items-center gap-2">
        <Checkbox label="Pauses longer than" checked={pauses} onChange={setPauses} />
        <NumberField
          label="Longest pause to keep"
          className="w-18"
          value={longest}
          min={0.2}
          max={10}
          step={0.1}
          unit="s"
          disabled={!pauses}
          onChange={setLongest}
        />
      </div>
      <Checkbox label="Filler words, such as uh" checked={fillers} onChange={setFillers} />
      <Checkbox label="Repeated words and takes" checked={repeats} onChange={setRepeats} />
    </PartsToCut>
  );
}

/** Every place where something is said, to look at before it is cut. */
export function CutFound({
  doc,
  words,
  text,
  onBack,
}: {
  doc: ProjectDoc;
  words: SpokenWord[];
  text: string;
  onBack(): void;
}) {
  const parts = useMemo(() => {
    const names = wordNames(doc, words);
    const said = (from: number, to: number) =>
      words
        .slice(Math.max(0, from), to)
        .map((word) => word.text)
        .join(" ");
    return search(words, text).map((match) => {
      const first = words.indexOf(match[0]!);
      const end = first + match.length;
      const [startMs, endMs] = rangeOfWords(words, match);
      return {
        ...{ key: names[first]!, startMs, endMs, text: said(first, end) },
        before: said(first - 3, first),
        after: said(end, end + 3),
      };
    });
  }, [doc, words, text]);
  return (
    <PartsToCut
      doc={doc}
      title={`Cut "${text.trim()}"`}
      parts={parts}
      back="Transcript"
      onBack={onBack}
    />
  );
}

interface Part {
  /** Stays the same when the project changes elsewhere. */
  key: string;
  startMs: number;
  endMs: number;
  text: string;
  /** The words around it. */
  before?: string;
  after?: string;
}

/** A list to look through. Only what stays ticked is cut, as one edit. */
function PartsToCut({
  doc,
  title,
  parts,
  back,
  onBack,
  children,
}: {
  doc: ProjectDoc;
  title: string;
  parts: Part[];
  back: string;
  onBack(): void;
  children?: ReactNode;
}) {
  const editor = useEditorStore();
  const backButton = useRef<HTMLButtonElement>(null);
  useEffect(() => backButton.current?.focus(), []);
  const [kept, setKept] = useState<ReadonlySet<string>>(new Set());
  const chosen = parts.filter((part) => !kept.has(part.key));
  const label = `Cut ${chosen.length === 1 ? "1 part" : `${chosen.length} parts`}`;
  const ranges = mergeRanges(chosen.map((c) => [c.startMs, c.endMs] as const));
  const locked = staysBehind(doc, Math.min(...ranges.map(([start]) => start)));
  const cutMs = totalMs(ranges);

  return (
    <div className="flex min-h-full flex-col">
      <div className="flex flex-col gap-1 px-4 pt-1 pb-2">
        <Button
          ref={backButton}
          size="sm"
          look="quiet"
          className="-ml-2 self-start"
          onClick={onBack}
        >
          <ArrowLeft /> {back}
        </Button>
        <h3 className="font-semibold text-sm wrap-anywhere">{title}</h3>
        {children}
      </div>
      <ul aria-label="Parts to cut" className="flex-1 border-line border-t py-1">
        {parts.map(({ key, startMs, text, before, after }) => {
          const context = [before, text, after].filter(Boolean).join(" ");
          return (
            <li
              key={key}
              className="flex items-center gap-2 px-4 [contain-intrinsic-size:auto_28px] [content-visibility:auto] hover:bg-bg-2"
            >
              <Checkbox
                label={<span className="sr-only">{`Cut ${context}`}</span>}
                checked={!kept.has(key)}
                onChange={(cutIt) => {
                  const next = new Set(kept);
                  if (cutIt) next.delete(key);
                  else next.add(key);
                  setKept(next);
                }}
              />
              <button
                type="button"
                className="flex touch:min-h-11 touch:items-center min-w-0 flex-1 gap-2 py-1 text-left"
                title="Go there"
                onClick={() => playback.getState().seek(Math.max(0, startMs - 500))}
              >
                <span className="text-sm text-text-3 tabular-nums">{clock(startMs)}</span>
                <span className="truncate">
                  {before && <span className="text-text-2">{before} </span>}
                  <span className={cx((before || after) && "font-semibold")}>{text}</span>
                  {after && <span className="text-text-2"> {after}</span>}
                </span>
              </button>
            </li>
          );
        })}
        {!parts.length && (
          <li className="px-4 py-3 text-sm text-text-2">
            {children ? "Nothing to cut with these settings." : "Nobody says this any more."}
          </li>
        )}
      </ul>
      {parts.length > 0 && (
        <div className="sticky bottom-0 flex items-center gap-2 border-line border-t bg-bg-1 px-4 py-2">
          <span className={cx("flex-1 text-sm", locked ? "text-warn" : "text-text-2")}>
            {locked
              ? unlock(locked.name)
              : `${cutMs < 60_000 ? seconds(cutMs) : clock(cutMs)} shorter`}
          </span>
          <Button
            size="sm"
            look="primary"
            disabled={!chosen.length || !!locked}
            onClick={() => cutVideo(editor, label, cutOps(ranges)) && onBack()}
          >
            {label}
          </Button>
        </div>
      )}
    </div>
  );
}
