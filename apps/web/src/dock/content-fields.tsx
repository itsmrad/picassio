import type { OpInput } from "@picassio/core";
import { ArrowUp, Plus, X } from "lucide-react";
import { cloneElement, type ReactElement } from "react";
import { useEditor } from "../editor/store.ts";
import { labelOf } from "../lib/format.ts";
import { Button } from "../ui/button.tsx";
import { Checkbox } from "../ui/checkbox.tsx";
import { ColorField } from "../ui/color-field.tsx";
import { Field } from "../ui/field.tsx";
import { IconButton } from "../ui/icon-button.tsx";
import { Input } from "../ui/input.tsx";
import { Select } from "../ui/select.tsx";
import { Textarea } from "../ui/textarea.tsx";
import { refOf, useAssets } from "./assets.ts";
import {
  choiceLabel,
  fieldLabel,
  fillIn,
  newRow,
  type Order,
  onlyField,
  type Shape,
  sayProblem,
} from "./graphic-content.ts";
import { IconField } from "./icon-field.tsx";

interface Props {
  shape: Shape;
  value: unknown;
  /** Where the value sits, as in the problems: "content.items.0.text". */
  path: string;
  problems: string[];
  template: string;
  /** Who can say a line, in the order the lines count them. */
  people: string[];
  canLeaveOut(path: string): boolean;
  /** `done` is false while someone is still typing. `first` is what the value needs in the project. */
  onChange(path: string, value: unknown, done: boolean, first?: OpInput[]): void;
  /** Focus left a text field. */
  onLeave(path: string): void;
  /** Rows of a list were added, moved, or removed. */
  onArrange(path: string, order: Order): void;
  /** Read by screen readers instead of a visible label, for the only field of a list item. */
  spokenLabel?: string;
}

/** A form for any content a template describes, so a new template needs no form of its own. */
export function ContentFields({ shape, value, ...rest }: Props) {
  const content = value as Record<string, unknown>;
  return Object.entries(shape.properties ?? {}).map(([name, field]) => {
    // Only used to time a graphic to a narration.
    if (name === "cue") return null;
    return (
      <ContentField
        key={name}
        {...rest}
        name={name}
        shape={field}
        optional={!shape.required?.includes(name)}
        value={content[name]}
        path={`${rest.path}.${name}`}
      />
    );
  });
}

function ContentField(props: Props & { name: string; optional: boolean }) {
  const { name, shape, optional, value, path, problems } = props;
  const onChange = (next: unknown, done: boolean) => props.onChange(path, next, done);
  const onLeave = () => props.onLeave(path);
  const label = fieldLabel(props.template, name);
  const problem = problems.find((p) => p.startsWith(`${path}: `))?.slice(path.length + 2);
  const missing = value === undefined || value === "";
  const field = {
    label,
    error: problem && sayProblem(shape, value, problem),
    hint: shape.description && labelOf(shape.description),
  };

  const labelled = (control: ReactElement<{ id?: string; "aria-label"?: string }>) =>
    props.spokenLabel ? (
      <div>
        {cloneElement(control, {
          "aria-label": props.spokenLabel,
        })}
        {field.error && (
          <p role="alert" className="mt-1 text-danger text-sm">
            {field.error}
          </p>
        )}
      </div>
    ) : (
      <Field {...field}>{control}</Field>
    );

  if (name === "image") return <PictureField {...props} label={label} />;
  if (name === "by" && props.people.length)
    return (
      <Field label={label} error={field.error}>
        <Select
          label={label}
          className="w-full"
          value={String(value ?? 0)}
          onChange={(next) => onChange(Number(next), true)}
          options={props.people.map((person, i) => ({ value: String(i), label: person }))}
        />
      </Field>
    );
  if (name === "icon" && shape.enum)
    return (
      <IconField
        label={props.spokenLabel ?? label}
        names={shape.enum}
        value={value as string | undefined}
        onChange={(icon) => onChange(icon, true)}
      />
    );
  if (shape.anyOf) {
    const type = Array.isArray(value) ? "array" : typeof value;
    const fits = shape.anyOf.find((s) => s.type === type) ?? shape.anyOf[0]!;
    return <ContentField {...props} shape={fits} />;
  }
  if (shape.type === "boolean")
    return (
      <Checkbox label={label} checked={value === true} onChange={(on) => onChange(on, true)} />
    );
  if (shape.enum)
    return (
      <Field {...field}>
        <Select
          label={label}
          className="w-full"
          value={(value as string) ?? null}
          placeholder="Automatic"
          onChange={(next) => onChange(next, true)}
          options={shape.enum.map((value) => ({ value, label: choiceLabel(value) }))}
        />
      </Field>
    );
  if (shape.type === "array") return <ListField {...props} label={label} />;
  if (shape.type === "object") {
    if (missing)
      return (
        <Button size="sm" onClick={() => onChange(fillIn(shape, name), true)}>
          <Plus /> {label}
        </Button>
      );
    return (
      <fieldset className="grid gap-2">
        <legend className="mb-1 font-medium">{label}</legend>
        <div className="flex items-start gap-1">
          <div className="grid min-w-0 flex-1 gap-2">
            <ContentFields {...props} />
          </div>
          {optional && (
            <IconButton
              label={`Remove ${label.toLowerCase()}`}
              // Only a place on a map refuses: it needs a pin or a country.
              off={props.canLeaveOut(path) ? undefined : "Choose a country first."}
              onClick={() => onChange(undefined, true)}
            >
              <X />
            </IconButton>
          )}
        </div>
      </fieldset>
    );
  }
  if (shape.pattern)
    return (
      <Field {...field}>
        <ColorField
          label={label}
          value={(value as string) ?? null}
          onDrag={(next) => onChange(next, false)}
          onChange={(next) => onChange(next, true)}
        />
      </Field>
    );

  const placeholder = optional ? "Optional" : undefined;
  if (shape.type === "number" || shape.type === "integer")
    return labelled(
      <Input
        type="number"
        step={shape.type === "integer" ? 1 : "any"}
        placeholder={placeholder}
        value={(value as number) ?? ""}
        onChange={(e) =>
          onChange(e.target.value === "" ? undefined : e.target.valueAsNumber, false)
        }
        onBlur={onLeave}
      />,
    );
  const text = {
    placeholder,
    value: (value as string) ?? "",
    onChange: (e: { target: { value: string } }) =>
      onChange(e.target.value === "" && optional ? undefined : e.target.value, false),
    onBlur: onLeave,
  };
  return labelled(
    (shape.maxLength ?? 0) > 35 ? <Textarea rows={1} {...text} /> : <Input {...text} />,
  );
}

