import { focusHeading } from "./focus-heading.ts";

const PLACES = "section, [role=tabpanel], [role=dialog], [data-region]";

/** What `keepFocus` gave the focus to last. */
let placed: Element | null = null;
/** Whether the person has not chosen anything themselves, so that something may take the focus. */
export const isFocusFree = () => {
  const { activeElement } = document;
  return activeElement === document.body || activeElement === placed;
};

/** The next place around it. A popover sits at the end of the page, so go on from its button. */
function placeAround(element: HTMLElement) {
  const opener = element.id && document.querySelector(`[aria-controls="${element.id}"]`);
  return (
    element.parentElement?.closest<HTMLElement>(PLACES) ??
    (opener ? opener.closest<HTMLElement>(PLACES) : null)
  );
}

/**
 * A button that is gone or off once it was pressed, such as Cancel, drops the focus, and the next
 * Tab would start at the top of the page. This gives it to the nearest place around the button.
 */
export function keepFocus() {
  let held: HTMLElement | null = null;
  let places: HTMLElement[] = [];
  let moving = false;
  const isLost = () => !!held && (!held.isConnected || held.matches(":disabled"));

  document.addEventListener("focusin", ({ target }) => {
    held = target as HTMLElement;
    places = [];
    let around = placeAround(held);
    while (around && !places.includes(around)) {
      places.push(around);
      around = placeAround(around);
    }
  });
  // A click beside every control means to have no focus.
  document.addEventListener(
    "pointerdown",
    ({ target }) => {
      if (!held?.contains(target as Node)) held = null;
    },
    true,
  );

  const move = () => {
    moving = false;
    const { activeElement } = document;
    if (!isLost() || (activeElement !== document.body && activeElement !== held)) return;
    // A menu that closes gives the focus back itself, or had none to give back.
    if (held?.closest("[role=menu]")) return;
    held = null;
    const place = places.find((p) => p.isConnected);
    if (place) {
      if (!place.hasAttribute("tabindex")) place.tabIndex = -1;
      place.focus({ preventScroll: true });
    } else focusHeading();
    placed = document.activeElement;
  };
  // Later, because whatever took the button away may move the focus itself, as a closing dialog does.
  new MutationObserver(() => {
    if (moving || !isLost()) return;
    moving = true;
    setTimeout(move, 50);
  }).observe(document, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["disabled"],
  });
}
