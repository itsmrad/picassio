/** The guides in `docs/`, built into the app, so that the text has one home. */
const texts = import.meta.glob<string>("../../../../docs/*.md", {
  query: "?raw",
  import: "default",
  eager: true,
});
const pictures = import.meta.glob<string>("../../../../docs/images/**/*.{jpg,png}", {
  query: "?url",
  import: "default",
  eager: true,
});

/** The guides a new person needs come first, the rest by title. */
const FIRST = ["first-video", "getting-started"];
const rank = (name: string) => FIRST.indexOf(name) + 1 || FIRST.length + 1;

export interface Guide {
  name: string;
  title: string;
  text: string;
}

export const guides: Guide[] = Object.entries(texts)
  .map(([path, text]) => {
    const name = path.slice(path.lastIndexOf("/") + 1, -".md".length);
    return { name, title: /^# (.+)$/m.exec(text)?.[1] ?? name, text };
  })
  .sort((a, b) => rank(a.name) - rank(b.name) || a.title.localeCompare(b.title));

export const picture = (src: string): string | undefined => pictures[`../../../../docs/${src}`];

/** The guides with every typed word, those with the words in their title first. */
export function searchGuides(typed: string): { guide: Guide; line?: string }[] {
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
  const has = (text: string) => words.every((word) => text.toLowerCase().includes(word));
  if (!words.length) return guides.map((guide) => ({ guide }));
  return guides
    .filter((guide) => has(guide.text))
    .sort((a, b) => Number(has(b.title)) - Number(has(a.title)))
    .map((guide) => {
      const lines = guide.text.split("\n").slice(1);
      const line =
        lines.find(has) ?? lines.find((l) => words.some((w) => l.toLowerCase().includes(w)));
      return { guide, line: line?.replace(/!?\[([^\]]*)\]\([^)]*\)|[*`#|>]/g, "$1").trim() };
    });
}

/** The id of a heading, made as the links between the guides expect it. */
export const anchor = (heading: string) =>
  heading
    .toLowerCase()
    .replace(/[^\p{L}\p{N} _-]/gu, "")
    .replaceAll(" ", "-");

export type Target =
  | { guide: string; section?: string }
  | { address: string }
  /** A file of the source code, which the app does not have. */
  | null;

export function linkTarget(href: string, from: string): Target {
  if (/^(https?|mailto):/.test(href)) return { address: href };
  const [, file, section] = /^(?:([\w-]+)\.md)?(?:#(.+))?$/.exec(href) ?? [];
  const guide = file ?? (section && from);
  return guides.some((g) => g.name === guide) ? { guide: guide!, section } : null;
}
