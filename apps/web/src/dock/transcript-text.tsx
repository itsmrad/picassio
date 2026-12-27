import { phrases, rangeOfWords, type SpokenWord } from "@picassio/core";
import { Scissors, TextCursorInput } from "lucide-react";
import { type KeyboardEvent, memo, type PointerEvent, useEffect, useRef, useState } from "react";
import { playback } from "../editor/playback.ts";
import { Button } from "../ui/button.tsx";
import { clock } from "./asset-card.tsx";

interface Props {
  words: SpokenWord[];
  onCut(range: [number, number], words: SpokenWord[]): void;
  /** Whether this word is in a caption, so its spelling can change. */
  canFix(word: SpokenWord): boolean;
  onFix(word: SpokenWord, text: string): void;
}

/** The words of the video as text. Click one to go there; choose some and delete them to cut. */
export function TranscriptText({ words, onCut, canFix, onFix }: Props) {
  const list = useRef<HTMLDivElement>(null);
  /** Two word numbers: where choosing began, and where it is now. */
  const [chosen, setChosen] = useState<{ from: number; to: number } | null>(null);
  const [fixing, setFixing] = useState<number | null>(null);
  const first = chosen ? Math.min(chosen.from, chosen.to) : -1;
  const last = chosen ? Math.max(chosen.from, chosen.to) : -1;
  const selected = chosen ? words.slice(first, last + 1) : [];
  useSpokenMark(list, words);

  const choose = (from: number, to: number) => {
    setChosen({ from, to });
    list.current?.querySelector(`[data-i="${to}"]`)?.scrollIntoView({ block: "nearest" });
  };
  const go = (i: number) => {
    choose(i, i);
    playback.getState().seek(words[i]!.startMs);
  };
  const cut = () => {
    if (!selected.length) return;
    onCut(rangeOfWords(words, selected), selected);
    setChosen(null);
  };
  const fix = (i: number) => {
    if (canFix(words[i]!)) setFixing(i);
  };

  const wordAt = (event: PointerEvent) => {
    const found = document.elementFromPoint(event.clientX, event.clientY)?.closest("[data-i]");
    return found instanceof HTMLElement && list.current?.contains(found)
      ? Number(found.dataset.i)
      : null;
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (fixing !== null || !words.length) return;
    const at = chosen?.to ?? -1;
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (step) {
      const next = Math.min(words.length - 1, Math.max(0, at + step));
      if (event.shiftKey && chosen) choose(chosen.from, next);
      else go(next);
    } else if (event.key === "Delete" || event.key === "Backspace") {
      if (!chosen) return;
      cut();
    } else if (event.key === "Enter" && chosen) fix(chosen.to);
    else if (event.key === "Escape" && chosen) setChosen(null);
    else return;
    // These keys would also move or remove clips.
    event.preventDefault();
    event.stopPropagation();
  };

  let index = 0;
  return (
    <>
      <div
        ref={list}
        role="listbox"
        aria-label="Transcript"
        aria-multiselectable
        aria-activedescendant={chosen ? `word-${chosen.to}` : undefined}
        tabIndex={0}
        className="flex-1 cursor-text select-none px-4 py-2 leading-relaxed outline-none"
        onKeyDown={onKeyDown}
        onPointerDown={(event) => {
          const i = wordAt(event);
          if (i === null || event.button !== 0 || i === fixing) return;
          setFixing(null);
          if (event.shiftKey && chosen) choose(chosen.from, i);
          else go(i);
        }}
        onPointerMove={(event) => {
          const i = event.buttons === 1 && chosen && fixing === null ? wordAt(event) : null;
          if (i !== null && i !== chosen!.to) choose(chosen!.from, i);
        }}
        onDoubleClick={() => chosen && fix(chosen.to)}
      >
        {phrases(words).map((phrase) => {
          const start = index;
          index += phrase.words.length;
          const inside = first < index && last >= start;
          return (
            <Phrase
              key={start}
              words={phrase.words}
              start={start}
              first={inside ? first : -1}
              last={inside ? last : -1}
              fixing={fixing !== null && fixing >= start && fixing < index ? fixing : null}
              onFixed={(text) => {
                const word = words[fixing!]!;
                setFixing(null);
                list.current?.focus();
                if (text !== null && text.trim() !== word.text) onFix(word, text);
              }}
            />
          );
        })}
      </div>
      {selected.length > 0 && (
        <div className="sticky bottom-0 flex items-center gap-2 border-line border-t bg-bg-1 px-4 py-2">
          <span className="flex-1 text-sm text-text-2 tabular-nums">
            {selected.length === 1 ? "1 word" : `${selected.length} words`}
          </span>
          {selected.length === 1 && canFix(selected[0]!) && (
            <Button size="sm" onClick={() => fix(first)}>
              <TextCursorInput /> Correct
            </Button>
          )}
          <Button size="sm" onClick={cut}>
            <Scissors /> Cut from video
          </Button>
        </div>
      )}
    </>
  );
}

