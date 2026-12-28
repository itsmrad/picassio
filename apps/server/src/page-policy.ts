import { createHash } from "node:crypto";

/**
 * What a page may load: our own files, and `media` addresses. Styles may be inline, because the app's
 * menus and dialogs add their own. Scripts may not, except the exact `inline` ones.
 */
export function pagePolicy({ inline = [], media = [] }: { inline?: string[]; media?: string[] }) {
  const hashes = inline.map(
    (script) => `'sha256-${createHash("sha256").update(script).digest("base64")}'`,
  );
  return [
    "default-src 'self'",
    ["script-src 'self'", ...hashes].join(" "),
    "style-src 'self' 'unsafe-inline'",
    // The build puts small fonts into the style sheet.
    "font-src 'self' data:",
    ["img-src 'self' data: blob:", ...media].join(" "),
    ["media-src 'self' blob:", ...media].join(" "),
    // The library that reads media files starts its workers this way.
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'self'",
  ].join("; ");
}

/** The scripts written into a page of ours, exactly as the browser reads them. */
export const inlineScripts = (page: string) =>
  [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(([, script]) => script!);
