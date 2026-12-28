import { useEffect, useRef } from "react";
import { useAssets } from "../dock/assets.ts";
import { playback } from "../editor/playback.ts";
import { useEditorStore } from "../editor/store.ts";
import { toast } from "../ui/toast.tsx";
import {
  endsWait,
  hasLine,
  howFar,
  isAnswer,
  isFilm,
  isGoing,
  type Making,
  mainOf,
  stepOf,
  useMakingEvents,
  useMakings,
} from "./making.ts";

const CHECK_MS = 5000;
/** Whoever waits less long hears of the end only. */
const SHORT_MS = 15_000;
/** Without a new step it is quiet for this long. */
const QUIET_MS = 60_000;

/** The same while only its numbers change. */
export const wordsOf = (one: Pick<Making, "type" | "status" | "message">) =>
  stepOf(one).replace(/\d+/g, "");

/** Whether a screen reader should hear of it now: a new step, or a minute without a word. */
export const isDue = (words: string, last: { words: string; at: number }, now: number) =>
  words !== last.words || now - last.at >= QUIET_MS;

/** Says now and then how far the work is, and makes sure that nobody misses its end. */
export function useMakingNews(projectId: string) {
  useMakingEvents(projectId);
  const makings = useMakings(projectId);
  const editor = useEditorStore();
  const { data: assets } = useAssets(projectId);
  const known = useRef<Making[]>([]);
  const latest = useRef({ makings, assets });
  latest.current = { makings, assets };
  /** When this page first saw each job. */
  const since = useRef(new Map<string, number>());
  /** Those that people have seen in a line. */
  const shown = useRef(new Set<string>());

  useEffect(() => {
    const before = known.current;
    known.current = makings;
    for (const one of makings) {
      if (!since.current.has(one.id)) since.current.set(one.id, Date.now());
      if (hasLine(one)) shown.current.add(one.id);
      const was = before.find(({ id }) => id === one.id);
      if (!was || !isGoing(was) || isGoing(one)) continue;
      if (!isAnswer(one) && !shown.current.has(one.id)) continue;
      const name = latest.current.assets?.find((a) => a.id === one.assetId)?.name ?? "Your film";
      if (endsWait(one, makings)) markTab(one);
      sayEnded(one, name);
    }
  }, [makings]);

  const waits = !!mainOf(makings);
  useEffect(() => {
    if (!waits) return;
    let last = { words: "", at: 0 };
    const timer = setInterval(() => {
      const now = Date.now();
      const { makings, assets } = latest.current;
      const one = mainOf(makings);
      if (!one || now - (since.current.get(one.id) ?? now) < SHORT_MS) return;
      const words = one.id + wordsOf(one);
      if (!isDue(words, last, now)) return;
      last = { words, at: now };
      const name = assets?.find((a) => a.id === one.assetId)?.name;
      const text = [stepOf(one), howFar(one)].filter(Boolean).join(", ");
      editor.getState().tell(name ? `${name}: ${text}.` : `${text}.`);
    }, CHECK_MS);
    return () => clearInterval(timer);
  }, [waits, editor]);
}

function sayEnded(one: Making, name: string) {
  if (one.status === "succeeded" && isFilm(one)) {
    const run = () => {
      playback.getState().seek(0);
      playback.getState().play();
    };
    toast(`"${name}" is ready to watch.`, { action: { label: "Play", run } });
  } else if (one.status === "succeeded" && one.type === "asset.ingest") {
    toast(`"${name}" is ready.`);
  }
  if (one.status === "failed" && isFilm(one))
    toast(`"${name}" was not finished. ${one.error ?? "Film it again."}`, { kind: "error" });
}

/** In front of the name of a tab that nobody looks at, until somebody does. */
function markTab({ status }: Making) {
  if (!document.hidden || status === "cancelled") return;
  const mark = status === "failed" ? "Stopped: " : "Ready: ";
  const name = document.title.replace(/^(Ready|Stopped): /, "");
  document.title = mark + name;
  const seen = () => {
    if (document.hidden) return;
    document.removeEventListener("visibilitychange", seen);
    if (document.title.startsWith(mark)) document.title = document.title.slice(mark.length);
  };
  document.addEventListener("visibilitychange", seen);
}
