import type { AssetKind } from "@picassio/core";
import type { InferResponseType } from "hono/client";
import { create } from "zustand";
import type { api } from "../lib/api.ts";

export type Item = InferResponseType<typeof api.stock.$get, 200>["items"][number];
export type Source = Item["source"];
export const ANY = "any";

export interface Asked {
  query: string;
  kind: AssetKind;
  source: Source | typeof ANY;
}
const NOTHING: Asked = { query: "", kind: "image", source: ANY };
/** Kept while another tab is open. */
export const useAsked = create(() => NOTHING);
export const forgetStock = () => useAsked.setState(NOTHING);
