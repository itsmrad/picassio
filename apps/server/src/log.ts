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

/** A failed query carries what people wrote, such as a name or a text. Only the query is logged. */
function withoutValues(error: unknown): unknown {
  const { params, detail, where, ...shown } = pino.stdSerializers.err(error as Error);
  for (let e = error; e instanceof Error; e = e.cause) {
    if (!("query" in e && "params" in e)) continue;
    const { message, query } = e;
    shown.message = shown.message?.replace(message, () => `Failed query: ${query}`);
    shown.stack = shown.stack?.replace(message, () => `Failed query: ${query}`);
  }
  return shown;
}
