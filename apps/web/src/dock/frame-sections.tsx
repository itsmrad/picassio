import {
  type AnimatableProp,
  ColorAdjust,
  clipEnd,
  RemoveColor,
  same,
  Transform,
  type TransitionType,
} from "@picassio/core";
import { animated } from "@picassio/render";
import {
  ChevronLeft,
  ChevronRight,
  Diamond,
  FlipHorizontal2,
  FlipVertical2,
  Pipette,
} from "lucide-react";
import { useEffect, useRef } from "react";
import { playback, usePlayback } from "../editor/playback.ts";
import { useEditor } from "../editor/store.ts";
import { options, useOptions } from "../preview/options.ts";
import { Button } from "../ui/button.tsx";
import { ColorField } from "../ui/color-field.tsx";
import { IconButton } from "../ui/icon-button.tsx";
import {
  type AnimatedClip,
  animationTime,
  clearKeyframes,
  keyframeAt,
  setValues,
  toggleKeyframe,
} from "./clip-edits.ts";
import {
  ChoiceRow,
  NumberCell,
  Row,
  Section,
  SliderRow,
  shared,
  Toggle,
  useClipEdit,
} from "./fields.tsx";

const PROPS: AnimatableProp[] = ["x", "y", "scale", "rotation", "opacity"];
/** How many canvases away from the middle a clip can be. */
const FARTHEST = 2.5;
const PLAIN = Transform.parse({});
const NO_KEYFRAMES = Object.fromEntries(PROPS.map((p) => [p, []]));
const hasKeyframes = (clip: AnimatedClip) => PROPS.some((p) => clip.transform.keyframes[p]?.length);

const isUnder = (clip: AnimatedClip, timeMs: number) =>
  timeMs >= clip.startMs && timeMs <= clipEnd(clip);

/** The playhead, for values that move. It stands still during playback, and when nothing moves. */
function useMovingTime(moves: boolean) {
  const last = useRef(0);
  return usePlayback((s) => {
    if (!moves) return 0;
    if (!s.playing) last.current = s.timeMs;
    return last.current;
  });
}

type PictureClip = Extract<AnimatedClip, { type: "video" | "image" }>;
const isPicture = (clip: AnimatedClip): clip is PictureClip =>
  clip.type === "video" || clip.type === "image";

export function FrameSections({ clips }: { clips: AnimatedClip[] }) {
  const pictures = clips.every(isPicture);
  return (
    <>
      <PlaceSection clips={clips} pictures={pictures} />
      {pictures && <CropSection clips={clips} />}
      {pictures && <RemoveColorSection clips={clips} />}
      <TransitionSection clips={clips} />
      <LookSection clips={clips} />
    </>
  );
}

