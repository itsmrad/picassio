import type { KeyboardEvent } from "react";

/**
 * For what opens over the page. An open message or tooltip takes the first Escape for itself, so
 * this closes the window with the same press. A menu in it may have the key.
 */
export const onEscape = (close?: () => void) => (event: KeyboardEvent) => {
  const inside = event.currentTarget.contains(event.target as Node);
  if (event.key === "Escape" && inside && !event.nativeEvent.isComposing) close?.();
};
