import { customAlphabet } from "nanoid";

const make = customAlphabet("0123456789abcdefghijklmnopqrstuvwxyz", 12);

/** Short prefixed ids: readable in agent tool calls and logs. */
export const newId = (
  prefix:
    | "prj"
    | "srs"
    | "trk"
    | "clip"
    | "ast"
    | "mrk"
    | "cmt"
    | "op"
    | "run"
    | "tsk"
    | "key"
    | "whk"
    | "inv"
    | "sty"
    | "exm"
    | "bdg"
    | "cht"
    | "msg"
    | "rec"
    | "flm"
    | "tak",
) => `${prefix}_${make()}`;

/** The name of a project until a person or a finished video gives it one. */
export const UNTITLED = "Untitled project";
