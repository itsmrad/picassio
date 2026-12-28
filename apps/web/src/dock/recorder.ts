import { projectDurationMs } from "@picassio/core";
import { createStore, delMany, getMany, get as getPart, keys, set as savePart } from "idb-keyval";
import { useEffect } from "react";
import { create } from "zustand";
import { playback } from "../editor/playback.ts";
import { type Editor, useEditorStore } from "../editor/store.ts";
import { options } from "../preview/options.ts";
import { addFiles, sayProblems } from "./uploads.ts";
import { placeWhenReady } from "./use-generated.ts";

/**
 * Records the microphone. While it records, each second is kept in this browser, so a page that is
 * lost loses at most the last second: the project offers the rest when it is opened again.
 */
interface Take {
  id: string;
  projectId: string;
  /** Of the file, such as "Voice-over 28 Dec, 08.40.12.webm". */
  name: string;
  type: string;
  /** Where it began on the timeline. */
  atMs: number;
}

type State =
  | { step: "closed" }
  /** The browser asks the person. */
  | { step: "asking" }
  | { step: "refused"; why: string }
  /** `input` is what the microphone hears. */
  | { step: "ready" | "starting"; input: AnalyserNode }
  | { step: "recording"; input: AnalyserNode; startedAt: number }
  | { step: "done"; take: Take; file: File; url: string; lengthMs: number; note?: string };

export const useRecorder = create<State>()(() => ({ step: "closed" }));
const show = (state: State) => useRecorder.setState(state, true);

/** How often a piece is kept. */
const PIECE_MS = 1000;
/** With less video than this after the playhead, there is nothing to speak to. */
const LEAST_VIDEO_MS = 200;
const BITS_PER_SECOND = 128_000;

/** Takes by id, and their pieces by `[id, number]`. */
type Key = string | [id: string, piece: number];
const kept = createStore("picassio-takes", "takes");

let editor: Editor | null = null;
let microphone: { stream: MediaStream; audio: AudioContext } | null = null;
let recording: MediaRecorder | null = null;
/** Why the recording ended, when nobody asked for that. */
let note: string | undefined;
/** Undoes what `start` set up around the recording. */
let tidy = () => {};
/** Lets go of the take in `done`. */
let release = () => {};

/** What to say when the microphone cannot be used. */
export function whyNot({ name }: { name: string }): string {
  if (name === "NotAllowedError")
    return "Your browser does not allow the microphone. Allow it for this page, next to the address, then try again. On a Mac, also look in System Settings, Privacy & Security, Microphone.";
  if (name === "NotFoundError") return "No microphone was found. Connect one, then try again.";
  if (name === "NotReadableError")
    return "The microphone did not start. Close other programs that use it, then try again.";
  return "The microphone did not start. Connect it again, then try again.";
}

function letGo() {
  for (const track of microphone?.stream.getTracks() ?? []) track.stop();
  void microphone?.audio.close();
  microphone = null;
}

/** Asks for the microphone and shows how loud it is. Nothing is recorded yet. */
export async function openRecorder() {
  const { step } = useRecorder.getState();
  if (step !== "closed" && step !== "refused") return;
  // Browsers offer the microphone only on secure pages.
  if (!window.isSecureContext)
    return show({ step: "refused", why: "Recording needs an address that starts with https." });
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder)
    return show({ step: "refused", why: "This browser cannot record. Update it, or use another." });
  show({ step: "asking" });
  const asked = useRecorder.getState();
  const nobodyWaits = () => useRecorder.getState() !== asked;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    if (nobodyWaits()) {
      for (const track of stream.getTracks()) track.stop();
      return;
    }
    const audio = new AudioContext();
    const input = audio.createAnalyser();
    audio.createMediaStreamSource(stream).connect(input);
    microphone = { stream, audio };
    stream.getAudioTracks()[0]!.onended = () => {
      const { step } = useRecorder.getState();
      if (step === "recording")
        return stop("The microphone was disconnected. This is what it heard.");
      letGo();
      tidy();
      show({
        step: "refused",
        why: "The microphone was disconnected. Connect it, then try again.",
      });
    };
    show({ step: "ready", input });
  } catch (error) {
    letGo();
    if (!nobodyWaits()) show({ step: "refused", why: whyNot(error as Error) });
  }
}

