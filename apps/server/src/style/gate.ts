/** Where an example came from. */
export interface ExampleSource {
  ownerId: string;
  kind: "upload" | "link";
  url?: string;
}

/**
 * The one place that decides whether an example may be learned from. It allows everything now.
 * A later check for impersonating real people goes here: throw an AppError to refuse.
 */
export async function assertMayLearnFrom(_source: ExampleSource): Promise<void> {}
