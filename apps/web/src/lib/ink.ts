/** Black or white, whichever reads better on this `#rrggbb` colour. */
export function inkOn(background: string): "#000000" | "#ffffff" {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map(
    (at) => (Number.parseInt(background.slice(at, at + 2), 16) / 255) ** 2.2,
  );
  // Above this brightness black has the higher contrast.
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? "#000000" : "#ffffff";
}
