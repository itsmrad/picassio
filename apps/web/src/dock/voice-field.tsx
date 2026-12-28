import { Check, ChevronDown } from "lucide-react";
import { useState } from "react";
import { cx, field } from "../ui/cx.ts";
import { Popover } from "../ui/popover.tsx";
import type { MediaModel } from "./draft.ts";
import { Listen } from "./listen.tsx";

type Voice = NonNullable<MediaModel["voices"]>[number];

/** Chooses a voice, and lets people hear each one first. */
export function VoiceField({
  voices,
  value,
  onChange,
}: {
  voices: Voice[];
  value: Voice;
  onChange(id: string): void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover
      label="Voices"
      open={open}
      onOpenChange={setOpen}
      align="end"
      className="w-72 p-1"
      trigger={
        <button
          type="button"
          aria-label={`Voice: ${value.name}`}
          className={cx(
            "flex h-6 w-full min-w-0 items-center justify-between gap-1.5 px-2 text-left text-sm max-md:h-11",
            field,
          )}
        >
          <span className="truncate">{value.name}</span>
          <ChevronDown aria-hidden className="size-3 shrink-0 text-text-3" />
        </button>
      }
    >
      <ul aria-label="Voices" className="max-h-80 overflow-y-auto">
        {voices.map((voice) => {
          const chosen = voice.id === value.id;
          return (
            <li key={voice.id} className="flex items-center gap-1 pl-1">
              {voice.sample && (
                <Listen name={voice.name} src={`/api/generate/voices/${voice.id}/sample`} />
              )}
              <button
                type="button"
                aria-pressed={chosen}
                // biome-ignore lint/a11y/noAutofocus: the list was just opened, and starts at the chosen voice
                autoFocus={chosen}
                className="flex min-w-0 flex-1 items-center gap-2 rounded-clip px-2 py-1 text-left hover:bg-bg-3"
                onClick={() => {
                  onChange(voice.id);
                  setOpen(false);
                }}
              >
                <span className="min-w-0 flex-1">
                  {voice.name}
                  <span className="block text-sm text-text-2">{voice.description}</span>
                </span>
                {chosen && <Check aria-hidden className="size-3.5 shrink-0" />}
              </button>
            </li>
          );
        })}
      </ul>
    </Popover>
  );
}
