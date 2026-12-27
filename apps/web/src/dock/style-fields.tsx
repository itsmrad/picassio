import type { TextStyle } from "@picassio/core";
import { FONT_NAMES } from "@picassio/render";
import { AlignCenter, AlignLeft, AlignRight, CaseUpper, Italic } from "lucide-react";
import { useEditor } from "../editor/store.ts";
import { IconButton } from "../ui/icon-button.tsx";
import { Segmented } from "../ui/segmented.tsx";
import { ChoiceRow, ColorRow, Row, SliderRow, shared, Toggle } from "./fields.tsx";

const WEIGHTS = [
  ["400", "Regular"],
  ["500", "Medium"],
  ["600", "Semibold"],
  ["700", "Bold"],
  ["800", "Extra bold"],
  ["900", "Black"],
] as const;

interface Props {
  styles: TextStyle[];
  /** Every step of a drag, or null when it is cancelled. */
  onShow: (patch: ((style: TextStyle) => Partial<TextStyle>) | null) => void;
  onSave: (label: string, patch: (style: TextStyle) => Partial<TextStyle>) => void;
}

/** How letters look. Used for text clips and for captions. */
export function StyleFields({ styles, onShow, onSave }: Props) {
  const height = useEditor((s) => s.doc.canvas.height);
  /** Connects one number of the style to the number people see. */
  const number = (name: "size" | "lineHeight" | "letterSpacing" | "maxWidth", per: number) => {
    const value = shared(styles, (s) => Math.round(s[name] * per));
    return {
      value,
      onShow: (v: number | null) => onShow(v === null ? null : () => ({ [name]: v / per })),
      onSave: (v: number) => onSave("Change text style", () => ({ [name]: v / per })),
    };
  };
  const color = (patch: (style: TextStyle, color: string) => Partial<TextStyle>) => ({
    onShow: (v: string) => onShow((s) => patch(s, v)),
    onSave: (v: string) => onSave("Change text colour", (s) => patch(s, v)),
  });
  const box = (s: TextStyle) => s.background ?? { color: "#000000cc", padding: 0.3, radius: 0.2 };
  const outline = (s: TextStyle) => s.stroke ?? { color: "#000000", width: 0.08 };
  const weight = shared(styles, (s) => s.weight);
  const font = shared(styles, (s) => s.font);

  return (
    <>
      <ChoiceRow
        label="Font"
        value={font}
        options={[
          ...FONT_NAMES.map((name) => [name, name] as const),
          ...(font === null || FONT_NAMES.includes(font)
            ? []
            : [[font, `${font} (not available)`] as const]),
        ]}
        onSave={(font) => onSave("Change font", () => ({ font }))}
      />
      <ChoiceRow
        label="Weight"
        value={weight === null ? null : String(weight)}
        options={
          weight === null || WEIGHTS.some(([w]) => w === String(weight))
            ? WEIGHTS
            : [...WEIGHTS, [String(weight), String(weight)]]
        }
        onSave={(w) => onSave("Change weight", () => ({ weight: Number(w) }))}
      />
      <SliderRow
        label="Size"
        min={Math.ceil(height * 0.005)}
        max={height}
        slideTo={[Math.round(height * 0.015), Math.round(height * 0.25)]}
        unit="px"
        {...number("size", height)}
      />
      <ColorRow
        label="Colour"
        value={shared(styles, (s) => s.color)}
        {...color((_, color) => ({ color }))}
      />
      <Row label="Layout">
        <Segmented
          label="Align"
          value={shared(styles, (s) => s.align)}
          onChange={(align) => onSave("Align text", () => ({ align }))}
          options={[
            { value: "left", label: "Left", icon: <AlignLeft /> },
            { value: "center", label: "Centre", icon: <AlignCenter /> },
            { value: "right", label: "Right", icon: <AlignRight /> },
          ]}
        />
        <IconButton
          size="sm"
          label="Italic"
          pressed={styles.every((s) => s.italic)}
          onClick={() => onSave("Italic", () => ({ italic: !styles.every((s) => s.italic) }))}
        >
          <Italic />
        </IconButton>
        <IconButton
          size="sm"
          label="All capitals"
          pressed={styles.every((s) => s.uppercase)}
          onClick={() =>
            onSave("Capitals", () => ({ uppercase: !styles.every((s) => s.uppercase) }))
          }
        >
          <CaseUpper />
        </IconButton>
      </Row>
      <SliderRow
        label="Line height"
        min={70}
        max={300}
        unit="%"
        reset={115}
        {...number("lineHeight", 100)}
      />
      <SliderRow
        label="Spacing"
        min={-20}
        max={100}
        slideTo={[-10, 40]}
        unit="%"
        reset={0}
        {...number("letterSpacing", 100)}
      />
      <SliderRow
        label="Line width"
        min={5}
        max={100}
        unit="%"
        reset={80}
        {...number("maxWidth", 100)}
      />
      <Toggle
        label="Shadow"
        value={shared(styles, (s) => s.shadow)}
        onSave={(shadow) => onSave("Change shadow", () => ({ shadow }))}
      />
      <Toggle
        label="Outline"
        value={shared(styles, (s) => s.stroke !== null)}
        onSave={(on) => onSave("Change outline", (s) => ({ stroke: on ? outline(s) : null }))}
      />
      {styles.every((s) => s.stroke) && (
        <>
          <ColorRow
            label="Outline colour"
            value={shared(styles, (s) => outline(s).color)}
            {...color((s, color) => ({ stroke: { ...outline(s), color } }))}
          />
          <SliderRow
            label="Thickness"
            min={0}
            max={50}
            slideTo={[0, 25]}
            unit="%"
            value={shared(styles, (s) => Math.round(outline(s).width * 100))}
            onShow={(v) =>
              onShow(v === null ? null : (s) => ({ stroke: { ...outline(s), width: v / 100 } }))
            }
            onSave={(v) =>
              onSave("Change outline", (s) => ({ stroke: { ...outline(s), width: v / 100 } }))
            }
          />
        </>
      )}
      <Toggle
        label="Box behind the text"
        value={shared(styles, (s) => s.background !== null)}
        onSave={(on) => onSave("Change box", (s) => ({ background: on ? box(s) : null }))}
      />
      {styles.every((s) => s.background) && (
        <>
          <ColorRow
            label="Box colour"
            value={shared(styles, (s) => box(s).color)}
            {...color((s, color) => ({ background: { ...box(s), color } }))}
          />
          {(["padding", "radius"] as const).map((name) => (
            <SliderRow
              key={name}
              label={name === "padding" ? "Box size" : "Box corners"}
              min={0}
              max={200}
              slideTo={[0, 100]}
              unit="%"
              value={shared(styles, (s) => Math.round(box(s)[name] * 100))}
              onShow={(v) =>
                onShow(v === null ? null : (s) => ({ background: { ...box(s), [name]: v / 100 } }))
              }
              onSave={(v) =>
                onSave("Change box", (s) => ({ background: { ...box(s), [name]: v / 100 } }))
              }
            />
          ))}
        </>
      )}
    </>
  );
}
