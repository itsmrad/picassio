import { type FormEvent, type ReactNode, useId, useRef } from "react";
import { MOST_LETTERS } from "../chat/drafts.ts";
import { keepSentence, startWith, useSentence } from "./kept-sentence.ts";

interface Props {
  label: string;
  /** What is on the button. */
  send: ReactNode;
  placeholder?: string;
  rows?: number;
  className?: string;
  labelClassName?: string;
  fieldClassName?: string;
  buttonClassName?: string;
}

/** The input for the first sentence. Every one on the page shows the same text. */
export function Ask({ label, send, placeholder, rows = 3, ...looks }: Props) {
  const text = useSentence((s) => s.text);
  const id = useId();
  const field = useRef<HTMLTextAreaElement>(null);
  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (text.trim()) startWith(text);
    else field.current?.focus();
  };
  return (
    <form className={looks.className} onSubmit={submit}>
      <label htmlFor={id} className={looks.labelClassName}>
        {label}
      </label>
      <textarea
        ref={field}
        id={id}
        className={looks.fieldClassName}
        placeholder={placeholder}
        rows={rows}
        maxLength={MOST_LETTERS}
        enterKeyHint="go"
        value={text}
        onChange={(event) => keepSentence(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
          event.preventDefault();
          submit();
        }}
      />
      <button type="submit" className={looks.buttonClassName}>
        {send}
      </button>
    </form>
  );
}
