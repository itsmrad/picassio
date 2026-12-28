// Runs before `npm run dev`, and says in plain words what this computer still needs.
// It must also run on an old Node, to be able to say so.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";

const stop = (message) => {
  console.error(`\n${message}\n`);
  process.exit(1);
};

const node = process.versions.node;
if (Number.parseInt(node, 10) < 24) {
  stop(`Picassio needs Node 24 or newer, and this is Node ${node}.
Install it from https://nodejs.org, open a new terminal, and start again.`);
}

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

for (const program of ["ffmpeg", "ffprobe"]) {
  const problem = whatIsWrongWith(program);
  if (!problem) continue;
  console.warn(`\n${problem} Picassio starts, but cannot read or export videos well.
Run scripts/install-ffmpeg, then start again.\n`);
  break;
}

const server = Number(process.env.PORT || 8787);
await mustBeFree({ port: server }, "PORT=8800 API_URL=http://localhost:8800");
// The page moves to another port by itself, but signing in works only at APP_URL.
const page = Number(process.env.WEB_PORT || 5173);
await mustBeFree({ port: page, host: "localhost" }, "WEB_PORT=5180 APP_URL=http://localhost:5180");

function mustBeFree(address, another) {
  return new Promise((resolve, reject) => {
    const trial = createServer();
    trial.once("error", (error) => {
      if (error.code !== "EADDRINUSE") return reject(error);
      stop(`Port ${address.port} is in use, perhaps by a Picassio that is still running.
Stop it, or use another port: ${another} npm run dev`);
    });
    trial.listen(address, () => trial.close(resolve));
  });
}

function whatIsWrongWith(program) {
  const installed = join(homedir(), ".cache/picassio/bin", program);
  const path =
    process.env[`${program.toUpperCase()}_PATH`] || (existsSync(installed) ? installed : program);
  let about;
  try {
    about = execFileSync(path, ["-version"], { encoding: "utf8", stdio: "pipe" });
  } catch {
    return `${path} is missing or does not run.`;
  }
  // A build between two versions has no number, only a date. Those are new enough.
  const version = about.match(/version n?(\d+)\./)?.[1];
  if (version && Number(version) < 7) return `${path} is version ${version}, which is too old.`;
  const missing = ["libx264", "libzimg", "librubberband"].filter((part) => !about.includes(part));
  return missing.length > 0 && `${path} was built without ${missing.join(" and ")}.`;
}
