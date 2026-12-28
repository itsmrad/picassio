// Loaded into the server by server.ts. On a signal, it tells how much memory is really in use.
process.on("SIGUSR2", () => {
  globalThis.gc();
  process.send({ heapMb: Math.round(process.memoryUsage().heapUsed / 1024 ** 2) });
});
process.channel?.unref();
