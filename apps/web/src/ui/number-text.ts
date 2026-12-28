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

/** The same for a field that counts seconds. There "12:30" and "1:02:03.5" are times. */
export function readSeconds(text: string, current: number): number | null {
  if (!text.includes(":")) return readNumber(text, current);
  const match = text.trim().match(/^(?:(\d+):)?(\d+):(\d+(?:[.,]\d+)?)\s*s?$/);
  if (!match) return null;
  const [hours, minutes, seconds] = match
    .slice(1)
    .map((part) => Number((part ?? "0").replace(",", ".")));
  return hours! * 3600 + minutes! * 60 + seconds!;
}
