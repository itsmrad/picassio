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
}

/** What to give the focus back to. An item in a menu is gone by then, but its button is not. */
function opener() {
  const menu = document.activeElement?.closest("[role=menu]");
  const button = menu && document.getElementById(menu.getAttribute("aria-labelledby") ?? "");
  return (button ?? document.activeElement) as HTMLElement | null;
}

export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  width = 440,
}: Props) {
  const wasOpen = useRef(false);
  const openedBy = useRef<HTMLElement | null>(null);
  const panel = useRef<HTMLElement | null>(null);
  // While drawing, because by the time an effect runs `autoFocus` has moved the focus.
  if (open && !wasOpen.current) {
    openedBy.current = opener();
    panel.current = openedBy.current?.closest<HTMLElement>("[data-region]") ?? null;
  }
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
            // What it deleted may have held the button.
            if (openedBy.current?.isConnected) openedBy.current.focus();
            else if (panel.current?.isConnected) panel.current.focus();
            else focusHeading();
          }}
          {...(!description && { "aria-describedby": undefined })}
          style={{ maxWidth: width }}
          className={cx(
            "fixed top-1/2 left-1/2 z-40 flex max-h-[calc(100dvh-32px)] w-[calc(100vw-32px)] -translate-1/2 animate-fade flex-col",
            "rounded-dialog bg-bg-1 shadow-float outline outline-line focus-visible:outline-1 focus-visible:outline-line",
          )}
        >
          <header className="flex shrink-0 items-start gap-2 px-4 pt-4 pb-3">
            <div className="grid flex-1 gap-1">
              <Radix.Title className="font-semibold text-lg">{title}</Radix.Title>
              {description && (
                <Radix.Description className="text-text-2">{description}</Radix.Description>
              )}
            </div>
            {onClose && (
              <Radix.Close asChild>
                <IconButton
                  label="Close"
                  shortcut="escape"
                  className="-mt-0.5 -mr-1.5 max-md:-mt-2.5 max-md:-mr-3"
                >
                  <X />
                </IconButton>
              </Radix.Close>
            )}
          </header>
          {children && <div className="min-h-0 overflow-y-auto px-4 pt-1 pb-4">{children}</div>}
          {footer && (
            <footer className="flex shrink-0 justify-end gap-2 px-4 pb-4">{footer}</footer>
          )}
        </Radix.Content>
      </Radix.Portal>
    </Radix.Root>
  );
}