function PlaceSection({ clips, pictures }: { clips: AnimatedClip[]; pictures: boolean }) {
  const { show, save } = useClipEdit(clips);
  const canvas = useEditor((s) => s.doc.canvas);
  const moving = clips.filter(hasKeyframes);
  const timeMs = useMovingTime(moving.length > 0);
  const away = usePlayback((s) => moving.some((c) => !isUnder(c, s.timeMs)));
  const [only] = clips;

  const valueNow = (clip: AnimatedClip, prop: AnimatableProp) =>
    animated(clip.transform, prop, animationTime(clip, timeMs));

  /** Connects a value of the clip to the number people see. */
  const number = (
    prop: AnimatableProp,
    label: string,
    toShown: (v: number) => number,
    toValue: (v: number) => number,
  ) => {
    const value = shared(clips, (c) => Number(toShown(valueNow(c, prop)).toFixed(1)));
    const moves = clips.some((c) => c.transform.keyframes[prop]?.length);
    const patch = (shown: number) => {
      // The keyframe belongs at the time the person sees.
      if (moves) playback.getState().pause();
      return (clip: AnimatedClip) =>
        setValues(clip, { [prop]: toValue(shown) }, playback.getState().timeMs);
    };
    return {
      value,
      disabled: moves && away,
      onShow: (shown: number | null) => show(shown === null ? null : patch(shown)),
      onSave: (shown: number) => save(label, patch(shown)),
    };
  };
  const flip = (side: "flipX" | "flipY") => {
    const on = !clips.every((c) => c.transform[side]);
    save("Flip", () => ({ transform: { [side]: on } }));
  };
  const percent = [(v: number) => v * 100, (v: number) => v / 100] as const;
  const from = (size: number) =>
    [(v: number) => (v - 0.5) * size, (v: number) => v / size + 0.5] as const;
  const keyframes = (props: AnimatableProp[], label: string) =>
    clips.length === 1 && only ? (
      <KeyframeButton clip={only} props={props} label={label} timeMs={timeMs} />
    ) : null;

  const changed = clips.some((c) => {
    const { crop: _crop, ...place } = c.transform;
    const { crop: _plain, ...plain } = PLAIN;
    return !same(place, { ...plain, keyframes: place.keyframes }) || hasKeyframes(c);
  });
  const { crop: _, ...rest } = PLAIN;

  return (
    <Section
      title="Frame"
      onReset={
        changed &&
        (() => save("Reset frame", () => ({ transform: { ...rest, keyframes: NO_KEYFRAMES } })))
      }
    >
      {pictures && (
        <ChoiceRow
          label="Fit"
          value={shared(clips, (c) => c.transform.fit)}
          options={[
            ["contain", "Show all of it"],
            ["cover", "Fill the frame"],
          ]}
          onSave={(fit) => save("Change fit", () => ({ transform: { fit } }))}
        />
      )}
      {pictures && clips.every((c) => c.transform.fit === "contain") && (
        <ChoiceRow
          label="Behind"
          value={shared(clips, (c) => c.transform.backdrop)}
          options={[
            ["none", "Project background"],
            ["blur", "Blurred copy"],
          ]}
          onSave={(backdrop) => save("Change backdrop", () => ({ transform: { backdrop } }))}
        />
      )}
      <Row label="Position">
        <NumberCell
          label="Horizontal position"
          prefix="X"
          min={-FARTHEST * canvas.width}
          max={FARTHEST * canvas.width}
          reset={0}
          {...number("x", "Move", ...from(canvas.width))}
        />
        <NumberCell
          label="Vertical position"
          prefix="Y"
          min={-FARTHEST * canvas.height}
          max={FARTHEST * canvas.height}
          reset={0}
          {...number("y", "Move", ...from(canvas.height))}
        />
        {keyframes(["x", "y"], "position")}
      </Row>
      <SliderRow
        label="Scale"
        min={1}
        max={2000}
        slideTo={[10, 300]}
        rest={100}
        reset={100}
        unit="%"
        after={keyframes(["scale"], "scale")}
        {...number("scale", "Resize", ...percent)}
      />
      <SliderRow
        label="Rotation"
        min={-3600}
        max={3600}
        slideTo={[-180, 180]}
        reset={0}
        unit="°"
        after={keyframes(["rotation"], "rotation")}
        {...number(
          "rotation",
          "Rotate",
          (v) => v,
          (v) => v,
        )}
      />
      <SliderRow
        label="Opacity"
        min={0}
        max={100}
        rest={100}
        reset={100}
        unit="%"
        after={keyframes(["opacity"], "opacity")}
        {...number("opacity", "Change opacity", ...percent)}
      />
      {pictures && (
        <>
          <SliderRow
            label="Corners"
            min={0}
            max={50}
            reset={0}
            unit="%"
            value={shared(clips, (c) => Math.round(c.transform.radius * 100))}
            onShow={(v) => show(v === null ? null : () => ({ transform: { radius: v / 100 } }))}
            onSave={(v) => save("Round corners", () => ({ transform: { radius: v / 100 } }))}
          />
          {/* The icon names mean the axis, not the direction. */}
          <Row label="Flip">
            <IconButton
              size="sm"
              label="Flip left to right"
              pressed={clips.every((c) => c.transform.flipX)}
              onClick={() => flip("flipX")}
            >
              <FlipVertical2 />
            </IconButton>
            <IconButton
              size="sm"
              label="Flip top to bottom"
              pressed={clips.every((c) => c.transform.flipY)}
              onClick={() => flip("flipY")}
            >
              <FlipHorizontal2 />
            </IconButton>
          </Row>
        </>
      )}
      {away && (
        <p className="text-sm text-text-3">
          Move the playhead over {clips.length > 1 ? "these clips" : "this clip"} to change what
          moves.
        </p>
      )}
      {clips.length === 1 && only && hasKeyframes(only) && (
        <KeyframeSteps
          clip={only}
          timeMs={timeMs}
          onClear={() =>
            save("Remove keyframes", (c) => clearKeyframes(c, PROPS, playback.getState().timeMs))
          }
        />
      )}
    </Section>
  );
}

