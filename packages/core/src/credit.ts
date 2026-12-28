/** Who made a file that others let everyone use. */
export interface Attribution {
  title?: string;
  author?: string;
  license: string;
  licenseUrl?: string;
  sourceUrl: string;
}

/** The text that names the author where a film is published. */
export function credit({ title, author, license, licenseUrl, sourceUrl }: Attribution): string {
  const by = author ? ` by ${author}` : "";
  return [`"${title || "Untitled"}"${by}, ${sourceUrl}`, license, licenseUrl]
    .filter(Boolean)
    .join(", ");
}
