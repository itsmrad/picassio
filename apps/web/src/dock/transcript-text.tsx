import { phrases, rangeOfWords, type SpokenWord } from "@picassio/core";
import { Scissors } from "lucide-react";
import { type KeyboardEvent, memo, type PointerEvent, useEffect, useRef, useState } from "react";
import { playback } from "../editor/playback.ts";
import { Button } from "../ui/button.tsx";
import { clock } from "./clock.ts";
import { follow } from "./transcript.ts";

interface Props {
  words: SpokenWord[];
  /** Names for the words that outlive a cut or an undo, in the same order. */
  names: string[];
  /** Whether to show where one caption ends and the next begins. */
  captioned: boolean;
  onCut(range: [number, number], words: SpokenWord[]): void;
  /** Whether this word is in a caption, so its spelling can change. */
  canFix(word: SpokenWord): boolean;
  onFix(word: SpokenWord, text: string): void;
  /** Starts a new caption at this word, or joins its caption to the one before. null: not here. */
  split(word: SpokenWord): (() => void) | null;
  join(word: SpokenWord): (() => void) | null;
}

/** The words of the video as text. Click one to go there; choose some and delete them to cut. */
export function TranscriptText(props: Props) {
  const { words, names, captioned, onCut, canFix, onFix } = props;
  const list = useRef<HTMLDivElement>(null);
  /** Where choosing began, and where it is now. */
  const [chosen, setChosen] = useState<{ from: number; to: number } | null>(null);
  /** The word being corrected, and what is typed for it so far. */
  const [fix, setFix] = useState<{ at: number; typed: string } | null>(null);
  const [known, setKnown] = useState({ words, names });
  if (known.words !== words) {
    const now = { words, names };
    const moved = (at: number) => follow(known, now, at);
    const [from, to] = chosen ? [moved(chosen.from), moved(chosen.to)] : [null, null];
    const at = fix && moved(fix.at);
    setKnown(now);
    setChosen(from === null || to === null ? null : { from, to });
    setFix(fix && at !== null ? { ...fix, at } : null);
  }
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
  const correct = (i: number) => {
    if (canFix(words[i]!)) setFix({ at: i, typed: words[i]!.text });
  };

  const wordAt = (event: PointerEvent) => {
    const found = document.elementFromPoint(event.clientX, event.clientY)?.closest("[data-i]");
    return found instanceof HTMLElement && list.current?.contains(found)
      ? Number(found.dataset.i)
      : null;
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (fix || !words.length) return;
    const at = chosen?.to ?? -1;
    const last = words.length - 1;
    const next = {
      ArrowLeft: at - 1,
      ArrowRight: at + 1,
      ArrowUp: lineAway(list.current!, at, -1),
      ArrowDown: lineAway(list.current!, at, 1),
      Home: 0,
      End: last,
    }[event.key];
    if (next !== undefined) {
      const inside = Math.min(last, Math.max(0, next));
      if (event.shiftKey && chosen) choose(chosen.from, inside);
      else go(inside);
    } else if (event.key.toLowerCase() === "a" && (event.metaKey || event.ctrlKey)) {
      setChosen({ from: 0, to: last });
    } else if (event.key === "Delete" || event.key === "Backspace") {
      if (!chosen) return;
      cut();
    } else if (event.key === "Enter" && chosen) correct(chosen.to);
    else if (event.key === "Escape" && chosen) setChosen(null);
    else return;
    // These keys would also move or remove clips.
    event.preventDefault();
    event.stopPropagation();
  };

  const one = selected.length === 1 ? selected[0]! : null;
  const split = one && props.split(one);
  const join = one && props.join(one);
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
        className="flex-1 cursor-text select-none px-4 py-2 leading-relaxed -outline-offset-2"
        onKeyDown={onKeyDown}
        onMouseDown={(event) => {
          if (event.target instanceof HTMLInputElement) return;
          // The browser would focus the word, and select the text of the page with Shift.
          event.preventDefault();
          list.current?.focus();
        }}
        onPointerDown={(event) => {
          const i = wordAt(event);
          if (i === null || event.button !== 0 || i === fix?.at) return;
          setFix(null);
          if (event.shiftKey && chosen) choose(chosen.from, i);
          else go(i);
        }}
        onPointerMove={(event) => {
          const i = event.buttons === 1 && chosen && !fix ? wordAt(event) : null;
          if (i !== null && i !== chosen!.to) choose(chosen!.from, i);
        }}
        onDoubleClick={() => chosen && correct(chosen.to)}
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
              captioned={captioned}
              first={inside ? first : -1}
              last={inside ? last : -1}
              fix={fix && fix.at >= start && fix.at < index ? fix : null}
              onType={(typed) => setFix((fix) => fix && { ...fix, typed })}
              onFixed={(text) => {
                const word = words[fix!.at]!;
                setFix(null);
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
          {one && canFix(one) && (
            <Button
              size="sm"
              title="Change the spelling of this word"
              onClick={() => correct(first)}
            >
              Correct
            </Button>
          )}
          {split && (
            <Button size="sm" title="Start a new caption at this word" onClick={split}>
              Split
            </Button>
          )}
          {join && (
            <Button size="sm" title="Join this caption to the one before it" onClick={join}>
              Join
            </Button>
          )}
          <Button size="sm" title="Cut from the video" onClick={cut}>
            <Scissors /> Cut
          </Button>
        </div>
      )}
    </>
  );
}

