import { phrases, rangeOfWords, type SpokenWord } from "@picassio/core";
import { ChevronDown, ChevronUp, Scissors, Undo2 } from "lucide-react";
import {
  Fragment,
  type KeyboardEvent,
  memo,
  type PointerEvent,
  type RefObject,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { playback } from "../editor/playback.ts";
import { Button } from "../ui/button.tsx";
import { IconButton } from "../ui/icon-button.tsx";
import { Input } from "../ui/input.tsx";
import type { CutWords } from "./bring-back.ts";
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
  /** Words that were cut from the video, in the order of the video. */
  cuts: CutWords[];
  onBringBack(cut: CutWords): void;
  /** What is searched for, and where it is said. */
  find: string;
  onFind(text: string): void;
  matches: SpokenWord[][];
  /** Opens the list of matches, to cut them. */
  onCutMatches(): void;
  findField: RefObject<HTMLInputElement | null>;
}

/** The words of the video as text. Click one to go there; choose some and delete them to cut. */
export function TranscriptText(props: Props) {
  const { words, names, captioned, onCut, canFix, onFix, cuts, matches } = props;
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
  const lines = useMemo(() => phrases(words), [words]);
  const cutsAt = useMemo(() => placeCuts(words, cuts), [words, cuts]);
  const found = useMemo(() => new Set(matches.flat()), [matches]);
  /** What was cut right before, inside, or after the chosen words. */
  const beside =
    chosen && cuts.length
      ? Array.from({ length: last - first + 2 }, (_, n) => cutsAt.get(first + n) ?? []).flat()[0]
      : undefined;
  const bringBack = (cut: CutWords) => {
    // The button that was pressed goes away.
    list.current?.focus();
    props.onBringBack(cut);
  };

  const choose = (from: number, to: number) => {
    setChosen({ from, to });
    list.current?.querySelector(`[data-i="${to}"]`)?.scrollIntoView({ block: "nearest" });
  };
  const go = (i: number) => {
    choose(i, i);
    playback.getState().seek(words[i]!.startMs);
  };
  const at = matches.findIndex(
    (match) => match[0] === words[first] && match.length === selected.length,
  );
  const step = (by: 1 | -1) => {
    const starts = matches.map((match) => words.indexOf(match[0]!));
    if (!starts.length) return;
    const next =
      by > 0 ? starts.findIndex((i) => i > first) : starts.findLastIndex((i) => i < first);
    const to = next < 0 ? (by > 0 ? 0 : starts.length - 1) : next;
    choose(starts[to]!, starts[to]! + matches[to]!.length - 1);
    playback.getState().seek(matches[to]![0]!.startMs);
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
    const withMod = event.metaKey || event.ctrlKey ? event.key.toLowerCase() : "";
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
    } else if (withMod === "a") {
      setChosen({ from: 0, to: last });
    } else if (event.key === "Delete" || event.key === "Backspace" || withMod === "x") {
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
      <div className="sticky top-0 z-1 -mt-1 flex items-center gap-1 bg-bg-1 px-4 pt-1 pb-2">
        <Input
          ref={props.findField}
          type="search"
          size="sm"
          className="flex-1"
          aria-label="Find words"
          placeholder="Find words"
          value={props.find}
          onChange={(event) => props.onFind(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") step(event.shiftKey ? -1 : 1);
            else if (event.key === "Escape" && props.find) props.onFind("");
            else return;
            event.preventDefault();
            event.stopPropagation();
          }}
        />
        {props.find.trim() && (
          <>
            <span role="status" className="px-1 text-sm text-text-2 tabular-nums">
              {matches.length ? `${at < 0 ? "" : `${at + 1} of `}${matches.length}` : "Not said"}
            </span>
            {matches.length > 0 && (
              <>
                <IconButton size="sm" label="Previous match" onClick={() => step(-1)}>
                  <ChevronUp />
                </IconButton>
                <IconButton size="sm" label="Next match" onClick={() => step(1)}>
                  <ChevronDown />
                </IconButton>
                <Button
                  size="sm"
                  title="Look at all of them, then cut"
                  onClick={props.onCutMatches}
                >
                  Cut all
                </Button>
              </>
            )}
          </>
        )}
      </div>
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
        {lines.map((phrase) => {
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
              // The last phrase also knows what was cut after it.
              cuts={cutsIn(cutsAt, start, index === words.length ? index + 1 : index)}
              onBringBack={bringBack}
              found={found.size ? phrase.words.map((w) => (found.has(w) ? 1 : 0)).join("") : ""}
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
        {cutsAt.has(words.length) && (
          <div className="grid grid-cols-[40px_1fr] py-1">
            <span className="col-start-2">
              <Cuts cuts={cutsAt.get(words.length)!} onBringBack={bringBack} />
            </span>
          </div>
        )}
      </div>
      {selected.length > 0 && (
        <div className="sticky bottom-0 flex flex-wrap items-center gap-2 border-line border-t bg-bg-1 px-4 py-2">
          {beside && (
            <div className="flex w-full items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-sm text-text-2">
                Cut here: "{beside.text}"
              </span>
              <Button size="sm" title="Put these words back" onClick={() => bringBack(beside)}>
                <Undo2 /> Bring back
              </Button>
            </div>
          )}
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

const NONE_AT: [number, CutWords[]][] = [];

/** Cut words by the number of the word they came before. After the last word: how many there are. */
function placeCuts(words: SpokenWord[], cuts: CutWords[]) {
  const places = new Map<number, CutWords[]>();
  let i = 0;
  for (const cut of cuts) {
    while (i < words.length && (words[i]!.startMs + words[i]!.endMs) / 2 < cut.atMs) i++;
    if (!places.has(i)) places.set(i, []);
    places.get(i)!.push(cut);
  }
  return places;
}

/** Only those before the words from `start` to `end`. */
function cutsIn(places: Map<number, CutWords[]>, start: number, end: number) {
  if (!places.size) return NONE_AT;
  const inside: [number, CutWords[]][] = [];
  for (let i = start; i < end; i++) if (places.has(i)) inside.push([i, places.get(i)!]);
  return inside.length ? inside : NONE_AT;
}

/** More cut words than this in one place start folded, such as the rest of a long recording. */
const MOST_CUT = 30;

/** Tells a screen reader about cut words, which are hidden from it in the text. */
const aboutCut = (where: string, cuts?: CutWords[]) =>
  cuts
    ? `${where}: ${cuts
        .map((cut) => cut.text)
        .join(" ")
        .slice(0, 200)}`
    : "";

/** Words that are no longer in the video. The bar below does the same for the keyboard. */
function Cuts({ cuts, onBringBack }: { cuts: CutWords[]; onBringBack(cut: CutWords): void }) {
  const count = cuts.reduce((sum, cut) => sum + cut.count, 0);
  const [open, setOpen] = useState(false);
  const look = "rounded-clip py-0.5 text-left text-text-3 hover:bg-bg-3 hover:text-text-1";
  if (count > MOST_CUT && !open)
    return (
      <button
        type="button"
        aria-hidden
        tabIndex={-1}
        title="Show them"
        className={`${look} mr-1 px-1 text-sm`}
        onClick={() => setOpen(true)}
      >
        {count.toLocaleString("en")} words cut
      </button>
    );
  return cuts.map((cut) => (
    <button
      key={cut.key}
      type="button"
      aria-hidden
      tabIndex={-1}
      title="Bring back"
      className={`${look} mr-1 inline line-through`}
      onClick={() => onBringBack(cut)}
    >
      {cut.text}
    </button>
  ));
}

interface PhraseProps {
  words: SpokenWord[];
  start: number;
  captioned: boolean;
  first: number;
  last: number;
  /** What was cut, by the number of the word it came before. */
  cuts: [number, CutWords[]][];
  onBringBack(cut: CutWords): void;
  /** A 1 for every word that the search found. */
  found: string;
  fix: { at: number; typed: string } | null;
  onType(typed: string): void;
  onFixed(text: string | null): void;
}

const sameCuts = (a: PhraseProps["cuts"], b: PhraseProps["cuts"]) => {
  const names = (cuts: PhraseProps["cuts"]) =>
    cuts
      .map(([at, cut]) => `${at} ${cut.map((c) => `${c.key} ${c.count} ${c.atMs} ${c.source}`)}`)
      .join();
  return a === b || names(a) === names(b);
};

const Phrase = memo(
  ({
    words,
    start,
    captioned,
    first,
    last,
    cuts,
    onBringBack,
    found,
    fix,
    onType,
    onFixed,
  }: PhraseProps) => (
    <div className="grid grid-cols-[40px_1fr] py-1 [contain-intrinsic-size:auto_28px] [content-visibility:auto]">
      <span className="text-sm text-text-3 leading-[inherit] tabular-nums">
        {clock(words[0]!.startMs)}
      </span>
      <span dir="auto">
        {words.map((word, n) => {
          const i = start + n;
          const cut = cuts.find(([at]) => at === i)?.[1];
          const before = cut && <Cuts cuts={cut} onBringBack={onBringBack} />;
          if (i === fix?.at)
            return (
              <Fragment key={i}>
                {before}
                <WordInput text={word.text} typed={fix.typed} onType={onType} onDone={onFixed} />
              </Fragment>
            );
          const after = n === words.length - 1 && cuts.find(([at]) => at === i + 1)?.[1];
          const about = [
            aboutCut("Cut before this", cut),
            aboutCut("Cut after this", after || undefined),
          ];
          const opens = captioned && n > 0 && word.clipId !== words[n - 1]!.clipId;
          return (
            <Fragment key={i}>
              {before}
              <span
                id={`word-${i}`}
                data-i={i}
                role="option"
                tabIndex={-1}
                aria-selected={i >= first && i <= last}
                aria-description={about.filter(Boolean).join(". ") || undefined}
                data-opens={opens || undefined}
                data-found={found[n] === "1" || undefined}
                className="scroll-mt-12 scroll-mb-24 rounded-clip py-0.5 not-aria-selected:data-found:bg-mark-fill not-aria-selected:data-found:text-on-mark data-opens:ms-0.5 data-opens:border-line-control data-opens:border-s data-opens:ps-1.5 not-aria-selected:data-spoken:bg-bg-3 aria-selected:bg-primary aria-selected:text-on-primary"
              >
                {word.text}{" "}
              </span>
            </Fragment>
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
    a.found === b.found &&
    sameCuts(a.cuts, b.cuts) &&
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
