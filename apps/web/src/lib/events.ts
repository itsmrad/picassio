/** Events from the server, for one open project. Reconnects by itself and then catches up. */
export type ServerEvent = { type: string; projectId: string | null } & Record<string, unknown>;

const RETRY_MS = 5000;

export function listen(
  projectId: string | null,
  on: Record<string, (event: ServerEvent) => void>,
): () => void {
  let source: EventSource;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let last = "";
  const open = () => {
    const query = new URLSearchParams({
      ...(projectId && { projectId }),
      ...(last && { after: last }),
    });
    source = new EventSource(`/api/events?${query}`);
    source.addEventListener("hello", (message) => {
      last = message.lastEventId;
    });
    for (const [type, handle] of Object.entries(on)) {
      source.addEventListener(type, (message) => {
        last = message.lastEventId;
        handle({ type, ...JSON.parse(message.data) });
      });
    }
    // The browser reconnects after a lost connection, but gives up after an error page, which is
    // what a proxy sends while the server restarts.
    source.addEventListener("error", () => {
      if (source.readyState === EventSource.CLOSED) timer = setTimeout(open, RETRY_MS);
    });
  };
  open();
  return () => {
    clearTimeout(timer);
    source.close();
  };
}
