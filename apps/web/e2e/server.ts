import { createServer } from "node:net";

export const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = createServer().once("error", reject);
    server.listen(0, () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });

/** Settings for a server on `port` with an embedded database and files in `data`. */
export const serverEnv = (port: number | string, data: string) => ({
  PORT: String(port),
  APP_URL: `http://localhost:${port}`,
  DATA_DIR: `../web/${data}`,
  DATABASE_URL: "",
  S3_BUCKET: "",
  LOG_LEVEL: "warn",
  // The tests receive webhooks on this machine.
  WEBHOOK_ALLOW_PRIVATE: "true",
  // The tests meet a missing key, and nothing is downloaded.
  LOCAL_VOICES: "false",
});
