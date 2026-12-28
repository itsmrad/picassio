import { type AddressInfo, createServer } from "node:net";

/** A mail server that keeps every email it is given and passes none on. */
export async function openMailbox(port = 0) {
  const emails: { to: string; raw: string }[] = [];
  const server = createServer((socket) => {
    let to = "";
    let raw: string | null = null;
    let rest = "";
    const say = (line: string) => socket.write(`${line}\r\n`);
    socket.on("error", () => {});
    socket.on("data", (data) => {
      const lines = (rest + data).split("\r\n");
      rest = lines.pop()!;
      for (const line of lines) {
        if (raw !== null) {
          if (line !== ".") {
            raw += `${line}\n`;
            continue;
          }
          emails.push({ to, raw });
          raw = null;
          say("250 Kept");
        } else if (line === "DATA") {
          raw = "";
          say("354 Go on");
        } else if (line === "QUIT") {
          say("221 Bye");
          socket.end();
        } else {
          if (line.startsWith("RCPT TO:")) to = line.slice("RCPT TO:<".length, -1);
          say("250 OK");
        }
      }
    });
    say("220 Test");
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject).listen(port, "127.0.0.1", resolve);
  });
  return {
    url: `smtp://127.0.0.1:${(server.address() as AddressInfo).port}`,
    emails,
    /** The links in an address's emails, oldest first. */
    links: (address: string) =>
      emails
        .filter(({ to }) => to === address)
        // Long lines are folded with "=" at the end, and "=" itself is written as "=3D".
        .map(({ raw }) => raw.replace(/=\n/g, "").replaceAll("=3D", "="))
        .map((text) => /^http\S+$/m.exec(text)![0]),
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}