function ListField(props: Props & { name: string; label: string }) {
  const { label, shape, path, onArrange } = props;
  const list = (props.value as unknown[]) ?? [];
  const item = shape.items!;
  const only = onlyField(item);
  const least = shape.minItems ?? 0;
  const most = shape.maxItems ?? 60;
  const rows = list.map((_, i) => i);
  const problem = props.problems.find((p) => p.startsWith(`${path}: `));
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-1.5 font-medium">{label}</legend>
      {problem && (
        <p role="alert" className="text-danger text-sm">
          {sayProblem(shape, list, problem.slice(path.length + 2))}
        </p>
      )}
      {list.map((value, i) => {
        const at = {
          ...props,
          shape: item,
          value,
          path: `${path}.${i}`,
          spokenLabel: only ? `${fieldLabel(props.template, only)} ${i + 1}` : undefined,
        };
        return (
          <fieldset
            key={i}
            aria-label={`${labelOf(props.name)} ${i + 1}`}
            className="flex min-w-0 items-start gap-1"
          >
            <span aria-hidden className="w-4 pt-1.5 text-sm text-text-3 tabular-nums">
              {i + 1}
            </span>
            <div className="grid min-w-0 flex-1 gap-2">
              {item.type === "object" ? (
                <ContentFields {...at} />
              ) : (
                <ContentField {...at} name={props.name} optional={false} />
              )}
            </div>
            <div className="flex">
              <IconButton
                label={`Move ${i + 1} up`}
                disabled={i === 0}
                onClick={() => onArrange(path, rows.with(i - 1, i).with(i, i - 1))}
              >
                <ArrowUp />
              </IconButton>
              <IconButton
                label={`Remove ${i + 1}`}
                disabled={list.length <= least}
                onClick={() => onArrange(path, rows.toSpliced(i, 1))}
              >
                <X />
              </IconButton>
            </div>
          </fieldset>
        );
      })}
      {list.length < most && (
        <Button
          size="sm"
          className="ml-5"
          onClick={() =>
            onArrange(path, [...rows, { add: newRow(item, props.name, list.length + 1) }])
          }
        >
          <Plus /> Add
        </Button>
      )}
    </fieldset>
  );
}

const NONE = "none";

/** A picture from this project. */
function PictureField({ label, value, path, onChange }: Props & { label: string }) {
  const known = useEditor((s) => s.doc.assets);
  const projectId = useEditor((s) => s.projectId);
  const { data = [] } = useAssets(projectId);
  const pictures = data.filter((a) => a.kind === "image" && a.status === "ready");
  return (
    <Field label={label} hint={pictures.length ? undefined : "Add a picture in Library first."}>
      <Select
        label={label}
        className="w-full"
        value={(value as string) ?? NONE}
        onChange={(id) => {
          const asset = pictures.find((a) => a.id === id);
          // A graphic can only draw pictures the project knows.
          const first: OpInput[] =
            asset && !known[id] ? [{ type: "asset.add", asset: refOf(asset) }] : [];
          onChange(path, asset?.id, true, first);
        }}
        options={[
          { value: NONE, label: "None" },
          ...pictures.map((a) => ({ value: a.id, label: a.name })),
        ]}
      />
    </Field>
  );
}