interface PhraseProps {
  words: SpokenWord[];
  start: number;
  captioned: boolean;
  first: number;
  last: number;
  fix: { at: number; typed: string } | null;
  onType(typed: string): void;
  onFixed(text: string | null): void;
}

const Phrase = memo(
  ({ words, start, captioned, first, last, fix, onType, onFixed }: PhraseProps) => (
    <div className="grid grid-cols-[40px_1fr] py-1 [contain-intrinsic-size:auto_28px] [content-visibility:auto]">
      <span className="text-sm text-text-3 leading-[inherit] tabular-nums">
        {clock(words[0]!.startMs)}
      </span>
      <span dir="auto">
        {words.map((word, n) => {
          const i = start + n;
          if (i === fix?.at)
            return (
              <WordInput
                key={i}
                text={word.text}
                typed={fix.typed}
                onType={onType}
                onDone={onFixed}
              />
            );
          const opens = captioned && n > 0 && word.clipId !== words[n - 1]!.clipId;
          return (
            <span
              key={i}
              id={`word-${i}`}
              data-i={i}
              role="option"
              tabIndex={-1}
              aria-selected={i >= first && i <= last}
              data-opens={opens || undefined}
              className="rounded-clip py-0.5 data-opens:ms-0.5 data-opens:border-line-control data-opens:border-s data-opens:ps-1.5 not-aria-selected:data-spoken:bg-bg-3 aria-selected:bg-primary aria-selected:text-on-primary"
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
    a.captioned === b.captioned &&
    a.first === b.first &&
    a.last === b.last &&
    a.fix === b.fix &&
    a.words.length === b.words.length &&
    a.words.every((w, i) => {
      const other = b.words[i]!;
      return w.text === other.text && w.startMs === other.startMs && w.clipId === other.clipId;
    }),
);

function WordInput({
  text,
  typed,
  onType,
  onDone,
}: {
  text: string;
  typed: string;
  onType(typed: string): void;
  onDone(text: string | null): void;
}) {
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
      className="field-sizing-content mr-1 min-w-8 rounded-clip bg-bg-3 px-1"
      maxLength={80}
      value={typed}
      onFocus={({ currentTarget }) => {
        // A word that moved while it was corrected comes back here with what was typed.
        if (typed === text) currentTarget.select();
        else currentTarget.setSelectionRange(typed.length, typed.length);
      }}
      onChange={(event) => onType(event.target.value)}
      onBlur={() => finish(typed)}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Enter") finish(typed);
        if (event.key === "Escape") finish(null);
      }}
    />
  );
}

/** The word above or below, on the next line of text. */
function lineAway(list: HTMLElement, at: number, direction: -1 | 1): number {
  const boxOf = (i: number) => list.querySelector(`[data-i="${i}"]`)?.getClientRects()[0];
  const from = boxOf(at);
  if (!from) return at + direction;
  let best = at;
  let line: number | undefined;
  for (let i = at + direction; ; i += direction) {
    const box = boxOf(i);
    if (!box || (line !== undefined && Math.abs(box.top - line) > 4)) return best;
    if (Math.abs(box.top - from.top) <= 4) continue;
    line ??= box.top;
    if (best === at || Math.abs(box.left - from.left) < Math.abs(boxOf(best)!.left - from.left)) {
      best = i;
    }
  }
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
  // Opens at the playhead, such as after a look at the pauses.
  useEffect(() => {
    list.current?.querySelector("[data-spoken]")?.scrollIntoView({ block: "center" });
  }, [list]);
}
