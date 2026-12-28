/** Puts something the page already has into the person's downloads. */
export function saveFile(name: string, content: Blob) {
  const url = URL.createObjectURL(content);
  Object.assign(document.createElement("a"), { href: url, download: name }).click();
  URL.revokeObjectURL(url);
}

/** Leaves the download to the browser. A link with `download` never leaves the page. */
export const downloadFrom = (href: string) =>
  Object.assign(document.createElement("a"), { href, download: "" }).click();
