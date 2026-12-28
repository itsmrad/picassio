import * as React from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import * as THREE from "three";
import type { Clock } from "./clock.ts";
import { Captions } from "./kit/captions.tsx";
import * as kit from "./kit/index.ts";
import { type SaidWord, type Shot, ShotContext, whenSaid } from "./kit/shot.tsx";

declare const clock: Clock;

export interface Given {
  duration: number;
  width: number;
  height: number;
  words: SaidWord[];
  /** Writes the words into the picture, for a film that is not put on a timeline. */
  captions?: boolean;
}

/** So that a shot can use them without a line that imports them. */
Object.assign(globalThis, { React, THREE }, kit);

/** Puts a shot into the page. It moves only when `show` asks for a moment. */
async function open(address: string, given: Given) {
  const { default: Component } = (await import(address)) as { default: React.FC<Shot> };
  if (typeof Component !== "function")
    throw new Error("A shot has to be one component: export default function Shot({ t }) { … }");
  const root = createRoot(document.getElementById("shot")!, {
    onUncaughtError: (error) => {
      broken = error;
    },
  });
  let broken: unknown;
  const show = async (t: number) => {
    await clock.to(t * 1000);
    const shot: Shot = { ...given, t, at: (word) => whenSaid(given.words, word), each: clock.each };
    flushSync(() =>
      root.render(
        <ShotContext value={shot}>
          <Component {...shot} />
          {given.captions && <Captions />}
        </ShotContext>,
      ),
    );
    if (broken) throw broken;
  };
  await Promise.all([...document.fonts].map((font) => font.load()));
  await show(0);
  return show;
}
Object.assign(globalThis, { openShot: open });
