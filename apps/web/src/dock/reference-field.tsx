import { Plus, Video, X } from "lucide-react";
import { useState } from "react";
import { Button } from "../ui/button.tsx";
import { Popover } from "../ui/popover.tsx";
import { fileUrl, useAssets } from "./assets.ts";
import type { Reference } from "./draft.ts";

const Thumb = ({ asset }: { asset: Reference }) => (
  <>
    <img
      src={fileUrl(asset.id, "thumb")}
      alt=""
      loading="lazy"
      className="h-full w-full object-cover"
    />
    {asset.kind === "video" && (
      <Video className="absolute bottom-1 left-1 size-3.5 text-white drop-shadow" />
    )}
  </>
);

/** Pictures and clips from the library that something new starts from. */
export function ReferenceField({
  label,
  add,
  kinds,
  most,
  value,
  onChange,
}: {
  label: string;
  /** On the button, such as "Add a picture". */
  add: string;
  kinds: readonly Reference["kind"][];
  most: number;
  value: Reference[];
  onChange: (value: Reference[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const { data: assets } = useAssets(null);
  const choices = assets?.filter(
    (a) => a.status === "ready" && kinds.includes(a.kind) && !value.some((v) => v.id === a.id),
  );
  return (
    <fieldset className="flex flex-wrap items-center gap-2" aria-label={label}>
      {value.map((asset) => (
        <div
          key={asset.id}
          title={asset.name}
          className="relative h-12 w-16 overflow-hidden rounded-clip bg-bg-0"
        >
          <Thumb asset={asset} />
          <button
            type="button"
            aria-label={`Remove ${asset.name}`}
            onClick={() => onChange(value.filter((v) => v.id !== asset.id))}
            className="absolute top-0.5 right-0.5 grid size-5 place-items-center rounded-full bg-black/70 text-white"
          >
            <X className="size-3" />
          </button>
        </div>
      ))}
      {value.length < most && (
        <Popover
          label={add}
          open={open}
          onOpenChange={setOpen}
          className="w-72 bg-bg-1"
          trigger={
            <Button size="sm">
              <Plus /> {add}
            </Button>
          }
        >
          {choices?.length ? (
            <ul className="grid max-h-80 grid-cols-3 gap-2 overflow-y-auto">
              {choices.map((asset) => (
                <li key={asset.id}>
                  <button
                    type="button"
                    aria-label={asset.name}
                    title={asset.name}
                    onClick={() => {
                      const { id, kind, name } = asset;
                      onChange([...value, { id, kind, name }]);
                      setOpen(false);
                    }}
                    className="relative block aspect-video w-full overflow-hidden rounded-clip bg-bg-0 hover:outline-2 hover:outline-focus"
                  >
                    <Thumb asset={asset} />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-text-2">
              {choices ? "Nothing to choose yet. Upload a file in the Library first." : "Loading"}
            </p>
          )}
        </Popover>
      )}
    </fieldset>
  );
}
