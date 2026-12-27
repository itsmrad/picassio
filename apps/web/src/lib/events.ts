/** Events from the server. Every `listen` for the same project shares one connection. */
export type ServerEvent = { type: string; projectId: string | null } & Record<string, unknown>;
type Handlers = Record<string, (event: ServerEvent) => void>;

interface Channel {
  source: EventSource;
  listeners: Set<{ on: Handlers; onReconnect?: () => void }>;
  /** Event types the source already forwards. */
  types: Set<string>;
  lastId: string;
  retry?: ReturnType<typeof setTimeout>;
}
const channels = new Map<string, Channel>();
const RETRY_MS = 3000;

/**
 * Calls a handler for each event of its type, until the returned function is called. Missed events
 * arrive after a reconnect. `onReconnect` is for state that must be read again to be sure.
 */
export function listen(
  projectId: string | null,
  on: Handlers,
  onReconnect?: () => void,
): () => void {
  const key = projectId ?? "";
  const channel = channels.get(key) ?? open(key);
  const listener = { on, onReconnect };
  channel.listeners.add(listener);
  for (const type of Object.keys(on)) forward(channel, type);
  return () => {
    channel.listeners.delete(listener);
    if (channel.listeners.size) return;
    clearTimeout(channel.retry);
    channel.source.close();
    if (channels.get(key) === channel) channels.delete(key);
  };
}

function open(projectId: string): Channel {
  const channel: Channel = {
    source: connect(projectId, ""),
    listeners: new Set(),
    types: new Set(),
    lastId: "",
  };
  channels.set(projectId, channel);
  watch(channel, projectId);
  return channel;
}

function connect(projectId: string, after: string) {
  const query = new URLSearchParams({ ...(projectId && { projectId }), ...(after && { after }) });
  return new EventSource(`/api/events?${query}`);
}

function watch(channel: Channel, projectId: string) {
  const { source } = channel;
  let lost = false;
  forward(channel, "hello");
  source.onopen = () => {
    if (lost) for (const listener of [...channel.listeners]) listener.onReconnect?.();
    lost = false;
  };
  source.onerror = () => {
    lost = true;
    // The browser retries a dropped connection, but gives up when a restarting server answers 502.
    if (source.readyState !== EventSource.CLOSED) return;
    channel.retry = setTimeout(() => {
      const types = [...channel.types];
      channel.types.clear();
      channel.source = connect(projectId, channel.lastId);
      watch(channel, projectId);
      channel.source.addEventListener(
        "open",
        () => {
          for (const listener of [...channel.listeners]) listener.onReconnect?.();
        },
        { once: true },
      );
      for (const type of types) forward(channel, type);
    }, RETRY_MS);
  };
}

function forward(channel: Channel, type: string) {
  if (channel.types.has(type)) return;
  channel.types.add(type);
  channel.source.addEventListener(type, (message) => {
    if (message.lastEventId) channel.lastId = message.lastEventId;
    const event = { type, ...JSON.parse(message.data) };
    for (const listener of [...channel.listeners]) listener.on[type]?.(event);
  });
}
