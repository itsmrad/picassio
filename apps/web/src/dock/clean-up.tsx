import { type Cut, findCleanUp, type ProjectDoc, type SpokenWord, totalMs } from "@picassio/core";
import { ArrowLeft } from "lucide-react";
import { useMemo, useState } from "react";
import { playback } from "../editor/playback.ts";
import { Button } from "../ui/button.tsx";
import { Checkbox } from "../ui/checkbox.tsx";
import { NumberField } from "../ui/number-field.tsx";
import { clock } from "./clock.ts";
import { cutOps } from "./transcript.ts";

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const keyOf = (cut: Cut) => `${cut.reason} ${cut.startMs}`;

function describe(cut: Cut) {
  const { startMs, endMs, pauseMs } = cut;
  if (pauseMs !== undefined)
    return `${seconds(endMs - startMs)} of a ${seconds(pauseMs)} pause ${cut.text}`;
  return cut.reason === "filler" ? `"${cut.text}"` : `Said again: "${cut.text}"`;
}

/** Finds pauses, filler words, and repeated takes, and cuts the ones that stay ticked. */
export function CleanUp({
  doc,
  words,
  onCut,
  onBack,
}: {
  doc: ProjectDoc;
  words: SpokenWord[];
  onCut(ops: ReturnType<typeof cutOps>, count: number): void;
  onBack(): void;
}) {
  const [pauses, setPauses] = useState(true);
  const [longest, setLongest] = useState(0.6);
  const [fillers, setFillers] = useState(true);
  const [repeats, setRepeats] = useState(false);
  const [kept, setKept] = useState<ReadonlySet<string>>(new Set());

  const found = useMemo(
    () =>
      findCleanUp(doc, words, {
        pausesOverMs: pauses ? longest * 1000 : undefined,
        leaveMs: Math.min(300, longest * 1000),
        fillers,
        repeats,
      }),
    [doc, words, pauses, longest, fillers, repeats],
  );
  const chosen = found.filter((cut) => !kept.has(keyOf(cut)));
  const ranges = chosen.map((c): [number, number] => [c.startMs, c.endMs]);

  return (
    <div className="flex min-h-full flex-col">
      <div className="flex flex-col gap-1 px-4 pt-1 pb-2">
        <Button size="sm" look="quiet" className="-ml-2 self-start" onClick={onBack}>
          <ArrowLeft /> Transcript
        </Button>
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
        <Checkbox label="Filler words, such as um and uh" checked={fillers} onChange={setFillers} />
        <Checkbox label="Repeated words and takes" checked={repeats} onChange={setRepeats} />
      </div>
      <ul aria-label="Parts to cut" className="flex-1 border-line border-t py-1">
        {found.map((cut) => {
          const key = keyOf(cut);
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
                className="flex max-md:min-h-11 max-md:items-center min-w-0 flex-1 gap-2 py-1 text-left"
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
          <span className="flex-1 text-sm text-text-2">{seconds(totalMs(ranges))} shorter</span>
          <Button
            size="sm"
            look="primary"
            disabled={!chosen.length}
            onClick={() => onCut(cutOps(ranges), chosen.length)}
          >
            Cut {chosen.length} {chosen.length === 1 ? "part" : "parts"}
          </Button>
        </div>
      )}
    </div>
  );
}
