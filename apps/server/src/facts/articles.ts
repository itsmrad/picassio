import type { Config } from "../env.ts";
import { AppError } from "../errors.ts";

/** Opens articles of Wikipedia, so that a film states only what somebody can look up. Free, without a key. */

export interface Article {
  title: string;
  url: string;
  /** The parts that are about what was asked. */
  text: string;
}

/** The parts of an article that come with one answer, and how long each may be. */
const PARTS = 4;
const PART_LENGTH = 600;
/** Headings and captions are shorter, and state nothing. */
const LEAST = 60;

interface Answer {
  error?: object;
  query?: { pages?: { title: string; fullurl?: string; extract?: string }[] };
}

export class Articles {
  /** Replaced in tests. */
  fetch: typeof fetch = fetch;
  private readonly config: Config;
  private last: Promise<unknown> = Promise.resolve();
  constructor(config: Config) {
    this.config = config;
  }

  /** The article that fits these words best, or undefined. They ask for one request at a time. */
  find(about: string, language: string, signal: AbortSignal): Promise<Article | undefined> {
    const next = this.last.then(() => this.ask(about, language, signal));
    this.last = next.catch(() => {});
    return next;
  }

  private async ask(about: string, language: string, signal: AbortSignal) {
    signal.throwIfAborted();
    const query = new URLSearchParams({
      ...{ action: "query", format: "json", formatversion: "2" },
      ...{ generator: "search", gsrsearch: plainWords(about), gsrnamespace: "0", gsrlimit: "1" },
      ...{ prop: "extracts|info", explaintext: "1", inprop: "url" },
    });
    const response = await this.fetch(`https://${language}.wikipedia.org/w/api.php?${query}`, {
      headers: { "user-agent": `Picassio (${this.config.APP_URL})` },
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
    }).catch(() => undefined);
    signal.throwIfAborted();
    const answer = response?.ok ? ((await response.json()) as Answer) : undefined;
    if (!answer || answer.error)
      throw new AppError(503, "no_answer", "Wikipedia does not answer now. Try again in a minute.");
    const [page] = answer.query?.pages ?? [];
    if (!page?.extract || !page.fullurl) return undefined;
    return { title: page.title, url: page.fullurl, text: partsAbout(page.extract, about) };
  }
}

/** Without the signs that mean something to their search. */
const plainWords = (text: string) => text.replace(/[^\p{L}\p{M}\p{N}\s'-]/gu, " ").trim();

/** The beginning, and the paragraphs that share most words with what was asked, in their order. */
export function partsAbout(article: string, about: string): string {
  const paragraphs = article.split("\n").filter((p) => p.length >= LEAST);
  const wanted = [
    ...new Set(about.toLowerCase().match(/[\p{L}\p{M}\p{N}]{3,}/gu) ?? []),
    // A figure is what facts are mostly looked up for.
    "\\d",
  ].map((word) => new RegExp(word, "iu"));
  const best = paragraphs
    .map((text, place) => ({ place, score: wanted.filter((word) => word.test(text)).length }))
    .slice(1)
    .sort((a, b) => b.score - a.score || a.place - b.place)
    .slice(0, PARTS - 1)
    .map(({ place }) => place);
  return [0, ...best.sort((a, b) => a - b)]
    .flatMap((place) => (paragraphs[place] ? [around(paragraphs[place], wanted)] : []))
    .join("\n");
}

/** The sentences of a long paragraph that share most with what was asked. */
function around(paragraph: string, wanted: RegExp[]): string {
  if (paragraph.length <= PART_LENGTH) return paragraph;
  const sentences = paragraph.split(/(?<=[.!?])\s+(?=\p{Lu})/u);
  const score = (text: string) => wanted.filter((word) => word.test(text)).length;
  const kept = new Set<string>();
  let length = 0;
  for (const sentence of [...sentences].sort((a, b) => score(b) - score(a))) {
    if (length && length + sentence.length > PART_LENGTH) break;
    kept.add(sentence);
    length += sentence.length;
  }
  return sentences.filter((s) => kept.has(s)).join(" ");
}