/** Plays the video from the playhead and records from the moment that it moves. */
export function start() {
  const state = useRecorder.getState();
  if (state.step !== "ready" || !editor) return;
  const { input } = state;
  const { timeMs } = playback.getState();
  const { loop } = options.getState();
  playback.getState().pause();
  show({ step: "starting", input });
  if (projectDurationMs(editor.getState().doc) - timeMs < LEAST_VIDEO_MS) return record(input);

  // A loop would start somewhere else, and go back while the voice goes on.
  options.setState({ loop: false });
  const stops = [
    playback.subscribe(
      (s) => s.timeMs,
      () => useRecorder.getState().step === "starting" && !recording && record(input),
    ),
    // Whoever stops the video, or changes its speed, stops the voice that goes with it. After the
    // end of the video the voice may go on.
    playback.subscribe(
      (s) => s.playing && s.rate === 1,
      (plays) => {
        const { timeMs } = playback.getState();
        if (!plays && timeMs < projectDurationMs(editor!.getState().doc)) stop();
      },
    ),
  ];
  tidy = () => {
    tidy = () => {};
    for (const stop of stops) stop();
    playback.getState().pause();
    options.setState({ loop });
  };
  playback.getState().play(1);
}

function record(input: AnalyserNode) {
  const { projectId } = editor!.getState();
  const type = ["audio/webm;codecs=opus", "audio/mp4"].find((t) =>
    MediaRecorder.isTypeSupported(t),
  );
  const recorder = new MediaRecorder(microphone!.stream, {
    mimeType: type,
    audioBitsPerSecond: BITS_PER_SECOND,
  });
  recording = recorder;
  const mime = recorder.mimeType.split(";")[0]!;
  const when = new Date().toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const take: Take = {
    id: crypto.randomUUID(),
    projectId,
    name: `Voice-over ${when.replaceAll(":", ".")}.${mime === "audio/mp4" ? "m4a" : "webm"}`,
    type: mime,
    atMs: 0,
  };
  const pieces: Blob[] = [];
  const held = hold(take.id);
  // One after another. A full disk or a private window only means that a lost page loses the take.
  let saving: Promise<unknown> = held;
  const save = (key: Key, value: Take | Blob) => {
    saving = saving.then(() => savePart(key, value, kept)).catch(() => {});
  };
  let startedAt = 0;
  recorder.onstart = () => {
    startedAt = performance.now();
    // The video is a moment further by now, and the voice belongs to what it shows.
    take.atMs = playback.getState().timeMs;
    save(take.id, take);
    if (useRecorder.getState().step !== "starting") return;
    show({ step: "recording", input, startedAt });
    editor?.getState().tell("Recording");
  };
  recorder.ondataavailable = ({ data }) => {
    if (data.size) save([take.id, pieces.push(data)], data);
  };
  recorder.onstop = async () => {
    const { step } = useRecorder.getState();
    recording = null;
    tidy();
    letGo();
    const letTakeGo = await held;
    // The project was closed. What is kept is offered when it opens again.
    if (step === "closed") return void saving.then(() => letTakeGo?.());
    if (!pieces.length) {
      letTakeGo?.();
      return show({ step: "refused", why: "Nothing was recorded. Try again." });
    }
    release = () => letTakeGo?.();
    review(take, pieces, performance.now() - startedAt, note);
  };
  recorder.onerror = () => stop("The recording stopped early. This is what was recorded.");
  recorder.start(PIECE_MS);
}

/** Ends the take. One that has not begun goes back to where it can be started. */
export function stop(why?: string) {
  const state = useRecorder.getState();
  if (recording?.state === "recording") {
    note = why;
    return recording.stop();
  }
  if (state.step !== "starting") return;
  tidy();
  show({ step: "ready", input: state.input });
}

