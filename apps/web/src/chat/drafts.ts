/** What the server takes in one message. */
export const MOST_LETTERS = 8000;

const key = (id: string) => `picassio.chat.draft.${id}`;
const isFirst = (projectId: string) => {
  try {
    return localStorage.getItem(key(projectId)) !== null;
  } catch {
    return false;
  }
};
const placeOf = (id: string) => (isFirst(id) ? localStorage : sessionStorage);

/**
 * The text being written in each chat survives a reload, in its own tab. The first words of somebody
 * new outlive the tab, because many leave here to link a program or a key first.
 */
export const drafts = {
  read(id: string): string {
    try {
      return placeOf(id).getItem(key(id)) ?? "";
    } catch {
      return "";
    }
  },
  write(id: string, text: string) {
    try {
      if (text) placeOf(id).setItem(key(id), text);
      else placeOf(id).removeItem(key(id));
    } catch {}
  },
  /** Throws when the browser cannot keep them. */
  writeFirst: (projectId: string, text: string) => localStorage.setItem(key(projectId), text),
  /** Whether a new project still waits for its first words to be sent. */
  isFirst,
};
