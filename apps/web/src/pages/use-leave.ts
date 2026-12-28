import { useEffect } from "react";
import { useLocation } from "wouter";
import { useEditor } from "../editor/store.ts";
import { holdHistory, useUnsaved } from "../editor/unsaved.ts";
import { toast } from "../ui/toast.tsx";

export const warnUnsaved = (leave: () => void) =>
  toast("Your last changes are not saved yet. They will be lost if you leave.", {
    kind: "error",
    action: { label: "Leave", run: leave },
  });

/** Leaves the editor. Every way out warns first when edits would be lost. */
export function useLeave() {
  const [, go] = useLocation();
  const status = useEditor((s) => s.status);
  const unsaved = status !== "saved";
  const stuck = unsaved && status !== "saving";

  useEffect(() => {
    if (!unsaved) return;
    useUnsaved.setState({ unsaved });
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => {
      useUnsaved.setState({ unsaved: false });
      window.removeEventListener("beforeunload", warn);
    };
  }, [unsaved]);

  const warn = (to = "/") => warnUnsaved(() => go(to));

  useEffect(() => {
    if (stuck) return holdHistory(() => warn());
  }, [stuck]);

  return (to = "/") => (stuck ? warn(to) : go(to));
}
