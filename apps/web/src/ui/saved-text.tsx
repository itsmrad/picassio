import { useEffect, useState } from "react";
import { Input } from "./input.tsx";
import { Textarea } from "./textarea.tsx";

/** The browser asks before it closes or reloads the page, until the returned function is called. */
export function askBeforeLeaving() {
  const ask = (event: BeforeUnloadEvent) => event.preventDefault();
  window.addEventListener("beforeunload", ask);
  return () => window.removeEventListener("beforeunload", ask);
}

interface TextProps {
  label: string;
  value: string;
  max: number;
  long?: boolean;
  /** May be left empty. Otherwise empty text goes back to what it was. */
  empty?: boolean;
  placeholder?: string;
  className?: string;
  onSave(text: string): void;
}
/** Starts again when the text changes from outside, for example to a newer script. */
export const SavedText = (props: TextProps) => <TextField key={props.value} {...props} />;

/** Saves when the person leaves the field. */
function TextField({ label, value, max, long, empty, onSave, ...rest }: TextProps) {
  const Control = long ? Textarea : Input;
  const [typing, setTyping] = useState(false);
  useEffect(() => (typing ? askBeforeLeaving() : undefined), [typing]);
  return (
    <Control
      aria-label={label}
      title={label}
      defaultValue={value}
      maxLength={max}
      {...rest}
      onChange={(e: React.ChangeEvent<HTMLInputElement & HTMLTextAreaElement>) =>
        setTyping(e.target.value.trim() !== value)
      }
      onBlur={(e: React.FocusEvent<HTMLInputElement & HTMLTextAreaElement>) => {
        setTyping(false);
        const text = e.target.value.trim();
        if (!text && !empty) e.target.value = value;
        else if (text !== value) onSave(text);
      }}
    />
  );
}
