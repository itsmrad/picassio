import { ImagePlus, X } from "lucide-react";
import { useRef, useState } from "react";
import { addFiles } from "../dock/uploads.ts";
import { Button } from "../ui/button.tsx";
import { Checkbox } from "../ui/checkbox.tsx";
import { Field } from "../ui/field.tsx";
import { SavedText } from "../ui/saved-text.tsx";
import { Segmented } from "../ui/segmented.tsx";
import { toast } from "../ui/toast.tsx";
import { type Mine, NOBODY_YET, nameOf, type Player } from "./recipe.ts";
import type { StepProps } from "./recreate-page.tsx";
import { ShotPicture } from "./shot-picture.tsx";

const MOST_PICTURES = 4;

/** What the person's own video is about, and who is in it. */
export function Yours({ item, onMine }: StepProps) {
  const { recipe, mine, picture } = item;
  const set = (change: Partial<Mine>) => onMine((now) => ({ ...now, ...change }));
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
            const own = mine.cast[person.id] ?? NOBODY_YET;
            const change = (what: (own: Player) => Partial<Player>) =>
              onMine((now) => {
                const before = now.cast[person.id] ?? NOBODY_YET;
                return {
                  ...now,
                  cast: { ...now.cast, [person.id]: { ...before, ...what(before) } },
                };
              });
            return (
              <li key={person.id} className="flex gap-3">
                <ShotPicture
                  alt={`${name} in the video`}
                  src={picture(person.bestShot ?? recipe.shots[0]!.id)}
                  aspect={recipe.aspect}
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
                    onSave={(words) => change(() => ({ words }))}
                  />
                  <Pictures name={name} own={own} onChange={change} />
                </div>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}

/** The files of this visit, to show before the server has made its small ones. */
const previews = new Map<string, string>();

interface PicturesProps {
  name: string;
  own: Player;
  onChange(change: (own: Player) => Partial<Player>): void;
}
function Pictures({ name, own, onChange }: PicturesProps) {
  const ids = own.pictures;
  const chooser = useRef<HTMLInputElement>(null);
  const adder = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const add = async (files: File[]) => {
    setBusy(true);
    const added: string[] = [];
    const pictures = files.filter((file) => file.type.startsWith("image/"));
    const problems = await addFiles(
      pictures.slice(0, MOST_PICTURES - ids.length),
      null,
      (id, file) => {
        added.push(id);
        previews.set(id, URL.createObjectURL(file));
      },
    );
    if (pictures.length < files.length) problems.push("Only pictures can be added here.");
    if (problems.length) toast(problems.join(" "), { kind: "error" });
    if (added.length) onChange(({ pictures }) => ({ pictures: [...pictures, ...added] }));
    setBusy(false);
  };
  return (
    <div className="flex flex-col gap-2">
      <Checkbox
        label="I add my own pictures. They show me, or I may use them."
        checked={own.allowed}
        // Without the permission, no picture stays.
        onChange={(allowed) => onChange(() => ({ allowed, ...(!allowed && { pictures: [] }) }))}
      />
      {own.allowed && (
        <div className="flex flex-wrap items-center gap-2">
          {ids.map((assetId, i) => (
            <span key={assetId} className="relative">
              <ShotPicture
                alt={`Number ${i + 1} of your own for ${name}`}
                src={previews.get(assetId) ?? `/api/assets/${assetId}/files/thumb`}
                className="block size-14"
              />
              <button
                type="button"
                aria-label={`Remove picture ${i + 1} of ${name}`}
                className="absolute top-0 right-0 grid size-6 place-items-center rounded-clip bg-bg-1 text-text-1 hover:bg-bg-3"
                onClick={() => {
                  onChange(({ pictures }) => ({
                    pictures: pictures.filter((other) => other !== assetId),
                  }));
                  // The button is gone, so the keyboard goes on from the nearest one that stays.
                  adder.current?.focus();
                }}
              >
                <X aria-hidden className="size-3.5" />
              </button>
            </span>
          ))}
          <Button
            ref={adder}
            busy={busy}
            disabled={ids.length >= MOST_PICTURES}
            onClick={() => chooser.current?.click()}
          >
            <ImagePlus aria-hidden /> {ids.length ? "Add another" : `Add up to ${MOST_PICTURES}`}
          </Button>
        </div>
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
