import { X } from "lucide-react";
import { Dialog as Radix } from "radix-ui";
import { type ReactNode, useRef } from "react";
import { cx } from "./cx.ts";
import { focusHeading } from "./focus-heading.ts";
import { IconButton } from "./icon-button.tsx";

interface Props {
  open: boolean;
  /** Leave it out when the person has to answer. */
  onClose?(): void;
  title: string;
  description?: ReactNode;
  children?: ReactNode;
  /** Buttons at the bottom right, the main one last. */
  footer?: ReactNode;
  /** Pixels. */
  width?: number;
  /** Only the content, near the top of the window. The title is read by screen readers. */
  bare?: boolean;
  /** Runs once the dialog is gone and the focus is back. */
  onClosed?(): void;
}

// Safari does not focus a button that is clicked, so the page would forget which one it was.
let clicked: HTMLElement | null = null;
globalThis.window?.addEventListener(
  "click",
  ({ target }) => {
    clicked = target instanceof Element ? target.closest("button") : null;
  },
  true,
);

/** What to give the focus back to: the first that is still there. */
function openers() {
  const focused = document.activeElement as HTMLElement | null;
  const now = focused === document.body ? clicked : focused;
  // An item in a menu, or a field in a popover, is gone by then, but its button is not.
  const menu = now?.closest("[role=menu]");
  const popover = now?.closest("[role=dialog]");
  const button = menu ? document.getElementById(menu.getAttribute("aria-labelledby") ?? "") : now;
  return [
    button,
    popover && document.querySelector<HTMLElement>(`[aria-controls="${CSS.escape(popover.id)}"]`),
    // What the dialog deleted may have held the button.
    button?.closest<HTMLElement>("[data-region]"),
  ];
}

/** A popover that fades out is on the page for a moment more, but cannot keep the focus. */
const isStillThere = (element: Element | null | undefined) =>
  element?.isConnected && !element.closest("[role=dialog][data-state=closed]");

export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  width = 440,
  bare,
  onClosed,
}: Props) {
  const wasOpen = useRef(false);
  const openedBy = useRef<ReturnType<typeof openers>>([]);
  // While drawing, because by the time an effect runs `autoFocus` has moved the focus.
  if (open && !wasOpen.current) openedBy.current = openers();
  wasOpen.current = open;
  return (
    <Radix.Root open={open} onOpenChange={(next) => !next && onClose?.()}>
      <Radix.Portal>
        <Radix.Overlay className="fixed inset-0 z-40 animate-fade bg-scrim" />
        <Radix.Content
          data-modal
          // The dialog itself takes the focus, unless something in it has `autoFocus`.
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            const dialog = event.currentTarget as HTMLElement;
            if (!dialog.contains(document.activeElement)) dialog.focus();
          }}
          // An open tooltip takes the first Escape for itself. A menu in the dialog may have it.
          onKeyDown={(event) => {
            const inside = event.currentTarget.contains(event.target as Node);
            const composing = event.nativeEvent.isComposing;
            if (event.key === "Escape" && inside && !composing) onClose?.();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const back = openedBy.current.find(isStillThere);
            if (back) back.focus();
            else focusHeading();
            onClosed?.();
          }}
          {...(!description && { "aria-describedby": undefined })}
          style={{ maxWidth: width }}
          className={cx(
            "fixed left-1/2 z-40 flex max-h-[calc(100dvh-32px)] w-[calc(100vw-32px)] -translate-x-1/2 animate-fade flex-col wrap-break-word",
            bare ? "top-4 sm:top-[12dvh]" : "top-1/2 -translate-y-1/2",
            "rounded-dialog bg-bg-1 shadow-float outline outline-line focus-visible:outline-1 focus-visible:outline-line",
          )}
        >
          <header className={bare ? "sr-only" : "flex shrink-0 items-start gap-2 px-4 pt-4 pb-3"}>
            {/* A dialog that turns into its result keeps the focus, so the new title is read out. */}
            <div
              aria-live={open ? "polite" : "off"}
              className="grid min-w-0 flex-1 gap-1 wrap-anywhere"
            >
              <Radix.Title className="font-semibold text-lg">{title}</Radix.Title>
              {description && (
                <Radix.Description className="text-text-2">{description}</Radix.Description>
              )}
            </div>
            {onClose && !bare && (
              <Radix.Close asChild>
                <IconButton
                  label="Close"
                  shortcut="escape"
                  className="-mt-0.5 -mr-1.5 touch:-mt-2.5 touch:-mr-3"
                >
                  <X />
                </IconButton>
              </Radix.Close>
            )}
          </header>
          {bare
            ? children
            : children && <div className="min-h-0 overflow-y-auto px-4 pt-1 pb-4">{children}</div>}
          {footer && (
            <footer className="flex shrink-0 justify-end gap-2 px-4 pb-4">{footer}</footer>
          )}
        </Radix.Content>
      </Radix.Portal>
    </Radix.Root>
  );
}
