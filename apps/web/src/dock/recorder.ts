import { projectDurationMs } from "@picassio/core";
import { createStore, delMany, getMany, get as getPart, keys, set as savePart } from "idb-keyval";
import { useEffect } from "react";
import { create } from "zustand";
import { playback } from "../editor/playback.ts";
import { type Editor, useEditorStore } from "../editor/store.ts";
import { options } from "../preview/options.ts";
import { useDock } from "./open.ts";
import { addFiles, MAX_KEPT_BYTES, sayProblems } from "./uploads.ts";
import { placeWhenReady } from "./use-generated.ts";

/**
 * Records the microphone, the camera, or the screen. While it records, each second is kept in this browser, so a page that is
 * lost loses at most the last second: the project offers the rest when it is opened again.
 */
export type Kind = "voice" | "camera" | "screen" | "screen and voice";

interface Take {
  id: string;
  projectId: string;
  /** Of the file, such as "Voice-over 28 Dec, 08.40.12.webm". */
  name: string;
  type: string;
  /** Where a voice-over began on the timeline. The rest goes to the library only. */
  atMs: number | null;
}

/** What is recorded now. */
interface Live {
  kind: Kind;
  /** What the microphone hears, when there is one. */
  input: AnalyserNode | null;
  /** What the camera or the screen shows. */
  picture: MediaStream | null;
}

type State =
  | { step: "closed" }
  /** The browser asks the person. */
  | { step: "asking"; kind: Kind }
  | { step: "refused"; kind: Kind; why: string }
  | ({ step: "ready" | "starting" } & Live)
  | ({ step: "recording"; startedAt: number; atMs: Take["atMs"] } & Live)
  | { step: "done"; take: Take; file: File; url: string; lengthMs: number; note?: string };

export const useRecorder = create<State>()(() => ({ step: "closed" }));
const show = (state: State) => useRecorder.setState(state, true);

/** How often a piece is kept. */
const PIECE_MS = 1000;
/** With less video than this after the playhead, there is nothing to speak to. */
export const LEAST_VIDEO_MS = 200;
/** When the video is this far from where the voice is, someone moved the playhead. */
const JUMP_MS = 1000;
const SOUND_BITS_PER_SECOND = 128_000;
/** Sharp text at 1080p. About 50 minutes fit in a file that the browser can still keep. */
const PICTURE_BITS_PER_SECOND = 5_000_000;

const NAMES: Record<Kind, string> = {
  voice: "Voice-over",
  camera: "Camera",
  screen: "Screen",
  "screen and voice": "Screen",
};
const TYPES = {
  audio: ["audio/webm;codecs=opus", "audio/mp4"],
  video: ["video/webm", "video/mp4"],
};

/** Takes by id, and their pieces by `[id, number]`. */
type Key = string | [id: string, piece: number];
const kept = createStore("picassio-takes", "takes");

let editor: Editor | null = null;
/** `stream` is recorded. `tracks` are what the browser handed over, to be given back. */
let open: { tracks: MediaStreamTrack[]; stream: MediaStream; audio: AudioContext } | null = null;
let recording: MediaRecorder | null = null;
/** Why the recording ended, when nobody asked for that. */
let note: string | undefined;
/** Undoes what `start` set up around the recording. */
let tidy = () => {};
/** Lets go of the take in `done`. */
let release = () => {};

const SETTINGS = "On a Mac, also look in System Settings, Privacy & Security.";

/** What to say when something cannot be recorded. */
export function whyNot({ name }: { name: string }, kind: Kind = "voice"): string {
  if (kind.startsWith("screen"))
    return name === "NotAllowedError"
      ? `Nothing was shared. Try again, and choose a screen, a window, or a tab. ${SETTINGS}`
      : "The screen could not be recorded. Choose another window, or try again.";
  const what = kind === "camera" ? "camera" : "microphone";
  // The browser does not say which of the two it refused.
  if (name === "NotAllowedError" && kind === "camera")
    return `Your browser does not allow the camera or the microphone. Allow both for this page, next to the address, then try again. ${SETTINGS}`;
  if (name === "NotAllowedError")
    return `Your browser does not allow the ${what}. Allow it for this page, next to the address, then try again. ${SETTINGS}`;
  if (name === "NotFoundError") return `No ${what} was found. Connect one, then try again.`;
  if (name === "NotReadableError")
    return `The ${what} did not start. Close other programs that use it, then try again.`;
  return `The ${what} did not start. Connect it again, then try again.`;
}

function letGo() {
  for (const track of open?.tracks ?? []) track.stop();
  void open?.audio.close();
  open = null;
}

