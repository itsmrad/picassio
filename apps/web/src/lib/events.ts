/** Events from the server, for one open project. Reconnects by itself and then catches up. */
export type ServerEvent = { type: string; projectId: string | null } & Record<string, unknown>;

export function listen(
  projectId: string | null,
  on: Record<string, (event: ServerEvent) => void>,
): () => void {
  const source = new EventSource(`/api/events${projectId ? `?projectId=${projectId}` : ""}`);
  for (const [type, handle] of Object.entries(on)) {
    source.addEventListener(type, (message) => handle({ type, ...JSON.parse(message.data) }));
  }
  return () => source.close();
}
