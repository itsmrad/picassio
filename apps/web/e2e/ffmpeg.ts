import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const INSTALLED = join(homedir(), ".cache/picassio/bin/ffmpeg");
export const FFMPEG = process.env.FFMPEG_PATH ?? (existsSync(INSTALLED) ? INSTALLED : "ffmpeg");
