import { type DestinationStream, pino } from "pino";
import type { Config } from "./env.ts";

/** Shapes of keys that people may paste, whatever field or message they end up in. */
const KEYS = [
  /pcs_live_[\w-]+/g,
  /whsec_[\w+/=]+/g,
  /\bsk[-_][\w-]{16,}/g,
  /\bAIza[\w-]{30,}/g,
  /\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}:[0-9a-f]{16,}/g,
  /(?<=\b(?:Bearer|Basic) )[\w.+/=:~-]{12,}/gi,
  /(?<=:\/\/[^\s:/@"]*:)[^\s@"]+(?=@)/g,
  /(?<=\b(?:key|api_key|token|access_token|refresh_token|id_token|client_secret|password|X-Amz-Signature)=)[^&;\s"]+/gi,
  /(?<=\bsession_(?:token|data)=)[^;\s"]+/g,
  // Whoever has this link can choose a new password.
  /(?<=\/reset-password\/)[\w-]+/g,
  // Fields with a telling name, at any depth.
  /(?<="(?:[\w-]*(?:api[-_]?key|password|token|secret)|authorization|(?:set-)?cookie)":)(?:"(?:[^"\\]|\\.)*"|\[[^\]]*\])/gi,
];

/** Hides secrets in every finished log line, so that no caller has to remember to. */
export function createLog(config: Config, destination?: DestinationStream) {
  const own = Object.entries({ ...process.env, ...config })
    .filter(([name]) => /KEY|SECRET|TOKEN|PASSWORD/.test(name))
    .map(([, value]) => String(value))
    .filter((value) => value.length >= 12);
  const hide = (line: string) => {
    let safe = line;
    for (const secret of own) safe = safe.replaceAll(secret, "[hidden]");
    for (const key of KEYS) {
      safe = safe.replace(key, (found) => (/^["[]/.test(found) ? '"[hidden]"' : "[hidden]"));
    }
    return safe;
  };
  return pino(
    {
      level: config.LOG_LEVEL,
      serializers: { err: withoutValues },
      hooks: { streamWrite: hide },
    },
    ...(destination ? [destination] : []),
  );
}

/** How far to look into an error. Some hold a whole network request. */
const DEPTH = 6;

/**
 * A failed query carries what people wrote, such as a name or a text, in fields, in its message,
 * and in the errors around it. Only the query is logged.
 */
function withoutValues(error: unknown): unknown {
  const shorter = new Map<string, string>();
  const seen = new Set<unknown>();
  const learn = (value: unknown, depth = 0) => {
    if (typeof value !== "object" || value === null || seen.has(value) || depth > DEPTH) return;
    seen.add(value);
    if (value instanceof Error) {
      if ("query" in value && "params" in value)
        shorter.set(value.message, `Failed query: ${value.query}`);
      // Class 22: Postgres could not read a value, and repeats it.
      else if ("code" in value && /^22\w{3}$/.test(String(value.code)))
        shorter.set(value.message, `A value was refused (${value.code})`);
      learn(value.cause, depth + 1);
      learn((value as AggregateError).errors, depth);
    }
    for (const inner of Object.values(value)) learn(inner, depth + 1);
  };
  learn(error);

  const cleaned = new Map<unknown, unknown>();
  const clean = (value: unknown, depth = 0): unknown => {
    if (typeof value === "string") {
      let text = value;
      for (const [long, short] of shorter) if (long) text = text.replaceAll(long, () => short);
      if (!text.includes("Failed query: ")) return text;
      // An error that only quotes another one. The stack that follows the values stays.
      return text.replace(/\nparams: [\s\S]*?(?=\n {4}at .*:\d+:\d+\)?(?:\n|$)|$)/g, "");
    }
    if (typeof value !== "object" || value === null || "toJSON" in value) return value;
    if (depth > DEPTH) return "[more]";
    if (cleaned.has(value)) return cleaned.get(value);
    const shown = value instanceof Error ? pino.stdSerializers.err(value) : value;
    const copy: Record<string, unknown> | unknown[] = Array.isArray(value) ? [] : {};
    cleaned.set(value, copy);
    for (const [name, inner] of Object.entries(shown)) {
      if (!["params", "detail", "where"].includes(name))
        Object.assign(copy, { [name]: clean(inner, depth + 1) });
    }
    return copy;
  };
  return clean(error);
}
