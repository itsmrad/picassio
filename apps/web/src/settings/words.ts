const date = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });

/** "3 Jan 2027" */
export const day = (when: string) => date.format(new Date(when));

/** Small amounts are not rounded to nothing. */
export function dollars(usd: number): string {
  if (usd > 0 && usd < 0.01) return "under $0.01";
  return `$${usd.toLocaleString("en", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** What somebody typed as an amount of money: null when empty, undefined when it is not one. */
export function readDollars(text: string): number | null | undefined {
  const amount = text.trim().replace(/^\$\s*/, "");
  if (!amount) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(amount) || Number(amount) > 100_000) return undefined;
  return Number(amount);
}
