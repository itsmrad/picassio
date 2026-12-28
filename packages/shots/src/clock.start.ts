import { takeTime } from "./clock.ts";

Object.assign(globalThis, { clock: takeTime() });