function KeyframeButton({
  clip,
  props,
  label,
  timeMs,
}: {
  clip: AnimatedClip;
  props: AnimatableProp[];
  label: string;
  timeMs: number;
}) {
  const { save } = useClipEdit([clip]);
  const away = usePlayback((s) => !isUnder(clip, s.timeMs));
  const keys = props.flatMap((p) => clip.transform.keyframes[p] ?? []);
  const isAt = (ms: number) => !!keyframeAt(keys, animationTime(clip, ms));
  const here = isAt(timeMs);
  return (
    <IconButton
      size="sm"
      label={here ? `Remove ${label} keyframe` : `Add ${label} keyframe at the playhead`}
      pressed={here}
      disabled={away}
      className={`-mr-1 ${keys.length ? "text-text-1" : ""}`}
      onClick={() => {
        // `timeMs` stands still during playback, and the keyframe belongs at the time the person sees.
        playback.getState().pause();
        const ms = playback.getState().timeMs;
        save(isAt(ms) ? "Remove keyframe" : "Add keyframe", (c) => toggleKeyframe(c, props, ms));
      }}
    >
      <Diamond className={here ? "fill-current" : ""} />
    </IconButton>
  );
}

/** Jumps between the clip's keyframes. */
function KeyframeSteps({
  clip,
  timeMs,
  onClear,
}: {
  clip: AnimatedClip;
  timeMs: number;
  onClear: () => void;
}) {
  const times = [
    ...new Set(
      PROPS.flatMap((p) => clip.transform.keyframes[p] ?? []).map(
        (k) => k.atMs - clip.offsetMs + clip.startMs,
      ),
    ),
  ]
    .filter((t) => t >= clip.startMs && t <= clipEnd(clip))
    .sort((a, b) => a - b);
  const { seek } = playback.getState();
  const before = times.filter((t) => t < timeMs - 20).at(-1);
  const after = times.find((t) => t > timeMs + 20);
  return (
    <Row label="Keyframes">
      <IconButton
        size="sm"
        label="Previous keyframe"
        disabled={before === undefined}
        onClick={() => seek(before!)}
      >
        <ChevronLeft />
      </IconButton>
      <span className="text-sm">{times.length}</span>
      <IconButton
        size="sm"
        label="Next keyframe"
        disabled={after === undefined}
        onClick={() => seek(after!)}
      >
        <ChevronRight />
      </IconButton>
      <Button size="sm" look="quiet" className="ml-auto" onClick={onClear}>
        Remove all
      </Button>
    </Row>
  );
}

const SIDES = ["left", "right", "top", "bottom"] as const;
type Side = (typeof SIDES)[number];
const OPPOSITE = { left: "right", right: "left", top: "bottom", bottom: "top" } as const;

