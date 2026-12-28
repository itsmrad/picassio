import { useEffect } from "react";
import { create } from "zustand";
import { type Editor, useEditorStore } from "../editor/store.ts";
import { useDock } from "./open.ts";

/**
 * Records the microphone, the camera, or the screen. This is what the editor needs from the start;
 * the recorder itself loads after it.
 */
export type Kind = "voice" | "camera" | "screen" | "screen and voice";

export interface Take {
  id: string;
  projectId: string;
  /** Of the file, such as "Voice-over 28 Dec, 08.40.12.webm". */
  name: string;
  type: string;
  /** Where a voice-over began on the timeline. The rest goes to the library only. */
  atMs: number | null;
}

/** What is recorded now. */
export interface Live {
  kind: Kind;
  /** What the microphone hears, when there is one. */
  input: AnalyserNode | null;
  /** What the camera or the screen shows. */
  picture: MediaStream | null;
}

export type State =
  | { step: "closed" }
  /** The browser asks the person. */
  | { step: "asking"; kind: Kind }
  | { step: "refused"; kind: Kind; why: string }
  | ({ step: "ready" | "starting" } & Live)
  | ({ step: "recording"; startedAt: number; atMs: Take["atMs"] } & Live)
  | { step: "done"; take: Take; file: File; url: string; lengthMs: number; note?: string };

export const useRecorder = create<State>()(() => ({ step: "closed" }));
export const show = (state: State) => useRecorder.setState(state, true);

/** The open project. */
export let editor: Editor | null = null;

let recorder: typeof import("./recorder.ts") | undefined;
const load = async () => {
  recorder = await import("./recorder.ts");
  return recorder;
};

/** Asks for what is recorded and shows it. Nothing is recorded yet. */
export async function openRecorder(kind: Kind) {
  if (recorder) return recorder.openRecorder(kind);
  const { step } = useRecorder.getState();
  if (step !== "closed" && step !== "refused") return;
  // The recorder takes the place of the media at once, and says so when it does not load.
  show({ step: "asking", kind });
  const asked = useRecorder.getState();
  const { openRecorder } = await load().catch(() => ({ openRecorder: null }));
  if (!openRecorder || useRecorder.getState() !== asked) return;
  show({ step: "closed" });
  await openRecorder(kind);
}

/** Ends the take. */
export const stop = () => recorder?.stop();

/** Gives everything back to the browser. */
const closeRecorder = () => (recorder ? recorder.closeRecorder() : show({ step: "closed" }));

/** A recording goes on for as long as the project is open, whichever panels show. */
export function useRecordings() {
  const opened = useEditorStore();
  useEffect(() => {
    // Whoever only looks has nowhere to put one that was not saved.
    if (opened.getState().role === "viewer") return;
    editor = opened;
    load().then(
      ({ offerUnsaved }) => {
        if (editor === opened) void offerUnsaved();
      },
      () => {},
    );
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
