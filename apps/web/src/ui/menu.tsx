import { DropdownMenu as Radix } from "radix-ui";
import type { ReactNode } from "react";
import { type MenuEntry, MenuItems, menuSurface } from "./menu-items.tsx";

export { type MenuEntry, menuItem } from "./menu-items.tsx";

interface Props {
  /** The button that opens it: a `Button` or a plain `button`, not an `IconButton`'s parent. */
  children: ReactNode;
  items: MenuEntry[];
  align?: "start" | "center" | "end";
  side?: "top" | "bottom" | "left" | "right";
}

/** `<Menu items={[{ label: "Rename", onSelect: rename }]}><Button>More</Button></Menu>` */
export function Menu({ children, items, align = "start", side = "bottom" }: Props) {
  return (
    <Radix.Root modal={false}>
      <Radix.Trigger asChild>{children}</Radix.Trigger>
      <Radix.Portal>
        <Radix.Content
          align={align}
          side={side}
          sideOffset={4}
          collisionPadding={8}
          className={menuSurface}
        >
          <MenuItems parts={Radix} items={items} />
        </Radix.Content>
      </Radix.Portal>
    </Radix.Root>
  );
}
