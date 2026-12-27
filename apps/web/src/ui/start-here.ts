/**
 * `<h1 {...startHere}>`: a new page takes the focus to its heading. Otherwise the focus is lost with
 * the button that led here, and a screen reader says nothing.
 */
export const startHere = {
  tabIndex: -1,
  ref: (heading: HTMLElement | null) => heading?.focus(),
};
