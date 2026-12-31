import { execFile, spawn } from "node:child_process";
import { readFile, statfs } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { AppError } from "../errors.ts";
import type { Services } from "../services.ts";

/** What a person has to do before films can be made here, and the one button that does it. */
export interface Missing {
  /** One plain line that says what to do. */
  text: string;
  /** To copy into a terminal. */
  command?: string;
  link?: { text: string; url: string };
  /** The words on the button that sets films up. */
  button?: string;
}
type Needs = Pick<Services, "config">;

const GB = 1024 ** 3;
/** For the videos of one film while it is made. */
const FILM_GB = 1;
/** For the image, and for all that is unpacked while it is built. */
const IMAGE_GB = 3;
/** Docker Desktop can stay silent while it starts. */
const ANSWER_WITHIN_MS = 10_000;
const KEPT_LOG = 8000;
const TAKES = "It takes about 5 minutes and 1.5 GB";

const PACKAGE = fileURLToPath(new URL("../../films/image/package.json", import.meta.url));
const INSTALL = fileURLToPath(new URL("../../../../scripts/install-films", import.meta.url));
let image: Promise<string> | undefined;
export const imageName = () => {
  image ??= readFile(PACKAGE, "utf8").then((text) => `picassio-films:${JSON.parse(text).version}`);
  return image;
};

/** Never throws. `code` is undefined when there is no such program. */
const ask = (docker: string, ...args: string[]) =>
  new Promise<{ code: number | undefined; text: string; said: string }>((resolve) => {
    execFile(docker, args, { timeout: ANSWER_WITHIN_MS }, (error, stdout, said) => {
      const code = error ? (error.code === "ENOENT" ? undefined : 1) : 0;
      resolve({ code, text: stdout.trim(), said });
    });
  });

/** Free space, or undefined where Docker keeps its files in a machine of its own. */
const freeGb = (folder: string) =>
  statfs(folder).then(
    ({ bavail, bsize }) => (bavail * bsize) / GB,
    () => undefined,
  );

const START: Partial<Record<NodeJS.Platform, string>> = {
  linux: "sudo systemctl start docker",
  darwin: "open -a Docker",
};

export async function filmSetup({
  config,
}: Needs): Promise<{ cores: number; missing?: undefined } | { missing: Missing }> {
  const docker = config.FILMS_DOCKER;
  const info = await ask(docker, "info", "--format", "{{.NCPU}} {{.DockerRootDir}}");
  if (info.code === undefined) {
    const link = { text: "Get Docker", url: "https://docs.docker.com/get-docker/" };
    return { missing: { text: "Films need Docker, which is free. Install it and open it", link } };
  }
  if (/permission denied/i.test(info.said)) {
    const text = "Docker does not let you in. Run this command, then restart this computer";
    return { missing: { text, command: "sudo usermod -aG docker $USER" } };
  }
  const [, cores, root] = /^(\d+) ?(.*)/.exec(info.text) ?? [];
  if (info.code || !Number(cores)) {
    const text = "Films need Docker, and it is not running. Open it";
    return { missing: { text, command: START[process.platform] } };
  }
  const full = (gb: number) => ({
    missing: { text: `The disk is full. Free at least ${gb} GB` },
  });
  const here = (await freeGb(config.DATA_DIR)) ?? 0;
  const name = await imageName();
  if (!(await ask(docker, "image", "inspect", "--format", "ok", name)).code)
    return here < FILM_GB ? full(FILM_GB) : { cores: Number(cores) };
  if (((root ? await freeGb(root) : undefined) ?? here) < IMAGE_GB) return full(IMAGE_GB);
  const older = await ask(docker, "image", "ls", "--quiet", name.split(":")[0]!);
  return {
    missing: older.text
      ? { text: `Films need an update. ${TAKES}`, button: "Update films" }
      : { text: `Films have to be set up once. ${TAKES}`, button: "Set up films" },
  };
}

/** Refuses in plain words when films cannot be made here now. */
export async function needFilms(needs: Needs): Promise<{ cores: number }> {
  const found = await filmSetup(needs);
  if (!found.missing) return found;
  const { text, command, button } = found.missing;
  const how = [
    command && `: ${command}`,
    button && `. Press "${button}" in the chat, or run scripts/install-films in Picassio's folder`,
  ];
  throw new AppError(503, "no_films", `${text}${how.filter(Boolean).join("")}. Then say go on.`);
}

interface Building {
  /** 0 to 1. */
  share: number;
  doing: string;
}
/** shortcut: known to this process only, keep it in Postgres when web servers build together. */
let building: Building | undefined;
let failed: string | undefined;
export const filmBuild = () => ({ building, failed });

/** Builds the image as `scripts/install-films` does. Asked again meanwhile, it goes on with the first. */
export async function setUpFilms({ config, log }: Pick<Services, "config" | "log">) {
  if (building) return;
  building = { share: 0, doing: "Starting" };
  failed = undefined;
  let said = "";
  const env = { ...process.env, FILMS_DOCKER: config.FILMS_DOCKER, BUILDKIT_PROGRESS: "plain" };
  const child = spawn("bash", [INSTALL], { env, stdio: ["ignore", "pipe", "pipe"] });
  const hear = (data: Buffer) => {
    said = (said + data).slice(-KEPT_LOG);
    building = stepIn(said) ?? building;
  };
  child.stdout.on("data", hear);
  child.stderr.on("data", hear);
  const code = await new Promise((resolve) => {
    child.on("error", resolve);
    child.on("close", resolve);
  });
  building = undefined;
  if (code === 0) return;
  log.warn({ code, said }, "setting up films failed");
  failed = whyFailed(said);
}

const STEPS: [RegExp, string][] = [
  [/bun install/, "Downloading the browser that films"],
  [/install-ffmpeg/, "Downloading FFmpeg"],
  [/apt-get|FROM/, "Downloading the system"],
];
/** The step that Docker is at: "#9 [ 7/11] RUN …", or "Step 7/11 : RUN …" from an older one. */
export function stepIn(said: string): Building | undefined {
  const last = [...said.matchAll(/^(?:#\d+ \[ *|Step )(\d+)\/(\d+)\]?(.*)/gm)].at(-1);
  if (!last) return undefined;
  const [, at, of, what] = last;
  const doing = STEPS.find(([name]) => name.test(what!))?.[1] ?? "Putting it together";
  return { share: (Number(at) - 1) / Number(of), doing };
}

const NO_INTERNET =
  /(failed to|could not|couldn't) resolve|no such host|temporary failure|unreachable|timed out|i\/o timeout|connection (refused|reset)|ENOTFOUND|EAI_AGAIN|ETIMEDOUT/i;
export function whyFailed(said: string) {
  if (/no space left/i.test(said))
    return `The disk is full. Free at least ${IMAGE_GB} GB, then try again.`;
  if (NO_INTERNET.test(said))
    return "The download stopped. Check your internet connection, then try again.";
  return "Setting up films did not work. Run scripts/install-films in a terminal to see why.";
}
