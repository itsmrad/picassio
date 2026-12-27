/**
 * What someone typed into a number field: "110%", "12 px", "1,5". "+10", "*2" and "/2" change the
 * current value; "-10" is the number itself. null when it is not a number.
 */
export function readNumber(text: string, current: number): number | null {
  const match = text
    .trim()
    .replace("−", "-")
    .replace(",", ".")
    .match(/^([+*/]?)\s*(-?\d*\.?\d+)/);
  if (!match) return null;
  const amount = Number(match[2]);
  const value = { "": amount, "+": current + amount, "*": current * amount, "/": current / amount }[
    match[1]!
  ]!;
  return Number.isFinite(value) ? value : null;
}
