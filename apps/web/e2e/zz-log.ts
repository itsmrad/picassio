// Writes down every connection and request that the server gets.
import { subscribe } from "node:diagnostics_channel";
import { appendFileSync } from "node:fs";
import type { Socket } from "node:net";
const log = (what: string) => appendFileSync("/tmp/server.log", `${Date.now()} ${what}\n`);
subscribe("net.server.socket", (m) => {
  const { socket } = m as { socket: Socket };
  const id = socket.remotePort;
  log(`${id} open`);
  socket.on("close", () => log(`${id} closed`));
});
subscribe("http.server.request.start", (m) => {
  const { request, response } = m as any;
  const id = request.socket.remotePort;
  log(`${id} > ${request.method} ${request.url}`);
  response.on("finish", () => log(`${id} < ${response.statusCode} ${request.url}`));
});
setInterval(() => log("alive"), 1000).unref();
