import { Popover as Radix } from "radix-ui";
import type { ReactNode } from "react";
import { cx, floating } from "./cx.ts";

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
  return (
    <Radix.Root open={props.open} onOpenChange={props.onOpenChange}>
      <Radix.Trigger asChild>{trigger}</Radix.Trigger>
      <Radix.Portal>
        <Radix.Content
          aria-label={label}
          align={align}
          side={side}
          sideOffset={4}
          collisionPadding={8}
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
