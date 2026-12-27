import { ContextMenu as Context, DropdownMenu as Dropdown } from "radix-ui";
import type { ReactNode } from "react";

// shortcut: stands in for the shared menus of src/ui, delete when they are on main

export type MenuEntry =
  | "separator"
  | {
      label: string;
      shortcut?: string;
      onSelect?(): void;
      disabled?: boolean;
      checked?: boolean;
      items?: MenuEntry[];
    };

const surface =
  "z-50 min-w-44 rounded-control border border-line bg-bg-2 p-1 text-sm shadow-black/40 shadow-lg";
const row =
  "flex h-7 items-center gap-6 rounded-clip px-2 outline-none data-disabled:opacity-45 data-highlighted:bg-bg-3";

function Items({ parts, items }: { parts: typeof Context; items: MenuEntry[] }): ReactNode {
  const P = parts;
  return items.map((item, i) => {
    if (item === "separator") return <P.Separator key={i} className="my-1 h-px bg-bg-3" />;
    const label = <span className="flex-1">{item.label}</span>;
    if (item.items) {
      return (
        <P.Sub key={item.label}>
          <P.SubTrigger className={row}>{label}›</P.SubTrigger>
          <P.Portal>
            <P.SubContent className={surface}>
              <Items parts={P} items={item.items} />
            </P.SubContent>
          </P.Portal>
        </P.Sub>
      );
    }
    return (
      <P.Item key={item.label} className={row} disabled={item.disabled} onSelect={item.onSelect}>
        {label}
        {item.checked && "✓"}
        <span className="text-text-2">{item.shortcut}</span>
      </P.Item>
    );
  });
}

export function Menu({ children, items }: { children: ReactNode; items: MenuEntry[] }) {
  return (
    <Dropdown.Root modal={false}>
      <Dropdown.Trigger asChild>{children}</Dropdown.Trigger>
      <Dropdown.Portal>
        <Dropdown.Content className={surface} collisionPadding={8}>
          <Items parts={Dropdown as unknown as typeof Context} items={items} />
        </Dropdown.Content>
      </Dropdown.Portal>
    </Dropdown.Root>
  );
}

export function ContextMenu({ children, items }: { children: ReactNode; items(): MenuEntry[] }) {
  return (
    <Context.Root modal={false}>
      <Context.Trigger asChild>{children}</Context.Trigger>
      <Context.Portal>
        <Context.Content className={surface} collisionPadding={8}>
          <LateItems items={items} />
        </Context.Content>
      </Context.Portal>
    </Context.Root>
  );
}
const LateItems = ({ items }: { items(): MenuEntry[] }) => (
  <Items parts={Context} items={items()} />
);