function CropSection({ clips }: { clips: AnimatedClip[] }) {
  const { show, save } = useClipEdit(clips);
  const patch = (side: Side, percent: number) => (clip: AnimatedClip) => ({
    // Some of the picture always stays.
    transform: {
      crop: { [side]: Math.min(percent / 100, 0.95 - clip.transform.crop[OPPOSITE[side]]) },
    },
  });
  const cell = (side: Side, label: string) => (
    <NumberCell
      label={`Crop ${side}`}
      prefix={label}
      value={shared(clips, (c) => Number((c.transform.crop[side] * 100).toFixed(1)))}
      min={0}
      max={95}
      unit="%"
      reset={0}
      onShow={(v) => show(v === null ? null : patch(side, v))}
      onSave={(v) => save("Crop", patch(side, v))}
    />
  );
  return (
    <Section
      title="Crop"
      folds
      onReset={
        clips.some((c) => !same(c.transform.crop, PLAIN.crop)) &&
        (() => save("Reset crop", () => ({ transform: { crop: PLAIN.crop } })))
      }
    >
      <Row label="Sides">
        {cell("left", "L")}
        {cell("right", "R")}
      </Row>
      <Row label="Top, bottom">
        {cell("top", "T")}
        {cell("bottom", "B")}
      </Row>
    </Section>
  );
}

type RemovedColor = NonNullable<PictureClip["removeColor"]>;
const REMOVED: { name: "amount" | "softness" | "spill"; label: string }[] = [
  { name: "amount", label: "Amount" },
  { name: "softness", label: "Soft edge" },
  { name: "spill", label: "Less shine" },
];
const USUAL = RemoveColor.parse({});

function RemoveColorSection({ clips: all }: { clips: AnimatedClip[] }) {
  const clips = all.filter(isPicture);
  const { show, save } = useClipEdit(clips);
  const picking = useOptions((s) => s.picking);
  const here = usePlayback((s) => clips.find((c) => isUnder(c, s.timeMs))?.id);
  // Another selection, or another tab, ends it.
  useEffect(
    () => () => {
      options.setState({ picking: null });
    },
    [],
  );
  // So does moving the playhead off the clip.
  const left = usePlayback(
    (s) => picking !== null && !clips.some((c) => c.id === picking && isUnder(c, s.timeMs)),
  );
  useEffect(() => {
    if (left) options.setState({ picking: null });
  }, [left]);
  const on = shared(clips, (c) => c.removeColor !== null);
  const patch = (change: Partial<RemovedColor>) => () => ({ removeColor: change });
  const value = <K extends keyof RemovedColor>(name: K) =>
    shared(clips, (c) => c.removeColor?.[name] ?? USUAL[name]);
  return (
    <Section title="Remove a colour" folds>
      <Toggle
        label="Make one colour see-through"
        value={on}
        onSave={(next) => {
          options.setState({ picking: null });
          save(next ? "Remove a colour" : "Put the colour back", (c) => ({
            removeColor: next ? (c.removeColor ?? {}) : null,
          }));
        }}
      />
      {on && (
        <>
          <Row label="Colour">
            <ColorField
              label="Colour to remove"
              className="flex-1"
              value={value("color")}
              onDrag={(color) => show(color === null ? null : patch({ color }))}
              onChange={(color) => save("Change the removed colour", patch({ color }))}
            />
            <IconButton
              size="sm"
              label="Pick it on the picture"
              pressed={picking !== null}
              disabled={!here}
              onClick={() => {
                playback.getState().pause();
                options.setState({ picking: picking ? null : here });
              }}
            >
              <Pipette />
            </IconButton>
          </Row>
          {!here && (
            <p className="text-sm text-text-3">
              Move the playhead over {clips.length > 1 ? "one of these clips" : "this clip"} to pick
              the colour from the picture.
            </p>
          )}
          {REMOVED.map(({ name, label }) => {
            const now = value(name);
            return (
              <SliderRow
                key={name}
                label={label}
                value={now === null ? null : Math.round(now * 100)}
                min={0}
                max={100}
                reset={USUAL[name] * 100}
                unit="%"
                onShow={(v) => show(v === null ? null : patch({ [name]: v / 100 }))}
                onSave={(v) => save(`Change ${label.toLowerCase()}`, patch({ [name]: v / 100 }))}
              />
            );
          })}
        </>
      )}
    </Section>
  );
}

