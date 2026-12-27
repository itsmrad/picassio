/** For when the control that had the focus is gone: the next Tab starts at the top of the page. */
export const focusHeading = () => document.querySelector<HTMLElement>("h1")?.focus();