/** Everything the browser hands over for this, the microphone apart from the sound of a screen. */
async function ask(
  kind: Kind,
  nobodyWaits: () => boolean,
): Promise<{ main: MediaStream; microphone: MediaStream | null }> {
  const { mediaDevices } = navigator;
  if (kind === "voice") {
    const main = await mediaDevices.getUserMedia({ audio: true });
    return { main, microphone: main };
  }
  if (kind === "camera") {
    const size = { width: { ideal: 1920 }, height: { ideal: 1080 } };
    const main = await mediaDevices
      .getUserMedia({ video: size, audio: true })
      .catch((error: Error) => {
        // One of the two is missing. A camera alone is still worth recording.
        if (error.name !== "NotFoundError") throw error;
        return mediaDevices.getUserMedia({ video: size });
      });
    return { main, microphone: main.getAudioTracks().length ? main : null };
  }
  // The sound of the screen, when the person shares it and the browser can.
  const size = { width: { max: 1920 }, height: { max: 1080 } };
  const main = await mediaDevices.getDisplayMedia({ video: size, audio: true });
  if (kind === "screen" || nobodyWaits()) return { main, microphone: null };
  const stopSharing = () => {
    for (const track of main.getTracks()) track.stop();
  };
  // Whoever cancels at the question about the microphone shares nothing from then on.
  const unsubscribe = useRecorder.subscribe(stopSharing);
  try {
    return { main, microphone: await mediaDevices.getUserMedia({ audio: true }) };
  } catch (error) {
    stopSharing();
    throw new MicrophoneError(error as Error);
  } finally {
    unsubscribe();
  }
}
/** The screen was shared, but the microphone was not. */
class MicrophoneError extends Error {
  constructor({ name }: Error) {
    super();
    this.name = name;
  }
}

/** One stream to record. A recorder takes only one sound, so two are mixed. */
function joined(audio: AudioContext, main: MediaStream, microphone: MediaStream | null) {
  if (!microphone || microphone === main) return main;
  const mix = audio.createMediaStreamDestination();
  for (const stream of [main, microphone])
    if (stream.getAudioTracks().length) audio.createMediaStreamSource(stream).connect(mix);
  return new MediaStream([...main.getVideoTracks(), ...mix.stream.getAudioTracks()]);
}

/** Asks for what is recorded and shows it. Nothing is recorded yet. */
export async function openRecorder(kind: Kind) {
  const { step } = useRecorder.getState();
  if (step !== "closed" && step !== "refused") return;
  const refuse = (why: string) => show({ step: "refused", kind, why });
  // Browsers offer all this only on secure pages.
  if (!window.isSecureContext) return refuse("Recording needs an address that starts with https.");
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder)
    return refuse("This browser cannot record. Update it, or use another.");
  if (kind.startsWith("screen") && !navigator.mediaDevices.getDisplayMedia)
    return refuse("This browser cannot record the screen. Use one on a computer.");
  show({ step: "asking", kind });
  const asked = useRecorder.getState();
  const nobodyWaits = () => useRecorder.getState() !== asked;
  try {
    const { main, microphone } = await ask(kind, nobodyWaits);
    const tracks = [...new Set([...main.getTracks(), ...(microphone?.getTracks() ?? [])])];
    if (nobodyWaits()) {
      for (const track of tracks) track.stop();
      return;
    }
    const audio = new AudioContext();
    open = { tracks, audio, stream: joined(audio, main, microphone) };
    const input = microphone && audio.createAnalyser();
    if (input) audio.createMediaStreamSource(microphone!).connect(input);
    // A shared tab can lose its sound while its picture goes on.
    const mayEnd: MediaStreamTrack[] = kind.startsWith("screen") ? main.getAudioTracks() : [];
    for (const track of tracks)
      if (!mayEnd.includes(track)) track.onended = () => ended(kind, track);
    show({ step: "ready", kind, input, picture: kind === "voice" ? null : main });
    // The sharing can stop while the browser still asks about the microphone.
    const gone = tracks.find((t) => !mayEnd.includes(t) && t.readyState === "ended");
    if (gone) ended(kind, gone);
  } catch (error) {
    // Whatever is open by now belongs to a later try.
    if (nobodyWaits()) return;
    letGo();
    refuse(whyNot(error as Error, error instanceof MicrophoneError ? "voice" : kind));
  }
}

/** Something was unplugged, or the person stopped sharing the screen. */
function ended(kind: Kind, { kind: sort }: MediaStreamTrack) {
  const what = sort === "video" ? "camera" : "microphone";
  const { step } = useRecorder.getState();
  const shared = kind.startsWith("screen") && sort === "video";
  if (step === "recording")
    return stop(shared ? undefined : `The ${what} was disconnected. This is what was recorded.`);
  if (shared) return closeRecorder();
  letGo();
  tidy();
  show({ step: "refused", kind, why: `The ${what} was disconnected. Connect it, then try again.` });
}

