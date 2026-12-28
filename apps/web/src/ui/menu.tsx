import { DropdownMenu as Radix } from "radix-ui";
import type { ReactNode } from "react";
import { LateItems, type MenuEntry, menuSurface, useAfterClose } from "./menu-items.tsx";

export { type MenuEntry, menuItem } from "./menu-items.tsx";

interface Props {
  /** The button that opens it: a `Button` or a plain `button`, not an `IconButton`'s parent. */
  children: ReactNode;
  /** A function makes them when the menu opens: for a menu that is on the page many times. */
  items: MenuEntry[] | (() => MenuEntry[]);
  align?: "start" | "center" | "end";
  side?: "top" | "bottom" | "left" | "right";
}

/** `<Menu items={[{ label: "Rename", onSelect: rename }]}><Button>More</Button></Menu>` */
export function Menu({ children, items, align = "start", side = "bottom" }: Props) {
  const { later, onCloseAutoFocus } = useAfterClose();
  return (
    <Radix.Root modal={false}>
      <Radix.Trigger asChild>{children}</Radix.Trigger>
      <Radix.Portal>
        <Radix.Content
          align={align}
          side={side}
          sideOffset={4}
          collisionPadding={8}
          onCloseAutoFocus={onCloseAutoFocus}
          className={menuSurface}
        >
          <LateItems
            parts={Radix}
            items={typeof items === "function" ? items : () => items}
            later={later}
          />
        </Radix.Content>
      </Radix.Portal>
    </Radix.Root>
  );
}