interface PhraseProps {
  words: SpokenWord[];
  start: number;
  first: number;
  last: number;
  fixing: number | null;
  onFixed(text: string | null): void;
}

const Phrase = memo(
  ({ words, start, first, last, fixing, onFixed }: PhraseProps) => (
    <div className="grid grid-cols-[40px_1fr] py-1 [contain-intrinsic-size:auto_28px] [content-visibility:auto]">
      <span className="text-sm text-text-3 leading-[inherit] tabular-nums">
        {clock(words[0]!.startMs)}
      </span>
      <span>
        {words.map((word, n) => {
          const i = start + n;
          if (i === fixing) return <WordInput key={i} text={word.text} onDone={onFixed} />;
          return (
            <span
              key={i}
              id={`word-${i}`}
              data-i={i}
              role="option"
              tabIndex={-1}
              aria-selected={i >= first && i <= last}
              className="rounded-sm py-0.5 not-aria-selected:data-spoken:bg-bg-3 aria-selected:bg-primary aria-selected:text-on-primary"
            >
              {word.text}{" "}
            </span>
          );
        })}
      </span>
    </div>
  ),
  (a, b) =>
    a.start === b.start &&
    a.first === b.first &&
    a.last === b.last &&
    a.fixing === b.fixing &&
    a.words.length === b.words.length &&
    a.words.every((w, i) => w.text === b.words[i]!.text && w.startMs === b.words[i]!.startMs),
);

function WordInput({ text, onDone }: { text: string; onDone(text: string | null): void }) {
  const [typed, setTyped] = useState(text);
  const done = useRef(false);
  const finish = (result: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(result);
  };
  return (
    <input
      // biome-ignore lint/a11y/noAutofocus: it replaces the word that was just chosen
      autoFocus
      aria-label="Correct word"
      className="field-sizing-content mr-1 min-w-8 rounded-sm bg-bg-3 px-1"
      maxLength={200}
      value={typed}
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => setTyped(event.target.value)}
      onBlur={() => finish(typed)}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Enter") finish(typed);
        if (event.key === "Escape") finish(null);
      }}
    />
  );
}

/** Marks the word at the playhead. Outside React, because the time changes with every frame. */
function useSpokenMark(list: { current: HTMLElement | null }, words: SpokenWord[]) {
  useEffect(() => {
    let marked: Element | null = null;
    const mark = (timeMs: number) => {
      let low = 0;
      let high = words.length;
      while (low < high) {
        const middle = (low + high) >> 1;
        if (words[middle]!.startMs <= timeMs) low = middle + 1;
        else high = middle;
      }
      const element = list.current?.querySelector(`[data-i="${low - 1}"]`) ?? null;
      if (element === marked) return;
      marked?.removeAttribute("data-spoken");
      element?.setAttribute("data-spoken", "");
      if (playback.getState().playing) element?.scrollIntoView({ block: "nearest" });
      marked = element;
    };
    mark(playback.getState().timeMs);
    const stop = playback.subscribe((s) => s.timeMs, mark);
    return () => {
      stop();
      marked?.removeAttribute("data-spoken");
    };
  }, [list, words]);
}
