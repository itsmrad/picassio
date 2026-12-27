/** Joins class names, leaving out the ones that do not apply. */
export const cx = (...names: (string | false | null | undefined)[]) =>
  names.filter(Boolean).join(" ");

/** Shared looks, so that fields and floating surfaces match everywhere. */
export const field =
  "rounded-control bg-bg-2 text-text-1 placeholder:text-text-3 hover:bg-bg-3 focus:bg-bg-2 disabled:opacity-45 aria-invalid:outline aria-invalid:outline-danger";
export const floating =
  "z-50 rounded-control bg-bg-2 text-text-1 shadow-float outline outline-line animate-appear";
