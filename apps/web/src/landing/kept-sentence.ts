import { navigate } from "wouter/use-browser-location";
import { create } from "zustand";
import { MOST_LETTERS } from "../chat/drafts.ts";
import { alone } from "../lib/alone.ts";

/** Deleting an account forgets what starts with `picassio.landing.`, see delete-account.tsx. */
const KEY = "picassio.landing.sentence";
/** In this tab only: the id of the sentence that was typed in it. */
const HERE = "picassio.landing.typed";
const KEPT_MS = 24 * 3600_000;

interface Kept {
  id: string;
  text: string;
  at: number;
  /** Who it belongs to, once somebody signed up or in after typing it. */
  email?: string;
}

function read(): Kept | null {
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) ?? "null") as Kept | null;
    if (!kept) return null;
    if (Date.now() - kept.at < KEPT_MS) return kept;
    localStorage.removeItem(KEY);
  } catch {}
  return null;
}

function write(kept: Kept | null) {
  try {
    if (kept) localStorage.setItem(KEY, JSON.stringify(kept));
    else localStorage.removeItem(KEY);
  } catch {}
}

const typedHere = () => {
  try {
    return sessionStorage.getItem(HERE);
  } catch {
    return null;
  }
};

/** The sentence typed in this tab. Somebody else at this computer opens a new one, and must not see it. */
function mine(): Kept | null {
  const kept = read();
  return kept && kept.id === typedHere() ? kept : null;
}

/** What stands in every input of the landing page. */
export const useSentence = create(() => ({ text: mine()?.text ?? "" }));

export function keepSentence(sentence: string) {
  const text = sentence.slice(0, MOST_LETTERS);
  useSentence.setState({ text });
  const { id = Math.random().toString(36).slice(2), email } = mine() ?? {};
  try {
    sessionStorage.setItem(HERE, id);
  } catch {}
  write(text.trim() ? { id, text, at: Date.now(), email } : null);
}

/** Keeps the sentence and goes on with it: to a new account, or to a new project for somebody signed in. */
export function startWith(sentence: string) {
  if (!sentence.trim()) return;
  keepSentence(sentence);
  navigate("/sign-in?new");
}

const same = (a: string | undefined, b: string) => a?.toLowerCase() === b.toLowerCase();

/** For a new account that is confirmed by email, often in another tab. */
export function keepSentenceFor(email: string) {
  const kept = mine();
  if (kept) write({ ...kept, email });
}

const readFor = (email: string) => {
  const kept = read();
  return kept && (kept.id === typedHere() || same(kept.email, email)) ? kept : null;
};
export const hasSentence = (email: string) => !!readFor(email);

/** Once somebody is signed in the sentence is theirs, and the next person here does not find it. */
export function claimSentence(email: string): string | null {
  const kept = readFor(email);
  if (!kept) return null;
  write({ ...kept, email });
  try {
    sessionStorage.removeItem(HERE);
  } catch {}
  useSentence.setState({ text: "" });
  return kept.text;
}

/**
 * Gives the sentence to `use`, once for all tabs. When that fails, the sentence stays. Answers whether
 * there was one.
 */
export const takeSentence = (email: string, use: (text: string) => Promise<void>) =>
  alone(KEY, async () => {
    const text = claimSentence(email);
    if (!text) return false;
    await use(text);
    write(null);
    return true;
  });
