const PRESSED = "button, a[href], [role=button], [role=option], [role^=menuitem]";

/**
 * A held Enter presses a button again and again, and each press could add a clip or cost money.
 * This makes it count once, also when the first press put the focus on another button or a menu.
 */
export function pressOnce() {
  document.addEventListener(
    "keydown",
    (event) => {
      const { target, key, repeat } = event;
      if (!repeat || !(target instanceof Element) || !target.matches(PRESSED)) return;
      // The browser presses a real button when Space is let go, so only the others need this.
      if (key !== "Enter" && (key !== " " || target.matches("button"))) return;
      event.preventDefault();
      event.stopPropagation();
    },
    true,
  );
}
