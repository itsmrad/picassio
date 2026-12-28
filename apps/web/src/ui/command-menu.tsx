import { Check, Search } from "lucide-react";
import { type KeyboardEvent, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { helpAction } from "../help/help-dialog.tsx";
import { themeActions } from "../lib/theme.ts";
import { cx } from "./cx.ts";
import { Dialog } from "./dialog.tsx";
import { createSearch } from "./search.ts";
import {
  type Action,
  findActions,
  listActions,
  matches,
  outOfFullScreen,
  perform,
  showShortcut,
  useActions,
  useCommandMenu,
} from "./shortcuts.ts";

const KEY = "mod+k";
const close = () => useCommandMenu.setState({ open: false });

export const findAction: Action = {
  label: "Find an action",
  group: "General",
  keys: [KEY],
  whileTyping: true,
  // Holding the keys that just closed it must not open it again.
  run: (event) => event.repeat || outOfFullScreen(() => useCommandMenu.setState({ open: true })),
};
const ALWAYS = [findAction, helpAction, ...themeActions];

/** Finds and runs every action by its name. Panels add theirs with `useActions`. Render it once. */
export function CommandMenu() {
  const open = useCommandMenu((s) => s.open);
  const chosen = useRef<Action | null>(null);
  useActions(ALWAYS);
  return (
    <Dialog
      open={open}
      onClose={close}
      title="Find an action"
      width={600}
      bare
      // Later, because an action may move the focus or open a dialog of its own.
      onClosed={() => {
        const action = chosen.current;
        chosen.current = null;
        if (action && !action.blocked?.()) perform(action);
      }}
    >
      <Finder
        onChoose={(action) => {
          chosen.current = action;
          close();
        }}
      />
    </Dialog>
  );
}

/** With nothing typed, this many of each kind of thing are shown, such as media. */
const FIRST = 5;
const MOST = 50;

interface Row {
  id: string;
  action: Action;
  label: string;
  also?: string;
  why: string | false | null | undefined;
}

/** Everything as it is now, so that a row does not change while someone reads it. */
function look() {
  const seen = new Map<string, number>();
  const row = (action: Action): Row => {
    const name = `${action.group}/${action.label}`;
    const count = seen.get(name) ?? 0;
    seen.set(name, count + 1);
    const { label, also } = action;
    return { id: `${name}/${count}`, action, label, also, why: action.blocked?.() };
  };
  const actions = listActions()
    .filter((action) => action !== findAction)
    .map(row);
  const lists = findActions();
  const found = lists.map((list) => (list ?? []).map(row));
  return {
    loading: lists.includes(undefined),
    // What sits in a menu inside a menu, such as each speed, is only found by typing.
    first: [
      ...actions.filter((row) => !row.action.short),
      ...found.flatMap((list) => list.slice(0, FIRST)),
    ],
    search: createSearch([...actions, ...found.flat()]),
  };
}

function Finder({ onChoose }: { onChoose(action: Action): void }) {
  const listId = useId();
  const version = useCommandMenu((s) => s.version);
  const [typed, setTyped] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  // A new version means there is something new to find.
  const { first, search, loading } = useMemo(look, [version]);
  const searching = typed.trim() !== "";
  const rows = useMemo(
    () => (searching ? search(typed).slice(0, MOST) : first),
    [searching, search, typed, first],
  );
  const at = Math.max(
    0,
    rows.findIndex((row) => row.id === picked),
  );
  const current = rows[at];

  useLayoutEffect(() => {
    const row = list.current?.querySelector("[aria-selected=true]");
    if (at === 0) list.current?.scrollTo({ top: 0 });
    else row?.scrollIntoView({ block: "nearest" });
  }, [current?.id, typed]);

  const choose = (row: Row | undefined) => row && !row.why && onChoose(row.action);
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 }[event.key];
    if (step && rows.length) {
      const to = at + step;
      const next = Math.abs(step) === 1 ? (to + rows.length) % rows.length : to;
      setPicked(rows[Math.max(0, Math.min(rows.length - 1, next))]!.id);
    } else if (event.key === "Enter") choose(current);
    else if (matches(KEY, event.nativeEvent)) event.repeat || close();
    else return;
    event.preventDefault();
  };

  const optionId = (index: number) => `${listId}-${index}`;
  const option = (row: Row, index: number) => (
    <Option
      key={row.id}
      id={optionId(index)}
      row={row}
      selected={index === at}
      named={searching}
      onPoint={() => index !== at && setPicked(row.id)}
      onClick={() => choose(row)}
    />
  );
  const groups = Map.groupBy(
    rows.map((row, index) => ({ row, index })),
    ({ row }) => row.action.group,
  );

  return (
    <>
      <div className="flex h-12 shrink-0 items-center gap-2 px-4 text-text-2">
        <Search aria-hidden className="size-4 shrink-0" />
        <input
          // biome-ignore lint/a11y/noAutofocus: the menu was opened to type in it
          autoFocus
          role="combobox"
          aria-label="Find an action"
          aria-expanded
          aria-autocomplete="list"
          aria-controls={listId}
          aria-activedescendant={current && optionId(at)}
          placeholder="Find an action, a project, or media"
          autoComplete="off"
          spellCheck={false}
          value={typed}
          onChange={(event) => {
            setTyped(event.target.value);
            setPicked(null);
          }}
          onKeyDown={onKeyDown}
          className="h-full min-w-0 flex-1 bg-transparent text-lg text-text-1 outline-none placeholder:text-text-2"
        />
      </div>
      {/* The height never changes, so nothing jumps while typing. */}
      <div className="relative h-[min(420px,60dvh)] border-line border-t">
        <div
          ref={list}
          id={listId}
          role="listbox"
          aria-label="Actions"
          className="h-full overflow-y-auto p-1"
        >
          {searching
            ? rows.map(option)
            : [...groups].map(([group, items], i) => (
                // biome-ignore lint/a11y/useSemanticElements: a fieldset does not belong in a list of options
                <div key={group} role="group" aria-labelledby={`${listId}-group-${i}`}>
                  <div
                    id={`${listId}-group-${i}`}
                    role="presentation"
                    className="px-3 pt-2 pb-1 font-semibold text-sm text-text-2"
                  >
                    {group}
                  </div>
                  {items.map(({ row, index }) => option(row, index))}
                </div>
              ))}
        </div>
        <p
          role="status"
          className={rows.length ? "sr-only" : "absolute inset-x-4 top-4 text-text-2"}
        >
          {!rows.length
            ? loading
              ? "Still loading. This takes a moment."
              : "Nothing has this name. Try another word."
            : searching && `${rows.length} found`}
        </p>
      </div>
    </>
  );
}

