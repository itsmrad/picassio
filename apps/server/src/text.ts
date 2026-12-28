/**
 * Replaces what Postgres cannot keep in JSON: the zero character, and half an emoji left by cutting
 * a text. Refusing them would leave the browser sending the same edit for ever.
 */
export function storable<T>(value: T): T {
  if (!/\\u(0000|d[89a-f])/.test(JSON.stringify(value))) return value;
  const clean = (v: unknown): unknown => {
    if (typeof v === "string") return v.replace(/[\0\p{Surrogate}]/gu, "\ufffd");
    if (Array.isArray(v)) return v.map(clean);
    if (!v || typeof v !== "object") return v;
    return Object.fromEntries(Object.entries(v).map(([key, inner]) => [clean(key), clean(inner)]));
  };
  return clean(value) as T;
}

/** Postgres refuses the zero character in ids and texts. Looks everywhere inside a value. */
export function holdsZero(value: unknown): boolean {
  if (typeof value === "string") return value.includes("\0");
  if (Array.isArray(value)) return value.some(holdsZero);
  return !!value && typeof value === "object" && Object.entries(value).some((e) => holdsZero(e));
}

/**
 * The name of an uploaded file, without what could make it look like another one: line breaks, and
 * marks that turn the reading direction around ("gpj.exe" for "exe.jpg").
 */
export const plainName = (name: string) =>
  name.replace(/[\p{Cc}\u2028-\u202e\u2066-\u2069]/gu, "").trim() || "File";
