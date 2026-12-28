import { projectDurationMs } from "@picassio/core";
import { Mic, Square } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { usePlayback } from "../editor/playback.ts";
import { useEditor } from "../editor/store.ts";
import { Button } from "../ui/button.tsx";
import { Spinner } from "../ui/spinner.tsx";
import { clock } from "./clock.ts";
import { Listen } from "./listen.tsx";
import {
  closeRecorder,
  discard,
  keep,
  LEAST_VIDEO_MS,
  openRecorder,
  start,
  stop,
} from "./recorder.ts";
import { type Kind, useRecorder } from "./recording.ts";

const TITLES: Record<Kind, string> = {
  voice: "Voice-over",
  camera: "Your camera",
  screen: "Your screen",
  "screen and voice": "Your screen and voice",
};
const ASKING: Record<Kind, string> = {
  voice: "Allow the microphone when your browser asks.",
  camera: "Allow the camera and the microphone when your browser asks.",
  screen: "Choose what to share when your browser asks.",
  "screen and voice": "Choose what to share, then allow the microphone.",
};
const HINTS: Record<Kind, string> = {
  voice:
    "The video plays from the playhead while you speak. Wear headphones, so that the microphone does not hear it.",
  camera: "The recording goes to your media. Add it to the timeline from there.",
  screen: "The recording goes to your media. Come back to this tab to stop it.",
  "screen and voice": "The recording goes to your media. Come back to this tab to stop it.",
};

/** Takes the place of the media while someone records. */
export function Recorder() {
  const state = useRecorder();
  const { step } = state;
  const section = useRef<HTMLElement>(null);
  // The button that was pressed may be gone with its step.
  useEffect(() => {
    if (document.activeElement === document.body) section.current?.focus();
  }, [step]);

  return (
    <section
      ref={section}
      aria-label="Recorder"
      tabIndex={-1}
      className="flex flex-col gap-3 px-4 pt-2 pb-4 outline-none"
    >
      <h2 className="font-semibold">
        {step === "recording"
          ? "Recording"
          : step === "done"
            ? "Your recording"
            : step !== "closed" && TITLES[state.kind]}
      </h2>
      {step === "asking" && <Waiting>{ASKING[state.kind]}</Waiting>}
      {step === "refused" && (
        <p role="alert" className="text-text-2">
          {state.why}
        </p>
      )}
      {(step === "ready" || step === "starting" || step === "recording") && (
        <>
          {state.picture && <Picture stream={state.picture} />}
          <div className="flex items-center gap-3">
            <Time startedAt={step === "recording" ? state.startedAt : null} />
            {state.input && <Level input={state.input} />}
          </div>
          {state.input && <Quiet input={state.input} />}
          {step === "recording" ? (
            state.kind === "voice" && (
              <p className="text-sm text-text-2">
                Pausing the video, or jumping in it, also stops the recording.
              </p>
            )
          ) : step === "starting" ? (
            <Waiting>Starting the video</Waiting>
          ) : (
            <Hint kind={state.kind} />
          )}
        </>
      )}
      {step === "done" ? (
        <Done key={state.take.id} />
      ) : (
        <div className="flex gap-2">
          {step === "refused" && (
            <Button onClick={() => openRecorder(state.kind)}>Try again</Button>
          )}
          {/* One button, so that it keeps the focus. */}
          {(step === "ready" || step === "starting" || step === "recording") && (
            <Button
              look={step === "ready" ? "primary" : "danger"}
              onClick={() => (step === "ready" ? start() : stop())}
            >
              {step === "ready" ? <Mic /> : <Square />}
              {step === "ready" ? "Start recording" : "Stop"}
            </Button>
          )}
          {step !== "recording" && step !== "starting" && (
            <Button look="quiet" onClick={closeRecorder}>
              Cancel
            </Button>
          )}
        </div>
      )}
    </section>
  );
}

function Hint({ kind }: { kind: Kind }) {
  const endMs = useEditor((s) => projectDurationMs(s.doc));
  const isAtEnd = usePlayback((s) => endMs - s.timeMs < LEAST_VIDEO_MS);
  return (
    <p className="text-sm text-text-2">
      {kind === "voice" && isAtEnd
        ? "There is no video after the playhead, so nothing plays while you speak. To speak to the video, move the playhead back first."
        : HINTS[kind]}
    </p>
  );
}

