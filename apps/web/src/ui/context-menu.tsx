import { ContextMenu as Radix } from "radix-ui";
import type { ReactNode } from "react";
import { type MenuEntry, MenuItems, menuSurface, useAfterClose } from "./menu-items.tsx";

interface Props {
  /** The area to right-click: one element that can hold a ref. */
  children: ReactNode;
  /** Built when the menu opens, so that it can depend on what was clicked. */
  items(): MenuEntry[];
  onOpenChange?(open: boolean): void;
  /** Leaves the browser's own menu. */
  disabled?: boolean;
}

export function ContextMenu({ children, items, onOpenChange, disabled }: Props) {
  const { later, onCloseAutoFocus } = useAfterClose();
  return (
    <Radix.Root modal={false} onOpenChange={onOpenChange}>
      <Radix.Trigger asChild disabled={disabled}>
        {children}
      </Radix.Trigger>
      <Radix.Portal>
        <Radix.Content
          collisionPadding={8}
          onCloseAutoFocus={onCloseAutoFocus}
          className={menuSurface}
        >
          <LateItems items={items} later={later} />
        </Radix.Content>
      </Radix.Portal>
    </Radix.Root>
  );
}

interface LateProps extends Pick<Props, "items"> {
  later(run?: () => void): void;
}
const LateItems = ({ items, later }: LateProps) => (
  <MenuItems parts={Radix} items={items()} later={later} />
);