function Option(props: {
  id: string;
  row: Row;
  selected: boolean;
  /** Says what kind of thing it is, when there is no heading above it. */
  named: boolean;
  onPoint(): void;
  onClick(): void;
}) {
  const { id, row, selected, named, onPoint, onClick } = props;
  const { action, label, why } = row;
  const checked = action.checked?.();
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the text field keeps the focus and handles the keys
    <div
      id={id}
      role="option"
      tabIndex={-1}
      aria-selected={selected}
      aria-disabled={!!why}
      aria-checked={checked}
      // Moving, not entering: scrolling with the keys puts other rows under a resting pointer.
      onPointerMove={onPoint}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className={cx(
        "flex min-h-8 cursor-default select-none items-center gap-3 rounded-clip px-3 py-1 max-md:min-h-11",
        selected && "bg-bg-3",
        why && "text-text-2",
        action.danger && !why && "text-danger",
      )}
    >
      <span className="min-w-0 flex-1">
        <span className="block truncate">{label}</span>
        {why && <span className="block text-sm">{why}</span>}
      </span>
      {checked && <Check aria-hidden className="size-3.5 shrink-0" />}
      {named && <span className="shrink-0 text-sm text-text-2">{action.group}</span>}
      {action.detail && <span className="shrink-0 text-sm text-text-2">{action.detail}</span>}
      {action.keys?.[0] && (
        <kbd className="shrink-0 font-sans text-sm text-text-2">{showShortcut(action.keys[0])}</kbd>
      )}
    </div>
  );
}
