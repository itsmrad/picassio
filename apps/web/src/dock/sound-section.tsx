import type { SourcedClip } from "@picassio/core";
import { Section, SliderRow, shared, Toggle, useClipEdit } from "./fields.tsx";

const LONGEST_FADE_S = 5;

export function SoundSection({ clips }: { clips: SourcedClip[] }) {
  const { show, save } = useClipEdit(clips);
  const changed = clips.some((c) => c.gainDb || c.muted || c.fadeInMs || c.fadeOutMs);
  const fade = (name: "fadeInMs" | "fadeOutMs") => {
    const value = shared(clips, (c) => c[name]);
    const patch = (s: number) => (clip: SourcedClip) => ({
      [name]: Math.min(clip.durationMs, Math.round(s * 1000)),
    });
    return {
      value: value === null ? null : value / 1000,
      min: 0,
      max: LONGEST_FADE_S,
      step: 0.05,
      unit: "s",
      reset: 0,
      onShow: (s: number | null) => show(s === null ? null : patch(s)),
      onSave: (s: number) => save("Change fade", patch(s)),
    };
  };
  return (
    <Section
      title="Sound"
      onReset={
        changed &&
        (() => save("Reset sound", () => ({ gainDb: 0, muted: false, fadeInMs: 0, fadeOutMs: 0 })))
      }
    >
      <SliderRow
        label="Volume"
        value={shared(clips, (c) => c.gainDb)}
        min={-60}
        max={24}
        slideTo={[-40, 12]}
        step={0.5}
        unit="dB"
        reset={0}
        onShow={(gainDb) => show(gainDb === null ? null : () => ({ gainDb }))}
        onSave={(gainDb) => save("Change volume", () => ({ gainDb }))}
      />
      <SliderRow label="Fade in" {...fade("fadeInMs")} />
      <SliderRow label="Fade out" {...fade("fadeOutMs")} />
      <Toggle
        label="Mute"
        value={shared(clips, (c) => c.muted)}
        onSave={(muted) => save(muted ? "Mute" : "Unmute", () => ({ muted }))}
      />
    </Section>
  );
}
