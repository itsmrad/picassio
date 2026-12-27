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
      const options = { ...init, redirect: "error", dispatcher } as never;
      return (await undiciFetch(url, options)) as unknown as Response;
    } catch (error) {
      const { cause } = error as { cause?: unknown };
      throw cause instanceof AppError ? cause : error;
    }
  };

/** `fetch` for addresses that users typed. Reaches only the public internet, without redirects. */
export const publicFetch = publicFetchVia(agent);
