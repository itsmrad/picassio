import { Tooltip } from "radix-ui";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { TurnView } from "../src/chat/turn.tsx";
import type { Turn } from "../src/chat/types.ts";

vi.hoisted(() => {
  vi.stubGlobal("localStorage", { getItem: () => null });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {} }));
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("location", new URL("http://localhost"));
  vi.stubGlobal("document", { documentElement: { dataset: {} }, addEventListener() {} });
});
vi.mock("../src/chat/attach.tsx", () => ({
  useAttachmentName: () => () => "",
  useFiles: () => ({ data: [] }),
}));
vi.mock("../src/chat/mark.ts", () => ({ useMarkEdit: () => () => {}, useMarkOps: () => () => {} }));

const linksIn = (text: string) => {
  const turn: Turn = {
    ...{ id: "t", prompt: "Hi", attachments: [], mode: "edit", status: "done", groupId: "g" },
    ...{ parts: [{ type: "text", text }], error: null, errorCode: null, proposal: null },
    ...{ waitsFor: [], goesOn: false },
    ...{ costUsd: null, retried: false, startedAt: "", durationMs: null },
  };
  const props = {
    turn,
    edits: [],
    last: false,
    canAgree: false,
    outdated: false,
    actions: {} as never,
  };
  const html = renderToStaticMarkup(
    createElement(Tooltip.Provider, null, createElement(TurnView, props)),
  );
  return [...html.matchAll(/<a [^>]*>(.*?)<\/a>/g)].map((a) => a[1]!.replace(/<[^>]*>/g, ""));
};

test("a link in an answer shows the site it leads to, whatever its words say", () => {
  expect(linksIn("[your bank](https://evil.example/?q=secret)")).toEqual([
    "your bank (evil.example)",
  ]);
  expect(linksIn("[https://bank.example](https://bank.example@evil.example)")).toEqual([
    "https://bank.example (evil.example)",
  ]);
  expect(linksIn("[help](//evil.example/a)")).toEqual(["help (evil.example)"]);
  expect(linksIn("[write](mailto:eve@evil.example)")).toEqual(["write (mailto:eve@evil.example)"]);
});
