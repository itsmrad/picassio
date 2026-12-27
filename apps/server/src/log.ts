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
  /(?<=[?&](?:key|token|api_key|X-Amz-Signature)=)[^&\s"]+/gi,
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
    for (const key of KEYS) safe = safe.replace(key, "[hidden]");
    return safe;
  };
  const names = ["apiKey", "password", "token", "secret", "authorization", "cookie"];
  return pino(
    {
      level: config.LOG_LEVEL,
      redact: names.flatMap((name) => [name, `*.${name}`, `*.*.${name}`]),
      hooks: { streamWrite: hide },
    },
    ...(destination ? [destination] : []),
  );
}
