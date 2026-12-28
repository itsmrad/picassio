import { Popover as Radix } from "radix-ui";
import { type ReactNode, useState } from "react";
import { cx, floating } from "./cx.ts";
import { onEscape } from "./escape.ts";

interface Props {
  /** The button that opens it. */
  trigger: ReactNode;
  children: ReactNode;
  label: string;
  open?: boolean;
  onOpenChange?(open: boolean): void;
  align?: "start" | "center" | "end";
  side?: "top" | "bottom" | "left" | "right";
  className?: string;
}

export function Popover(props: Props) {
  const { trigger, children, label, align = "start", side = "bottom", className } = props;
  const [own, setOwn] = useState(false);
  const { open = own, onOpenChange = setOwn } = props;
  return (
    <Radix.Root open={open} onOpenChange={onOpenChange}>
      <Radix.Trigger asChild>{trigger}</Radix.Trigger>
      <Radix.Portal>
        <Radix.Content
          aria-label={label}
          align={align}
          side={side}
          sideOffset={4}
          collisionPadding={8}
          onKeyDown={onEscape(() => onOpenChange(false))}
          // It gives the focus back a moment later. By then a dialog or another popover may have it.
          onCloseAutoFocus={(event) => {
            if (document.activeElement !== document.body) event.preventDefault();
          }}
          className={cx(
            floating,
            "bg-bg-1 max-h-(--radix-popover-content-available-height) overflow-y-auto p-3",
            className,
          )}
        >
          {children}
        </Radix.Content>
      </Radix.Portal>
    </Radix.Root>
  );
}
