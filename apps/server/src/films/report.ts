import { z } from "zod";

/**
 * What HyperFrames says about a page, as `check --json` writes it. The page decides much of it, so
 * nothing here takes longer the more it says.
 */
const Finding = z.object({
  code: z.string().optional(),
  url: z.string().optional(),
  severity: z.string(),
  message: z.string(),
  fixHint: z.string().optional(),
  selector: z.string().optional(),
  sourceFile: z.string().optional(),
  time: z.number().optional(),
});
const Findings = z.object({ findings: z.array(z.unknown()) });

const PARTS = ["runtime", "layout", "motion", "contrast", "craft", "lint"];
const [MOST_FINDINGS, MOST_LETTERS, MOST_PROBLEMS] = [200, 500, 12];

/** Nothing when it cannot be read. */
function findingsIn(checked: string) {
  let report: Record<string, unknown> | null;
  try {
    report = JSON.parse(checked);
  } catch {
    return undefined;
  }
  return PARTS.flatMap((part) => {
    const { data } = Findings.safeParse(report?.[part]);
    return (data?.findings ?? []).slice(0, MOST_FINDINGS).flatMap((one) => {
      const { data } = Finding.safeParse(one);
      return data ? [{ ...data, part, message: data.message.slice(0, MOST_LETTERS) }] : [];
    });
  });
}

const isMissing = ({ code }: { code?: string }) =>
  code === "request_failed" || code === "http_error";

/** What the page asked for and did not get. HyperFrames films such a page all the same, with a hole. */
export function missingIn(checked: string): string[] {
  const names = (findingsIn(checked) ?? [])
    .filter(isMissing)
    .map(({ url, message }) =>
      (url ?? message).slice(0, 200).replace(/^http:\/\/(127\.0\.0\.1|localhost):\d+\//, ""),
    );
  return [...new Set(names)].slice(0, MOST_PROBLEMS);
}

const DRAWN = /^film\.js: drawn in (\d{1,6}) ms/;

const WEIGHT = /^film\.js: ([\d,]+ triangles.*)/;
const isMeasured = (message: string) => DRAWN.test(message) || WEIGHT.test(message);

/** What has the most triangles in a 3D shot, or nothing. */
export const heaviestIn = (checked: string) =>
  (findingsIn(checked) ?? []).map(({ message }) => message.match(WEIGHT)?.[1]).find(Boolean) ?? "";

/** Seconds for drawing one picture of the film. A look has a quarter of its points. */
export function drawingTime(checked: string) {
  const all = (findingsIn(checked) ?? [])
    .flatMap(({ message }) => message.match(DRAWN)?.[1] ?? [])
    .map(Number)
    .sort((a, b) => a - b);
  // Most of the times are of pictures that were there already.
  const real = all.filter((ms) => ms > all.at(-1)! / 10);
  return ((real[real.length >> 1] ?? 0) * 4) / 1000;
}

/** What is wrong with the page itself. Remarks about our own files are left out. */
export function problemsIn(checked: string): string[] {
  const found = findingsIn(checked);
  if (!found) return ["Its page could not be checked."];
  const lines = found
    .filter((one) => one.severity !== "info" && !isMissing(one) && !isMeasured(one.message))
    .filter(
      ({ part, sourceFile }) => part !== "lint" || sourceFile?.endsWith("compositions/shot.html"),
    )
    .map(({ severity, message, fixHint = "", time }) => {
      const text = `${severity}: ${message} ${fixHint.slice(0, MOST_LETTERS)}`;
      const at = time ? ` (at ${time.toFixed(1)}s)` : "";
      return `${text.replace(/\s+/g, " ").trim().slice(0, 400)}${at}`;
    });
  return [...new Set(lines)].slice(0, MOST_PROBLEMS);
}
