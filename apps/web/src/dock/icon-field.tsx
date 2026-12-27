import ICONS from "@picassio/graphics/icons.json";
import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { Button } from "../ui/button.tsx";
import { Input } from "../ui/input.tsx";
import { Popover } from "../ui/popover.tsx";

const drawings = ICONS as Record<string, string>;
const nameOf = (icon: string) => icon.replaceAll("-", " ");

/** The strokes that graphics draw, as they are stored: "x,y x,y|x,y" on a square of 1200. */
const Drawing = ({ icon }: { icon: string }) => (
  <svg
    aria-hidden="true"
    viewBox="0 0 1200 1200"
    className="size-5 fill-none stroke-current"
    strokeWidth={90}
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    {drawings[icon]?.split("|").map((points) => (
      <polyline key={points} points={points} />
    ))}
  </svg>
);

/** Chooses one of the icons a graphic can draw. */
export function IconField({
  label,
  names,
  value,
  onChange,
}: {
  label: string;
  names: string[];
  value?: string;
  onChange(name: string | undefined): void;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const wanted = search.trim().toLowerCase();
  const found = names.filter((name) => nameOf(name).includes(wanted));
  const choose = (name: string | undefined) => {
    onChange(name);
    setOpen(false);
  };
  return (
    <Popover
      label={label}
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        setSearch("");
      }}
      trigger={
        <button
          type="button"
          aria-label={`${label}: ${value ? nameOf(value) : "none"}`}
          className="flex h-7 max-md:h-11 w-full items-center gap-2 rounded-control bg-bg-2 px-2 text-left hover:bg-bg-3"
        >
          {value && <Drawing icon={value} />}
          <span className={value ? "flex-1 truncate" : "flex-1 text-text-3"}>
            {value ? nameOf(value) : "No icon"}
          </span>
          <ChevronDown aria-hidden className="size-3 text-text-3" />
        </button>
      }
    >
      <div className="w-64">
        <div className="flex gap-2">
          <Input
            aria-label="Search icons"
            placeholder="Search icons"
            autoFocus
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          {value && <Button onClick={() => choose(undefined)}>None</Button>}
        </div>
        <div className="mt-2 grid max-h-60 grid-cols-7 max-md:grid-cols-5 gap-1 overflow-y-auto">
          {found.map((name) => (
            <button
              key={name}
              type="button"
              aria-label={nameOf(name)}
              title={nameOf(name)}
              aria-pressed={name === value}
              className="grid aspect-square place-items-center rounded-control hover:bg-bg-3 aria-pressed:bg-primary aria-pressed:text-on-primary"
              onClick={() => choose(name)}
            >
              <Drawing icon={name} />
            </button>
          ))}
        </div>
        {!found.length && (
          <p className="py-2 text-sm text-text-2">No icon has this name. Try another word.</p>
        )}
      </div>
    </Popover>
  );
}
