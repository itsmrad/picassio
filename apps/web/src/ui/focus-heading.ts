/**
 * For when the control that had the focus is gone, as on every new page: a screen reader reads the
 * heading, and the next Tab starts at the top of the page.
 */
export const focusHeading = () => document.querySelector<HTMLElement>("h1")?.focus();
