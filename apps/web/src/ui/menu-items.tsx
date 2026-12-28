import { Check, ChevronRight } from "lucide-react";
import type { ContextMenu, DropdownMenu } from "radix-ui";
import { type ReactNode, useRef } from "react";
import { cx, floating } from "./cx.ts";
import { type Action, perform, showShortcut } from "./shortcuts.ts";

export type MenuItem =
  | {
      label: string;
      icon?: ReactNode;
      /** Shown at the right. For something that is also an `Action`, use `menuItem`. */
      shortcut?: string;
      onSelect?(): void;
      /** For actions that move the focus, such as Rename: runs once the menu is gone. */
      movesFocus?: boolean;
      disabled?: boolean;
      /** For things that remove something. */
      danger?: boolean;
      /** Present on items that are on or off, or one of several. */
      checked?: boolean;
      /** A menu inside the menu. */
      items?: MenuEntry[];
    }
  | { heading: string };
export type MenuEntry = MenuItem | "separator" | false | null | undefined;

export const menuItem = (action: Action): MenuItem => ({
  label: action.short ?? action.label,
  shortcut: action.keys?.[0],
  onSelect: () => perform(action),
  disabled: !!action.blocked?.(),
  danger: action.danger,
  ...(action.checked && { checked: action.checked() }),
});

/** Both kinds of menu have the same parts. */
type Parts = typeof DropdownMenu | typeof ContextMenu;

export const menuSurface = cx(
  floating,
  "bg-bg-2 min-w-44 max-w-80 max-h-[min(480px,80vh)] overflow-y-auto p-1",
);
const row =
  "flex h-7 touch:h-11 w-full select-none items-center gap-2 rounded-clip px-2 outline-none data-highlighted:bg-bg-3 data-disabled:opacity-45 [&_svg]:size-3.5 [&_svg]:shrink-0";

/** Runs `movesFocus` items when the menu has closed, instead of giving the focus back. */
export function useAfterClose() {
  const waiting = useRef<(() => void) | undefined>(undefined);
  return {
    later: (run?: () => void) => {
      waiting.current = run;
    },
    onCloseAutoFocus: (event: Event) => {
      if (!waiting.current) return;
      event.preventDefault();
      waiting.current();
      waiting.current = undefined;
    },
  };
}

interface Props {
  parts: Parts;
  items: MenuEntry[];
  later(run?: () => void): void;
}
export function MenuItems({ parts, items, later }: Props) {
  const P = parts as typeof DropdownMenu;
  const list = items.filter((item) => !!item);
  const aligned = list.some((item) => item !== "separator" && "checked" in item);
  return list.map((item, index) => {
    const key =
      item === "separator"
        ? `separator-${index}`
        : `${"label" in item ? item.label : item.heading}`;
    if (item === "separator") return <P.Separator key={key} className="my-1 h-px bg-bg-3" />;
    if ("heading" in item) {
      return (
        <P.Label key={key} className="px-2 pt-1.5 pb-1 text-sm text-text-2">
          {item.heading}
        </P.Label>
      );
    }
    const inside = (
      <>
        {aligned && <span className="size-3.5">{item.checked && <Check aria-hidden />}</span>}
        {item.icon}
        <span className="flex-1 truncate">{item.label}</span>
        {item.shortcut && (
          <kbd className="pl-4 font-sans text-sm text-text-2">{showShortcut(item.shortcut)}</kbd>
        )}
      </>
    );
    if (item.items) {
      return (
        <P.Sub key={key}>
          <P.SubTrigger disabled={item.disabled} className={row}>
            {inside}
            <ChevronRight aria-hidden />
          </P.SubTrigger>
          <P.Portal>
            <P.SubContent className={menuSurface} sideOffset={4} collisionPadding={8}>
              <MenuItems parts={parts} items={item.items} later={later} />
            </P.SubContent>
          </P.Portal>
        </P.Sub>
      );
    }
    const common = {
      disabled: item.disabled,
      onSelect: item.movesFocus ? () => later(item.onSelect) : item.onSelect,
      className: cx(row, item.danger && "text-danger"),
    };
    return "checked" in item ? (
      <P.CheckboxItem key={key} checked={!!item.checked} {...common}>
        {inside}
      </P.CheckboxItem>
    ) : (
      <P.Item key={key} {...common}>
        {inside}
      </P.Item>
    );
  });
}

/** Makes the items only when the menu is there to hold them. */
export const LateItems = ({ items, ...rest }: Omit<Props, "items"> & { items(): MenuEntry[] }) => (
  <MenuItems items={items()} {...rest} />
);