const TRANSITIONS: [TransitionType | "none", string][] = [
  ["none", "None"],
  ["crossfade", "Crossfade"],
  ["fadeBlack", "Through black"],
  ["fadeWhite", "Through white"],
  ["slideLeft", "Slide left"],
  ["slideRight", "Slide right"],
  ["slideUp", "Slide up"],
  ["slideDown", "Slide down"],
  ["wipe", "Wipe"],
  ["zoom", "Zoom"],
  ["blur", "Blur"],
  ["iris", "Opening circle"],
  ["dots", "Growing dots"],
  ["ink", "Spreading ink"],
];

function TransitionSection({ clips }: { clips: AnimatedClip[] }) {
  const { show, save } = useClipEdit(clips);
  const type = shared(clips, (c) => c.transitionIn?.type ?? "none");
  const length = shared(clips, (c) => c.transitionIn?.durationMs ?? 500);
  const longest = Math.min(3000, ...clips.map((c) => c.durationMs));
  const patch = (durationMs: number) => (clip: AnimatedClip) => ({
    transitionIn: clip.transitionIn && { ...clip.transitionIn, durationMs },
  });
  return (
    <Section title="Transition">
      <ChoiceRow
        label="Starts with"
        value={type}
        options={TRANSITIONS}
        onSave={(next) =>
          save("Change transition", (clip) => ({
            transitionIn:
              next === "none"
                ? null
                : { type: next, durationMs: clip.transitionIn?.durationMs ?? 500 },
          }))
        }
      />
      {clips.every((c) => c.transitionIn) && longest > 50 && (
        <SliderRow
          label="Length"
          value={length === null ? null : length / 1000}
          min={0.05}
          max={longest / 1000}
          step={0.05}
          unit="s"
          reset={0.5}
          onShow={(s) => show(s === null ? null : patch(Math.round(s * 1000)))}
          onSave={(s) => save("Change transition length", patch(Math.round(s * 1000)))}
        />
      )}
    </Section>
  );
}

const LOOKS: { name: keyof ColorAdjust; label: string; from?: number; scale?: number }[] = [
  { name: "brightness", label: "Brightness", from: -100 },
  { name: "contrast", label: "Contrast", from: -100 },
  { name: "saturation", label: "Saturation", from: -100 },
  { name: "temperature", label: "Warmth", from: -100 },
  { name: "vignette", label: "Dark edges" },
  { name: "grain", label: "Grain" },
  { name: "blur", label: "Blur", scale: 1 },
];
const NO_LOOK = ColorAdjust.parse({});

function LookSection({ clips }: { clips: AnimatedClip[] }) {
  const { show, save } = useClipEdit(clips);
  return (
    <Section
      title="Colour"
      folds
      onReset={
        clips.some((c) => !same(c.color, NO_LOOK)) &&
        (() => save("Reset colour", () => ({ color: NO_LOOK })))
      }
    >
      {LOOKS.map(({ name, label, from = 0, scale = 100 }) => (
        <SliderRow
          key={name}
          label={label}
          value={shared(clips, (c) => Math.round(c.color[name] * scale))}
          min={from}
          max={100}
          reset={0}
          onShow={(v) => show(v === null ? null : () => ({ color: { [name]: v / scale } }))}
          onSave={(v) =>
            save(`Change ${label.toLowerCase()}`, () => ({ color: { [name]: v / scale } }))
          }
        />
      ))}
    </Section>
  );
}
