/**
 * Replaces what Postgres cannot keep in JSON: the zero character, and half an emoji left by cutting
 * a text. Refusing them would leave the browser sending the same edit for ever.
 */
export function storable<T>(value: T): T {
  const json = JSON.stringify(value);
  if (!/\\u(0000|d[89a-f])/.test(json)) return value;
  return JSON.parse(json, (_, v) =>
    typeof v === "string" ? v.replace(/[\0\p{Surrogate}]/gu, "\ufffd") : v,
  );
}

/** Postgres refuses the zero character in ids and texts. Looks everywhere inside a value. */
export function holdsZero(value: unknown): boolean {
  if (typeof value === "string") return value.includes("\0");
  if (Array.isArray(value)) return value.some(holdsZero);
  return !!value && typeof value === "object" && Object.entries(value).some((e) => holdsZero(e));
}
