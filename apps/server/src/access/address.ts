import { BlockList, isIP, isIPv6 } from "node:net";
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
    // An empty size would count as 0, which is everyone.
    if (!isIP(address) || (bits !== undefined && !/^\d+$/.test(bits)))
      throw new Error(`TRUSTED_PROXY has "${entry}", which is not an address or a range.`);
    const family = familyOf(address);
    trusted.addSubnet(address, Number(bits ?? (family === "ipv6" ? 128 : 32)), family);
  }
  return (c: Context): string => {
    const socket = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)
      ?.incoming?.socket;
    let address = plain(socket?.remoteAddress ?? "127.0.0.1");
    const hops = (c.req.header("x-forwarded-for") ?? "").split(",").map((hop) => plain(hop.trim()));
    while (hops.length && trusted.check(address, familyOf(address))) {
      const next = hops.pop()!;
      if (!isIP(next)) break;
      address = next;
    }
    return address;
  };
}

export const isThisComputer = (address: string) => address === "::1" || address.startsWith("127.");

const familyOf = (address: string) => (isIPv6(address) ? "ipv6" : "ipv4");
/** Node writes IPv4 callers as ::ffff:192.0.2.1 when it listens on IPv6. */
const plain = (address: string) => address.replace(/^::ffff:(?=\d+\.)/i, "");
