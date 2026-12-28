import { useEffect, useRef, useState } from "react";
import { Button } from "./button.tsx";
import { cx } from "./cx.ts";

/** Text to take somewhere else, such as a key or a command. */
export function CopyText({ text, label, prose }: { text: string; label: string; prose?: boolean }) {
  const code = useRef<HTMLTextAreaElement>(null);
  const [said, setSaid] = useState("");
  useEffect(() => {
    if (!said) return;
    const timer = setTimeout(() => setSaid(""), 3000);
    return () => clearTimeout(timer);
  }, [said]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setSaid("Copied");
    } catch {
      // Browsers allow it only on https and on this computer.
      code.current?.select();
      setSaid("Press Ctrl+C or Cmd+C");
    }
  };
  return (
    <div className="relative flex items-start gap-2 rounded-control bg-bg-2 p-2 pl-3 focus-within:outline-2 focus-within:outline-focus">
      <textarea
        ref={code}
        readOnly
        rows={1}
        spellCheck={false}
        aria-label={label}
        value={text}
        className={cx(
          "field-sizing-content max-h-48 min-w-0 flex-1 resize-none self-center bg-transparent outline-none wrap-anywhere",
          !prose && "font-mono text-sm",
        )}
      />
      <Button size="sm" onClick={copy} aria-label={`Copy ${label}`}>
        {said || "Copy"}
      </Button>
      <span role="status" className={said ? "sr-only" : "absolute"}>
        {said}
      </span>
    </div>
  );
}
