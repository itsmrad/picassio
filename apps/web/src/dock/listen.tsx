import { Pause, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useEditorStore } from "../editor/store.ts";
import { IconButton } from "../ui/icon-button.tsx";

/** Only one sound plays at a time. */
let playing: HTMLAudioElement | null = null;

/** Plays a sound from the start, before it is on the timeline. */
export function Listen({ name, src }: { name: string; src: string }) {
  const editor = useEditorStore();
  const player = useRef<HTMLAudioElement>(null);
  const [on, setOn] = useState(false);
  useEffect(() => {
    const audio = player.current;
    return () => audio?.pause();
  }, []);
  const toggle = () => {
    const audio = player.current!;
    if (!audio.paused) return audio.pause();
    playing?.pause();
    playing = audio;
    audio.currentTime = 0;
    // Without this, one that failed is not asked for again.
    if (audio.error) audio.load();
    audio.play().catch((error: Error) => {
      // Stopped before it began.
      if (error.name === "AbortError") return;
      // Safari and Firefox leave one that failed as playing, and the next press would only stop it.
      audio.pause();
      setOn(false);
      editor.getState().say(`${name} did not load. Try again.`, "error");
    });
  };
  return (
    <>
      {/* biome-ignore lint/a11y/useMediaCaption: there are no words to caption before it is used */}
      <audio
        ref={player}
        preload="none"
        src={src}
        onPlay={() => setOn(true)}
        onPause={() => setOn(false)}
      />
      <IconButton
        size="sm"
        className="bg-bg-1"
        label={on ? `Stop ${name}` : `Listen to ${name}`}
        onClick={toggle}
      >
        {on ? <Pause /> : <Play />}
      </IconButton>
    </>
  );
}
