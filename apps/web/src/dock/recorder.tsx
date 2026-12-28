import { Mic, Square } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "../ui/button.tsx";
import { Spinner } from "../ui/spinner.tsx";
import { clock } from "./clock.ts";
import { Listen } from "./listen.tsx";
import {
  closeRecorder,
  discard,
  keep,
  openRecorder,
  start,
  stop,
  useRecorder,
} from "./recorder.ts";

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
      aria-label="Record your voice"
      tabIndex={-1}
      className="flex flex-col gap-3 px-4 pt-2 pb-4 outline-none"
    >
      <h2 className="font-semibold">
        {step === "recording" ? "Recording" : step === "done" ? "Your recording" : "Voice-over"}
      </h2>
      {step === "asking" && <Waiting>Allow the microphone when your browser asks.</Waiting>}
      {step === "refused" && (
        <p role="alert" className="text-text-2">
          {state.why}
        </p>
      )}
      {(step === "ready" || step === "starting" || step === "recording") && (
        <>
          <div className="flex items-center gap-3">
            <Time startedAt={step === "recording" ? state.startedAt : null} />
            <Level input={state.input} />
          </div>
          <Quiet input={state.input} />
          {step === "recording" ? (
            <p className="text-sm text-text-2">Pausing the video also stops the recording.</p>
          ) : step === "starting" ? (
            <Waiting>Starting the video</Waiting>
          ) : (
            <p className="text-sm text-text-2">
              The video plays from the playhead while you speak. Wear headphones, so that the
              microphone does not hear it.
            </p>
          )}
        </>
      )}
      {step === "done" ? (
        <Done key={state.take.id} />
      ) : (
        <div className="flex gap-2">
          {step === "refused" && <Button onClick={openRecorder}>Try again</Button>}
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
      <div className="flex items-center gap-2">
        <Listen name="your recording" src={url} />
        <span className="tabular-nums">{clock(lengthMs)}</span>
        <span className="text-sm text-text-2">Starts at {clock(take.atMs)} in the video</span>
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
