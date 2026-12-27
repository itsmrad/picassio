import { useEffect, useRef, useState } from "react";
import { cx, field } from "./cx.ts";

interface Props {
  /** "#rrggbb" or "#rrggbbaa". null shows "Mixed". */
  value: string | null;
  /** Once, when a colour is chosen. Save here. */
  onChange(value: string): void;
  /** Every step while choosing; null when it ends without a change. Show it, do not save it. */
  onDrag?(value: string | null): void;
  label: string;
  disabled?: boolean;
  id?: string;
  className?: string;
}

const HEX = /^#?([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

export function ColorField({ value, onChange, onDrag, label, disabled, id, className }: Props) {
  const swatch = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const shown = picked ?? value;
  const opacity = value?.slice(7) ?? "";

  // The browser says "change" once the picker closes. React's onChange is every step before that.
  const save = useRef(onChange);
  save.current = (color) => {
    setPicked(null);
    onChange(color + opacity);
  };
  useEffect(() => {
    const input = swatch.current!;
    const done = () => save.current(input.value);
    input.addEventListener("change", done);
    return () => input.removeEventListener("change", done);
  }, []);

  const finish = () => {
    if (typed === null) return;
    let hex = typed.trim().match(HEX)?.[1]?.toLowerCase();
    setTyped(null);
    if (hex?.length === 3) hex = hex.replace(/./g, "$&$&");
    if (hex && `#${hex}` !== value) onChange(`#${hex}`);
  };

  return (
    <div
      className={cx(
        "flex h-6 max-md:h-11 min-w-0 items-center gap-1.5 pr-1.75 pl-1 text-sm focus-within:outline-2 focus-within:outline-focus",
        field,
        disabled && "opacity-45",
        className,
      )}
    >
      <input
        ref={swatch}
        type="color"
        aria-label={`${label}, choose`}
        disabled={disabled}
        value={shown?.slice(0, 7) ?? "#000000"}
        onChange={(event) => {
          // Back at the start: the browser will not say "change", so choosing ends here.
          const same = event.target.value === (value?.slice(0, 7).toLowerCase() ?? "#000000");
          const next = same ? null : event.target.value + opacity;
          setPicked(next);
          onDrag?.(next);
        }}
        className="size-4 max-md:-ml-1 max-md:size-11 shrink-0 appearance-none overflow-hidden rounded-clip border border-line-control bg-transparent p-0 [&::-moz-color-swatch]:border-0 [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:border-0"
      />
      <input
        id={id}
        aria-label={label}
        disabled={disabled}
        spellCheck={false}
        placeholder="Mixed"
        value={typed ?? shown?.slice(1).toUpperCase() ?? ""}
        onChange={(event) => setTyped(event.target.value)}
        onFocus={(event) => event.target.select()}
        onBlur={finish}
        onKeyDown={(event) => {
          if (event.key === "Enter") finish();
          if (event.key === "Escape") setTyped(null);
        }}
        className="h-full w-full min-w-0 bg-transparent outline-none placeholder:text-text-3"
      />
    </div>
  );
}
