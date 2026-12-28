import { lookup } from "node:dns";
import type { LookupFunction } from "node:net";
import ipaddr from "ipaddr.js";
import { Agent, type Dispatcher, fetch as undiciFetch } from "undici";
import { AppError } from "./errors.ts";

const refused = () =>
  new AppError(422, "private_address", "Use an https address that is open to the internet.");

/** False for this machine, private networks, cloud metadata, and other special ranges. */
export function isPublicAddress(address: string): boolean {
  if (!ipaddr.isValid(address)) return false;
  // `process` turns an IPv4 address written as IPv6 back into IPv4.
  const parsed = ipaddr.process(address);
  if (parsed.range() !== "unicast") return false;
  // IPv6 forms that carry an IPv4 address inside are refused, whatever they carry.
  return parsed.kind() === "ipv4" || parsed.match(ipaddr.parseCIDR("2000::/3") as never);
}

/** Checks the address that is really connected to, so a name cannot change between check and use. */
const publicLookup: LookupFunction = (hostname, options, callback) => {
  lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, "", 0);
    if (!addresses.length || !addresses.every((a) => isPublicAddress(a.address))) {
      return callback(refused(), "", 0);
    }
    const [first] = addresses;
    if (options.all) callback(null, addresses as never);
    else callback(null, first!.address, first!.family);
  });
};
const agent = new Agent({ connect: { lookup: publicLookup } });

export function checkPublicUrl(address: string): URL {
  const url = URL.parse(address);
  if (url?.protocol !== "https:" || url.username || url.password) throw refused();
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (ipaddr.isValid(host) && !isPublicAddress(host)) throw refused();
  return url;
}

export const publicFetchVia =
  (dispatcher: Dispatcher): typeof fetch =>
  async (input, init) => {
    const url = checkPublicUrl(input instanceof Request ? input.url : String(input));
    try {
      const redirect = init?.redirect === "manual" ? "manual" : "error";
      const options = { ...init, redirect, dispatcher } as never;
      return (await undiciFetch(url, options)) as unknown as Response;
    } catch (error) {
      const { cause } = error as { cause?: unknown };
      throw cause instanceof AppError ? cause : error;
    }
  };

/** `fetch` for addresses that users typed. Reaches only the public internet, without redirects. */
export const publicFetch = publicFetchVia(agent);

/** Follows redirects one by one, so that every address on the way is checked. */
export async function followPublic(
  address: string,
  get: typeof fetch = publicFetch,
  init: RequestInit = {},
): Promise<Response> {
  let url = address;
  for (let hops = 0; hops < 5; hops++) {
    const response = await get(url, { ...init, redirect: "manual" });
    const next = response.headers.get("location");
    if (response.status < 300 || response.status >= 400 || !next) return response;
    await response.body?.cancel();
    url = new URL(next, url).href;
  }
  throw new AppError(502, "redirects", "This address sends us from one place to the next.");
}
