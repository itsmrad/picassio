import {
  type Clip,
  type Cut,
  findCleanUp,
  type OpInput,
  type ProjectDoc,
  type SpokenWord,
  totalMs,
} from "@picassio/core";
import { ArrowLeft } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { playback } from "../editor/playback.ts";
import { type Editor, useEditorStore } from "../editor/store.ts";
import { Button } from "../ui/button.tsx";
import { Checkbox } from "../ui/checkbox.tsx";
import { cx } from "../ui/cx.ts";
import { NumberField } from "../ui/number-field.tsx";
import { clock } from "./clock.ts";
import { afterCuts } from "./cut-time.ts";
import { SMART } from "./smart.ts";
import { cutName, cutOps, cutsIn, staysBehind } from "./transcript.ts";

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const unlock = (name: string) => `${name} is locked. Unlock it in the timeline, then cut.`;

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
  const editor = useEditorStore();
  const backButton = useRef<HTMLButtonElement>(null);
  useEffect(() => backButton.current?.focus(), []);
  const [pauses, setPauses] = useState(true);
  const [longest, setLongest] = useState(0.6);
  const [fillers, setFillers] = useState(true);
  const [repeats, setRepeats] = useState(false);
  const [kept, setKept] = useState<ReadonlySet<string>>(new Set());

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
  const chosen = found.filter((cut) => !kept.has(cutName(doc, cut)));
  const label = `Cut ${chosen.length === 1 ? "1 part" : `${chosen.length} parts`}`;
  const ranges = chosen.map((c): [number, number] => [c.startMs, c.endMs]);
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
        <h3 className="font-semibold text-sm">{SMART.cut.title}</h3>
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
      </div>
      <ul aria-label="Parts to cut" className="flex-1 border-line border-t py-1">
        {found.map((cut) => {
          const key = cutName(doc, cut);
          return (
            <li key={key} className="flex items-center gap-2 px-4 hover:bg-bg-2">
              <Checkbox
                label={<span className="sr-only">{`Cut ${describe(cut)}`}</span>}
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
                onClick={() => playback.getState().seek(Math.max(0, cut.startMs - 500))}
              >
                <span className="text-sm text-text-3 tabular-nums">{clock(cut.startMs)}</span>
                <span className="truncate">{describe(cut)}</span>
              </button>
            </li>
          );
        })}
        {!found.length && (
          <li className="px-4 py-3 text-sm text-text-2">Nothing to cut with these settings.</li>
        )}
      </ul>
      {found.length > 0 && (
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