/** Records. For a voice-over the video plays from the playhead, and it begins when that moves. */
export function start() {
  const state = useRecorder.getState();
  if (state.step !== "ready" || !editor) return;
  const { kind, input, picture } = state;
  const live = { kind, input, picture };
  const { timeMs } = playback.getState();
  const { loop } = options.getState();
  playback.getState().pause();
  show({ step: "starting", ...live });
  const leftMs = projectDurationMs(editor.getState().doc) - timeMs;
  if (kind !== "voice" || leftMs < LEAST_VIDEO_MS) return tryToRecord(live);

  // A loop would start somewhere else, and go back while the voice goes on.
  options.setState({ loop: false });
  const stops = [
    playback.subscribe(
      (s) => s.timeMs,
      (timeMs) => {
        const state = useRecorder.getState();
        if (state.step === "starting" && !recording) return tryToRecord(live);
        if (state.step !== "recording" || state.atMs === null) return;
        // By the clock, because a hidden page moves the time rarely.
        const spokenMs = performance.now() - state.startedAt;
        if (Math.abs(timeMs - state.atMs - spokenMs) > JUMP_MS)
          stop(
            "The recording stopped because the video jumped. Keep it, then record the next part.",
          );
      },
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

function tryToRecord(live: Live) {
  try {
    record(live);
  } catch (error) {
    recording = null;
    tidy();
    letGo();
    show({ step: "refused", kind: live.kind, why: whyNot(error as Error, live.kind) });
  }
}

function record(live: Live) {
  const { projectId } = editor!.getState();
  const isVoice = live.kind === "voice";
  const recorder = new MediaRecorder(open!.stream, {
    mimeType: TYPES[isVoice ? "audio" : "video"].find((t) => MediaRecorder.isTypeSupported(t)),
    audioBitsPerSecond: SOUND_BITS_PER_SECOND,
    videoBitsPerSecond: PICTURE_BITS_PER_SECOND,
  });
  recording = recorder;
  note = undefined;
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
    name: `${NAMES[live.kind]} ${when.replaceAll(":", ".")}.${mime.endsWith("webm") ? "webm" : isVoice ? "m4a" : "mp4"}`,
    type: mime,
    atMs: null,
  };
  const pieces: Blob[] = [];
  const held = hold(take.id);
  // One after another. A full disk or a private window only means that a lost page loses the take.
  let saving: Promise<unknown> = held;
  const save = (key: Key, value: Take | Blob) => {
    saving = saving.then(() => savePart(key, value, kept)).catch(() => {});
  };
  let startedAt = 0;
  let bytes = 0;
  recorder.onstart = () => {
    startedAt = performance.now();
    // The video is a moment further by now, and the voice belongs to what it shows.
    if (isVoice) take.atMs = playback.getState().timeMs;
    save(take.id, take);
    if (useRecorder.getState().step !== "starting") return;
    show({ step: "recording", ...live, startedAt, atMs: take.atMs });
    editor?.getState().tell("Recording");
  };
  recorder.ondataavailable = ({ data }) => {
    if (data.size) save([take.id, pieces.push(data)], data);
    bytes += data.size;
    // A larger file would have to be chosen again after a reload, and nobody has this one.
    if (bytes > MAX_KEPT_BYTES * 0.98)
      stop("The recording stopped because it was full. Keep it, then record the next part.");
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
      return show({ step: "refused", kind: live.kind, why: "Nothing was recorded. Try again." });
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
  show({ ...state, step: "ready" });
}

function review(take: Take, pieces: Blob[], lengthMs: number, note?: string) {
  const file = new File(pieces, take.name, { type: take.type });
  show({ step: "done", take, file, url: URL.createObjectURL(file), lengthMs, note });
  // The recorder may be out of sight, behind another panel.
  editor?.getState().say(note ?? "Recording stopped. Keep or discard it in the Library.");
}

/** Uploads the take. A voice-over lands on the timeline where it was spoken. */
export async function keep() {
  const state = useRecorder.getState();
  if (state.step !== "done") return;
  const { take, file } = state;
  let stored: Promise<unknown> = Promise.resolve();
  const problems = await addFiles([file], take.projectId, (assetId, _, inBrowser) => {
    if (take.atMs !== null)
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
  if (state.take.atMs !== null) playback.getState().seek(state.take.atMs);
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

/** Gives everything back to the browser. What was recorded stays until someone keeps or discards it. */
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
    // Whoever only looks has nowhere to put one that was not saved.
    if (opened.getState().role === "viewer") return;
    editor = opened;
    void offerUnsaved();
    // Out of sight, nothing would say that the microphone is on.
    const unsubscribe = useDock.subscribe(({ tab }, before) => {
      const { step } = useRecorder.getState();
      const isWaiting = step === "asking" || step === "ready";
      if (tab !== before.tab && tab !== "library" && isWaiting) closeRecorder();
    });
    return () => {
      unsubscribe();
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
