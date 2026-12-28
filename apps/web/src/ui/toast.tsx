import { X } from "lucide-react";
import { Toast as Radix } from "radix-ui";
import { create } from "zustand";
import { cx, floating } from "./cx.ts";
import { IconButton } from "./icon-button.tsx";

interface Action {
  label: string;
  run(): void;
}
interface Message {
  id: number;
  text: string;
  kind: "info" | "error";
  /** Such as Undo. */
  action?: Action | Action[];
  open: boolean;
}

const useToasts = create<{ list: Message[] }>(() => ({ list: [] }));
let last = 0;

/**
 * A short message at the bottom of the screen, for things not visible where the person is looking.
 * On a phone it is over the picture, because the button to send a message is at the bottom.
 * `toast("Project deleted", { action: { label: "Undo", run: restore } })`
 */
export function toast(text: string, options: Partial<Pick<Message, "kind" | "action">> = {}) {
  const message: Message = { id: ++last, text, kind: "info", open: true, ...options };
  // The same words twice are one message.
  useToasts.setState((s) => ({
    list: [...s.list.filter((m) => m.open && m.text !== text).slice(-2), message],
  }));
}

const close = (id: number) =>
  useToasts.setState((s) => ({
    list: s.list.map((m) => (m.id === id ? { ...m, open: false } : m)),
  }));

/** Rendered once, by the app. */
export function Toasts() {
  const list = useToasts((s) => s.list);
  return (
    <Radix.Provider swipeDirection="down" label="Message">
      {list.map((message) => (
        <Radix.Root
          key={message.id}
          open={message.open}
          onOpenChange={(open) => !open && close(message.id)}
          type={message.kind === "error" ? "foreground" : "background"}
          duration={message.action || message.kind === "error" ? 10_000 : 4000}
          className={cx(floating, "bg-bg-2 flex min-h-9 items-center gap-2 py-1 pr-1 pl-3")}
        >
          <Radix.Description
            className={cx("flex-1 py-1", message.kind === "error" && "text-danger")}
          >
            {message.text}
          </Radix.Description>
          {[message.action ?? []].flat().map(({ label, run }) => (
            <Radix.Action
              key={label}
              altText={label}
              onClick={run}
              className="h-7 rounded-control px-2 font-semibold hover:bg-bg-3 touch:h-11"
            >
              {label}
            </Radix.Action>
          ))}
          <Radix.Close asChild>
            <IconButton label="Dismiss" size="sm">
              <X />
            </IconButton>
          </Radix.Close>
        </Radix.Root>
      ))}
      <Radix.Viewport className="fixed bottom-4 max-sm:top-13 max-sm:bottom-auto left-1/2 z-60 flex w-max max-w-[min(440px,calc(100vw-32px))] -translate-x-1/2 flex-col gap-2 outline-none" />
    </Radix.Provider>
  );
}