/** What is recorded, without its sound. */
function Picture({ stream }: { stream: MediaStream }) {
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    video.current!.srcObject = stream;
  }, [stream]);
  return (
    <video
      ref={video}
      autoPlay
      muted
      playsInline
      aria-label="What is recorded"
      className="aspect-video w-full rounded-control bg-bg-0 object-contain"
    />
  );
}

const Waiting = ({ children }: { children: string }) => (
  <p role="status" className="flex items-center gap-2 text-sm text-text-2">
    <Spinner />
    {children}
  </p>
);

function Done() {
  const state = useRecorder();
  const [busy, setBusy] = useState(false);
  if (state.step !== "done") return null;
  const { url, lengthMs, note, take } = state;
  return (
    <>
      {note && <p className="text-sm text-text-2">{note}</p>}
      {take.atMs === null && (
        // biome-ignore lint/a11y/useMediaCaption: there are no words to caption before it is used
        <video
          src={url}
          controls
          playsInline
          aria-label="Your recording"
          className="aspect-video w-full rounded-control bg-bg-0 object-contain"
        />
      )}
      <div className="flex items-center gap-2">
        {take.atMs !== null && <Listen name="your recording" src={url} />}
        <span className="tabular-nums">{clock(lengthMs)}</span>
        {take.atMs !== null && (
          <span className="text-sm text-text-2">Starts at {clock(take.atMs)} in the video</span>
        )}
      </div>
      <div className="flex gap-2">
        <Button
          look="primary"
          busy={busy}
          onClick={async () => {
            setBusy(true);
            await keep();
            setBusy(false);
          }}
        >
          Keep
        </Button>
        <Button look="danger" disabled={busy} onClick={discard}>
          Discard
        </Button>
      </div>
    </>
  );
}

/** How long it has been recording, or zero before it does. */
function Time({ startedAt }: { startedAt: number | null }) {
  const [now, setNow] = useState(0);
  useEffect(() => {
    if (startedAt === null) return;
    setNow(startedAt);
    const timer = setInterval(() => setNow(performance.now()), 200);
    return () => clearInterval(timer);
  }, [startedAt]);
  const seconds = startedAt === null ? 0 : Math.floor(Math.max(0, now - startedAt) / 1000);
  return (
    <span role="timer" aria-label="Recorded" className="w-14 text-lg tabular-nums">
      {clock(seconds * 1000)}
    </span>
  );
}

/** Quieter than this, in decibels, shows as nothing. */
const FLOOR_DB = -60;

/** The loudest moment of the last few milliseconds, from 0 to 1 as people hear it. */
function loudness(input: AnalyserNode): number {
  const samples = new Float32Array(input.fftSize);
  input.getFloatTimeDomainData(samples);
  const peak = samples.reduce((most, sample) => Math.max(most, Math.abs(sample)), 0);
  return Math.min(1, Math.max(0, 1 - (20 * Math.log10(peak)) / FLOOR_DB));
}

function Level({ input }: { input: AnalyserNode }) {
  const meter = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let shown = 0;
    let frame = 0;
    const draw = () => {
      // Up at once and down slowly, so that the eye can follow.
      shown = Math.max(loudness(input), shown - 0.02);
      const element = meter.current!;
      element.ariaValueNow = String(Math.round(shown * 100));
      (element.firstElementChild as HTMLElement).style.width = `${shown * 100}%`;
      frame = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, [input]);
  return (
    // biome-ignore lint/a11y/useSemanticElements: browsers do not let <meter> be drawn like the rest
    <div
      ref={meter}
      role="meter"
      aria-label="Microphone level"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={0}
      className="h-2 flex-1 overflow-hidden rounded-full bg-bg-3"
    >
      <div className="h-full bg-ok" />
    </div>
  );
}

const LOOK_MS = 250;
const QUIET_LOOKS = 12;

/** A muted microphone sends silence, and nobody would notice before the end. */
function Quiet({ input }: { input: AnalyserNode }) {
  const [looks, setLooks] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => {
      const heard = loudness(input) > 0;
      setLooks((n) => (heard ? 0 : Math.min(QUIET_LOOKS, n + 1)));
    }, LOOK_MS);
    return () => clearInterval(timer);
  }, [input]);
  return (
    looks === QUIET_LOOKS && (
      <p role="alert" className="text-sm text-warn">
        No sound comes in. Check that your microphone is on and not muted.
      </p>
    )
  );
}