function review(take: Take, pieces: Blob[], lengthMs: number, note?: string) {
  const file = new File(pieces, take.name, { type: take.type });
  show({ step: "done", take, file, url: URL.createObjectURL(file), lengthMs, note });
  // The recorder may be out of sight, behind another panel.
  editor?.getState().say(note ?? "Recording stopped. Keep or discard it in the Library.");
}

/** Uploads the take. It lands on the timeline where it was spoken. */
export async function keep() {
  const state = useRecorder.getState();
  if (state.step !== "done") return;
  const { take, file } = state;
  let stored: Promise<unknown> = Promise.resolve();
  const problems = await addFiles([file], take.projectId, (assetId, _, inBrowser) => {
    placeWhenReady(take.projectId, assetId, { atMs: take.atMs, isTake: true });
    stored = inBrowser;
  });
  // The take stays, so that it can be kept once the connection is back.
  if (problems.length) return sayProblems(problems);
  await finish(state, stored);
}

export async function discard() {
  const state = useRecorder.getState();
  if (state.step !== "done") return;
  // Ready to say it again.
  playback.getState().seek(state.take.atMs);
  await finish(state);
}

async function finish(
  { take, url }: Extract<State, { step: "done" }>,
  stored: Promise<unknown> = Promise.resolve(),
) {
  const letTakeGo = release;
  release = () => {};
  show({ step: "closed" });
  URL.revokeObjectURL(url);
  // Only once the upload has a copy of its own.
  await stored;
  await forget(take.id);
  letTakeGo();
  await offerUnsaved();
}

/** Puts the microphone away. What was recorded stays until someone keeps or discards it. */
export function closeRecorder() {
  const state = useRecorder.getState();
  show({ step: "closed" });
  if (recording) return recording.stop();
  tidy();
  letGo();
  if (state.step !== "done") return;
  URL.revokeObjectURL(state.url);
  release();
  release = () => {};
}

/** A recording goes on for as long as the project is open, whichever panels show. */
export function useRecordings() {
  const opened = useEditorStore();
  useEffect(() => {
    editor = opened;
    void offerUnsaved();
    return () => {
      editor = null;
      closeRecorder();
    };
  }, [opened]);
}

const piecesOf = async (id: string) =>
  (await keys<Key>(kept)).filter((key) => typeof key !== "string" && key[0] === id);

const forget = async (id: string) => {
  try {
    await delMany([id, ...(await piecesOf(id))], kept);
  } catch {
    // Nothing was kept either.
  }
};

/** A take is in the hands of one tab. Returns what lets go of it, or null when another has it. */
const hold = (id: string) =>
  new Promise<(() => void) | null>((resolve) => {
    if (!navigator.locks) return resolve(() => {});
    void navigator.locks.request(`take:${id}`, { ifAvailable: true }, (lock) =>
      lock ? new Promise<void>((done) => resolve(done)) : resolve(null),
    );
  });

/** Shows a take of this project that a lost page left behind. */
async function offerUnsaved() {
  const here = editor;
  if (!here) return;
  for (const id of await keys<Key>(kept).catch(() => [])) {
    if (typeof id !== "string") continue;
    const take = await getPart<Take>(id, kept);
    if (take?.projectId !== here.getState().projectId) continue;
    const letTakeGo = await hold(id);
    if (!letTakeGo) continue;
    // In the order they were recorded: the browser sorts its keys.
    const pieces = (await getMany(await piecesOf(id), kept)) as Blob[];
    const isFree = editor === here && useRecorder.getState().step === "closed";
    if (isFree && pieces.length) {
      release = letTakeGo;
      const note = "This recording was not kept when the page closed.";
      return review(take, pieces, pieces.length * PIECE_MS, note);
    }
    // The page was lost in the first second.
    if (!pieces.length) await forget(id);
    letTakeGo();
  }
}

window.addEventListener("beforeunload", (event) => {
  const { step } = useRecorder.getState();
  if (step === "recording" || step === "done") event.preventDefault();
});
