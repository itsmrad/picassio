/**
 * For when the control that had the focus is gone, as on every new page: a screen reader reads the
 * heading, and the next Tab starts at the top of the page. An open dialog keeps the focus.
 */
export function focusHeading() {
  if (document.querySelector("[data-modal]")) return;
  document.querySelector<HTMLElement>("h1")?.focus();
}
