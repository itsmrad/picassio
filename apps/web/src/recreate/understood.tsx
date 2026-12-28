import { MEDIUMS, type Medium, type Recipe, type RecipePart } from "@picassio/server/recipe";
import type { ReactNode } from "react";
import { clock } from "../chat/words.ts";
import { length } from "../lib/format.ts";
import { SavedText } from "../ui/saved-text.tsx";
import { Select } from "../ui/select.tsx";
import { Switch } from "../ui/switch.tsx";
import { NotSure } from "./not-sure.tsx";
import { guesses, LOOK, nameOf } from "./recipe.ts";
import type { StepProps } from "./recreate-page.tsx";
import { ShotPicture } from "./shot-picture.tsx";

const MEDIUM_OPTIONS = Object.entries(MEDIUMS).map(([value, label]) => ({
  value: value as Medium,
  label,
}));

/** What we saw in the video. Everything can be corrected, and a guess says that it is one. */
export function Understood({ item, onCorrect }: StepProps) {
  const { recipe, picture } = item;
  const { cast, places, look, format, shots, narrator, music } = recipe;
  /** What the person has corrected or agreed to is no longer a guess. */
  const save = <Part extends RecipePart>(part: Part, value: Recipe[Part]) =>
    onCorrect(
      { [part]: value },
      { sure: { ...recipe.sure, [part]: { ...recipe.sure[part], sure: 1, unclear: "" } } },
    );
  const doubt = (part: RecipePart) => (
    <NotSure
      picture={picture}
      recipe={recipe}
      part={part}
      onRight={() => save(part, recipe[part])}
    />
  );
  const unsure = guesses(recipe).length;
  const speaker = (who: string) => (who === "narrator" ? "The narrator" : nameOf(who));

  return (
    <div className="flex flex-col gap-9">
      <Part title="What kind of video it is">
        <p className="mb-3 max-w-160 text-text-2">
          This is what we saw. Change anything that is wrong.
          {unsure > 0 &&
            ` We are not sure of ${unsure === 1 ? "1 part. It is" : `${unsure} parts. They are`} marked "Not sure".`}
        </p>
        {doubt("kind")}
        {doubt("medium")}
        <SavedText
          long
          label="What kind of video it is"
          className="max-w-160 text-lg"
          value={recipe.kind}
          max={300}
          onSave={(kind) => save("kind", kind)}
        />
        <div className="mt-2 flex max-w-160 flex-wrap items-center gap-3">
          <Select
            label="Kind of picture"
            className="w-52"
            value={recipe.medium}
            options={MEDIUM_OPTIONS}
            onChange={(medium) => save("medium", medium)}
          />
          <span className="text-text-2">
            {length(recipe.durationMs)}, {shots.length === 1 ? "1 shot" : `${shots.length} shots`},{" "}
            {recipe.aspect}
          </span>
        </div>
      </Part>

      {(cast.length > 0 || guesses(recipe).includes("cast")) && (
        <Part title="Characters" doubt={doubt("cast")}>
          <ul className="grid gap-x-8 gap-y-5 lg:grid-cols-2">
            {cast.map((person) => {
              const name = nameOf(person.id);
              const change = (what: Partial<typeof person>) =>
                save(
                  "cast",
                  cast.map((c) => (c === person ? { ...c, ...what } : c)),
                );
              return (
                <Pictured
                  aspect={recipe.aspect}
                  key={person.id}
                  picture={person.bestShot && picture(person.bestShot)}
                >
                  <h3 className="px-2 font-medium">{name}</h3>
                  <SavedText
                    long
                    label={`What ${name} looks like`}
                    value={person.look}
                    max={800}
                    onSave={(text) => change({ look: text })}
                  />
                  <SavedText
                    long
                    label={`Part of ${name} in the story`}
                    className="text-text-2"
                    value={person.role}
                    max={120}
                    onSave={(role) => change({ role })}
                  />
                  {person.voice && (
                    <SavedText
                      long
                      label={`Voice of ${name}`}
                      className="text-text-2"
                      value={person.voice}
                      max={300}
                      onSave={(voice) => change({ voice })}
                    />
                  )}
                </Pictured>
              );
            })}
          </ul>
        </Part>
      )}

      {places.length > 0 && (
        <Part title="Places" doubt={doubt("places")}>
          <ul className="grid gap-x-8 gap-y-5 lg:grid-cols-2">
            {places.map((place) => (
              <Pictured
                aspect={recipe.aspect}
                key={place.id}
                picture={place.bestShot && picture(place.bestShot)}
              >
                <h3 className="px-2 font-medium">{nameOf(place.id)}</h3>
                <SavedText
                  long
                  label={`What ${nameOf(place.id)} looks like`}
                  value={place.look}
                  max={800}
                  onSave={(text) =>
                    save(
                      "places",
                      places.map((p) => (p === place ? { ...p, look: text } : p)),
                    )
                  }
                />
              </Pictured>
            ))}
          </ul>
        </Part>
      )}

      <Part title="Look" doubt={doubt("look")}>
        <Lines>
          {(Object.keys(LOOK) as (keyof typeof LOOK)[]).map((name) => (
            <Line key={name} name={LOOK[name]}>
              <SavedText
                long
                empty={name !== "rendering"}
                label={LOOK[name]}
                value={look[name]}
                max={name === "rendering" ? 400 : 300}
                onSave={(text) => save("look", { ...look, [name]: text })}
              />
            </Line>
          ))}
        </Lines>
      </Part>

      <Part title="Story" doubt={doubt("format")}>
        <ol
          aria-label="Parts of the story"
          className="mb-3 flex h-8 max-w-208 gap-px overflow-hidden rounded-clip"
        >
          {format.beats.map(({ name, share }) => (
            <li
              key={name}
              title={name}
              style={{ flex: `${share} 1 0` }}
              className="flex min-w-0 items-center bg-bg-3 px-2 text-sm"
            >
              <span className="truncate">{nameOf(name)}</span>
            </li>
          ))}
        </ol>
        <Lines>
          {(["hook", "turn", "ending"] as const).map((name) => (
            <Line key={name} name={STORY[name]}>
              <SavedText
                long
                empty={name === "turn"}
                label={STORY[name]}
                value={format[name]}
                max={400}
                onSave={(text) => save("format", { ...format, [name]: text })}
              />
            </Line>
          ))}
          <Switch
            label="The end leads back to the start"
            checked={format.loops}
            onChange={(loops) => save("format", { ...format, loops })}
          />
        </Lines>
      </Part>

      <Part title="Voice and music">
        {doubt("narrator")}
        {doubt("music")}
        <Lines>
          <div className="flex flex-col gap-2">
            <Switch
              label="A narrator speaks"
              checked={narrator.present}
              onChange={(present) => save("narrator", { ...narrator, present })}
            />
            {narrator.present && (
              <SavedText
                long
                empty
                label="How the narrator speaks"
                value={narrator.manner}
                max={300}
                onSave={(manner) => save("narrator", { ...narrator, manner })}
              />
            )}
          </div>
          <div className="flex flex-col gap-2">
            <Switch
              label="Music"
              checked={music.present}
              onChange={(present) => save("music", { ...music, present })}
            />
            {music.present && (
              <SavedText
                long
                empty
                label="How the music sounds"
                value={music.mood}
                max={200}
                onSave={(mood) => save("music", { ...music, mood })}
              />
            )}
          </div>
        </Lines>
      </Part>

      <Part title="Shots" doubt={doubt("shots")}>
        <ol className="grid gap-x-8 gap-y-6 lg:grid-cols-2">
          {shots.map((shot, i) => {
            const change = (what: Partial<typeof shot>) =>
              save(
                "shots",
                shots.map((s) => (s === shot ? { ...s, ...what } : s)),
              );
            return (
              <Pictured
                aspect={recipe.aspect}
                key={shot.id}
                label={`Shot ${i + 1}`}
                picture={picture(shot.id)}
              >
                <p className="px-2 text-sm text-text-2">
                  <span className="font-medium text-text-1">{i + 1}</span>, {clock(shot.startMs)} to{" "}
                  {clock(shot.endMs)}
                </p>
                <SavedText
                  long
                  label={`What happens in shot ${i + 1}`}
                  value={shot.action}
                  max={600}
                  onSave={(action) => change({ action })}
                />
                {shot.says.map((said, n) => (
                  <div key={n}>
                    <p className="px-2 text-sm text-text-2">{speaker(said.who)} says</p>
                    <SavedText
                      long
                      label={`What ${speaker(said.who)} says in shot ${i + 1}`}
                      value={said.words}
                      max={2000}
                      onSave={(words) =>
                        change({ says: shot.says.map((s) => (s === said ? { ...s, words } : s)) })
                      }
                    />
                  </div>
                ))}
                <p className="px-2 text-sm text-text-2">
                  {[
                    shot.framing,
                    `Camera: ${shot.camera.toLowerCase()}`,
                    shot.sound && `Sound: ${shot.sound.toLowerCase()}`,
                    shot.text && `On screen: ${shot.text}`,
                    shot.beside && `Beside it: ${shot.beside}`,
                  ]
                    .filter(Boolean)
                    .join(". ")}
                </p>
              </Pictured>
            );
          })}
        </ol>
      </Part>
    </div>
  );
}

const STORY = { hook: "How it starts", turn: "What turns", ending: "How it ends" };

function Part(props: { title: string; doubt?: ReactNode; children: ReactNode }) {
  return (
    <section>
      <h2 className="mb-2 font-semibold text-lg">{props.title}</h2>
      {props.doubt}
      {props.children}
    </section>
  );
}

const Lines = ({ children }: { children: ReactNode }) => (
  <div className="grid items-start gap-x-8 gap-y-3 lg:grid-cols-2">{children}</div>
);
const Line = ({ name, children }: { name: string; children: ReactNode }) => (
  <div>
    <p aria-hidden className="mb-1 text-sm text-text-2">
      {name}
    </p>
    {children}
  </div>
);

function Pictured(props: {
  aspect: string;
  picture?: string;
  label?: string;
  children: ReactNode;
}) {
  return (
    <li aria-label={props.label} className="flex gap-3">
      <ShotPicture src={props.picture} aspect={props.aspect} />
      <div className="flex min-w-0 flex-1 flex-col gap-1">{props.children}</div>
    </li>
  );
}
