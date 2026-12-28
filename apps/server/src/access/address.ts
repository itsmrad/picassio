import { BlockList, isIP, isIPv6 } from "node:net";
import type { HttpBindings } from "@hono/node-server";
import type { Context } from "hono";

/** Carries the caller's address to the sign-in limits. Always overwritten, never believed. */
export const CLIENT_ADDRESS = "x-client-address";

/**
 * Finds who is calling. A proxy adds the address it saw to the end of x-forwarded-for, so the list
 * is read from the end for as long as the addresses are proxies we were told to trust.
 */
export function clientAddress(trustedProxy: string) {
  const trusted = new BlockList();
  for (const entry of trustedProxy.split(",").map((e) => e.trim())) {
    const [address = "", bits] = entry.split("/");
    if (!entry) continue;
    // A size of 0, or an empty one, is everyone. Then all callers could choose their own address.
    if (!isIP(address) || (bits !== undefined && !/^[1-9]\d*$/.test(bits)))
      throw new Error(
        `TRUSTED_PROXY has "${entry}", which is not the address or the range of a proxy.`,
      );
    const family = familyOf(address);
    trusted.addSubnet(address, Number(bits ?? (family === "ipv6" ? 128 : 32)), family);
  }
  return (c: Context): string => {
    let address = directAddress(c);
    const hops = (c.req.header("x-forwarded-for") ?? "").split(",").map((hop) => plain(hop.trim()));
    while (hops.length && trusted.check(address, familyOf(address))) {
      const next = hops.pop()!;
      if (!isIP(next)) break;
      address = next;
    }
    return address;
  };
}

/** Who is at the other end of the connection. One that has already closed no longer says. */
const directAddress = (c: Context) =>
  plain((c.env as Partial<HttpBindings> | undefined)?.incoming?.socket?.remoteAddress ?? "0.0.0.0");

const isLocal = (address: string) => address === "::1" || address.startsWith("127.");
const FORWARDED = ["forwarded", "via", "x-forwarded-for", "x-forwarded-host", "x-real-ip"];

/**
 * Whether a request was made on this computer. A proxy or tunnel here passes on what others ask, so
 * a request that was passed on does not count, whoever it says it is for.
 */
export const madeHere = (c: Context) =>
  isLocal(directAddress(c)) && !FORWARDED.some((name) => c.req.header(name) !== undefined);

const familyOf = (address: string) => (isIPv6(address) ? "ipv6" : "ipv4");
/** Node writes IPv4 callers as ::ffff:192.0.2.1 when it listens on IPv6. */
const plain = (address: string) => address.replace(/^::ffff:(?=\d+\.)/i, "");
