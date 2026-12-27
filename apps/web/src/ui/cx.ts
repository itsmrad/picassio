/** Joins class names, leaving out the ones that do not apply. */
export const cx = (...names: (string | false | null | undefined)[]) =>
  names.filter(Boolean).join(" ");

/** Shared looks, so that fields and floating surfaces match everywhere. */
export const field =
  "rounded-control bg-bg-2 text-text-1 placeholder:text-text-3 hover:bg-bg-3 focus:bg-bg-2 disabled:opacity-45 not-focus-visible:aria-invalid:outline not-focus-visible:aria-invalid:outline-danger";
/** Add a background: `bg-bg-2`, or `bg-bg-1` when it holds fields, which are `bg-bg-2`. */
export const floating =
  "z-50 rounded-control text-text-1 shadow-float outline outline-line animate-appear";
