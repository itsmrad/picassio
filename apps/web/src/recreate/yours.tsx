import { ImagePlus, X } from "lucide-react";
import { useRef, useState } from "react";
import { uploadReference } from "../styles-ui/server.ts";
import { Button } from "../ui/button.tsx";
import { Field } from "../ui/field.tsx";
import { SavedText } from "../ui/saved-text.tsx";
import { Segmented } from "../ui/segmented.tsx";
import { toast } from "../ui/toast.tsx";
import { type Mine, nameOf } from "./recipe.ts";
import type { StepProps } from "./recreate-page.tsx";
import { pictureOf } from "./server.ts";

const MOST_PICTURES = 4;

/** What the person's own video is about, and who is in it. */
export function Yours({ item, onChange }: StepProps) {
  const { id, recipe, mine } = item;
  const set = (change: Partial<Mine>) => onChange({ mine: { ...mine, ...change } });
  return (
    <div className="flex max-w-208 flex-col gap-8">
      <section className="flex flex-col gap-3">
        <h2 className="font-semibold text-lg">Story</h2>
        <Segmented
          size="md"
          label="Story"
          className="max-w-100"
          value={mine.sameStory ? "same" : "own"}
          onChange={(value) => set({ sameStory: value === "same" })}
          options={[
            { value: "own", label: "My own story" },
            { value: "same", label: "The same story" },
          ]}
        />
        <Field
          label={mine.sameStory ? "What should be different?" : "What is your video about?"}
          hint={
            mine.sameStory
              ? "Leave it empty to keep what happens in every shot."
              : "We keep the pace and the shape: the same kind of start, turn, and ending."
          }
        >
          <SavedText
            long
            empty
            label={mine.sameStory ? "What should be different?" : "What is your video about?"}
            className="max-h-80 min-h-20"
            value={mine.about}
            max={4000}
            onSave={(about) => set({ about })}
          />
        </Field>
      </section>
      <section>
        <h2 className="mb-1 font-semibold text-lg">Characters</h2>
        <p className="mb-4 text-text-2">
          Say who plays each part, or add your own pictures. Left empty, we make somebody new in the
          same look.
        </p>
        <ul className="flex flex-col gap-5">
          {recipe.cast.map((person) => {
            const name = nameOf(person.id);
            const own = mine.cast[person.id] ?? { words: "", pictures: [] };
            const change = (what: Partial<typeof own>) =>
              set({ cast: { ...mine.cast, [person.id]: { ...own, ...what } } });
            return (
              <li key={person.id} className="flex gap-3">
                <img
                  alt={`${name} in the video`}
                  src={pictureOf(id, person.bestShot ?? recipe.shots[0]!.id)}
                  className="max-h-40 w-24 shrink-0 self-start rounded-clip object-contain sm:w-32"
                />
                <div className="flex min-w-0 flex-1 flex-col gap-2">
                  <h3>
                    <span className="font-medium">{name}</span>
                    <span className="block text-text-2">{person.role}</span>
                  </h3>
                  <SavedText
                    long
                    empty
                    label={`Who plays ${name}`}
                    placeholder="For example: a small robot with a yellow raincoat"
                    value={own.words}
                    max={600}
                    onSave={(words) => change({ words })}
                  />
                  <Pictures
                    name={name}
                    ids={own.pictures}
                    onChange={(pictures) => change({ pictures })}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}

function Pictures(props: { name: string; ids: string[]; onChange(ids: string[]): void }) {
  const { name, ids, onChange } = props;
  const chooser = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const add = async (files: File[]) => {
    setBusy(true);
    const added: string[] = [];
    try {
      for (const file of files.slice(0, MOST_PICTURES - ids.length)) {
        const assetId = await uploadReference(file, () => {}, new AbortController().signal, false);
        if (assetId) added.push(assetId);
      }
    } catch (error) {
      toast((error as Error).message, { kind: "error" });
    }
    if (added.length) onChange([...ids, ...added]);
    setBusy(false);
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      {ids.map((assetId, i) => (
        <span key={assetId} className="relative">
          <img
            alt={`Number ${i + 1} of your own for ${name}`}
            src={`/api/assets/${assetId}/files/thumb`}
            className="size-14 rounded-clip bg-bg-0 object-cover"
          />
          <button
            type="button"
            aria-label={`Remove picture ${i + 1} of ${name}`}
            className="absolute top-0 right-0 grid size-6 place-items-center rounded-clip bg-bg-1 text-text-1 hover:bg-bg-3"
            onClick={() => onChange(ids.filter((other) => other !== assetId))}
          >
            <X aria-hidden className="size-3.5" />
          </button>
        </span>
      ))}
      {ids.length < MOST_PICTURES && (
        <Button busy={busy} onClick={() => chooser.current?.click()}>
          <ImagePlus aria-hidden /> {ids.length ? "Add another" : "Add your pictures"}
        </Button>
      )}
      <input
        ref={chooser}
        type="file"
        accept="image/*"
        multiple
        hidden
        aria-label={`Pictures for ${name}`}
        onChange={({ target }) => {
          void add([...(target.files ?? [])]);
          target.value = "";
        }}
      />
    </div>
  );
}
