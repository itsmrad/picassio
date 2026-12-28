import type { ReactNode } from "react";
import { cx } from "../ui/cx.ts";
import { type FieldInfo, SECTIONS, type Values } from "./fields.ts";
import { CaptionSample, CutStrip, shapeOf, styleStrip } from "./samples.tsx";

interface Props {
  values: Values;
  fields: FieldInfo[];
  /** One value, as a list item. */
  row(field: FieldInfo): ReactNode;
}

/** Everything that is known about a style, with pictures of what can be drawn. */
export function Sections({ values, fields, row }: Props) {
  // Beside a wide picture there is no room for the values.
  const [width, height] = shapeOf(values);
  const stacked = width >= height;
  const known = fields.filter((f) => f.key in values);
  return SECTIONS.map(({ title, starts }) => {
    const rows = known.filter((f) => starts.includes(f.key.split(".")[0]!));
    if (!rows.length) return null;
    return (
      <section key={title} aria-label={title}>
        <h2 className="mb-2 font-semibold text-lg">{title}</h2>
        {title === "Pace and cuts" && "pace.shotMs" in values && (
          <div className="mb-2 flex flex-col gap-1">
            <CutStrip shots={styleStrip(values)} label="Thirty seconds in this style" />
            <span className="text-sm text-text-2">Thirty seconds in this style</span>
          </div>
        )}
        <div className={cx("flex items-start gap-6 max-md:flex-col", stacked && "flex-col gap-3")}>
          {title === "Captions" && <CaptionSample values={values} />}
          <ul className="w-full min-w-0 flex-1 divide-y divide-line">{rows.map(row)}</ul>
        </div>
      </section>
    );
  });
}
